import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {classifyCatalogTitle as classify,seedProducts} from "../collectors/classify.mjs";
import {classificationVersion} from "../collectors/persist.mjs";
import {openMarket,meta,writer,inventory,publisher} from "../collectors/catalog-db.mjs";
import {openShopsDb,insertShop,getShop,closeShopsDb} from "../collectors/shops-db.mjs";
import {setupGovernance,reconcileRegistry,trackShop} from "../collectors/governance65.mjs";
import {linkedSlots,linkedQueue,startAfter} from "../collectors/collection-scheduler.mjs";
import {probeFee} from "../collectors/fee-probe.mjs";
import {linkedQuote,nativePrice,hour} from "../collectors/native-fees.mjs";
import {openTrends,recordTrends} from "../collectors/catalog-trends.mjs";

const now=Date.now(),at=new Date(now).toISOString();
for(const [from,title] of [
  ["chatgpt-plus-recharge","新版g*ok三合一 g*ok Plus官方充值 8$ 质保30天订阅"],
  ["chatgpt-team","G Team K12 成品 JSON 反代"],
  ["chatgpt-team","Codex Free 普号 可开5xTeam"],
  ["chatgpt-team","ChatGPT Team 母号代充"],
  ["sms-google","临时收码邮箱 半小时"],
  ["cursor-pro-account","Cursor Pro 成品号 3-5天"],
  ["claude-pro-account","Claude Pro 7天成品号"]
])assert.notEqual(classify(title).productSlug,from,title);
assert.equal(classify("Cursor Pro 月卡成品号 质保7天").productSlug,"cursor-pro-account");
const title="Plus（upi渠道）CPA格式 已接马！ 没有质保！！！";
const sample={sourceId:"test",id:"test-one",price:14.96,listedPrice:14.96,
  url:"https://wzyp.cn/item/one",sourceTitle:title,status:"in_stock",stockCount:7,capturedAt:at,
  ...classify(title,{price:14.96})};
assert.equal(sample.comparison.restricted,"proxy");
assert.equal(sample.comparison.status,"eligible");
assert.equal(sample.comparison.monthlyExclusive,false);
for(const suffix of ["工具包","代充","仅发JSON","充值教程"," API额度"," 拼车","提取工具","10个起购"])
  assert.notEqual(classify(title+suffix).comparison.status,"eligible",suffix);
const quote={original_amount:14.96,fee_payer:1,fee:.45,total_amount:15.41,coupon_price:0};
for(const bad of [{fee_payer:0},{original_amount:13},{coupon_price:1},{fee_payer:null},{total_amount:15.4}])
  assert.equal(linkedQuote(14.96,{...quote,...bad}),null);
