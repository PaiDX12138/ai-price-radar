import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { nextOpeningCheck, refreshInterval, runShopRead } from "../collectors/shop-refresh.mjs";
import { reconcileOffers } from "../collectors/offer-lifecycle.mjs";

const minute = 60_000;
assert.equal(nextOpeningCheck("2026-12-14T15:59:59Z", 0), "2026-12-14T16:00:00.000Z");
assert.equal(nextOpeningCheck("2026-12-14T16:00:00Z", 0), "2026-12-15T16:00:00.000Z");
const old = { id: "a", stockCount: 3, status: "low_stock" };
assert.equal(refreshInterval([old], []), 10 * minute);
assert.equal(refreshInterval([{ ...old, stockCount: 1 }], [old]), 8 * minute);
assert.equal(refreshInterval([{ status: "out_of_stock" }], []), 15 * minute);
assert.equal(refreshInterval([{ status: "in_stock" }], []), 30 * minute);
const missing = (rows, mins, complete = true) => reconcileOffers(rows, [], {
  complete, at: new Date(mins * minute).toISOString(),
});
let rows = missing([old], 0);
assert.equal(rows[0].lifecycle, "pending");
assert.equal(missing(rows, 35, false)[0].completeMisses, 1);
assert.equal(missing(rows, 20)[0].lifecycle, "pending");
assert.equal(missing(rows, 30)[0].lifecycle, "delisted");

let calls = 0;
const read = async (fetchImpl) => {
  await fetchImpl("https://fixture.invalid");
  return { ok: true, offers: [old] };
};
const retry = await runShopRead(read, {
  retryDelay: 1, transport: async () => new Response(null, { status: ++calls === 1 ? 503 : 200 }),
});
assert.equal(retry.ok, true);
assert.equal(retry.retries, 1);
let slow = true;
const timed = await runShopRead(read, {
  requestMs: 15, retryDelay: 1, budgetMs: 1000,
  transport: async (_, { signal }) => {
    if (!slow) return new Response(null, { status: 200 });
    slow = false;
    return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
  },
});
assert.equal(timed.ok, true);
assert.equal(timed.requests, 2);
const stuck = await runShopRead(read, { budgetMs: 20, transport: () => new Promise(() => {}) });
assert.match(stuck.error, /timeout/);

