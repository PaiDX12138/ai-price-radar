import assert from "node:assert/strict";
import {mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {classifyCatalogTitle,seedProducts} from "../collectors/classify.mjs";
import {classificationVersion} from "../collectors/persist.mjs";
import {openMarket,writer,inventory,publisher,meta,getMeta} from "../collectors/catalog-db.mjs";
import {openShopsDb,closeShopsDb} from "../collectors/shops-db.mjs";
import {linkedSlots,createHostPolicy,deadlineQueue,startAfter} from "../collectors/collection-scheduler.mjs";
import {observations} from "../collectors/fee-policy.mjs";
import {reprice,latest,maintain} from "./maintenance-v59.mjs";

const cases=[
  ["GitHub 成品账号 绑定 Gmail","github-account"],
  ["GitHub 成品账号 订单补款","other-product"],
  ["X 成品号 美区","x-twitter-account"],
  ["Gemini Pro 家庭组席位","gemini-family"],
  ["Kiro Pro 成品号 账号密码","kiro-other-account"],
  ["Gmail邮箱 可做反重力","gmail-account"],
  ["Gmail邮箱 20个起购","bulk-accounts"],
  ["OpenAI 单次短信接码 10次起拍","verification-pack"],
  ["Claude Pro 仅售教程","claude-service"],
  ["ChatGPT Plus 一键换绑邮箱服务","chatgpt-codex-service"],
  ["Grko Plus 账号","grok-unspecified"],
  ["反代专用 G Plus Codex","chatgpt-plus"],
];
for(const [title,slug] of cases){
  const o=classifyCatalogTitle(title,{price:20});
  assert.equal(o.productSlug,slug,title);
  assert.equal(o.comparison.slug,slug,title);
}
assert.equal(linkedSlots(1000,false),2);
assert.equal(linkedSlots(1000,true),1);
assert.equal(linkedSlots(3000,false),1);
const pause=createHostPolicy();
for(const id of ["a","b","a","a"])assert.equal(pause("host",{httpStatus:502},id),0);
assert.equal(pause("host",{httpStatus:502},"c"),60000);
assert.equal(pause("host",{httpStatus:403},"a"),0);
assert.equal(pause("host",{httpStatus:403},"b"),1800000);
assert.equal(pause("host",{httpStatus:429,retryAfterMs:3600000},"a"),3600000);

const dir=mkdtempSync(join(tmpdir(),"radar-v59-"));
const db=openMarket(join(dir,"test.sqlite"),true);
const shops=openShopsDb(":memory:");
try{
  const n=Date.now(), capturedAt=new Date(n-300000).toISOString();
  const rateFile=join(dir,"rates.json");
  const sid="sample",source={id:sid,platform:"shop16688"};
  const title=cases.at(-1)[0],url="https://www.16688.com.cn/goods/example";
  const offer={id:"one",sourceId:sid,sourceTitle:title,url,price:20,listedPrice:20,
    status:"in_stock",stockCount:2,capturedAt,...classifyCatalogTitle(title,{price:20})};
  const sink=writer(db);sink.source(source);sink.write(offer);
  meta(db,"header",{generatedAt:capturedAt,products:seedProducts(),classificationVersion:classificationVersion()});
  const publish=publisher(db);
  const quote={title,url,price:20.56,currency:"CNY"};
  const feed={snapshot_id:"one",generated_at:new Date(n).toISOString(),products:[{lowest_offer:quote}]};
  const read=async path=>path.endsWith("latest.json") ? {snapshot_id:"one",snapshot_url:"https://data.priceai.cc/v1/snapshots/one.json"} : feed;
  await assert.rejects(latest(async()=>({snapshot_id:"x",snapshot_url:"https://example.org/"})));
  assert.throws(()=>observations(feed,n+3600000));
  const row=()=>inventory(db,sid)[0];
  const status=await maintain(db,shops,{read,rateFile});
  assert.equal(status.feedAvailable,true);
  assert.equal(status.updated,1);
  assert.equal(row().price,20.56);
  assert.equal(row().buyerFee.estimated,true);
  assert.equal(row().capturedAt,capturedAt);
  assert.equal(getMeta(db,"header").generatedAt,capturedAt);
  const offline=async()=>{throw Error("offline")};
  assert.equal((await maintain(db,shops,{read:offline,rateFile})).updated,0);
  writeFileSync(rateFile,JSON.stringify({sample:300}));
  await maintain(db,shops,{read:offline,rateFile});
  assert.equal(row().price,20.6);
  assert.equal(row().buyerFee.estimated,false);
  publish([{sourceId:sid,sourceMeta:source,offers:[offer],targeted:true}],new Map(),{},[],capturedAt);
  assert.equal(row().price,20.6);
  assert.equal(reprice(db,{sample:0}).updated,1);
  assert.equal(row().price,20);
  assert.equal(reprice(db,{},observations(feed)).updated,1);
  const other=observations({...feed,products:[{lowest_offer:{...quote,title:"different"}}]});
  assert.equal(reprice(db,{},other).updated,0);
  assert.equal(reprice(db,{},undefined,n+48*3600000+1).updated,1);
  assert.equal(row().price,20);
  assert.equal(row().capturedAt,capturedAt);
  assert.equal(row().buyerFee,undefined);
  assert.equal(db.pragma("quick_check",{simple:true}),"ok");
}finally{
  closeShopsDb();
  db.close();
  rmSync(dir,{recursive:true,force:true});
}
console.log("V59_PASS",cases.length,"membership cases, slots, backoff, live store fees, offline continuity, expiry and timestamp integrity");

// Optional deterministic load test. No network. Model two independently
// leased shelves behind ONE serial request-start clock, with slow outliers.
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
        const s=deadlineQueue(eligible,hot,attempts%8,epoch+t)[0];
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
