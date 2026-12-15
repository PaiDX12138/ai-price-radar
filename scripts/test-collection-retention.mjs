import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openTransitDb, closeTransitDb, recordTransitSourceSnapshot, upsertTransitCollection } from "../collectors/transit-db.mjs";
import { pruneTransitHistory } from "../collectors/transit/retention.mjs";
import { cleanClassifierScratch, trimCrawlLog } from "../collectors/collection-retention.mjs";
import { runTransitCollection } from "../collectors/transit/collect.mjs";
import { openOfficialDb, insertCollectRun } from "../collectors/official-prices-db.mjs";

const dir = mkdtempSync(join(tmpdir(), "radar-retention-"));
const rawDir = join(dir, "raw");
const station = { id: "demo", name: "demo", system: "test", host: "test.invalid", siteUrl: "https://test.invalid" };
const db = openTransitDb(join(dir, "transit.sqlite"));
const official = openOfficialDb(join(dir, "official.sqlite"));
const stamp = n => new Date(n * 60000).toISOString();
const scalar = sql => db.prepare(sql).pluck().get();
const file = (name, content = "test") => {
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
};
const collect = n => {
  const observedAt = stamp(n);
  upsertTransitCollection(db, { station, observedAt, groups: [{ groupKey: "g" }],
    offers: ["m", "n"].map(rawModel => ({ groupKey: "g", rawModel, inputPrice: n })),
    run: { runId: "run" + n, status: "success", startedAt: observedAt, finishedAt: observedAt } });
  db.prepare("INSERT INTO transit_performance_observations (station_id,model_name,group_key,bucket_at,source_url,observed_at) VALUES ('demo','m','g',?,'test',?),('demo','m','g',?,'test',?)")
    .run(stamp(2*n), observedAt, stamp(2*n+1), observedAt);
  insertCollectRun(official, { mode: "full", status: "success", startedAt: observedAt, finishedAt: observedAt });
};
function snapshot(kind, n, value = n, override) {
  const hash = createHash("sha256").update(String(value)).digest("hex");
  const path = override || join(rawDir, station.id, kind + "-" + hash + ".txt");
  writeFileSync(path, String(value));
  recordTransitSourceSnapshot(db, { stationId: station.id, sourceKind: kind, payloadHash: hash,
    payloadText: String(value), payloadPath: path, runId: "run" + n, capturedAt: stamp(n) });
  return path;
}
try {
  mkdirSync(join(rawDir, station.id), { recursive: true });
  for (let n = 1; n <= 4; n++) collect(n);
  const repeated = snapshot("pricing", 1);
  const expired = snapshot("pricing", 2);
  snapshot("pricing", 3, 1);
  snapshot("pricing", 4);
  const shared = snapshot("metadata", 1);
  snapshot("shared", 1, 1, shared);
  const outside = snapshot("external", 1, 1, join(dir, "not-an-archive.txt"));
  for (const kind of ["metadata", "external"]) for (const n of [2, 3]) snapshot(kind, n);
  const preview = pruneTransitHistory(db, "demo", { rawDir });
  assert.equal(preview.rows.offer_observations, 4);
  assert.equal(preview.rows.source_snapshots, 3);
  assert.ok(existsSync(expired));
  assert.equal(scalar("SELECT count(*) FROM transit_offer_observations"), 8);
  const result = pruneTransitHistory(db, "demo", { rawDir, apply: true });
  assert.equal(result.rawBytes, 1);
  assert.equal(existsSync(expired), false);
  assert.ok([shared, outside, repeated].every(path => existsSync(path)));
  assert.equal(scalar("SELECT count(*) FROM transit_collection_runs"), 2);
  assert.equal(scalar("SELECT count(*) FROM transit_offer_observations"), 4);
  assert.equal(scalar("SELECT count(*) FROM transit_performance_observations"), 4);
  assert.equal(scalar("SELECT count(*) FROM transit_offers"), 2);
  assert.equal(scalar("SELECT min(input_price) FROM transit_offers"), 4);
  assert.equal(official.prepare("SELECT count(*) FROM official_collect_runs").pluck().get(), 2);
  assert.deepEqual(pruneTransitHistory(db, "demo", { rawDir, apply: true }).rows, {});
  collect(5);
  // Use a non-network unsupported adapter to exercise the normal post-run cleanup.
  await runTransitCollection(db, { sources: [{ ...station, enabled: true, collectorKind: "fixture" }],
    rawDir, snapshotPath: join(dir, "latest.json") });
  assert.equal(scalar("SELECT count(*) FROM transit_offer_observations"), 4);
  assert.equal(scalar("SELECT min(observed_at) FROM transit_offer_observations"), stamp(4));
  assert.deepEqual(db.pragma("foreign_key_check"), []);
  const dead = file("reclassify-in-99999999-1797225286365.json");
  const active = file("reclassify-out-" + process.pid + "-1797225286365.json");
  const other = file("reclassify-in-user.json");
  assert.equal(cleanClassifierScratch(dir).files, 1);
  assert.ok(existsSync(dead));
  cleanClassifierScratch(dir, true);
  assert.ok(!existsSync(dead) && existsSync(other) && existsSync(active));
  const log = file("crawl_runs.jsonl", Array.from({length: 12}, (_, i) =>
    JSON.stringify({ sourceId: i % 2 ? "甲" : "乙", i, note: "记录".repeat(1100) })).join("\n") + "\n");
  assert.equal(trimCrawlLog(dir, true).removed, 8);
  assert.deepEqual(readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line).i), [8,9,10,11]);
  assert.equal(trimCrawlLog(dir, true).removed, 0);
  console.log("PASS collection retention: preview, two generations, live state, shared files, worker hook, logs, scratch");
} finally {
  closeTransitDb();
  official.close();
  rmSync(dir, { recursive: true, force: true });
}
