// Offline protocol fixtures; no production configuration, tokens, network or disk DB.
import assert from "node:assert/strict";
import { classificationChanges, FULL_PERIOD, mergeObservation, readPlan, recordPlan, runSlices } from "../collectors/shopapi-plan.mjs";
import { hotShops } from "../collectors/shop-refresh.mjs";
import { mergeCatalogBySourceId } from "../collectors/persist.mjs";
import { scheduleYunmao } from "../collectors/yunmao-recovery.mjs";
import { openShopsDb, closeShopsDb, claimDueShops } from "../collectors/shops-db.mjs";
import { hostGates, orderDue } from "../collectors/collection-scheduler.mjs";

process.env.COLLECTOR_LIANDONG_HOST_GAP_MS="0";
const {collectShopApi}=await import("../collectors/shopApi.mjs");
const source={id:"fixture",shopToken:"fixture",baseUrl:"https://wzyp.cn",platform:"liandong"};
const items=Array.from({length:1535},(_,i)=>({name:"ChatGPT Plus 成品号",goods_key:"k"+i,price:30+i,extend:{stock_count:5}}));
let calls=0,cap=500,broken=false,cardCount;
async function fetchImpl(url,opts){
  calls++;
  const {category_id,current,pageSize}=JSON.parse(opts.body);
  const send=data=>Response.json({code:1,data});
  if (url.endsWith("/info")) return send({custom_status:1,card_count:cardCount});
  if (url.endsWith("/categoryList")) return send([{id:1,goods_count:800},{id:2,goods_count:735}]);
  assert.ok(url.endsWith("/goodsList"));
  const pool=category_id===1?items.slice(0,800):category_id===2?items.slice(800):items;
  const size=Math.min(cap,pageSize);
  const start=broken&&!category_id?0:(current-1)*size;
  return send({total:pool.length,list:pool.slice(start,start+size)});
}
const collect=plan=>collectShopApi(source,{adaptive:true,pageDelayMs:0,shopDelayMs:0,fetchImpl,plan});
const first=await collect();
assert.equal(first.collectionComplete,true);
assert.equal(first.pageReads,4);
assert.equal(calls,6);
assert.equal(first.offers.length,1535);
assert.equal(first.pageIndex.size,1535);
// Validated shop count replaces the category round trip, not the open check.
cardCount=items.length;
calls=0;
const lean=await collect();
assert.equal(calls,5);
assert.equal(lean.countSource,"info");
assert.equal(lean.offers.length,items.length);
assert.equal(lean.collectionComplete,true);
cardCount++;
calls=0;
const drift=await collect();
assert.equal(drift.collectionComplete,true);
assert.equal(drift.countSource,"categories");
assert.equal(calls,6,"reuse first page on count discrepancy");
assert.equal(drift.offers.length,items.length);
recordPlan(source.id,drift);
const hint=readPlan(source.id,new Set());
calls=0;
const verified=await collect(hint);
assert.equal(verified.countSource,"verified-count");
assert.equal(calls,5);
assert.equal(verified.offers.length,1535);
assert.equal(verified.collectionComplete,true);
assert.equal(readPlan(source.id,new Set(),Date.now()+3600001),null);
const hidden=readPlan(source.id,new Set([drift.offers[1310].id]));
calls=0;
const hiddenPatch=await collect(hidden);
assert.equal(calls,2,"stable hidden inventory must not trigger another full scan");
assert.equal(hiddenPatch.refreshMode,"targeted");
assert.equal(hiddenPatch.collectionComplete,false);
assert.equal(hiddenPatch.offers.length,500);
cardCount++;
assert.equal((await collect(hidden)).collectionComplete,true,"changed info count forces reconciliation");
cardCount=undefined;
const now=Date.now();
recordPlan(source.id,first,now);
const target=first.offers[1310];
const targets=new Map();
hotShops([{...target,comparison:{version:5,status:"eligible",slug:"chatgpt-plus"}}],now,[],targets);
const selected=targets.get(source.id);
assert.deepEqual([...selected],[target.id]);
assert.equal(readPlan(source.id,selected,now+FULL_PERIOD),null);
assert.equal(readPlan(source.id,new Set(["unknown"])),null);
const multi=new Set([1310,2,510,1510].map(i=>first.offers[i].id));
assert.deepEqual(readPlan(source.id,multi).pages,[3,1]);
assert.deepEqual(readPlan(source.id,multi).pages,[3,2]);
assert.deepEqual(readPlan(source.id,multi).pages,[3,4]);
const plan=readPlan(source.id,selected);
assert.deepEqual(plan.pages,[3]);
items[1310].extend.stock_count=0;
items[1310].price=22;
calls=0;
const patch=await collect(plan);
assert.equal(patch.refreshMode,"targeted");
assert.equal(calls,2);
assert.equal(patch.collectionComplete,false);
const previous=first.offers.map(o=>({...o,lifecycle:"active",lastSeenAt:o.capturedAt}));
previous[0].lifecycle="pending";
previous[0].completeMisses=1;
previous[1].lifecycle="delisted";
const merged=mergeCatalogBySourceId({previous:{offers:previous,sources:[{id:source.id}]},deferClassification:true,
  batchSuccess:[{sourceId:source.id,offers:mergeObservation(previous,patch.offers),collectionComplete:false}]});
