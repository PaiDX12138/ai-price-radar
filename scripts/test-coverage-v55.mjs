import assert from "node:assert/strict";
import {shopEvidence,itemEvidence} from "../collectors/coverage.mjs";
import {runShopRead} from "../collectors/shop-refresh.mjs";
import {openShopsDb,closeShopsDb} from "../collectors/shops-db.mjs";
import {importVerified} from "./import-verified-shops.mjs";
import {classifyTitle} from "../collectors/classify.mjs";
const shop={enabled:1,last_collect_ok:0,status:"probe_failed"};
for(const [error,expected] of [
  ["ETIMEDOUT","timeout"],["EAI_AGAIN","dns_error"],["HTTP 502","upstream_5xx"],
  ["fetch failed","transport_error"],["HTTP 429","access_restricted"],["HTTP 404","failure_unresolved"],
  ["Incomplete goods list","invalid_response"],["店铺不存在","shop_reported_missing"]
])assert.equal(shopEvidence({...shop,last_error:error}),expected);
assert.equal(shopEvidence({...shop,status:"resting",last_error:"该商户已关闭交易"}),"shop_closed");
assert.equal(shopEvidence({...shop,status:"resting",last_error:"店铺已打烊"}),"shop_resting");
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
