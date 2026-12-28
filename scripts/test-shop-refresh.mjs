import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { hotShops, nextOpeningCheck, refreshInterval, runShopRead } from "../collectors/shop-refresh.mjs";
import { reconcileOffers } from "../collectors/offer-lifecycle.mjs";

const minute = 60_000;
assert.equal(nextOpeningCheck("2026-12-14T15:59:59Z", 0), "2026-12-14T16:00:00.000Z");
assert.equal(nextOpeningCheck("2026-12-14T16:00:00Z", 0), "2026-12-15T16:00:00.000Z");
const old = { id: "a", stockCount: 3, status: "low_stock" };
assert.equal(refreshInterval([old], []), 15 * minute);
assert.equal(refreshInterval([{ ...old, stockCount: 1 }], [old]), 15 * minute);
assert.equal(refreshInterval([{ status: "out_of_stock" }], []), 15 * minute);
assert.equal(refreshInterval([{ status: "in_stock" }], []), 30 * minute);
assert.equal(refreshInterval([], [], true), 15 * minute);
const missing = (rows, mins, complete = true) => reconcileOffers(rows, [], {
  complete, at: new Date(mins * minute).toISOString(),
});
assert.equal(missing([old],1,false)[0].lifecycle,"pending");
const ranking = [1,2,3,4,5,6].map(price=>({...old,price,sourceId:"s"+price,productSlug:"sku",
  capturedAt:new Date().toISOString(),comparison:{slug:"sku",version:5,status:"eligible"}}));
