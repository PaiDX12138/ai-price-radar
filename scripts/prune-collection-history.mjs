#!/usr/bin/env node
// Offline only for --apply. No schema migrations or creation of missing databases.
import { chmodSync, chownSync, existsSync, lstatSync, mkdtempSync, renameSync, rmdirSync, statfsSync, statSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { loadEnvLocal } from "./load-env-local.mjs";
import { cleanClassifierScratch, trimCrawlLog } from "../collectors/collection-retention.mjs";
import { pruneTransitHistory } from "../collectors/transit/retention.mjs";
import { resolveOfficialDbPath } from "../collectors/official-prices-db.mjs";
import { resolveTransitDbPath } from "../collectors/transit-db.mjs";

loadEnvLocal();
const args = process.argv.slice(2);
const apply = args.includes("--apply");
const compact = args.includes("--compact");
if (args.some(a => !["--apply", "--compact"].includes(a)) || (compact && !apply))
  throw new Error("Usage: node scripts/prune-collection-history.mjs [--apply [--compact]]");
const data = join(dirname(fileURLToPath(import.meta.url)), "../data");
const rawDir = join(data, "transit/raw");
const report = record => console.log(JSON.stringify(record));
const MiB = 1024 * 1024;

function withDatabase(path, run) {
  if (!existsSync(path)) return;
  const db = new Database(path, { fileMustExist: true, readonly: !apply });
  try {
    db.pragma("busy_timeout = 5000");
    db.pragma("temp_store = FILE");
    db.pragma("cache_size = -8192");
    run(db);
  } finally { if (db.open) db.close(); }
}

function diskFree(path) {
  const fs = statfsSync(dirname(path));
  return fs.bavail * fs.bsize;
}

// Windows can briefly keep the SQLite handles open after close(). Never fall
// back to unlinking the database. Recheck for concurrent use on every retry.
function replaceOffline(tmp, path, before) {
  for (let retry = 0;; retry++) {
    const current = lstatSync(path);
    if (current.ino !== before.ino || current.size !== before.size || current.mtimeMs !== before.mtimeMs ||
        ["-wal", "-shm", "-journal"].some(suffix => existsSync(path + suffix) || existsSync(tmp + suffix))) {
      throw new Error("Database still in use or changed; original retained");
    }
    try { renameSync(tmp, path); return; }
    catch (error) {
      if (process.platform !== "win32" || !["EPERM", "EBUSY", "EACCES"].includes(error.code) || retry >= 5) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 * 2 ** retry);
    }
  }
}

function compactTransit(db) {
  const path = db.name;
  const original = lstatSync(path);
  if (!original.isFile() || original.nlink !== 1) return report({ compact: "skipped: linked database" });
  const checkpoint = () => db.pragma("wal_checkpoint(TRUNCATE)")[0].busy === 0;
  if (!checkpoint()) return report({ compact: "skipped: database busy" });
  const pageSize = db.pragma("page_size", { simple: true });
  const pages = db.pragma("page_count", { simple: true });
  const unused = db.pragma("freelist_count", { simple: true });
  const live = (pages - unused) * pageSize;
  const free = diskFree(db.name);
  report({ freeBytes: free, reusableBytes: unused * pageSize, liveBytes: live });
  if (!unused && original.size <= pages * pageSize) return report({ compact: "not needed" });
  if (free < 1.25 * live + 512 * MiB) return report({ compact: "skipped: insufficient free space" });

  // Offline only. Keep the original DB intact until SQLite has produced a
  // smaller, verified file on the same filesystem. Never unlink WAL/SHM files.
  db.pragma("locking_mode = EXCLUSIVE");
  db.exec("BEGIN EXCLUSIVE; COMMIT");
  if (!checkpoint()) return report({ compact: "skipped: database busy" });
  const before = statSync(path);
  const dir = mkdtempSync(join(dirname(path), ".radar-compact-"));
  const tmp = join(dir, "transit.sqlite");
  try {
    const version = db.pragma("data_version", { simple: true });
    db.prepare("VACUUM INTO ?").run(tmp);
    const copy = new Database(tmp, { fileMustExist: true });
    try {
      if (copy.pragma("quick_check(1)", { simple: true }) !== "ok" ||
          copy.prepare("PRAGMA foreign_key_check").get()) throw new Error("Compact copy integrity check failed");
      for (const table of ["transit_stations", "transit_groups", "transit_offers", "transit_source_snapshots"]) {
        const sql = "SELECT count(*) FROM " + table;
        if (db.prepare(sql).pluck().get() !== copy.prepare(sql).pluck().get()) throw new Error("Row count mismatch: " + table);
      }
      if (db.pragma("journal_mode", { simple: true }) === "wal") copy.pragma("journal_mode = WAL");
    } finally { copy.close(); }
    if (db.pragma("data_version", { simple: true }) !== version) throw new Error("Database changed during compaction");
    const size = statSync(tmp).size;
    if (size >= before.size) return report({ compact: "not smaller" });
    if (process.platform !== "win32") {
      const owner = statSync(tmp);
      if (owner.uid !== before.uid || owner.gid !== before.gid) chownSync(tmp, before.uid, before.gid);
      chmodSync(tmp, before.mode & 0o777);
    }
    db.close();
    replaceOffline(tmp, path, before);
    report({ compact: "ok", releasedBytes: before.size - statSync(path).size });
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp);
    rmdirSync(dir);
  }
}

report({ mode: apply ? "apply" : "preview", keep: 2 });
report({ classifierScratch: cleanClassifierScratch(data, apply) });
report({ crawlLog: trimCrawlLog(data, apply) });
withDatabase(resolveOfficialDbPath(), db => {
  const query = `SELECT id FROM (SELECT id,row_number() OVER (
    PARTITION BY mode ORDER BY finished_at DESC,id DESC) AS n FROM official_collect_runs) WHERE n>2`;
  const count = apply ? db.prepare("DELETE FROM official_collect_runs WHERE id IN (" + query + ")").run().changes
    : db.prepare("SELECT count(*) FROM (" + query + ")").pluck().get();
  report({ officialRuns: count });
});
withDatabase(resolveTransitDbPath(), db => {
  if (apply) {
    if (diskFree(db.name) < 512 * MiB) throw new Error("Not enough free space for SQLite maintenance");
    if (db.pragma("quick_check(1)", { simple: true }) !== "ok") throw new Error("SQLite quick_check failed");
    db.pragma("wal_autocheckpoint = 512");
  }
  const stations = db.prepare("SELECT id FROM transit_stations ORDER BY id").pluck().all();
  for (const station of stations) {
    report(pruneTransitHistory(db, station, { apply, rawDir }));
  }
  if (compact) compactTransit(db);
});
