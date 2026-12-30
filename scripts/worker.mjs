#!/usr/bin/env node
/**
 * Built-in collect worker (separate from Next.js).
 *
 *   pnpm worker
 *   pnpm worker -- --once
 *   pnpm worker -- --once --shop=<id>   # maintenance only, daemon stopped
 *
 * - Independent SQLite lane clocks; bounded, coalesced single-writer publication
 * - Concurrent by platform group; 链动 uses optional proxy channels
 * - Batch-writes catalog snapshot + optional prewarm
 *
 * Proxy (optional, 链动 only):
 *   PROXY_API_URL=...   or   PROXY_URL=http://user:pass@host:port
 */
import { scheduleYunmao } from "../collectors/yunmao-recovery.mjs";
import {shopTransport} from "../collectors/recovery-v57.mjs";
import {watchQueue,promoteChecks,deferCheck} from "../collectors/fee-watch.mjs";
import {probeFee} from "../collectors/fee-probe.mjs";
import { getMeta,enabled57,openMarket,inventory as marketInventory,publisher,hotMarket } from "../collectors/catalog-db.mjs";
import { classificationChanges, mergeObservation, readPlan, recordPlan, runSlices } from "../collectors/shopapi-plan.mjs";
import { linkedSlots, collectionLane, createHostPolicy, hostGates, shopHost, startAfter } from "../collectors/collection-scheduler.mjs";
import { verifyMissingShopApiOffers } from "../collectors/offer-lifecycle.mjs";
import { maintainShopHistory } from "../collectors/collection-retention.mjs";
import { existsSync,readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { hostname } from "node:os";
import { spawn } from "node:child_process";
import { loadEnvLocal } from "./load-env-local.mjs";
import { collectByKind } from "../collectors/dispatch.mjs";
import { setupGovernance,reconcileRegistry,trackShop,observedName } from "../collectors/governance65.mjs";
import { sync16688 } from "../collectors/registry16688.mjs";
import { transport16688 } from "../collectors/network-16688.mjs";
import { hotShops, leaderIntervals, boundedMs, closedState, failureKind, refreshInterval, runShopRead } from "../collectors/shop-refresh.mjs";
import {
  appendCrawlRun,
  CATALOG_PATH,
  DATA_DIR,
  PUBLIC_SNAPSHOT_PATH,
  loadCatalogSnapshot,
  loadRawLastGoodBySourceId,
  mergeCatalogBySourceId,
  writeCatalogSnapshot,
  writeRawSource,
} from "../collectors/persist.mjs";
import {
  claimDueShops,
  claimShopById,
  closeShopsDb,
  completeShopCollect,
  deferShopsOnChannel,
  releaseDeferredShop,
  requireShopsDb,
  shopsDbExists,
} from "../collectors/shops-db.mjs";
import {
  dueOfficialMode,
  officialDbExists,
  openOfficialDb,
  resolveOfficialDbPath,
} from "../collectors/official-prices-db.mjs";
import {
  getLiandongChannelCount,
  getProxyMode,
  getSharedProxyPool,
} from "../collectors/proxy-pool.mjs";
import { isWafError, throttleHost,linkedPace } from "../collectors/shopApi.mjs";

import { hostOf } from "../collectors/util.mjs";
import { openTransitDb, closeTransitDb } from "../collectors/transit-db.mjs";
import { createTransitDispatcher } from "../collectors/transit/worker.mjs";

loadEnvLocal();

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const TICK_MS = boundedMs(process.env.WORKER_TICK_MS, 60_000, 1000, 3600000);
const CLAIM_LIMIT = boundedMs(process.env.WORKER_CLAIM_LIMIT, 24, 1, 500);
const PUBLISH_MS = boundedMs(process.env.WORKER_PUBLISH_MS, 20000, 15000, 300000);
const SHOP_BUDGET_MS = boundedMs(process.env.WORKER_SHOP_BUDGET_MS, 90000, 15000, 180000);
const LEASE_MS = Math.max(600000, 5 * SHOP_BUDGET_MS + 120000);
const ONCE = process.argv.includes("--once");

/** Optional: force collect one shop then exit (`--shop=<id>` or `--shop <id>`). Implies once. */
function parseShopArg(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith("--shop=")) return a.slice("--shop=".length).trim() || null;
    if (a === "--shop" && argv[i + 1]) return String(argv[i + 1]).trim() || null;
  }
  return null;
}
const FORCE_SHOP_ID = parseShopArg(process.argv);
// Bounded pools in one process. Shared hosts stay serial.
const CONCURRENCY = { liandong: 1, shop16688: 1, catfk: 1, yunmao: 2, qxvx: 2, independent: 4 };

/** Prevent overlapping official price collects inside one worker process. */
let officialCollectRunning = false;

/** OTP（邮箱/接码）平台价：默认每 6 小时采一次。 */
const OTP_COLLECT_INTERVAL_MS = Number(
  process.env.OTP_COLLECT_INTERVAL_MS || 6 * 60 * 60 * 1000,
);
const OTP_COLLECT_STARTUP_GRACE_MS = Number(
  process.env.OTP_COLLECT_STARTUP_GRACE_MS || 20_000,
);
let otpCollectRunning = false;
let otpCollectLastAt = 0;
const workerBootAt = Date.now();

/** Transit is deliberately independent of slow shop batches. SQLite leases also
 * protect against another worker/CLI; --due catches up overdue failures/restarts. */
