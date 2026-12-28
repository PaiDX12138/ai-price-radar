import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {classifyCatalogTitle,seedProducts} from "../collectors/classify.mjs";
import {classificationVersion} from "../collectors/persist.mjs";
import {openMarket,writer,inventory,publisher,meta,getMeta,standard,hotMarket} from "../collectors/catalog-db.mjs";
import {openShopsDb,closeShopsDb} from "../collectors/shops-db.mjs";
import {refreshFees,compareFeed,latest,maintain} from "./maintenance-v60.mjs";
import {nativePrice,channelRate,directQuote,itemFee,hour} from "../collectors/native-fees.mjs";
import {probeFee} from "../collectors/fee-probe.mjs";
import {refreshInterval} from "../collectors/shop-refresh.mjs";
import {linkedSlots} from "../collectors/collection-scheduler.mjs";

const cases=[
  ["GitHub成品账号 可注册WorkBuddy国际版 163邮箱","github-account"],
  ["Cursor注册专用邮箱收信 CDK 1次","email-code"],
  ["gemini验证专用卡(1次验证)","gemini-service"],
  ["Kiro Pro 1400积分独享开发账号","kiro-other-account"],
  ["Kiro Pro 个人号 · 质保首登","kiro-other-account"],
  ["Kiro Power 个人号","kiro-other-account"],
  ["Kiro Pro+ 个人号 送1万积分号","kiro-other-account"],
  ["Kiro 5000积分！个人号","kiro-credits-5000"],
  ["【1年】Kiro 学生教育账号， 1000额度/月 质保首登（账密2fa/Json）","kiro-student"],
  ["Claude Max 过K成品号 质保订阅","claude-unspecified"],
  ["GPT Pro 10x 100刀 CDK","chatgpt-unspecified"],
  ["G家 Plus 独享号｜UPI | PIX运气体验版|（30分钟）","chatgpt-unspecified"],
  ["Grok Super直充卡密-旧版订阅（3个月，非新版3合1）","grok-super"],
  ["反代专用 G Plus Codex","chatgpt-plus"],
];
for(const [title,slug] of cases)assert.equal(classifyCatalogTitle(title,{price:20}).productSlug,slug,title);
assert.equal(linkedSlots(1500,false),2);
assert.equal(linkedSlots(1500,true),1);
const now=Date.now(),capturedAt=new Date(now-100000).toISOString();
const source={id:"demo",collectorKind:"shopApi",shopToken:"demo"};
const url="https://wzyp.cn/item/test",title=cases.at(-1)[0];
const offer={id:"first",sourceId:source.id,sourceTitle:title,url,price:20,listedPrice:20,
  status:"in_stock",stockCount:9,capturedAt,...classifyCatalogTitle(title,{price:20})};
const channel=rate=>({status:1,custom_status:1,rate});
const json=data=>Response.json({code:1,data});
assert.equal(channelRate([channel(2.5),channel("2.50")]),250);
assert.equal(channelRate([channel(0)]),0);
for(const rows of [[],[channel(null)],[channel("")],[channel(1),channel(2)],[channel(-1)],[channel(21)]])
  assert.equal(channelRate(rows),null);
assert.deepEqual(itemFee({rate:3,fee:3}),{});
assert.deepEqual(itemFee({buyer_fee_bps:0}),{itemBuyerBps:0});
const shelf={resolvedBase:"https://wzyp.cn",shopInfo:{feePayer:1},offers:[offer]};
let calls=0;
const transport=async (path,init)=>{
  assert.equal(path,"https://wzyp.cn/shopApi/Shop/getUserChannel");
  assert.equal(init.redirect,"error");calls++;return json([channel(3),channel(3)]);
};
const policy=await probeFee(source,shelf,{}, {now,transport});
assert.equal(policy.bps,300);
assert.equal(await probeFee(source,shelf,policy,{now:now+hour,transport}),undefined);
assert.equal(calls,1);
const value=nativePrice(offer,{},policy);
assert.equal(value.price,20.6);
assert.deepEqual(nativePrice(value,{},policy),value);
assert.equal(nativePrice(value,{},null).price,20);
assert.equal(nativePrice(value,{demo:0},policy).feeStatus,"free");
assert.equal(standard(nativePrice(value,{},null)),false);
assert.equal(refreshInterval([offer],[value]),1800000);
const quote={unit_price:20.59,goods_amount:20.59,goods_total_amount:20.59,quantity:1,
  fee_payer:1,total_amount:21.17,fee:0.5765,promotion_discount:0,coupon_discount:0};