ranking[0].lifecycle="pending";
ranking[5].warranty=true;
const hot=hotShops(ranking);
assert.equal(hot.get("s2"),4*minute);
assert.equal(hot.get("s3"),5*minute);
assert.equal(hot.get("s6"),4*minute);
assert.equal(hot.has("s1")||hot.has("s5"),false);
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
  for (const path of ["config/collectors.json","config/catalog-classification-evidence.json", "scripts/reclassify-offers-once.mjs",
    "scripts/load-env-local.mjs", "scripts/worker.mjs", "scripts/refresh-shops.mjs", "scripts/shop-collection-status.mjs", "config/sources.16688.json"]) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    cpSync(join(root, path), join(dir, path));
  }
  Object.assign(process.env, { NEXT_PUBLIC_SITE_URL: "", PREWARM_BASE_URL: "", COLLECTOR_PAGE_DELAY_MS: "0", COLLECTOR_LIANDONG_HOST_GAP_MS:process.argv.includes("--paced")?"1000":"0", COLLECTOR_LIANDONG_SHOP_DELAY_MS:"0",
    COLLECTOR_SHOP_DELAY_MS: "0", WORKER_CLAIM_LIMIT: "64" });
  const load = path => import(pathToFileURL(join(dir, path)).href);
  process.chdir(dir);
  const { runTick, startCatalogPublisher,closeMarketPublisher } = await load("scripts/worker.mjs");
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
  assert.equal((await tick()).claimed,0,"forced jobs must respect Retry-After");
  // Advance the fixture past both the shop and the host deadlines.
  db.exec("UPDATE shops SET cooldown_until=NULL WHERE id='shop'; DELETE FROM shop_host_pauses");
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
  const {probeShopUrl, upsertShopFromProbe,detectShopFromUrl}=await load("collectors/probe-shop-url.mjs");
  for (const url of ["16688.com.cn/#/shop/SS11","https://www.16688.com.cn/shop/SS11/?utm_source=test","16688.com.cn/?shop_no=SS11"])
    assert.equal(detectShopFromUrl(url).shopNo,"SS11");
  for (const url of ["16688.com.cn/shop/%zz","16688.com.cn/shop/a%2Fb","16688.com.cn/goods/SS11"])
    assert.equal(detectShopFromUrl(url).ok,false);
  const probe=await probeShopUrl("https://www.16688.com.cn/shop/SS11",{fetchImpl:async url=>{
    assert.ok(url.endsWith("/shop/detail"));
    return Response.json({code:1,data:{shop_no:a.shopNo,name:a.name}});
  }});
  assert.equal(probe.id,a.id);
  assert.equal(upsertShopFromProbe(probe,{db}).action,"skipped");
  assert.equal(upsertShopFromProbe({...probe,id:b.id,shopNo:b.shopNo},{db}).action,"disabled");
  assert.equal(getShop(db,b.id).enabled,0);
  const { collectShop16688 } = await load("collectors/shop16688.mjs");
  const closed=await collectShop16688(a,{fetchImpl:async()=>Response.json({code:0,msg:"该商户已关闭交易"})});
  assert.ok(closed.withdrawDisplay && closed.displayState==="closed");
  const { collectShopApi } = await load("collectors/shopApi.mjs");
  for (const short of [false,true]) {
    const ids=[];
    const result=await collectShopApi({id:"fast",shopToken:"fixture",baseUrl:"https://wzyp.cn"},{fetchImpl:async (u,opts)=>{
      if(u.endsWith("/info")) return Response.json({code:1,data:{custom_status:1}});
      if(u.endsWith("/categoryList")) return Response.json({code:1,data:[1,2].map(id=>({id,goods_count:1}))});
      const {category_id:id}=JSON.parse(opts.body); ids.push(id);
      const list=(id?[id]:short?[1]:[1,2]).map(n=>({goods_key:"a"+n,price:5,name:"Cursor",extend:{stock_count:4}}));
      return Response.json({code:1,data:{total:list.length,list}});
    }});
    assert.deepEqual(ids,short?[0,1,2]:[0]);
    assert.equal(result.collectionComplete,true);
    assert.equal(result.offers.length,2);
  }
  const {claimDueShops}=await load("collectors/shops-db.mjs");
  const {enqueue}=await load("scripts/refresh-shops.mjs");
  for(let i=1;i<=6;i++) insert("s"+i,"liandong");
  const due=claimDueShops(db,{owner:"priority",balance:true,lane:"liandong",hot,limit:4});
  assert.deepEqual(due.map(r=>r.id),["s2","s6","s3","s1"]);
  const before=getShop(db,"waiting0").next_collect_at;
  enqueue(db);
  assert.equal(getShop(db,"waiting0").next_collect_at,before);
  assert.equal(getShop(db,"s1").lease_owner,"priority");
  const livePool = {mode:"test",channelCount:1,ensureChannel:async()=>({fetchImpl:globalThis.fetch})};
  const addLink = (id,host="linked.invalid") => insertShop(db,{
    id,name:id,platform:"liandong",collectorKind:"shopApi",baseUrl:"https://"+host,
    shopToken:id,nextCollectAt:"2020-01-01T00:00:00.000Z",
  });
  const observed = [];
  globalThis.fetch = async (url,init)=>{
    const {token}=JSON.parse(init.body);
    observed.push(token);
    if (token==="bad") return new Response("<html>gateway</html>",{status:522});
    if (token==="html") return new Response("<html>maintenance</html>");
    if (token==="denied") return new Response(null,{status:403});
    if (token==="limit") return new Response(null,{status:429,headers:{"Retry-After":"3600"}});
    if (url.endsWith("/info")) return Response.json({code:1,data:{custom_status:1}});
    if (url.endsWith("/categoryList")) return Response.json({code:1,data:[]});
    return Response.json({code:1,data:{total:1,list:[{goods_key:"a",name:"GPT Plus 成品号",price:30,extend:{stock_count:2}}]}});
  };
  const ids = ["bad","html","denied","healthy"];
  ids.forEach(id=>addLink(id));
  const isolated=await runTick(db,livePool,{shopIds:ids});
  assert.equal(isolated.success,1);
  assert.equal(isolated.failed,3);
  assert.equal(isolated.deferred,0);
  assert.equal(getShop(db,"healthy").last_collect_ok,1);
  assert.equal(getShop(db,"healthy").cooldown_until,null);
  assert.equal(observed.filter(t=>t==="denied").length,1);
  addLink("limit"); addLink("blocked"); addLink("other","separate.invalid");
  const gated=await runTick(db,livePool,{shopIds:["limit","blocked","other"]});
  assert.equal(gated.failed,1);
  assert.equal(gated.deferred,1);
  assert.equal(gated.success,1);
  assert.equal(observed.includes("blocked"),false);
  assert.equal(getShop(db,"blocked").fail_count,0);
  assert.equal(getShop(db,"other").last_collect_ok,1);
  addLink("newWhilePaused");
  assert.equal(claimDueShops(db,{owner:"later",lane:"liandong"}).some(x=>x.id==="newWhilePaused"),false);
  assert.ok(Date.parse(db.prepare("SELECT until_at FROM shop_host_pauses WHERE host='linked.invalid'").get().until_at)>Date.now()+59*minute);
  assert.ok(!queue(db,false).shops.some(s=>s.id==="newWhilePaused"));
  const dbPath=join(dir,"status.sqlite");
  await db.backup(dbPath);
  const stats=JSON.parse(execFileSync(process.execPath,["scripts/shop-collection-status.mjs"],{
    cwd:dir,env:{...process.env,SHOPS_DB_PATH:dbPath},encoding:"utf8",
  }));
  assert.equal(stats.hostPauses[0].reason,"retry_after");
  assert.equal(stats.lanes15mSample.liandong.failed,4);
  const linkedStats=stats.platforms.find(r=>r.platform==="liandong");
  assert.ok(linkedStats.hostPaused>=6);
  assert.ok(linkedStats.scheduledDue>=linkedStats.due+linkedStats.hostBlockedDue);
  assert.ok(linkedStats.hostBlockedDue>=1);
  assert.ok(!JSON.stringify(stats).includes("linked.invalid"));
  startCatalogPublisher(db);
  addLink("liveA","live-a.invalid");
  insertShop(db,{id:"liveB",name:"liveB",collectorKind:"shopApi",platform:"qxvx",
    baseUrl:"https://live-b.invalid",shopToken:"liveB",nextCollectAt:"2020-01-01T00:00:00.000Z"});
  const streams = [{phase:0},{phase:0}];
  const waves=await Promise.all(["liveA","liveB"].map((id,i)=>runTick(db,livePool,{shopId:id,pipeline:streams[i]})));
  await Promise.all(streams.map(s=>s.tail));
  assert.ok(waves.every(w=>w.success===1));
  const final=snapshot();
  for (const id of ["liveA","liveB","healthy"]) assert.equal(final.offers.filter(o=>o.sourceId===id).length,1);
  assert.equal(final.stats.sourcesSuccess,2);
  const {openMarket,writer,meta,inventory}=await load("collectors/catalog-db.mjs");
  const file=join(dir,"data/catalog/market-v57.sqlite");
  const market=openMarket(file,true);
  const sink=writer(market);
  const {offers:priorRows,sources:priorSources,...header}=final;
  for(const s of priorSources)sink.source(s);
  for(const o of priorRows)sink.write(o);
  meta(market,"header",header);
  meta(market,"buyerFees",{version:60,stores:{}});
  meta(market,"ready",true);
  market.close();
  writeFileSync(join(dir,"data/catalog/.use-v57"),"57");
  startCatalogPublisher(db);
  try{
    addLink("liveC","live-c.invalid");
    const wave=await runTick(db,livePool,{shopId:"liveC"});
    assert.equal(wave.success,1);
    const view=openMarket(file);
    try{
      for(const sid of ["liveA","liveB","liveC"])assert.equal(inventory(view,sid).length,1);
      assert.deepEqual(snapshot(),final,"SQLite must not overwrite frozen rollback JSON");
    }finally{view.close()}
    console.log("PASS SQLite worker and frozen JSON");
    if(process.argv.includes("--paced")){
      addLink("slotA","wzyp.cn");addLink("slotB","wzyp.cn");
      const starts=[];
      const mock=globalThis.fetch;
      let active=0,peak=0;
      globalThis.fetch=async(url,init)=>{
        starts.push(performance.now());
        peak=Math.max(peak,++active);
        if(url.endsWith("/info"))await new Promise(done=>setTimeout(done,1300));
        active--;
        return mock(url,init);
      };
      db.prepare("UPDATE shops SET next_collect_at=? WHERE id NOT IN ('slotA','slotB')").run(new Date(Date.now()+3600000).toISOString());
      const cursor={phase:0},queues=[0,1].map(slot=>({slot,rolling:true,cursor,tail:null}));
      const batches=await Promise.all(queues.map(pipeline=>runTick(db,livePool,{lane:"liandong",pipeline})));
      await Promise.all(queues.map(q=>q.tail));
      assert.ok(batches.every(b=>b.claimed===1 && b.success===1));
      assert.equal(cursor.phase,2);
      assert.equal(peak,2);
      for(let i=1;i<starts.length;i++)assert.ok(starts[i]-starts[i-1]>=950);
      console.log("PASS two linked shelves, shared start clock",starts.map(t=>Math.round(t-starts[0])));
    }
  }finally{closeMarketPublisher()}
  console.log("PASS resident coalesced publication and multi-lane preservation");
  console.log("PASS linked shop isolation: 522, HTML, 403, same-host Retry-After, cross-host progress");
  console.log("shop refresh OK: idempotent 16688 sync, disabled preservation, worker, public snapshot");
} finally {
  process.chdir(root);
  globalThis.fetch = fetchBefore;
  db?.close();
  if (dirname(dir) === root && dir.startsWith(join(root, ".test-refresh-"))) rmSync(dir, { recursive: true, force: true });
}