let transitDispatcher;
// Leave headroom for the Web process and kernel. Don't launch optional
// child processes while Linux is already reclaiming the last few MiB.
function lowHeadroom(){
  if(process.platform!=="linux"||!enabled57())return false;
  try{
    const kb=Number(readFileSync("/proc/meminfo","utf8").match(/MemAvailable:\s*(\d+)/)?.[1]);
    return kb>=0&&kb<320*1024;
  }catch{return false}
}
function maybeRunTransitCollect() {
  if (FORCE_SHOP_ID || (!ONCE && lowHeadroom())) return;
  try {
    transitDispatcher??=createTransitDispatcher({db:openTransitDb(),root});
    transitDispatcher.tick();
  } catch (error) { console.warn("[worker] transit dispatch failed",error.message); }
}

/**
 * Low-frequency OTP platform prices (5SIM guest / Grizzly / page probes + optional API keys).
 * First run after a short startup grace (avoid racing official FX collect).
 */
function maybeRunOtpCollect() {
  if (FORCE_SHOP_ID) return;
  if (otpCollectRunning || (market && officialCollectRunning) || lowHeadroom()) return;
  const now = Date.now();
  if (!otpCollectLastAt) {
    if (now - workerBootAt < OTP_COLLECT_STARTUP_GRACE_MS) return;
  } else if (now - otpCollectLastAt < OTP_COLLECT_INTERVAL_MS) {
    return;
  }

  otpCollectRunning = true;
  otpCollectLastAt = now;
  console.log("[worker] otp collect due");
  const child = spawn(
    process.execPath,
    [join(root, "scripts/collect-otp-platforms.mjs")],
    {
      cwd: root,
      env: process.env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let errBuf = "";
  child.stderr?.on("data", (chunk) => {
    errBuf += String(chunk);
    if (errBuf.length > 800) errBuf = errBuf.slice(-800);
  });
  child.on("exit", (code) => {
    otpCollectRunning = false;
    if (code !== 0) {
      console.warn(
        `[worker] otp collect failed code=${code}`,
        errBuf.slice(0, 400),
      );
    } else {
      console.log("[worker] otp collect ok");
    }
  });
  child.on("error", (err) => {
    otpCollectRunning = false;
    console.warn("[worker] otp collect spawn error:", err.message);
  });
}

/**
 * Low-frequency official prices: FX at 06:00 Asia/Shanghai (catch-up if missed) / weekly full.
 * Spawns collect:official when schedule is due (non-blocking for shop tick).
 */
function maybeRunOfficialCollect() {
  if (FORCE_SHOP_ID) return;
  if (officialCollectRunning || (market && otpCollectRunning) || lowHeadroom()) return;
  if (!officialDbExists()) return;
  let mode = null;
  try {
    const odb = openOfficialDb(resolveOfficialDbPath());
    try {
      mode = dueOfficialMode(odb);
    } finally {
      odb.close();
    }
  } catch (err) {
    console.warn(
      "[worker] official schedule check failed:",
      err instanceof Error ? err.message : err,
    );
    return;
  }
  if (!mode) return;

  officialCollectRunning = true;
  console.log(`[worker] official collect due mode=${mode}`);
  const child = spawn(
    process.execPath,
    [join(root, "scripts/collect-official-prices.mjs"), `--mode=${mode}`],
    {
      cwd: root,
      env: process.env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let errBuf = "";
  child.stderr?.on("data", (chunk) => {
    errBuf += String(chunk);
    if (errBuf.length > 800) errBuf = errBuf.slice(-800);
  });
  child.on("exit", (code) => {
    officialCollectRunning = false;
    if (code !== 0) {
      console.warn(
        `[worker] official collect failed code=${code}`,
        errBuf.slice(0, 400),
      );
    } else {
      console.log(`[worker] official collect ok mode=${mode}`);
    }
  });
  child.on("error", (err) => {
    officialCollectRunning = false;
    console.warn("[worker] official collect spawn error:", err.message);
  });
}

const WORKER_OWNER = `worker-${hostname()}-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * @template T
 * @param {T[]} items
 * @param {number} concurrency
 * @param {(item: T, index: number) => Promise<void>} fn
 */
async function mapPool(items, concurrency, fn) {
  const n = Math.max(1, Math.min(concurrency, items.length || 1));
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i;
      i += 1;
      await fn(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: n }, () => worker()));
}

function platformToSourcePlatform(platform) {
  const p = String(platform || "").toLowerCase();
  if (p) return p;
  return "public";
}

function buildSourceMeta(source, result) {
  const kind = String(source.collectorKind || source.kind || "");
  if (kind === "shop16688") {
    return { id: source.id, name: observedName(result.meta?.shopName) || source.name || source.id,
      platform: "shop16688", collectorKind: kind, host: hostOf(source.baseUrl), listedAt: source.listedAt };
  }
  if (kind === "shopApi") {
    return {
      id: source.id,
      name: observedName(result.shopInfo?.nickname ?? result.shopInfo?.name) || source.name || source.id,
      platform: platformToSourcePlatform(source.platform),
      collectorKind: "shopApi",
      host: result.shopInfo?.host || source.host || hostOf(source.baseUrl),
      listedAt: source.listedAt || undefined,
    };
  }
  return {
    id: source.id,
    name: observedName(result.meta?.shopName) || source.name || source.id,
    platform: source.platform || platformToSourcePlatform(source.platform),
    collectorKind: kind,
    host: source.host || hostOf(source.baseUrl),
    listedAt: source.listedAt || undefined,
  };
}

/**
 * @param {any} source
 * @param {{ fetchImpl?: typeof fetch }} [opts]
 */
async function collectOne(source, opts = {}) {
  const kind = String(source.collectorKind || source.kind || "");
  if (kind === "shopApi") {
    const liandong = collectionLane(source) === "liandong";
    const shopDelayMs = liandong
      ? Number(process.env.COLLECTOR_LIANDONG_SHOP_DELAY_MS || 0)
      : Number(process.env.COLLECTOR_SHOP_DELAY_MS || 0);
    return collectByKind(source, {
      fetchImpl: opts.fetchImpl,
      shopDelayMs,
      adaptive:liandong, plan:opts.plan, yieldPage:opts.yieldPage,previous:opts.previous,
      // The existing global host gate already spaces all linked requests.
      pageDelayMs:liandong && /(^|\.)(wzyp\.cn|ldxp\.cn)$/.test(shopHost(source))
        ? Number(process.env.COLLECTOR_PAGE_DELAY_MS || 0) : undefined,
    });
  }
  return collectByKind(source, { fetchImpl: opts.fetchImpl });
}

export const hostPause = createHostPolicy();

// Re-evaluate every nominee on startup and publication, including a runner-up
// that becomes a leader because another source sold out. Never shorten a gate.
export function promoteHot(db, nominees, now = new Date().toISOString()) {
  const promote = db.prepare(`UPDATE shops SET next_collect_at=@due
    WHERE id=@id AND enabled=1 AND status='active' AND last_collect_ok=1
    AND (lease_until IS NULL OR lease_until < @now) AND COALESCE(cooldown_until,'') <= @now
    AND next_collect_at > @due`);
  const last = db.prepare("SELECT last_collect_at,platform,collector_kind,base_url FROM shops WHERE id=?");
  db.transaction(() => {
    for (const [id,interval] of nominees) {
      const row=last.get(id);
      const at = Date.parse(row?.last_collect_at);
      if (!Number.isFinite(at)) continue;
      const constrained=!resident || (collectionLane(row)==="liandong" && linkedPace().gap>=1400);
      // A different page may have refreshed while this SKU was not seen.
      // Reserve a minimum retry interval; cooldown and lease still win.
      const seen=market ? oldestLeader.get(id) : null;
      const due=seen==null ? at+startAfter(interval,constrained)
        : Math.max(at+90000,Math.min(at,seen)+startAfter(interval,false));
      promote.run({id,now,due:new Date(due).toISOString()});
    }
  }).immediate();
}

let warming = false;
let lastWarm = 0;
// Only the resident daemon retains a snapshot. Keep exactly one active
// writer and one coalescing wave even when serialization yields to HTTP.
let market, publishMarket, oldestLeader=new Map();
let checks=new Map();
function refreshChecks(db){
  if(!market||lowHeadroom())return;
  try{
    checks=watchQueue(market,Date.now(),db);
    promoteChecks(db,checks);
  }catch(e){console.warn("[worker] fee candidates",e.code||e.name)}
}
function refreshMarketLeaders(){
  const prior=leaders;
  const ranked=hotMarket(market);
  oldestLeader=ranked.oldest;
  hot=ranked.hot;
  targets=ranked.targets;
  leaders=ranked.observations;
  if(prior.size)try{
    appendCrawlRun({type:"price_intervals",finishedAt:new Date().toISOString(),groups:leaderIntervals(prior,leaders,Date.now())});
  }catch(error){console.warn("[worker] interval metrics",error.message)}
}
function connectMarket(){
  if(market||!enabled57())return;
  market=openMarket();
  if(getMeta(market,"buyerFees")?.version!==60){
    closeMarketPublisher();
    throw Error("Run V60 native fee migration before starting Worker");
  }
  // Cover the narrow board/window reads without loading titles, tags or raw JSON.
  try {
    market.exec(`CREATE INDEX IF NOT EXISTS card_window ON cards
      (slug,seen,sid,standard,stocked,price,warranty,monthly,pending,status,captured)
      WHERE hidden=0`);
  }catch(error){console.warn("[worker] optional read index",error.message)}
  publishMarket=publisher(market);
  refreshMarketLeaders();
}
export function closeMarketPublisher(){
  market?.close();
  market=publishMarket=undefined;
}
let writing = Promise.resolve();
let resident = false;
let latest;
let pendingWrite;
let writtenAt = 0;

// Coalesce lane completions: do not rewrite two large JSON files per fast shop.
// Each lane awaits the same commit before taking a second wave.
function publishWave(done, failures, stats, removed) {
  if (!resident) return writeBatchCatalog(done, failures, stats, removed);
  if (!pendingWrite) {
    const wave = { done:[], failures:new Map(), stats:{runId:stats.runId}, removed:[] };
    wave.promise = writing.then(async () => {
      await sleep(Math.max(100, writtenAt + (market?2000:12000) - Date.now()));
      pendingWrite = undefined;
      const result = await writeBatchCatalog(wave.done,wave.failures,wave.stats,wave.removed);
      writtenAt = Date.now();
      return result;
    });
    writing=wave.promise.catch(()=>{});
    pendingWrite = wave;
  }
  const wave = pendingWrite;
  wave.done.push(...done);
  wave.removed.push(...removed);
  for (const [key,value] of failures) wave.failures.set(key,value);
  for (const [key,value] of Object.entries(stats)) {
    if (key !== "runId") wave.stats[key] = (wave.stats[key] ?? 0) + value;
  }
  return wave.promise.then(result => ({...result,overlay:done.length}));
}

let hot = new Map(), targets = new Map(), leaders = new Map();
function rankHot(view) {
  targets=new Map();
  leaders=new Map();
  hot=hotShops(view?.offers ?? [],Date.now(),view?.sources,targets,leaders);
}
function currentSnapshot() {
  return resident ? latest : loadCatalogSnapshot();
}
function published(snapshot, publicView) {
  if (resident) latest = snapshot;
  const prior=leaders;
  rankHot(publicView);
  if(resident)try{
    appendCrawlRun({type:"price_intervals",finishedAt:new Date().toISOString(),
      groups:leaderIntervals(prior,leaders,Date.now())});
  }catch(error){console.warn("[worker] interval metrics",error.message)}
}

async function prewarmAfterCollect() {
  if (Date.now()-lastWarm < 120000) return;
  lastWarm = Date.now();
  if (warming) return;
  const base = (process.env.PREWARM_BASE_URL || process.env.NEXT_PUBLIC_SITE_URL || "").replace(
    /\/$/,
    "",
  );
  if (!base) {
    console.log("[worker] prewarm skipped (set PREWARM_BASE_URL to enable)");
    return;
  }
  const prewarm = join(root, "scripts/prewarm-catalog.mjs");
  console.log("[worker] prewarm via", prewarm);
  warming = true;
  const child = spawn(process.execPath, [prewarm], {
    cwd: root,
    env: process.env,
    stdio: "inherit",
    timeout: 60000,
    shell: false,
  });
  child.on("error", error => console.warn("[worker] prewarm", error.message));
  child.on("close", () => { warming = false; });
}

/**
 * @param {any[]} batchSuccess
 * @param {Map<string, { error: string, at: string, waf: boolean }>} failedById
 * @param {{ attempted: number, success: number, failed: number, runId: string }} stats
 */
async function writeBatchCatalog(batchSuccess, failedById, stats, withdrawSourceIds = []) {
  if(market){
    for(const f of failedById.values())f.kind=f.waf?"waf":failureKind(f.error);
    const result=publishMarket(batchSuccess,failedById,stats,withdrawSourceIds);
    try{refreshMarketLeaders()}catch(error){console.error("[worker] nominations",error.message)}
    return result;
  }
  const previous = currentSnapshot();
  if (!previous && (existsSync(CATALOG_PATH) || existsSync(PUBLIC_SNAPSHOT_PATH))) {
    throw new Error("Cannot read existing snapshot; refusing partial replacement");
  }
  const rawLastGood = previous ? new Map() : loadRawLastGoodBySourceId();
  const merged = mergeCatalogBySourceId({
    previous,
    rawLastGood,
    batchSuccess,
    withdrawSourceIds,
    deferClassification: true,
  });
  const changedIds = new Set([...merged.overlaySourceIds, ...withdrawSourceIds]);
  merged.sources = merged.sources.map((src) => {
    const f = failedById.get(src?.id);
    if (f) {
      return {
        ...src,
        collectStatus: "failed",
        collectError: f.waf ? "waf" : failureKind(f.error),
        lastAttemptAt: f.at,
      };
    }
    if (changedIds.has(src?.id)) {
      return { ...src, collectError: undefined, collectStatus: "ok" };
    }
    return src;
  });

  const snapshot = {
    generatedAt: new Date().toISOString(),
    mode: "worker",
    isDemo: false,
    runId: stats.runId,
    stats: {
      sourcesAttempted: stats.attempted,
      sourcesSuccess: stats.success,
      sourcesFailed: stats.failed,
      sourcesDeferred: stats.deferred,
      sourcesWithdrawn: stats.withdrawn,
      sourcesPartial: stats.partial,
      retries: stats.retries,
      timeouts: stats.timeouts,
      sourcesRetained: merged.retainedSourceIds.length,
      sourcesOverlay: merged.overlaySourceIds.length,
    },
    sources: merged.sources,
    offers: merged.offers,
  };

  const reusable=resident ? new Set() : undefined;
  const dirty = classificationChanges(previous,snapshot.offers,changedIds,reusable);
  const path = await writeCatalogSnapshot(snapshot, { previous, changedIds:dirty, onPublished: published,reusable });
  return { catalogPath: path, overlay: merged.overlaySourceIds.length, retained: merged.retainedSourceIds.length };
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {ReturnType<typeof getSharedProxyPool>} pool
 * @param {{ shopId?: string | null, shopIds?: string[] }} [opts]
 */
export async function runTick(db, pool, opts = {}) {
  connectMarket();
  const channelCount = pool.channelCount;
  const forceId = String(opts.shopId || "").trim();
  /** @type {ReturnType<typeof claimDueShops>} */
  let claimed;
  if (opts.shopIds) {
    if (!Array.isArray(opts.shopIds) || opts.shopIds.length > 24) throw Error("Invalid batch size");
    claimed = db.transaction(() => [...new Set(opts.shopIds)].map(id => claimShopById(db, {
      id, owner: WORKER_OWNER, channelCount, leaseMs: LEASE_MS,
    })).filter(Boolean))();
  } else if (forceId) {
    const one = claimShopById(db, {
      id: forceId,
      owner: WORKER_OWNER,
      channelCount,
    });
    claimed = one ? [one] : [];
    if (!claimed.length) {
      console.warn(`[worker] shop ${forceId} not claimed (missing / disabled / resting / leased)`);
      return { claimed: 0 };
    }
  } else {
    if (opts.lane==="catfk" && scheduleYunmao(db)) console.log("[worker] yunmao 502 recovery check scheduled");
    const fastWave = opts.lane==="shop16688" && opts.pipeline?.fast===true;
    claimed = claimDueShops(db, {
      owner: WORKER_OWNER,
      limit: opts.pipeline?.rolling ? 1 : CLAIM_LIMIT,
      balance: true, lane:opts.lane, checks, hot, oldestLeader:market?oldestLeader:null, phase:opts.pipeline?.cursor?.phase ?? opts.pipeline?.phase, fastWave,
      deadlines:!!opts.pipeline && opts.lane!=="shop16688",
      constrained:opts.lane==="liandong" && linkedPace().gap>1500,
      leaseMs: fastWave ? 9*SHOP_BUDGET_MS+120000 : LEASE_MS,
      channelCount,
    });
  }
  if (!claimed.length) {
    return { claimed: 0 };
  }

  const gates = hostGates(db);
  const cursor=opts.pipeline?.cursor ?? opts.pipeline;
  if (cursor) cursor.phase = ((cursor.phase??0) + claimed.length) % 8;
  const runId = `worker-${opts.pipeline?.slot??0}-${Date.now()}-${opts.lane || "manual"}`;
  console.log(
    `\n[worker] tick claim=${claimed.length} proxy=${pool.mode} channels=${channelCount} owner=${WORKER_OWNER}`,
  );

  /** @type {Map<string, any[]>} */
  const groups = new Map();
  for (const shop of claimed) {
    const key = collectionLane(shop);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(shop);
  }

  /** @type {any[]} */
  const batchSuccess = [];
  /** @type {string[]} */
  const withdrawSourceIds = [];
  /** @type {Map<string, { error: string, at: string, waf: boolean }>} */
  const failedById = new Map();
  // Read and group the previous snapshot once, not once per ShopApi shop.
  // Publication still merges against the latest file in writeBatchCatalog.
  const previousByShop = new Map();
  const verifying = new Set(claimed.map(s => s.id));
  if (!market && verifying.size) {
    for (const offer of currentSnapshot()?.offers ?? []) {
      if (!verifying.has(offer.sourceId)) continue;
      if (!previousByShop.has(offer.sourceId)) previousByShop.set(offer.sourceId, []);
      previousByShop.get(offer.sourceId).push(offer);
    }
  }
  const started = Date.now();
  let success = 0, failed = 0, deferred = 0, withdrawn = 0, partial = 0, retries = 0, timeouts = 0;
  // Snapshot nominations at claim time; other lanes can publish while a
  // linked shop awaits its turn. Don't lose an already overdue SKU.
  const claimedTargets=new Map(claimed.map(s=>[s.id,targets.get(s.id)]));

  // Each completed source is merged exactly once, including when a slow lane
  // is still working. Never count a progress flush as another missing scan.
  let publication = { overlay: 0 };
  let publishedCounts = {};
  async function publish() {
    if (!batchSuccess.length && !withdrawSourceIds.length && !failedById.size) return;
    const done = batchSuccess.splice(0);
    const removed = withdrawSourceIds.splice(0);
    const failures = new Map(failedById);
    failedById.clear();
    try {
      const counts = { attempted:success+failed, success, failed, deferred, withdrawn, partial, retries, timeouts };
      const delta = {runId};
      for (const [k,v] of Object.entries(counts)) delta[k] = v - (publishedCounts[k] || 0);
      const written = await publishWave(done, failures, delta, removed);
      publishedCounts = counts;
      publication = { ...written, overlay: publication.overlay + written.overlay };
    } catch (error) {
      batchSuccess.unshift(...done);
      withdrawSourceIds.unshift(...removed);
      for (const [id, failure] of failures) failedById.set(id, failure);
      throw error;
    }
    // The write already succeeded. Never repeat a missing scan for a SQL error.
    try {
      promoteHot(db,hot);
    } catch (error) {
      console.warn("[worker] promote",error.message);
    }
  }

  function defer(source, reason, delayMs) {
    releaseDeferredShop(db, source.id, WORKER_OWNER, delayMs);
    deferred++;
    appendCrawlRun({ runId, sourceId: source.id, status: "deferred", message: reason,
      finishedAt: new Date().toISOString() });
  }

  async function processShop(source, transport, yieldPage) {
    const lane = collectionLane(source);
    const cooling = gates.remaining(shopHost(source));
    if (cooling) return defer(source,"host_cooldown",cooling);
    const check=checks.get(source.id);
    const old = market ? marketInventory(market,source.id) : previousByShop.get(source.id) ?? [];
    const plan = resident && opts.lane==="liandong" && source.failCount===0 &&
      old.some(o=>o.lifecycle!=="delisted" && Date.parse(o.lastSeenAt||o.capturedAt)>=Date.now()-86400000)
      ? readPlan(source.id,new Set([...(claimedTargets.get(source.id)??[]),...(targets.get(source.id)??[]),...(check?[check]:[])])) : null;
    const timings = {info:0,categories:0,goods:0,other:0};
    const fetchRequest = transport ?? globalThis.fetch;
    const timedTransport = async (url,init)=>{
      const path = new URL(url?.url ?? url).pathname;
      const stage = /\/(info|detail)$/.test(path) ? "info" : path.endsWith("/categoryList") ? "categories"
        : /\/(goodsList|goods\/list)$/.test(path) ? "goods" : "other";
      const t=Date.now();
      try { return await fetchRequest(url,init); }
      finally { timings[stage]+=Date.now()-t; }
    };
    const result = await runShopRead(async (fetchImpl, remainingMs) => {
      const collected = await collectOne(source, { fetchImpl, plan, yieldPage,previous:old });
      if (collected.ok && collected.collectionComplete && source.collectorKind === "shopApi") {
        const detail = async (url, init) => {
          await throttleHost(url);
          return fetchImpl(url,init);
        };
        await verifyMissingShopApiOffers(old, collected, {
          fetchImpl:detail, remainingMs, limit:lane==="liandong" ? 1 : 3,
        });
      }
      return collected;
    }, {
      transport:timedTransport, budgetMs: SHOP_BUDGET_MS, beforeRequest:gates.remaining,
      // Do not spend another request timeout on the serial queue; a failed
      // shop will be retried by the normal backoff schedule.
      retry: lane !== "liandong" && lane !== "catfk",
    });
    if (result.deferredMs && !result.ok) return defer(source,"host_cooldown",result.deferredMs);
    if(resident && lane==="liandong" && result.responseHost==="wzyp.cn") linkedPace().observe(result);
    let feePolicy,feeRequests=0,feeGate;
    if(market && result.ok && !result.withdrawDisplay && result.offers?.length && !result.deferredMs){
      const started=Date.now();
      feePolicy=await probeFee(source,result,getMeta(market,"fee:"+source.id),
        {gates,transport,budgeted:resident,targets:targets.get(source.id),check,onRequest:()=>{feeRequests++},
          onGate:(status,ms)=>{
            feeGate={status,ms};
            if(lane==="liandong")linkedPace().observe({ok:false,httpStatus:status,retryAfterMs:ms});
          }});
      const elapsed=Date.now()-started;
      timings.other+=elapsed;
      result.durationMs+=elapsed;
    }
    const finishedAt = new Date().toISOString();
    const withdraw = Boolean(result.withdrawDisplay || closedState(result.displayState));
    const restricted = result.restricted || (!result.ok && (isWafError(result.error) || failureKind(result.error) === "restricted"));
    const offers = result.ok && !withdraw ? result.offers ?? [] : [];
    const targeted = result.ok && result.refreshMode==="targeted";
    const incomplete = result.ok && !withdraw && !targeted && result.collectionComplete === false;
    const inventory = targeted && !market ? mergeObservation(old,offers) : offers;
    const retryAfterMs = Math.max(result.retryAfterMs || 0, restricted ? 30 * 60000 : 0);
    const host = result.responseHost || shopHost(source);
    const pause = result.deferredMs ? 0 : hostPause(host,result,source.id);
    if (pause && host) {
      const reason = result.retryAfterMs ? "retry_after" : result.httpStatus===429 ? "http_429" :
        restricted ? "restricted" : "outage";
      gates.pause(host,pause,reason);
      console.warn("[worker] host cooldown",lane,reason,pause);
    }
    const completed = completeShopCollect(db, source.id, {
      ok: result.ok, error: result.transportCode ? result.transportCode + ": " + result.error : result.error,
      owner: WORKER_OWNER, at: finishedAt,
      displayState: result.displayState || (withdraw ? "closed" : null),
      withdrawReason: result.withdrawReason, retryAfterMs,
      successIntervalMs: Math.min(startAfter(hot.get(source.id),lane==="liandong" && linkedPace().gap>=1400) ?? Infinity, refreshInterval(offers, old, incomplete)),
    });
    if (completed.action !== "completed") {
      defer(source, "lost-lease");
      return;
    }

    if(resident&&market){
      if(check){
        try{deferCheck(market,source.id,check);checks.delete(source.id)}
        catch(e){console.warn("[worker] defer check",e.code||e.name)}
      }
      try{trackShop(db,source,result,finishedAt)}catch(e){console.warn("[worker] shop-sync",e.code||e.name)}
    }
    if (resident && lane==="liandong") recordPlan(source.id,result);
    if (lane==="catfk" && result.ok && result.collectionComplete && offers.some(o=>o.lifecycle!=="pending" && o.price>0) && !withdraw && !pause) {
      const count=scheduleYunmao(db,{verified:true});
      if (count) console.log("[worker] verified yunmao recovery, staggered shops:",count);
    }
    retries += result.retries;
    if (incomplete) partial++;
    if (withdraw) { withdrawn++; withdrawSourceIds.push(source.id); }
    if (result.ok) {
      success++;
      if (!withdraw) batchSuccess.push({
        sourceId: source.id,
        sourceMeta: { ...buildSourceMeta(source, result), lastAttemptAt: finishedAt },
        collectionComplete: result.collectionComplete === true,
        targeted,feePolicy,offers:market && targeted ? offers : inventory,
      });
    } else {
      failed++;
      if (failureKind(result.error) === "timeout") timeouts++;
      if (!withdraw) failedById.set(source.id, {
        error: String(result.error || ""), at: finishedAt, waf: restricted,
      });
    }

    appendCrawlRun({
      id: runId + "-" + source.id, runId, sourceId: source.id, kind: source.collectorKind,
      status: withdraw ? "withdrawn" : incomplete ? "partial" : result.ok ? "success" : "failed",
      lane, targetMs:hot.get(source.id) || null, refreshMode:result.refreshMode, pageReads:result.pageReads,
      slices:result.slices, timings, httpStatus:result.httpStatus, transportCode:result.transportCode,
      countSource:result.countSource,feeCandidate:!!check,
      feeResult:feePolicy?.error??(feePolicy?.until?"confirmed":undefined),
      pauseMs:pause||feeGate?.ms||undefined,feeHttpStatus:feeGate?.status,
      gapMs:lane==="liandong"?linkedPace().gap:undefined,
      offerCount: offers.length, requests: result.requests+feeRequests, feeRequests, retries: result.retries, durationMs: result.durationMs,
      message: withdraw ? result.displayState || "closed" : result.ok ? "collected" : failureKind(result.error),
      nextCollectAt: completed.nextCollectAt, finishedAt,
    });
    if (result.ok || withdraw) {
      // Do not duplicate connection parameters in raw inventory history.
      const meta = buildSourceMeta(source, result);
      writeRawSource(source.id, {
        source: meta,
        result: { ok: result.ok, offerCount: offers.length, withdrawDisplay: withdraw,
          displayState: result.displayState, collectionComplete: result.collectionComplete },
        offers:inventory, capturedAt: finishedAt,
      }, { force: withdraw });
    }
  }

  async function safeShop(source, transport, yieldPage) {
    try {
      return await processShop(source, transport, yieldPage);
    } catch (error) {
      console.error("[worker] shop persistence error", source.id, error.message);
      releaseDeferredShop(db, source.id, WORKER_OWNER);
      return 0;
    }
  }

  async function runHostGroups(shops,key) {
    const transport = key === "shop16688" ? transport16688() : undefined;
    const hosts = new Map();
    for (const source of shops) {
      const host = shopHost(source) || source.id;
      if (!hosts.has(host)) hosts.set(host,[]);
      hosts.get(host).push(source);
    }
    await mapPool([...hosts.values()],CONCURRENCY[key],async queue=>{
      for (const source of queue){
        const reader=market&&key==="independent"?shopTransport(source):transport;
        try{await safeShop(source,reader)}
        finally{if(reader!==transport)await reader?.close?.()}
      }
    });
  }

  async function runLiandongGroup(shops) {
    const byChannel = new Map();
    for (const shop of shops) {
      const index = (shop.channelIndex ?? 0) % channelCount;
      if (!byChannel.has(index)) byChannel.set(index, []);
      byChannel.get(index).push(shop);
    }
    await Promise.all([...byChannel.entries()].map(async ([index, queue]) => {
      let cooldown = 0;
      const run=async (source,yieldPage) => {
        if (cooldown) return defer(source,"channel_cooldown",cooldown);
        let channel;
        try {
          channel = await pool.ensureChannel(index);
        } catch {
          cooldown = 5 * 60000;
          return defer(source,"channel_unavailable",cooldown);
        }
        if (channel.deferred) {
          cooldown = 5 * 60000;
          return defer(source,"channel_deferred",cooldown);
        }
        // Only failure to acquire the channel itself can cool the channel.
        await safeShop(source,channel.fetchImpl,yieldPage);
      };
      // With a healthy single host, overlap response latency, never the
      // host start clock. All page/info/detail requests still use the same
      // throttleHost queue and host gates; each shelf keeps its own lease.
      const overlap=market && channelCount===1 && linkedPace().gap>=1000 &&
        linkedPace().gap<=1500 && queue.every(s=>shopHost(s)==="wzyp.cn");
      if(overlap)await mapPool(queue,2,s=>run(s,undefined));
      else await runSlices(queue,run);
      if (cooldown) deferShopsOnChannel(db, { channelIndex: index, channelCount, delayMs: cooldown });
    }));
  }

  const groupJobs = [];
  for (const [key, shops] of groups.entries()) {
    if (key === "liandong") {
      groupJobs.push(runLiandongGroup(shops));
    } else {
      groupJobs.push(runHostGroups(shops,key));
    }
  }
  let flushing;
  const timer = setInterval(() => {
    if (!flushing) flushing = publish()
      .catch(error => console.warn("[worker] progress publish failed:", error.message))
      .finally(() => { flushing = null; });
  }, market ? Math.min(PUBLISH_MS,5000) : PUBLISH_MS);
  const jobs = await Promise.allSettled(groupJobs);
  clearInterval(timer);
  if (opts.pipeline && opts.lane==="shop16688") {
    // Fill the 12s publication window only when the previous wave was small and fast.
    opts.pipeline.fast = success===claimed.length && !partial &&
      Date.now()-started < claimed.length*1600 && batchSuccess.reduce((n,x)=>n+x.offers.length,0)<1600;
  }
  async function finish() {
    // Don't leave the linked host idle waiting for the 12s write window
    // when a progress flush is already in flight. The lane's single tail
    // still serializes the final delta behind that flush, including retries.
    await flushing;
    await publish();
    appendCrawlRun({
      id: runId + "-batch", type: "worker_batch", runId, lane:opts.lane, ...publication,
      attempted: success + failed, success, failed, deferred, withdrawn, partial, retries, timeouts,
      durationMs: Date.now() - started, finishedAt: new Date().toISOString(),
    });
    maintainShopHistory(DATA_DIR);
    if (!market && success > 0) await prewarmAfterCollect();
  }
  // One tail per lane at most. Overlap only the coalescing timer with the
  // next read, never a second writer, and never an unbounded list of batches.
  if (opts.pipeline) {
    await opts.pipeline.tail;
    opts.pipeline.tail = finish().catch(error=>console.error("[worker] publication",error.message));
  } else await finish();
  for (const job of jobs) if (job.status === "rejected") console.error("[worker] lane error", job.reason);
  console.log("[worker] batch", { success, failed, deferred, withdrawn, partial, retries, timeouts });

  const backlog = db.prepare(`SELECT 1 FROM shops WHERE enabled=1 AND status!='unsupported'
    AND COALESCE(cooldown_until,'')<=? AND (next_collect_at IS NULL OR next_collect_at <= ?) AND (lease_until IS NULL OR lease_until < ?) LIMIT 1`);
  const now = new Date().toISOString();
  return { claimed: claimed.length, success, failed, deferred, withdrawn, partial, backlog: !!backlog.get(now, now, now) };
}

export function startCatalogPublisher(db) {
  resident = true;
  connectMarket();
  if(market && db)setupGovernance(db);
  if(!market){
    latest = loadCatalogSnapshot();
    rankHot(latest);
  }
  promoteHot(db,hot);
}

async function main() {
  maintainShopHistory(DATA_DIR);
  maybeRunTransitCollect();
  const transitTimer=ONCE||FORCE_SHOP_ID?null:setInterval(maybeRunTransitCollect,60000);
  if (!shopsDbExists()) {
    console.warn("[worker] Missing shops DB; skipping shop jobs. Transit jobs remain enabled. Run: pnpm shops:migrate");
  }

  const db = shopsDbExists() ? requireShopsDb() : null;
  const pool = getSharedProxyPool({ channelCount: getLiandongChannelCount() });

  const once = ONCE || Boolean(FORCE_SHOP_ID);
  console.log(
    `[worker] start owner=${WORKER_OWNER} tick=${TICK_MS}ms proxy=${getProxyMode()} channels=${pool.channelCount}` +
      (once ? " once=1" : "") +
      (FORCE_SHOP_ID ? ` shop=${FORCE_SHOP_ID}` : ""),
  );
  console.log(`[worker] proxy detail`, JSON.stringify(pool.describe()));

  let stopping = false;
  const onStop = () => {
    if (stopping) return;
    stopping = true;
    console.log("\n[worker] shutting down…");
    if(transitTimer)clearInterval(transitTimer);
    transitDispatcher?.stop();
    closeTransitDb();
    // Return only our own in-flight leases on a normal PM2 stop. Never erase
    // another worker's lease, a host gate, or an existing shop backoff.
    db?.prepare("UPDATE shops SET lease_until=NULL,lease_owner=NULL WHERE lease_owner=?").run(WORKER_OWNER);
    market?.close();
    closeShopsDb();
    process.exit(0);
  };
  process.on("SIGINT", onStop);
  process.on("SIGTERM", onStop);

  // Separate clocks, not separate processes. A slow shop no longer holds
  // back the next linked-shop or 16688 wave. Empty polls only read SQLite.
  if (db && !once) {
    startCatalogPublisher(db);
    console.log("[worker] registry",sync16688(db),"hot shops",hot.size);
    if(market){
      console.log("[worker] coverage67",reconcileRegistry(db,market));
      refreshChecks(db);
      setInterval(()=>refreshChecks(db),60000).unref();
      // One independent, compact daily series per comparable SKU. No web reads
      // of the whole market and no writes to the live publication database.
      let sampling=false;
      const samplePrices=async()=>{
        if(stopping||sampling||lowHeadroom()||!market)return;
        sampling=true;
        try {
          const {openTrends,recordTrends}=await import("../collectors/catalog-trends.mjs");
          if(stopping||!market)return;
          const history=openTrends();
          try {recordTrends(market,history)} finally {history.close()}
        } catch(error){console.warn("[worker] trend sample",error.message)}
        finally {sampling=false}
      };
      setTimeout(samplePrices,15000).unref();
      setInterval(samplePrices,60000).unref();
      let busy=false;
      const maintenance=async()=>{
        if(stopping||busy||lowHeadroom())return;
        busy=true;
        try{
          console.log("[worker] coverage65",reconcileRegistry(db,market));
          const {maintain}=await import("./maintenance-v60.mjs");
          const result=await maintain(market,db,{afterUpdate:()=>{refreshMarketLeaders();promoteHot(db,hot)}});
          console.log("[worker] maintenance60",JSON.stringify(result));
        }catch(e){console.warn("[worker] maintenance60",e.code||e.name)}
        finally{busy=false}
      };
      setTimeout(maintenance,60000).unref();
      setInterval(maintenance,15*60000).unref();
    }
    // Independent one-shop leases: after a short shop finishes, a long
    // multi-page neighbour cannot block admission of the next due shop.
    const linkedCursor={phase:0};
    // Keep one small observation per slot, even when a host pause yields
    // no crawl records at all. Never clear leases or Retry-After on a timer.
    const progress=new Map();
    if(market)setInterval(()=>{
      if(stopping)return;
      const now=Date.now();
      const state=[...progress.values()].map(({slot,phase,at,success})=>({
        slot,phase,phaseSeconds:Math.floor((now-at)/1000),
        lastSuccessAt:success?new Date(success).toISOString():null
      }));
      try{
        const pause=hostGates(db).remaining("wzyp.cn");
        const event={at:new Date(now).toISOString(),slots:state,hostWaitMs:pause,
          gapMs:linkedPace().gap,lowMemory:lowHeadroom()};
        market.prepare("INSERT OR REPLACE INTO meta VALUES('linkedHealth',?)").run(JSON.stringify(event));
      }catch(e){console.warn("[worker] progress",e.code||e.name)}
    },30000).unref();
    const rolling=!!market && pool.channelCount===1;
    async function drain(lane,slot=0) {
      const pipeline = rolling && lane==="liandong"
        ? {cursor:linkedCursor,slot,rolling:true,tail:null} : {phase:0,tail:null};
      const health={slot,phase:"starting",at:Date.now(),success:0};
      if(lane==="liandong")progress.set(slot,health);
      const step=phase=>{if(health.phase!==phase){health.phase=phase;health.at=Date.now()}};
      while (!stopping) {
        if(slot && slot>=linkedSlots(linkedPace().gap,lowHeadroom())){
          step("standby");
          await sleep(3000);
          continue;
        }
        let delay = Math.min(TICK_MS,market && lane==="liandong"?3000:15000);
        try {
          step("reading");
          const batch = await runTick(db,pool,{lane,pipeline});
          if(batch.success)health.success=Date.now();
          step(batch.claimed?"finished":"waiting");
          // Linked requests are already paced by throttleHost. Don't pay an
          // additional fixed sleep after the last response in every wave.
          if (batch.claimed && batch.backlog) delay = lane==="liandong" && batch.success ? 100 : 1000;
        } catch (error) {
          step("error");
          console.error("[worker] lane tick",lane,error.message);
        }
        await sleep(delay);
      }
    }
    for (const lane of Object.keys(CONCURRENCY)) void drain(lane);
    if(rolling && CLAIM_LIMIT>1)void drain("liandong",1);
  }
  do {
    const delay = TICK_MS;
    try {
      maybeRunOfficialCollect();
      maybeRunOtpCollect();
      if (db && once) {
        await runTick(db, pool, { shopId: FORCE_SHOP_ID });
      }
    } catch (error) {
      console.error("[worker] tick error:", error instanceof Error ? error.message : error);
    }
    if (once || stopping) break;
    await sleep(delay);
  } while (!stopping);

  if (once) {
    await transitDispatcher?.runOnce();
    transitDispatcher?.stop();
    closeTransitDb();
    closeShopsDb();
    console.log("[worker] once complete");
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((error) => {
  try{transitDispatcher?.stop();closeTransitDb();}catch{/* preserve the original startup failure */}
  console.error("[worker]", error instanceof Error ? error.message : error);
  process.exit(1);
});