assert.equal(directQuote(20.59,{...quote,total_amount:20.59}),null);
const goods={...offer,price:20.59,listedPrice:20.59,url:"https://www.16688.com.cn/goods/demo"};
const shop={collectorKind:"shop16688"};
const actual=await probeFee(shop,{meta:{feePayer:1,shopNo:"sample"},offers:[goods]}, {}, {
  now,transport:async(path,init)=>{
    if(path.endsWith("/list"))return json({list:[{id:1}]});
    assert.ok(path.endsWith("/quotePrice"));
    assert.deepEqual(JSON.parse(init.body),{goods_no:"demo",shop_no:"sample",channel_id:1,quantity:1,coupon_code:""});
    return json(quote);
  }});
const exact=nativePrice(goods,{},actual);
assert.equal(exact.price,21.17);assert.equal(exact.buyerFee.estimated,false);
for(const other of [{...goods,id:"second"},{...goods,price:21,listedPrice:21}]){
  const estimate=nativePrice(other,{},actual);
  assert.equal(estimate.feeStatus,"estimated");assert.equal(standard(estimate),false);
}
const dir=mkdtempSync(join(tmpdir(),"radar-v60-"));
const db=openMarket(join(dir,"test.sqlite"),true);
try{
  const sink=writer(db);
  sink.source({id:source.id,platform:"liandong"});
  for(const o of [offer,{...offer,id:"second",url:url+"2"}])sink.write(nativePrice(o,{},null));
  meta(db,"header",{generatedAt:capturedAt,products:seedProducts(),classificationVersion:classificationVersion()});
  meta(db,"buyerFees",{version:60,stores:{}});
  const publish=publisher(db);
  assert.equal(hotMarket(db).hot.size,0);
  publish([{sourceId:source.id,sourceMeta:{platform:"liandong"},offers:[offer],targeted:true,feePolicy:policy}],new Map(),{},[],capturedAt);
  assert.equal(hotMarket(db).hot.size,1);
  const rows=()=>inventory(db,source.id);
  assert.deepEqual(rows().map(o=>o.price),[20.6,20.6]);
  const feed={products:[{slug:"chatgpt-plus",lowest_offer:{title,url,currency:"CNY",price:29}}]};
  assert.equal(compareFeed(db,feed).different,1);
  const shops=openShopsDb(":memory:");
  try{
    const rateFile=join(dir,"missing.json");
    const read=async u=>u.endsWith("/latest.json") ?
      {snapshot_id:"demo",snapshot_url:"https://data.priceai.cc/v1/snapshots/demo.json"} :
      {...feed,snapshot_id:"demo",generated_at:new Date().toISOString()};
    const ok=await maintain(db,shops,{read,rateFile});
    assert.equal(ok.comparison.different,1);
    const error=await maintain(db,shops,{read:async()=>{throw Error("offline")},rateFile});
    assert.equal(error.feedAvailable,false);
    assert.equal(error.comparison,null);
    assert.equal(error.lastSuccessAt,ok.lastSuccessAt);
    assert.equal(error.failureStreak,1);
  }finally{closeShopsDb()}
  assert.deepEqual(rows().map(o=>o.price),[20.6,20.6]);
  assert.equal(refreshFees(db,{demo:0}).updated,2);
  assert.equal(refreshFees(db,{}).updated,2);
  assert.equal(refreshFees(db,{},now+25*hour).updated,2);
  assert.ok(rows().every(o=>o.feeStatus==="unknown"&&o.price===20&&o.capturedAt===capturedAt));
  assert.equal(getMeta(db,"header").generatedAt,capturedAt);
  assert.equal(db.pragma("quick_check",{simple:true}),"ok");
  await assert.rejects(latest(async()=>({snapshot_id:"demo",snapshot_url:"https://example.org/"})));
}finally{db.close();rmSync(dir,{recursive:true,force:true})}
console.log("V60_PASS",cases.length,"classification cases / fees / expiry / repricing / scheduler / reference isolation");
