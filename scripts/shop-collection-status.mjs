#!/usr/bin/env node
/** Read-only aggregate diagnostics. Never print shop URLs, tokens, IDs or raw errors. */
import { shopHost } from "../collectors/collection-scheduler.mjs";
import Database from "better-sqlite3";
import { closeSync, existsSync, fstatSync, openSync, readSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnvLocal } from "./load-env-local.mjs";
import { resolveShopsDbPath } from "../collectors/shops-db.mjs";
import { marker16688 } from "../collectors/network-16688.mjs";
loadEnvLocal();

const now = new Date().toISOString();
const db = new Database(resolveShopsDbPath(), { readonly: true, fileMustExist: true });
const sinceArg=process.argv.find(a=>a.startsWith("--since="))?.slice(8);
const since=sinceArg ? new Date(sinceArg).toISOString() : new Date(Date.parse(now)-900000).toISOString();
let platforms, gates = [];
try {
  const hasGates = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='shop_host_pauses'").get();
  if (hasGates) gates=db.prepare("SELECT host,reason,until_at FROM shop_host_pauses WHERE until_at>?").all(now);
  const paused = new Set(gates.map(r=>r.host));
  db.function("blocked",(collector_kind,base_url)=>Number(paused.has(shopHost({collector_kind,base_url}))));
  platforms = db.prepare(`SELECT platform, COUNT(*) AS enabled,
    SUM(CASE WHEN last_collect_at >= @since THEN 1 ELSE 0 END) AS attemptedSince,
    SUM(CASE WHEN last_collect_ok=0 AND last_error LIKE '%HTTP 502%' THEN 1 ELSE 0 END) AS gateway502,
    SUM(CASE WHEN last_collect_ok=0 AND last_error LIKE '%fetch failed%' THEN 1 ELSE 0 END) AS networkFailed,
    SUM(CASE WHEN last_collect_ok=1 AND last_collect_at >= @five AND status='active' THEN 1 ELSE 0 END) AS successful5m,
    SUM(CASE WHEN last_collect_ok=1 AND last_collect_at >= @recent AND status='active' THEN 1 ELSE 0 END) AS successful15m,
    SUM(CASE WHEN last_collect_ok=0 AND (last_error LIKE '%HTTP 567%' OR last_error LIKE '%HTTP 403%' OR last_error LIKE '%HTTP 429%') THEN 1 ELSE 0 END) AS restricted,
    SUM(CASE WHEN status='resting' THEN 1 ELSE 0 END) AS resting,
    SUM(CASE WHEN lease_until >= @now THEN 1 ELSE 0 END) AS leased,
    SUM(CASE WHEN blocked(collector_kind,base_url) THEN 1 ELSE 0 END) AS hostPaused,
    SUM(CASE WHEN cooldown_until>@now THEN 1 ELSE 0 END) AS shopCooling,
    SUM(CASE WHEN COALESCE(next_collect_at, '') <= @now AND COALESCE(lease_until, '') < @now
      AND COALESCE(cooldown_until,'') <= @now AND NOT blocked(collector_kind,base_url) THEN 1 ELSE 0 END) AS due,
    SUM(CASE WHEN fail_count > 0 THEN 1 ELSE 0 END) AS failing,
    SUM(CASE WHEN status != 'resting' AND (last_collect_at IS NULL OR last_collect_at < @cutoff) THEN 1 ELSE 0 END) AS notChecked2h
    FROM shops WHERE enabled=1 AND status NOT IN ('disabled','unsupported') GROUP BY platform ORDER BY enabled DESC`)
    .all({ now,since,five:new Date(Date.parse(now)-300000).toISOString(),recent:new Date(Date.parse(now)-900000).toISOString(), cutoff: new Date(Date.parse(now) - 7200000).toISOString() });
} finally {
  db.close();
}

const log = join(dirname(fileURLToPath(import.meta.url)), "../data/crawl_runs.jsonl");
const batches = [];
const lanes = Object.create(null);
const failures = { timeout: 0, restricted: 0, transient: 0, other: 0 };
const durations = [];
if (existsSync(log)) {
  const fd = openSync(log, "r");
  try {
    const size = fstatSync(fd).size;
    const buf = Buffer.alloc(Math.min(size, 2 * 1024 * 1024));
    const bytes = readSync(fd, buf, 0, buf.length, size - buf.length);
    for (const line of buf.toString("utf8", 0, bytes).split("\n").reverse()) {
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      if (!row.finishedAt || Date.parse(now)-Date.parse(row.finishedAt)>900000) continue;
      if (row.type === "worker_batch") {
        if (batches.length >= 2) continue;
        const { finishedAt, attempted, success, failed, deferred, partial, withdrawn, retries, timeouts, durationMs } = row;
        batches.push({ finishedAt, attempted, success, failed, deferred, partial, withdrawn, retries, timeouts, durationMs });
      } else if (row.sourceId && Number.isFinite(row.durationMs) && /^(success|partial|withdrawn|failed)$/.test(row.status)) {
        const name = /^[a-z0-9]{1,24}$/.test(row.lane || "") ? row.lane : "legacy";
        const sample = lanes[name] ??= {attempts:0,leaders:0,success:0,failed:0,slow:0,
          aggregate:0,targeted:0,categories:0,gateway502:0,requests:0,durations:[],
          responseMs:{info:0,categories:0,goods:0,other:0}};
        if (["aggregate","targeted","categories"].includes(row.refreshMode)) sample[row.refreshMode]++;
        if (row.httpStatus===502) sample.gateway502++;
        sample.requests+=row.requests || 0;
        sample.durations.push(row.durationMs);
        for (const k of Object.keys(sample.responseMs)) sample.responseMs[k]+=row.timings?.[k]||0;
        sample.attempts++;
        if (row.targetMs && row.targetMs<=240000) sample.leaders++;
        if (row.status==="success") sample.success++;
        if (row.status==="failed") sample.failed++;
        if (row.durationMs>15000) sample.slow++;
        durations.push(row.durationMs);
        if (row.status === "failed") failures[Object.hasOwn(failures, row.message) ? row.message : "other"]++;
      }
    }
  } finally {
    closeSync(fd);
  }
}
for (const lane of Object.values(lanes)) {
  const d=lane.durations.sort((a,b)=>a-b);
  lane.avgMs=Math.round(d.reduce((n,x)=>n+x,0)/d.length);
  lane.avgRequests=+(lane.requests/d.length).toFixed(2);
  lane.p95Ms=d[Math.ceil(.95*d.length)-1];
  delete lane.durations;
}
durations.sort((a, b) => a - b);
const percentile = p => durations[Math.ceil(durations.length * p) - 1] ?? null;
console.log(JSON.stringify({ now,since, vpc16688:existsSync(marker16688()), platforms, hostPauses:gates.map(({reason,until_at})=>({reason,until_at})), lanes15mSample:lanes, batches, recentShopSample: {
  size: durations.length, p50Ms: percentile(0.5), p95Ms: percentile(0.95), failures,
} }, null, 2));
