#!/usr/bin/env node
/** Read-only aggregate diagnostics. Never print shop URLs, tokens, IDs or raw errors. */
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
let platforms;
try {
  platforms = db.prepare(`SELECT platform, COUNT(*) AS enabled,
    SUM(CASE WHEN last_collect_at >= @since THEN 1 ELSE 0 END) AS attemptedSince,
    SUM(CASE WHEN last_collect_ok=0 AND last_error LIKE '%HTTP 502%' THEN 1 ELSE 0 END) AS gateway502,
    SUM(CASE WHEN last_collect_ok=0 AND last_error LIKE '%fetch failed%' THEN 1 ELSE 0 END) AS networkFailed,
    SUM(CASE WHEN last_collect_ok=1 AND last_collect_at >= @recent AND status='active' THEN 1 ELSE 0 END) AS successful15m,
    SUM(CASE WHEN last_collect_ok=0 AND (last_error LIKE '%HTTP 567%' OR last_error LIKE '%HTTP 403%' OR last_error LIKE '%HTTP 429%') THEN 1 ELSE 0 END) AS restricted,
    SUM(CASE WHEN status='resting' THEN 1 ELSE 0 END) AS resting,
    SUM(CASE WHEN lease_until >= @now THEN 1 ELSE 0 END) AS leased,
    SUM(CASE WHEN COALESCE(next_collect_at, '') <= @now AND COALESCE(lease_until, '') < @now THEN 1 ELSE 0 END) AS due,
    SUM(CASE WHEN fail_count > 0 THEN 1 ELSE 0 END) AS failing,
    SUM(CASE WHEN status != 'resting' AND (last_collect_at IS NULL OR last_collect_at < @cutoff) THEN 1 ELSE 0 END) AS notChecked2h
    FROM shops WHERE enabled=1 AND status!='unsupported' GROUP BY platform ORDER BY enabled DESC`)
    .all({ now,since,recent:new Date(Date.parse(now)-900000).toISOString(), cutoff: new Date(Date.parse(now) - 7200000).toISOString() });
} finally {
  db.close();
}

const log = join(dirname(fileURLToPath(import.meta.url)), "../data/crawl_runs.jsonl");
const batches = [];
const batchIds = new Set();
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
      if (row.type === "worker_batch") {
        if (batches.length >= 2) break;
        batchIds.add(row.runId);
        const { finishedAt, attempted, success, failed, deferred, partial, withdrawn, retries, timeouts, durationMs } = row;
        batches.push({ finishedAt, attempted, success, failed, deferred, partial, withdrawn, retries, timeouts, durationMs });
      } else if (row.sourceId && Number.isFinite(row.durationMs) && /^(success|partial|withdrawn|failed)$/.test(row.status)) {
        if (batches.length && !batchIds.has(row.runId)) continue;
        durations.push(row.durationMs);
        if (row.status === "failed") failures[Object.hasOwn(failures, row.message) ? row.message : "other"]++;
      }
    }
  } finally {
    closeSync(fd);
  }
}
durations.sort((a, b) => a - b);
const percentile = p => durations[Math.ceil(durations.length * p) - 1] ?? null;
console.log(JSON.stringify({ now,since, vpc16688:existsSync(marker16688()), platforms, batches, recentShopSample: {
  size: durations.length, p50Ms: percentile(0.5), p95Ms: percentile(0.95), failures,
} }, null, 2));
