import assert from "node:assert/strict";
import {shopEvidence,itemEvidence} from "../collectors/coverage.mjs";
import {runShopRead,hotShops,leaderIntervals} from "../collectors/shop-refresh.mjs";
import {openShopsDb,closeShopsDb} from "../collectors/shops-db.mjs";
import {importVerified} from "./import-verified-shops.mjs";
import {classifyTitle} from "../collectors/classify.mjs";
const shop={enabled:1,last_collect_ok:0,status:"probe_failed"};
const ts=Date.now(), observed=(id,age)=>{
  const current=new Map();
  hotShops([{sourceId:"demo",id,productSlug:"chatgpt-plus",price:30,status:"in_stock",
    capturedAt:new Date(ts-age).toISOString(),comparison:{version:5,slug:"chatgpt-plus",status:"eligible",monthlyExclusive:true}}],
    ts,[{id:"demo",platform:"liandong"}],new Map(),current);
  return current;
};
const prev=observed("a",301000);
assert.deepEqual(leaderIntervals(prev,prev,ts).all,{leaders:1,within5m:0,within15m:1,intervals:[]});
assert.deepEqual(leaderIntervals(prev,observed("a",1000),ts).liandong.intervals,[300]);
assert.deepEqual(leaderIntervals(prev,observed("b",1000),ts).plus.intervals,[]);
for(const [error,expected] of [
  ["ETIMEDOUT","timeout"],["EAI_AGAIN","dns_error"],["HTTP 502","upstream_5xx"],
  ["fetch failed","transport_error"],["HTTP 429","access_restricted"],["HTTP 404","failure_unresolved"],
  ["Incomplete goods list","invalid_response"],["店铺不存在","shop_reported_missing"]
])assert.equal(shopEvidence({...shop,last_error:error}),expected);
assert.equal(shopEvidence({...shop,status:"resting",last_error:"该商户已关闭交易"}),"shop_closed");
assert.equal(shopEvidence({...shop,status:"resting",last_error:"店铺已打烊"}),"shop_resting");
const {collectShopApi}=await import("../collectors/shopApi.mjs");
const {collectShop16688}=await import("../collectors/shop16688.mjs");
for (const [msg,state,expected] of [
  ["店铺已打烊","dayang","shop_resting"],["暂时休息一段时间。","dayang","shop_resting"],
  ["打烊3天，稍后回来","dayang","shop_resting"],["商家已注销，有疑问请联系平台客服","closed","shop_deregistered"],
  ["该商户已注销","closed","shop_deregistered"],["商家已被关闭交易，有疑问请联系平台客服","closed","shop_closed"],
  ["店铺链接不存在",undefined,"shop_link_missing"],["商品已下架",undefined,"failure_unresolved"],
  ["没有打烊",undefined,"failure_unresolved"]
]) {
  const opts={shopDelayMs:0,fetchImpl:async()=>Response.json({code:0,msg})};
  const results=[await collectShopApi({id:"a",platform:"yunmao",baseUrl:"https://test.invalid",shopToken:"demo"},opts),
    await collectShop16688({id:"b",shopNo:"demo"},opts)];
  for(const r of results){
    assert.equal(r.displayState,state,msg);
    assert.equal(Boolean(r.withdrawDisplay),Boolean(state));
    assert.equal(shopEvidence({...shop,status:state?"resting":"probe_failed",last_error:r.error}),expected);
  }
}
assert.equal(itemEvidence({lifecycle:"delisted",lifecycleReason:"repeated_complete_absence"}),"absent");
assert.equal(itemEvidence({lifecycle:"delisted",lifecycleReason:"商品未上架"}),"explicit");
assert.equal(itemEvidence({lifecycle:"pending",lifecycleReason:"detail_request_failed"}),"pending");
const fail=await runShopRead(f=>f("https://test.invalid"),{retry:false,transport:()=>{throw Error("fetch failed",{cause:{code:"ENOTFOUND"}})}});
assert.equal(fail.transportCode,"ENOTFOUND");
assert.equal(classifyTitle("Gmail 谷歌号 2FA 弹二维码自行解决").productSlug,"gmail-account");
assert.equal(classifyTitle("Gemini Pro 成品号 登录需要自己解决扫码").productSlug?.startsWith("gemini-"),true);
assert.notEqual(classifyTitle("Plus 老号双质保15天 仅网页可用").comparison.status,"eligible");
assert.equal(classifyTitle("Claude Max 5x 代充一个月 非官方渠道").productSlug,"claude-max-5x");
assert.notEqual(classifyTitle("Gemini Ultra 20x 成品号 不满1个月").comparison.status,"eligible");
const db=openShopsDb(":memory:");
try {
  const list=[{name:"fixture",kind:"kami",host:"shop.invalid",product:"/item/10"}];
  const collect=async()=>({ok:true,offers:[{url:"https://shop.invalid/item/10",price:10,sourceTitle:"test"}]});
  const run=async(apply,rows=list)=>(await importVerified(db,rows,{apply,collect}))[0].status;
  assert.equal(await run(false),"verified");
  assert.equal(await run(true,[{...list[0],product:"/item/11"}]),"product_unconfirmed");
  assert.equal(await run(true),"inserted");
  assert.equal(await run(true),"existing");
  db.exec("UPDATE shops SET enabled=0");
  assert.equal(await run(true),"disabled");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM shops").get().n,1);
  await assert.rejects(run(true,[{...list[0],host:"127.0.0.1"}]));
}finally{closeShopsDb()}
console.log("PASS V5.5 coverage evidence, guarded classification, operator-only deduplicated shop import");

assert.equal(itemEvidence({lifecycle:"delisted",lifecycleReason:"explicit_listing_status"}),"explicit");
