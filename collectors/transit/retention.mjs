import { basename, dirname, resolve } from "node:path";
import { lstatSync, realpathSync, unlinkSync } from "node:fs";

// Only these append-only tables are eligible. No station, offer, subject,
// membership, schedule, lease, or materialized current-state table is pruned.
// A monitoring response may contain hundreds of samples from one collection:
// dense_rank by acquisition time, NOT by the time of an individual data point.
const rules = [
  ["collection_runs", "stage", "finished_at"],
  ["source_snapshots", "source_kind", "captured_at"],
  ["offer_observations", "offer_id", "observed_at"],
  ["performance_observations", "model_name,group_key,window_hours", "observed_at", true],
  ["monitor_polls", "", "observed_at"],
  ["monitor_probes", "monitor_id", "last_seen_at", true],
  ["monitor_hourly", "monitor_id", "observed_at", true],
  ["monitor_summaries", "monitor_id,window_hours,source_kind", "observed_at"],
  ["service_states", "", "observed_at"],
  ["model_catalog_versions", "canonical_model", "observed_at"],
  ["model_probe_observations", "canonical_model", "last_seen_at", true],
  ["model_probe_hourly", "canonical_model", "observed_at", true],
  ["model_metric_summaries", "canonical_model,metric_kind,window_hours", "observed_at"],
  ["fx_observations", "currency", "captured_at"],
  ["runapi_catalog_versions", "", "observed_at"],
  ["runapi_billing_versions", "model", "observed_at"],
  ["runapi_metadata_observations", "", "observed_at"],
  ["runapi_probe_observations", "target_id", "last_seen_at", true],
  ["runapi_probe_hourly", "target_id", "observed_at", true],
  ["runapi_monitor_summaries", "target_id,window_hours", "observed_at", true],
  ["cubence_catalog_versions", "", "last_observed_at"],
  ["cubence_metadata_observations", "", "last_observed_at"],
  ["crazyrouter_catalog_versions", "", "last_observed_at"],
  ["crazyrouter_metadata_versions", "", "last_observed_at"],
  ["crazyrouter_metric_summaries", "", "observed_at"],
  ["sudocode_catalog_versions", "", "last_observed_at"],
  ["sudocode_metadata_versions", "", "last_observed_at"],
  ["sudocode_tier_hourly", "model,tier", "observed_at", true],
  ["chickener_catalog_versions", "", "last_seen_at"],
  ["chickener_metadata_versions", "kind", "last_seen_at"],
];

function expiredRows(table, key, stamp, points) {
  const scope = table === "transit_offer_observations"
    ? "offer_id IN (SELECT o.id FROM transit_groups g JOIN transit_offers o ON o.group_id=g.id WHERE g.station_id=?)"
    : "station_id=?";
  const partition = key ? "PARTITION BY " + key : "";
  const rank = points ? "dense_rank()" : "row_number()";
  const tie = points ? "" : ",rowid DESC";
  return `SELECT id,stamp FROM (
    SELECT rowid AS id, ${stamp} AS stamp, ${rank} OVER (${partition} ORDER BY ${stamp} DESC${tie}) AS n
    FROM ${table} WHERE ${scope}
  ) WHERE n>2`;
}

// Only a collector-written, content-addressed file directly inside this
// station's raw directory is eligible. Never follow a symlink out of the tree.
function archiveSize(rawDir, station, row, remove) {
  if (!rawDir || !row.payload_path || !/^[a-z0-9_-]+$/i.test(station)) return 0;
  const path = resolve(row.payload_path);
  const dir = resolve(rawDir, station);
  if (dirname(path) !== dir || !/^[a-f0-9]{64}$/i.test(row.payload_hash)) return 0;
  const name = basename(path);
  if (!name.includes("-" + row.payload_hash + ".") ||
      !/^[\w.-]+-[a-f0-9]{64}\.(?:(?:txt\.|json\.)?gz|txt|bin)$/i.test(name)) return 0;
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info?.isFile() || realpathSync(dir) !== dir || realpathSync(rawDir) !== resolve(rawDir)) return 0;
  if (remove) unlinkSync(path);
  return info.size;
}

function rawCandidates(db, station, expired) {
  // Only metadata, never SELECT the response body.
  return db.prepare(`SELECT payload_path, payload_hash FROM transit_source_snapshots
    WHERE station_id=? AND id IN (SELECT id FROM (${expired})) AND payload_path IS NOT NULL`).all(station, station);
}

function removeArchives(db, station, candidates, rawDir, apply) {
  const keep = new Set();
  if (apply) {
    const paths = db.prepare(`SELECT payload_path FROM transit_source_snapshots WHERE payload_path IS NOT NULL
      UNION ALL SELECT raw_snapshot_path FROM transit_collection_runs WHERE raw_snapshot_path IS NOT NULL`).pluck();
    for (const path of paths.iterate()) keep.add(resolve(path));
  }
  let bytes = 0;
  for (const row of candidates) {
    const path = resolve(row.payload_path);
    if (keep.has(path)) continue;
    bytes += archiveSize(rawDir, station, row, apply);
    keep.add(path);
  }
  return bytes;
}

// Materialize just row IDs and timestamps, then commit in small chunks. A single
// transaction for years of old data would require gigabytes of rollback/WAL space.
function trim(db, table, stamp, expired, station) {
  db.exec("CREATE TEMP TABLE IF NOT EXISTS retention_ids (id INTEGER PRIMARY KEY, stamp TEXT)");
  db.exec("DELETE FROM temp.retention_ids");
  db.prepare("INSERT INTO temp.retention_ids " + expired).run(station);
  const batch = table === "transit_source_snapshots" ? 8 : 1000;
  const remove = db.prepare(`DELETE FROM ${table} WHERE rowid IN (
    SELECT id FROM temp.retention_ids WHERE id<=?
  ) AND ${stamp}=(SELECT stamp FROM temp.retention_ids WHERE id=${table}.rowid)`);
  const upper = db.prepare("SELECT max(id) FROM (SELECT id FROM temp.retention_ids ORDER BY id LIMIT ?)").pluck();
  const advance = db.prepare("DELETE FROM temp.retention_ids WHERE id<=?");
  const commit = db.transaction(end => {
    const count = remove.run(end).changes;
    advance.run(end);
    return count;
  });
  let removed = 0;
  for (let end; (end = upper.get(batch)) != null;) removed += commit.immediate(end);
  return removed;
}

export function pruneTransitHistory(db, station, { apply = false, rawDir, pricing = true } = {}) {
  const rows = {};
  let rawBytes = 0;
  if (apply && db.inTransaction) throw new Error("Cleanup must run after commit");
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").pluck().all());
  if (apply && ["transit_collect_schedule", "transit_performance_schedule"].some(table =>
    tables.has(table) && db.prepare(`SELECT 1 FROM ${table} WHERE station_id=? AND lease_until>?`)
      .get(station, new Date().toISOString()))) return { station, skipped: "active lease" };
  for (const [name, key, stamp, points] of rules) {
    const table = "transit_" + name;
    if (!tables.has(table) || (!pricing && name === "offer_observations")) continue;
    const query = expiredRows(table, key, stamp, points);
    const files = name === "source_snapshots" ? rawCandidates(db, station, query) : [];
    const count = apply ? trim(db, table, stamp, query, station)
      : db.prepare("SELECT count(*) FROM (" + query + ")").pluck().get(station);
    if (count) rows[name] = count;
    if (files.length) rawBytes += removeArchives(db, station, files, rawDir, apply);
  }
  return { station, rows, rawBytes };
}
