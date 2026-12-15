import { createHmac } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import Database from "better-sqlite3";
import ipaddr from "ipaddr.js";

export function browserAgent(ua) {
  return /Mozilla\/5\.0/i.test(ua) && !/bot|crawler|spider|preview|monitor|headless|lighthouse|prerender|scrapy|slurp|facebookexternalhit|uptime|bytespider/i.test(ua);
}

// Nginx timestamps include their own UTC offset. Bucket both ingestion paths
// by the same Beijing calendar day, independent of the server's time zone.
export function usageDay(at) {
  return new Date(at + 8 * 3600000).toISOString().slice(0, 10);
}

export function openAudience(path = join(process.cwd(), "data", "visitors.sqlite")) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { timeout: 1500 });
  db.pragma("journal_mode = WAL");
  // Old browser identifiers contain no dated IP information. Never add that
  // counter to this one. Existing installations can reimport their access logs.
  db.exec(`
    CREATE TABLE IF NOT EXISTS usage_state (
      id INTEGER PRIMARY KEY CHECK(id=1), salt BLOB NOT NULL, total INTEGER NOT NULL DEFAULT 0
    );
    INSERT OR IGNORE INTO usage_state(id,salt) VALUES(1,randomblob(32));
    CREATE TABLE IF NOT EXISTS usage_ips (
      day TEXT NOT NULL, digest BLOB NOT NULL, PRIMARY KEY(day,digest)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS usage_daily (
      day TEXT PRIMARY KEY, uses INTEGER NOT NULL
    ) WITHOUT ROWID;
    CREATE TRIGGER IF NOT EXISTS count_usage AFTER INSERT ON usage_ips BEGIN
      INSERT INTO usage_daily(day,uses) VALUES(NEW.day,1)
        ON CONFLICT(day) DO UPDATE SET uses=uses+1;
      UPDATE usage_state SET total=total+1 WHERE id=1;
    END;
  `);
  const salt = db.prepare("SELECT salt FROM usage_state WHERE id=1").pluck().get();
  const total = db.prepare("SELECT total FROM usage_state WHERE id=1").pluck();
  const daily = db.prepare("SELECT uses FROM usage_daily WHERE day=?").pluck();
  const known = db.prepare("SELECT 1 FROM usage_ips WHERE day=? AND digest=?");
  const insert = db.prepare("INSERT INTO usage_ips(day,digest) VALUES (?,?) ON CONFLICT DO NOTHING");

  function key(ip, at) {
    if (!ip || ip.includes("%") || !ipaddr.isValid(ip)) return null;
    const day = usageDay(at);
    // Canonicalize IPv4-mapped IPv6, but do not combine different IPv6 hosts.
    const address = ipaddr.process(ip).toString();
    const digest = createHmac("sha256", salt).update(day + ":" + address).digest().subarray(0,16);
    return { day, digest };
  }

  const importKeys = db.transaction(rows => {
    let added = 0;
    for (const {day, digest} of rows) added += insert.run(day, digest).changes;
    return added;
  });
  function visit(ip, at = Date.now()) {
    const entry = key(ip, at);
    if (!entry) return null;
    const { day, digest } = entry;
    // The read avoids write locks for repeat visits. The unique index and
    // insert trigger are the authority if two requests race.
    if (!known.get(day, digest)) insert.run(day, digest);
    return Number(total.get());
  }
  return {
    visit, key,
    total: () => Number(total.get()),
    daily: day => Number(daily.get(day) ?? 0),
    importKeys: rows => importKeys.immediate(rows),
    close: () => db.close(),
  };
}