const source={id:"test",collectorKind:"shopApi",shopToken:"fixture"};
const result={resolvedBase:"https://wzyp.cn",shopInfo:{},offers:[sample]};
const requests=[];
const transport=async(url,init)=>{
  requests.push(url);
  const {quantity,coupon_code,goods_key}=JSON.parse(init.body);
  if(url.endsWith("/getUserChannel"))return Response.json({code:1,data:[{id:1,custom_status:1,status:1,rate:3}]});
  assert.ok(url.endsWith("/getGoodsPrice"));assert.equal(quantity,1);assert.equal(goods_key,"one");assert.equal(coupon_code,"");
  return Response.json({code:1,data:quote});
};
const fee=await probeFee(source,result,{},{now,transport});
const paid=nativePrice(sample,{},fee,now);
assert.equal(paid.price,15.41);assert.equal(paid.buyerFee.amount,.45);assert.equal(paid.buyerFee.bps,300);
assert.equal(nativePrice(paid,{},fee,now).price,15.41);
assert.equal(nativePrice({...sample,id:"test-two"},{},fee,now).feeStatus,"unknown");
assert.equal(nativePrice({...sample,price:15},{},fee,now).feeStatus,"unknown");
assert.equal(nativePrice(paid,{},fee,now+hour).feeStatus,"unknown");
assert.equal(await probeFee(source,result,fee,{now:now+1,transport}),undefined);
const switched=await probeFee(source,{...result,shopInfo:{feePayer:0}},fee,{now:now+1,transport});
assert.equal(requests.length,2);
assert.equal(nativePrice(paid,{test:300},switched,now).price,14.96);
const dir=mkdtempSync(join(tmpdir(),"radar66-")),m=openMarket(":memory:",true),hist=openTrends(":memory:");
try {
  const db=openShopsDb(join(dir,"shops.sqlite")),sink=writer(m);
  meta(m,"header",{products:seedProducts(),classificationVersion:classificationVersion()});
  meta(m,"buyerFees",{version:60,stores:{}});
  const publish=publisher(m);
  const publishOne=(o,feePolicy)=>publish([{sourceId:o.sourceId,sourceMeta:{name:"sample"},offers:[o],collectionComplete:true,feePolicy}],new Map(),{},[],at);
  publishOne({...sample,sourceId:"other",id:"other-two",sourceTitle:"反代专用 G Plus Codex 已绑定 日抛 老号",price:15.42,listedPrice:15.42,itemBuyerBps:0});
  publishOne(sample);
  const low=()=>hist.prepare("SELECT low FROM daily WHERE slug='chatgpt-plus' AND band='all'").pluck().get();
  recordTrends(m,hist,now);assert.equal(low(),1542);
  publishOne(sample,fee);recordTrends(m,hist,now+1);assert.equal(low(),1541);
  assert.equal(hist.prepare("SELECT mean FROM daily WHERE slug='chatgpt-plus' AND band='all'").pluck().get(),1542);
  assert.equal(hist.prepare("SELECT count(*) FROM daily WHERE slug='chatgpt-plus' AND band!='all'").pluck().get(),0);
  assert.equal(inventory(m,"test")[0].price,15.41);
  publishOne({...sample,status:"out_of_stock",stockCount:0},fee);
  recordTrends(m,hist,now+2);assert.equal(low(),1541,"daily low survives a later price rise");
  for(const id of ["former","current"]){
    insertShop(db,{id,name:"同名店",collectorKind:"shopApi",platform:"liandong",baseUrl:"https://wzyp.cn",
      shopUrl:"https://wzyp.cn/shop/"+id,shopToken:id,status:"active",enabled:true});
    sink.source({id,name:"同名店"});
    db.prepare("UPDATE shops SET last_collect_at=?,last_collect_ok=1 WHERE id=?").run(at,id);
    for(let i=0;i<(id==="former"?4:3);i++)sink.write({...sample,sourceId:id,id:id+"-abc"+i,url:"https://wzyp.cn/item/abc"+i});
  }
  setupGovernance(db);
  const live={id:"current",collectorKind:"shopApi"};
  trackShop(db,live,{ok:true,offers:inventory(m,"current"),collectionComplete:true},at);
  assert.equal(reconcileRegistry(db,m,now).merged,0);
  db.prepare("UPDATE shops SET last_collect_ok=0,last_error='店铺链接不存在',fail_count=2 WHERE id='former'").run();
  assert.equal(reconcileRegistry(db,m,now).rotations,1);
  assert.equal(inventory(m,"current").length,3);
  assert.equal(m.prepare("SELECT count(*) FROM alias_archive65").pluck().get(),4);
  assert.equal(reconcileRegistry(db,m,now).merged,0);
  for(let i=0;i<2;i++)trackShop(db,live,{ok:true,offers:[],collectionComplete:false},at);
  assert.equal(Date.parse(getShop(db,live.id).next_collect_at),now+1800000);
  assert.equal(inventory(m,"current").length,3);
}finally{
  hist.close();m.close();closeShopsDb();rmSync(dir,{recursive:true,force:true});
}
console.log("V66_PASS settlement, restricted CPA, daily minimum, alias retirement, empty retries");
if(process.argv.includes("--pressure")){
  const epoch=Date.UTC(2026,11,1);
  for(const size of [738,1500]){
    const jobs=[],hot=new Map(),visited=new Map(),intervals=[];
    const shops=Array.from({length:size},(_,id)=>{
      if(id<61)hot.set(id,id<4?180000:id<39?240000:300000);
      return {id,last_collect_ok:1,last_collect_at:new Date(epoch-7200000-id).toISOString(),due:0};
    });
    let requests=0,attempts=0,completed=0,t=0,clock=0;
    while(t<3600000){
      while(jobs.length<linkedSlots(1000,false)){
        const eligible=shops.filter(s=>s.due<=t);
        const s=linkedQueue(eligible,hot,attempts%8,epoch+t)[0];
        if(!s)break;
        s.due=Infinity;
        jobs.push({s,at:t,remaining:2+Number(attempts%5<2)});
        attempts++;
      }
      jobs.sort((a,b)=>a.at-b.at);
      const j=jobs.shift();
      if(!j){t+=500;continue}
      t=j.at;
      if(t>=3600000)break;
      if(j.remaining){
        const start=Math.max(t,clock);
        if(start>=3600000)break;
        clock=start+1000;requests++;
        j.at=start+(requests%40===0?3300:400);
        j.remaining--;
        jobs.push(j);
      }else{
        completed++;
        const s=j.s;
        if(s.id<39 && visited.has(s.id))intervals.push(t-visited.get(s.id));
        visited.set(s.id,t);
        s.last_collect_at=new Date(epoch+t).toISOString();
        s.due=t+(startAfter(hot.get(s.id))??1800000);
      }
    }
    const p95=intervals.sort((a,b)=>a-b)[Math.ceil(intervals.length*.95)-1];
    console.log("SIM_1H",{size,requests,completed,unique:visited.size,leaderSamples:intervals.length,p95Seconds:p95/1000,maxSeconds:intervals.at(-1)/1000});
    assert.ok(intervals.length>400 && p95<=300000 && visited.size>400);
  }
}