// Run the real worker and classification child in an isolated tree. No live shop,
// existing database, .env.local, snapshot, or prewarm endpoint is used.
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const dir = mkdtempSync(join(root, ".test-refresh-"));
const fetchBefore = globalThis.fetch;
let db;
try {
  for (const path of ["collectors", "src/lib/transit"]) {
    cpSync(join(root, path), join(dir, path), { recursive: true, filter: file => !/\.[^\\/.]+$/.test(file) || /\.[mc]js$/i.test(file) });
  }
  for (const path of ["config/catalog-classification-evidence.json", "scripts/reclassify-offers-once.mjs",
    "scripts/load-env-local.mjs", "scripts/worker.mjs", "scripts/refresh-shops.mjs", "config/sources.16688.json"]) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    cpSync(join(root, path), join(dir, path));
  }
  Object.assign(process.env, { NEXT_PUBLIC_SITE_URL: "", PREWARM_BASE_URL: "", COLLECTOR_PAGE_DELAY_MS: "0",
    COLLECTOR_SHOP_DELAY_MS: "0", WORKER_CLAIM_LIMIT: "64" });
  const load = path => import(pathToFileURL(join(dir, path)).href);
  const { runTick } = await load("scripts/worker.mjs");
  const { insertShop, openShopsDb, getShop, claimShopById, completeShopCollect } = await load("collectors/shops-db.mjs");
  db = openShopsDb(":memory:");
  const insert = (id, platform = "yunmao") => insertShop(db, {
    id, name: id, collectorKind: "shopApi", platform, baseUrl: "https://fixture.invalid",
    shopToken: "fixture", nextCollectAt: "2020-01-01T00:00:00.000Z",
  });
  insert("shop");
  const pool = { mode: "test", channelCount: 1, ensureChannel: async () => ({ deferred: true }) };
  const tick = () => runTick(db, pool, { shopId: "shop" });
  const snapshot = () => JSON.parse(readFileSync(join(dir, "data/catalog/public.json"), "utf8"));
  let qty = 5, mode = "open";
  globalThis.fetch = async url => {
    if (mode === "429") return new Response(null, { status: 429, headers: { "Retry-After": "3600" } });
    if (url.endsWith("/info")) return Response.json({ code: 1, data: {
      custom_status: mode === "closed" ? 0 : mode === "malformed" ? null : 1,
    } });
    if (url.endsWith("/categoryList")) return Response.json({ code: 1, data: [] });
    assert.ok(url.endsWith("/goodsList"));
    const item = { goods_key: "a", name: "ChatGPT Plus 成品号", price: 20, extend: { stock_count: qty } };
    return Response.json({ code: 1, data: { total: 1, list: [item] } });
  };
  assert.equal((await tick()).success, 1);
  assert.equal(snapshot().offers[0].stockCount, 5);
  qty = 0;
  await tick();
  const sold = snapshot().offers[0];
  assert.equal(sold.status, "out_of_stock");
  assert.equal(sold.stockCount, 0);
  mode = "429";
  assert.equal((await tick()).failed, 1);
  assert.equal(snapshot().offers[0].capturedAt, sold.capturedAt);
  assert.equal(snapshot().sources[0].collectStatus, "failed");
  const readLogs = () => readFileSync(join(dir, "data/crawl_runs.jsonl"), "utf8").trim().split("\n").map(JSON.parse);
  assert.equal(readLogs().find(row => row.message === "restricted").requests, 1);
  assert.ok(Date.parse(getShop(db, "shop").next_collect_at) >= Date.now() + 59 * minute);
  mode = "malformed";
  assert.equal((await tick()).failed, 1);
  assert.equal(snapshot().offers.length, 1);
  mode = "open";
  qty = null;
  await tick();
  assert.equal(snapshot().offers[0].lifecycleReason, "unknown_stock");
  mode = "closed";
  await tick();
  assert.equal(snapshot().publicView, true);
  assert.equal(snapshot().offers.length, 0);
  const resting = getShop(db, "shop");
  assert.equal(resting.status, "resting");
  assert.equal((await tick()).claimed, 0);
  assert.ok(claimShopById(db, { id: "shop", owner: "tomorrow", nowIso: resting.next_collect_at }));
  assert.equal(completeShopCollect(db, "shop", { ok: true, owner: "old-worker" }).action, "lost-lease");
  for (let i = 0; i < 6; i++) insert("waiting" + i, "liandong");
  const batch = await runTick(db, pool);
  assert.equal(batch.claimed, 4);
  assert.equal(batch.failed, 0);
  assert.equal(batch.backlog, false);
  assert.equal(getShop(db, "waiting0").fail_count, 0);
  const logs = readLogs();
  assert.equal(logs.at(-1).deferred, 4);
  assert.equal(logs.at(-1).attempted, 0);
  assert.equal(logs.filter(row => row.sourceId === "shop").length, 2);
  assert.equal(logs.filter(row => row.type === "worker_batch").length, 2);
  const {sync16688,queue,seeds}=await load("scripts/refresh-shops.mjs");
  const [a,b]=seeds;
  insertShop(db,{...b,enabled:false,status:"disabled"});
  assert.equal(sync16688(db,[a,b]).inserted,1);
  assert.equal(sync16688(db,[a,b]).inserted,0);
  assert.equal(getShop(db,b.id).enabled,0);
  assert.deepEqual(queue(db,true).shops.map(s=>s.id),[a.id]);
  globalThis.fetch = async (url,opts) => {
    assert.equal(JSON.parse(opts.body).shop_no,a.shopNo);
    if (url.endsWith("/shop/detail")) return Response.json({code:1,data:{name:"public 16688"}});
    assert.ok(url.endsWith("/goods/list"));
    return Response.json({code:1,data:{list:[
      {goods_no:"A",name:"PIX PLUS 精品老号 账密2fa 质保一小时",price:30,stock_available_quantity:2},
      {goods_no:"B",name:"Codex 接 马码，日抛plus未接配套使用",price:2,stock_available_quantity:99},
      {goods_no:"C",name:"PLUS 成品号 未接马",price:1,stock_available_quantity:0},
    ]}});
  };
  const synced=await runTick(db,pool,{shopIds:[a.id,b.id]});
  assert.equal(synced.claimed,1);
  assert.equal(synced.success,1);
  const current=snapshot();
  assert.equal(current.sources.find(s=>s.id===a.id).platform,"shop16688");
  const listings=current.offers.filter(o=>o.sourceId===a.id);
  assert.equal(listings.length,3);
  assert.equal(listings.find(o=>o.price===30).comparison.status,"eligible");
  assert.equal(listings.find(o=>o.price===2).productSlug,"sms-openai");
  assert.equal(listings.find(o=>o.price===1).status,"out_of_stock");
  console.log("shop refresh OK: idempotent 16688 sync, disabled preservation, worker, public snapshot");
} finally {
  globalThis.fetch = fetchBefore;
  db?.close();
  if (dirname(dir) === root && dir.startsWith(join(root, ".test-refresh-"))) rmSync(dir, { recursive: true, force: true });
}
