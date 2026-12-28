import assert from "node:assert/strict";
import {createVpcReader} from "../collectors/network-16688.mjs";
import {probeFee} from "../collectors/fee-probe.mjs";
import {nativePrice,hour} from "../collectors/native-fees.mjs";
import {classifyCatalogTitle} from "../collectors/classify.mjs";
import {reclassifyOffer} from "../collectors/persist.mjs";
import {publicRows,pageSample} from "../collectors/reference-pages.mjs";
import {createHostPolicy,linkedClock,feeCooldown} from "../collectors/collection-scheduler.mjs";
import {refreshInterval} from "../collectors/shop-refresh.mjs";
import {getMeta,openMarket,meta} from "../collectors/catalog-db.mjs";
import {openShopsDb,closeShopsDb} from "../collectors/shops-db.mjs";
import {maintain} from "./maintenance-v60.mjs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {mkdtempSync,rmSync} from "node:fs";

const classify=t=>classifyCatalogTitle(t,{price:100});
const monthly=classify("👑自营👑GP•Pro200•质保24小时•月成品号•非临期号•Codex");
assert.equal(monthly.productSlug,"chatgpt-pro-20x-account");
assert.equal(monthly.comparison.status,"eligible");
for(const t of ["半月成品号","3月成品号","2个月成品号","1年成品号","剩余15天"])
  assert.notEqual(classify("GPT Pro 20x "+t).comparison.status,"eligible",t);
for(const t of ["Kiro 企业号 10000积分 JSON直发 质保首登","kiro power（质保首登）","kiro pro+ 企业号（质保首登）","kiro个人pro(质保首登)"])
  assert.equal(classify(t).productSlug,"kiro-other-account",t);
assert.notEqual(classify("Kiro Power 直充自己账号").productSlug,"kiro-other-account");
assert.equal(classify("GT-P Plus 半价月卡｜首月专享·自助兑换").productSlug,"chatgpt-plus-flex-recharge");
const parent="Claude成品号（普,Pro,Max,ultra) / ";
assert.equal(classify(parent+"ClaudePro成品（可下单） 随机邮箱").productSlug,"claude-pro-account");
const paused=reclassifyOffer({sourceTitle:parent+"ClaudeMax成品号(Gmail)[暂停下单]",price:1100,status:"in_stock",stockCount:4});
assert.equal(paused.status,"out_of_stock");
assert.equal(paused.pausedInventory.stockCount,4);
assert.equal(paused.comparison.status,"excluded");

const origin="https://www.16688.com.cn",seen=[];
const json=data=>Response.json({code:1,data});
const transport=createVpcReader(async()=>async(url,init)=>{
  const path=new URL(url).pathname;seen.push(path);
  assert.equal(init.redirect,"error");
  const req=JSON.parse(init.body);
  if(path==="/shopApi/payment/list")return json({list:[{id:1}]});
  if(path==="/shopApi/payment/quotePrice"){
    assert.equal(req.channel_id,1);assert.equal(req.quantity,1);
    const price=req.goods_no==="two"?20.32:20;
    return json({quantity:1,unit_price:price,goods_amount:price,goods_total_amount:price,
      promotion_discount:0,coupon_discount:0,fee_payer:1,fee:price===20?.56:.569,
      total_amount:price===20?20.56:20.89});
  }
  return json({});
});
for(const path of ["/shopApi/shop/detail","/shopApi/goods/list"])
  await transport(origin+path,{method:"POST",body:"{}"});
for(const path of ["/shopApi/payment/create","/shopApi/payment/list?extra=1","/shopApi/order/pay"])
  await assert.rejects(transport(origin+path,{method:"POST"}),/Unexpected/);
await assert.rejects(transport(origin+"/shopApi/payment/list",{method:"GET"}));
const source={collectorKind:"shop16688"},meta166={shopNo:"test",feePayer:1};
const make=(id,price)=>({id,productSlug:"chatgpt-plus",sourceId:"test",url:origin+"/goods/"+id,
  price,listedPrice:price,status:"in_stock",comparison:{status:"eligible"}});
const items=[make("one",20),make("two",20.32)],result={offers:items,meta:meta166};
const now=Date.now(),opts={transport,now};
const p=await probeFee(source,result,{},opts);
assert.equal(nativePrice(items[0],{},p,now).price,20.56);
assert.equal(await probeFee(source,result,p,opts),undefined);
const second=await probeFee(source,result,p,{transport,now:now+300000});
assert.equal(nativePrice(items[1],{},second,now+300000).price,20.89);
assert.equal(second.quotes.length,2);
assert.equal(seen.length,6);
const fail=await probeFee(source,result,{}, {transport:async()=>{throw Error("Unexpected 16688 endpoint")},now});
assert.equal(fail.error,"list:endpoint");
const recovered=await probeFee(source,result,fail,{transport,now:now+360000});
assert.equal(recovered.quotes[0].id,"two");
assert.equal(refreshInterval([items[0]],[nativePrice(items[0],{},p,now)]),1800000);
const pause=createHostPolicy(),clock=linkedClock();
const rate={ok:false,httpStatus:429};
assert.equal(pause("a",rate,"one",now),60000);
assert.equal(pause("a",rate,"two",now+60000),120000);
assert.equal(pause("b",{...rate,retryAfterMs:hour},"three",now),hour);
assert.equal(pause("c",{ok:false,httpStatus:403},"one",now),0);
clock.observe({restricted:true,httpStatus:403,ok:false},now);
assert.equal(clock.gap,1500);
assert.equal(feeCooldown("test",new Response(null,{status:429,headers:{"retry-after":"600"}}),now),600000);
const tr='<tr><td><span>有货</span></td><td><a href="https://example.org/shop/test"></a></td>'+
  '<td><span title="Plus &amp; Demo"></span></td><td><span>¥20.56</span></td><td></td><td></td>'+
  '<td><a href="https://example.org/item/one"></a></td></tr>';
assert.equal(publicRows(tr)[0].title,"Plus & Demo");
assert.equal(publicRows(tr.replace("有货","缺货")).length,0);
assert.equal(publicRows(tr.replace("example.org/item","different.org/item")).length,0);
const sample=await pageSample(0,async()=>new Response(tr,{headers:{"content-type":"text/html"}}));
assert.equal(sample.feed.products.length,3);
const dir=mkdtempSync(join(tmpdir(),"test-v61-"));
const db=openMarket(join(dir,"test.sqlite"),true);
const shops=openShopsDb(":memory:");
try{
  meta(db,"buyerFees",{version:60,stores:{}});
  meta(db,"header",{products:[],generatedAt:"test",revision:2});
  const status=await maintain(db,shops,{rateFile:join(dir,"missing.json"),
    read:async()=>{throw Object.assign(Error("offline"),{code:"UND_ERR_CONNECT_TIMEOUT"})},
    fallback:async()=>sample});
  assert.equal(status.feedAvailable,false);
  assert.equal(status.reconciliationSource,"partial-pages+local");
  assert.equal(status.pageSample.comparison.missing,1);
  assert.equal(getMeta(db,"header").revision,2);
}finally{db.close();closeShopsDb();rmSync(dir,{recursive:true,force:true})}
console.log("V61_PASS VPC storefront routes, direct totals, fee recovery, SKU boundaries, cooldowns and partial reconciliation");
