import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import Database from "better-sqlite3";
import Redis from "ioredis";
import ipaddr from "ipaddr.js";
import { dayMs, decide, type Decision } from "./policy";

const leaseMs = 10000,
  globalLimit = 48,
  ipLimit = 3;
const prefix = "radar:public:v1:";
type Permit = Decision & { release?: () => Promise<void> | void };
function busy(now: number): Permit {
  return { remaining: 0, retry: 1, reset: Math.ceil(now / 1000) + 1 };
}

// Next route handlers have no peer socket. Only a configured, private ingress may assert this header.
function identity(headers: Headers) {
  let ip = "shared";
  if (process.env.RADAR_API_TRUST_PROXY === "1") {
    const value = headers.get("x-radar-client-ip");
    if (!value || !ipaddr.isValid(value)) throw new Error("Missing trusted ingress IP");
    const addr = ipaddr.process(value);
    ip = addr.kind() === "ipv6" ? addr.toByteArray().slice(0, 8).join(".") + "/64" : addr.toString();
  }
  return createHash("sha256")
    .update(prefix + ip)
    .digest("hex");
}
function localStore() {
  const file = process.env.RADAR_API_LIMIT_DB || join(process.cwd(), "data", "api-limits.sqlite");
  mkdirSync(dirname(file), { recursive: true });
  const db = new Database(file, { timeout: 40 });
  db.pragma("journal_mode=WAL");
  db.pragma("synchronous=NORMAL");
  db.exec(`CREATE TABLE IF NOT EXISTS usage(ip TEXT PRIMARY KEY, state TEXT NOT NULL, expires INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS usage_expiry ON usage(expires);
 CREATE TABLE IF NOT EXISTS lease(id TEXT PRIMARY KEY, ip TEXT NOT NULL, expires INTEGER NOT NULL);`);
  const read = db.prepare("SELECT state FROM usage WHERE ip=?");
  const save = db.prepare("INSERT OR REPLACE INTO usage VALUES(?,?,?)");
  const prune = db.prepare("DELETE FROM usage WHERE ip IN (SELECT ip FROM usage WHERE expires<=? LIMIT 256)");
  const clean = db.prepare("DELETE FROM lease WHERE expires<=?");
  const count = db.prepare("SELECT COUNT(*) AS total, COUNT(CASE WHEN ip=? THEN 1 END) AS active FROM lease");
  const insert = db.prepare("INSERT INTO lease VALUES(?,?,?)");
  const remove = db.prepare("DELETE FROM lease WHERE id=?");
  let gc = 0;
  return db.transaction((ip: string, tier: number): Permit => {
    const now = Date.now();
    if (now >= gc) {
      prune.run(now);
      gc = now + 60000;
    }
    const row = read.get(ip) as { state: string } | undefined;
    const d = decide(row?.state ?? null, tier, now);
    if (!d.retry) {
      clean.run(now);
      const { active, total } = count.get(ip) as { active: number; total: number };
      if (active >= ipLimit || total >= globalLimit) return busy(now);
    }
    if (d.next) save.run(ip, d.next, now + dayMs);
    if (d.retry) return d;
    const id = randomUUID();
    insert.run(id, ip, now + leaseMs);
    return {
      ...d,
      release: () => {
        remove.run(id);
      },
    };
  }).immediate;
}
// Compare-and-set avoids WATCH state on multiplexed Redis connections. All three keys are private to the API.
const commit = `
if (redis.call('GET',KEYS[1]) or '')~=ARGV[1] then return -1 end
if ARGV[3]~='' then
 for i=2,3 do
  redis.call('ZREMRANGEBYSCORE',KEYS[i],'-inf',ARGV[4])
  if redis.call('ZCARD',KEYS[i])>=tonumber(ARGV[i+4]) then return 0 end
 end
 for i=2,3 do
  redis.call('ZADD',KEYS[i],ARGV[5],ARGV[3])
  redis.call('PEXPIRE',KEYS[i],ARGV[8])
 end
end
redis.call('SET',KEYS[1],ARGV[2],'PX',ARGV[9])
return 1`;
async function distributed(redis: Redis, ip: string, tier: number): Promise<Permit> {
  const key = prefix + ip,
    leases = key + ":leases",
    global = prefix + "global";
  for (let attempt = 0; attempt < 5; attempt++) {
    const raw = await redis.get(key),
      now = Date.now();
    const d = decide(raw, tier, now);
    if (!d.next) return d;
    const id = d.retry ? "" : randomUUID();
    const ok = await redis.eval(
      commit,
      3,
      key,
      leases,
      global,
      raw ?? "",
      d.next,
      id,
      now,
      now + leaseMs,
      ipLimit,
      globalLimit,
      leaseMs,
      dayMs,
    );
    if (ok === -1) continue;
    if (ok === 0) return busy(now);
    if (!id) return d;
    return {
      ...d,
      release: async () => {
        await redis.multi().zrem(leases, id).zrem(global, id).exec();
      },
    };
  }
  return busy(Date.now());
}
const root = globalThis as typeof globalThis & {
  radarPublicRedis?: Redis;
  radarLocalLimit?: ReturnType<typeof localStore>;
};
export async function reserve(headers: Headers, tier: number): Promise<Permit> {
  const ip = identity(headers),
    url = process.env.RADAR_API_REDIS_URL;
  if (!url) return (root.radarLocalLimit ??= localStore())(ip, tier);
  if (!root.radarPublicRedis) {
    root.radarPublicRedis = new Redis(url, {
      connectTimeout: 800,
      commandTimeout: 1200,
      maxRetriesPerRequest: 1,
      enableAutoPipelining: true,
      enableReadyCheck: false,
    });
    root.radarPublicRedis.on("error", () => {
      /* Never log the connection string. Requests fail closed. */
    });
  }
  return distributed(root.radarPublicRedis, ip, tier);
}