const byId=new Map(merged.offers.map(o=>[o.id,o]));
assert.equal(byId.size,1535);
assert.equal(byId.get(target.id).price,22);
assert.equal(byId.get(target.id).status,"out_of_stock");
for(const i of [0,1,2,1503])assert.deepEqual(byId.get(previous[i].id),previous[i]);
[items[1310],items[4]]=[items[4],items[1310]];
const moved=await collect(plan);
assert.equal(moved.refreshMode,"aggregate");
assert.equal(moved.pageIndex.get(target.id),1);
cap=100;
const capped=await collect();
assert.equal(capped.pageReads,16);
assert.equal(capped.collectionComplete,true);
broken=true;
const fallback=await collect();
assert.equal(fallback.refreshMode,"categories");
assert.equal(fallback.aggregateMismatch,true);
assert.equal(fallback.collectionComplete,true);
assert.equal(fallback.offers.length,1535);
recordPlan(source.id,fallback);
assert.equal(readPlan(source.id,selected).skip,true);
assert.equal((await collect(readPlan(source.id,selected))).pageReads,16);

const sample={...previous[2],comparison:{version:5,slug:"chatgpt-plus"},productSlug:"chatgpt-plus"};
const stock=[{...sample,stockCount:0,status:"out_of_stock",comparison:undefined}];
const changed=new Set([source.id]);
assert.equal(classificationChanges({offers:[sample]},[],changed).size,1,"last withdrawal must publish an empty view");
assert.equal(classificationChanges({offers:[sample]},stock,changed).size,0);
assert.equal(stock[0].stockCount,0);
assert.equal(stock[0].comparison.slug,sample.productSlug);
for(const patch of [{id:"new"},{sourceTitle:"new"},{price:99},{url:"changed"},{tags:[]}]){
  assert.equal(classificationChanges({offers:[sample]},[{...sample,...patch}],changed).size,1);
}
const order=[];
await runSlices(["A","B","C"],async (id,pause)=>{
  for(let i=0;i<3;i++){order.push(id);if(i<2) await pause();}
});
assert.equal(order.join(""),"ABABABCCC");
const lagged=Array.from({length:8},(_,i)=>({id:i,last_collect_at:new Date(now-(i<3?10:150)*60000).toISOString()}));
const ordered=orderDue(lagged,new Map([[0,180000],[1,240000],[2,300000]]),4,now);
assert.deepEqual(ordered.slice(0,4).map(o=>o.id),[0,1,3,4]);

const db=openShopsDb(":memory:");
try {
  const iso=ms=>new Date(now+ms).toISOString();
  const add=db.prepare(`INSERT INTO shops(id,name,platform,collector_kind,base_url,shop_token,listed_at,updated_at,last_collect_at,
    next_collect_at,status,fail_count,last_collect_ok,last_error)
    VALUES(?, 'test','yunmao','shopApi','https://catfk.com','fixture',?,?,?,?,'probe_failed',6,0,'catfk.com:HTTP 502')`);
  for(let i=0;i<8;i++)add.run("c"+i,iso(0),iso(0),iso(-3600000),iso(5*3600000));
  db.exec(`UPDATE shops SET status='resting' WHERE id='c3';
    UPDATE shops SET enabled=0 WHERE id='c4';
    UPDATE shops SET last_error='HTTP 429' WHERE id='c5'`);
  db.prepare("UPDATE shops SET cooldown_until=? WHERE id='c6'").run(iso(600000));
  db.prepare("UPDATE shops SET next_collect_at=? WHERE id='c7'").run(iso(86400000));
  assert.equal(scheduleYunmao(db,{now}),1);
  assert.equal(scheduleYunmao(db,{now}),0);
  assert.equal(claimDueShops(db,{owner:"test",nowIso:iso(0),lane:"catfk"}).length,1);
  assert.equal(scheduleYunmao(db,{now,verified:true}),2);
  assert.equal(scheduleYunmao(db,{now,verified:true}),0);
  hostGates(db).pause("catfk.com",60000,"retry_after");
  assert.equal(claimDueShops(db,{owner:"other",nowIso:iso(10000),lane:"catfk"}).length,0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM shops WHERE last_collect_ok=0").get().n,8);
}finally{closeShopsDb();}
console.log("PASS V5.3: 1535 unique rows / 6 requests; targeted 2; sold out, history, moved keys, capped & repeated pages, slicing, pressure, 502 recovery");
