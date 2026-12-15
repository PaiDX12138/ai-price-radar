import { closeSync, existsSync, fstatSync, lstatSync, openSync, readSync, readdirSync,
  renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";

function running(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return true;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code !== "ESRCH"; }
}

// Only the scratch names emitted by reclassifyOffersInFreshProcess. A slow but
// still running classifier owns its files regardless of age.
export function cleanClassifierScratch(dataDir, apply = false) {
  let files = 0, bytes = 0;
  if (!existsSync(dataDir)) return { files, bytes };
  const owners = new Map();
  for (const file of readdirSync(dataDir)) {
    const match = /^reclassify-(?:in|out)-(\d+)-\d{13}\.json$/.exec(file);
    if (!match) continue;
    const pid = Number(match[1]);
    if (!owners.has(pid)) owners.set(pid, running(pid));
    if (owners.get(pid)) continue;
    const path = join(dataDir, file);
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (!info?.isFile()) continue;
    if (apply) unlinkSync(path);
    files++;
    bytes += info.size;
  }
  return { files, bytes };
}

// Stream legacy JSONL, keeping at most two records per shop and per batch type.
// Preserve order for status readers; never truncate the original in place.
export function trimCrawlLog(dataDir, apply = false) {
  const path = join(dataDir, "crawl_runs.jsonl");
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) return { removed: 0 };
  const fd = openSync(path, "r");
  const last = new Map();
  const decoder = new StringDecoder("utf8");
  const chunk = Buffer.alloc(64 * 1024);
  let before, lines = 0, rest = "";
  function remember(line) {
    if (!line.trim()) return;
    let row;
    try { row = JSON.parse(line); } catch { throw new Error("Malformed crawl log; keeping original"); }
    const key = row.sourceId ? "shop:" + row.sourceId : "batch:" + (row.type || "legacy");
    const pair = last.get(key) || [];
    pair.push({ index: lines++, line });
    if (pair.length > 2) pair.shift();
    last.set(key, pair);
  }
  try {
    before = fstatSync(fd);
    for (let n; (n = readSync(fd, chunk, 0, chunk.length, null)) > 0;) {
      const parts = (rest + decoder.write(chunk.subarray(0, n))).split("\n");
      rest = parts.pop();
      for (const line of parts) remember(line);
    }
    remember(rest + decoder.end());
  } finally { closeSync(fd); }
  const keep = Array.from(last.values()).flat().sort((a,b) => a.index - b.index);
  const removed = lines - keep.length;
  if (apply && removed) {
    const tmp = path + "." + process.pid + ".tmp";
    writeFileSync(tmp, keep.map(item => item.line).join("\n") + "\n", { flag: "wx", mode: before.mode });
    try {
      const current = lstatSync(path);
      if (current.ino !== before.ino || current.size !== before.size || current.mtimeMs !== before.mtimeMs)
        throw new Error("Crawl log changed during cleanup; will retry next batch");
      renameSync(tmp, path);
    } finally { if (existsSync(tmp)) unlinkSync(tmp); }
  }
  return { removed, kept: keep.length };
}

export function maintainShopHistory(dataDir) {
  for (const clean of [cleanClassifierScratch, trimCrawlLog]) {
    try { clean(dataDir, true); }
    catch (error) { console.warn("[retention]", clean.name, error.message); }
  }
}
