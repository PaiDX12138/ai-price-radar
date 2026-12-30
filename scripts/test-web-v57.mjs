// Run after a webpack production build. Only use a checkpointed TEST DB.
// A private cwd keeps the test server away from production settings/data.
import fs from "node:fs";
import {spawn} from "node:child_process";
import {createRequire} from "node:module";
import assert from "node:assert/strict";
import {resolve,join,basename} from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {once} from "node:events";
import {openMarket,getMeta,inventory,publisher} from "../collectors/catalog-db.mjs";
const require=createRequire(import.meta.url);
const original=resolve(process.argv[2]);
assert.ok(!fs.existsSync(original+"-wal")||!fs.statSync(original+"-wal").size);
fs.mkdirSync("work",{recursive:true});
const dir=fs.mkdtempSync(resolve("work/v57-web-"));
fs.cpSync(".next",join(dir,".next"),{recursive:true,filter:p=>!["cache","dev","trace"].includes(basename(p))});
for(const file of ["next.config.ts","package.json","tsconfig.json"])fs.copyFileSync(file,join(dir,file));
if(process.argv.includes("--public-api")){
  const root=new URL("../",import.meta.url);
  for(const kind of ["email-platforms","sms-platforms","transit"]){
    fs.cpSync(new URL("config/"+kind+"/",root),join(dir,"config",kind),{recursive:true});
  }
  for(const kind of ["email-platforms","sms-platforms","transit","official-prices"]){
    const path=join(dir,"data",kind);
    fs.mkdirSync(path,{recursive:true});
    fs.copyFileSync(new URL("data/"+kind+"/latest.json",root),join(path,"latest.json"));
  }
}
const data=join(dir,"data/catalog");
fs.mkdirSync(data,{recursive:true});
const file=join(data,"market-v57.sqlite");
fs.copyFileSync(original,file);
fs.writeFileSync(join(data,".use-v57"),"57");
const db=openMarket(file);
const header=getMeta(db,"header");
const seen=Date.parse(header.generatedAt);
fs.writeFileSync(join(dir,"clock.cjs"),"const start=Date.now;const diff="+seen+"-start();Date.now=()=>start()+diff;setInterval(()=>console.log('RSS',Math.ceil(process.memoryUsage().rss/1048576)),500).unref();");
const port=process.env.TEST_PORT||"38671",base="http://127.0.0.1:"+port;
const child=spawn(process.execPath,["--max-old-space-size=256","--max-semi-space-size=4","-r","./clock.cjs",require.resolve("next/dist/bin/next"),"start","--hostname","127.0.0.1","--port",port],
  {cwd:dir,env:{...process.env,NEXT_TELEMETRY_DISABLED:"1",NODE_ENV:"production"},stdio:["ignore","pipe","inherit"]});
let peak=0;
child.stdout.on("data",chunk=>{for(const line of String(chunk).split("\n")){
  if(line.startsWith("RSS "))peak=Math.max(peak,Number(line.split(" ")[1]));
  else if(line.trim())console.log(line);
}});
const headers={"X-Radar-Client-IP":"127.0.0.1","Content-Type":"application/json"};
async function req(path,payload){
  const r=await fetch(base+path,{headers,signal:AbortSignal.timeout(20000),...(payload?{method:"POST",body:JSON.stringify(payload)}:{})});
  assert.equal(r.status,200,path);
  return path.startsWith("/api")?r.json():r.text();
}
try{
  for(let i=0;i<80;i++){
    if(child.exitCode!==null)throw Error("Next exited");
    if(await fetch(base+"/icon.png").then(()=>true,()=>false))break;
    await delay(300);
  }
  const meta=await req("/api/catalog");
  assert.equal(meta.storage,"sqlite");assert.equal(meta.productCount,131);
  const publish=publisher(db);
  const seller=db.prepare("SELECT sid FROM cards WHERE slug='chatgpt-plus' GROUP BY sid ORDER BY count(*) LIMIT 1").pluck().get();
  const sourceMeta=JSON.parse(db.prepare("SELECT body FROM sources WHERE sid=?").pluck().get(seller));
  const shelf=inventory(db,seller);
  const query={slug:"chatgpt-plus",page:1,order:null,exclude:[],warrantyOnly:false,kycOnly:false,
    hideSelfBuilt:false,minPrice:"",maxPrice:"",type:"__all__",shopPlatform:"__all__",q:""};
  const initial=await req("/api/catalog/window",query);
  assert.ok(initial.total>24 && initial.items.length===24 && initial.leaders.length<=4);
  const filtered=await req("/api/catalog/window",{...query,warrantyOnly:true});
  assert.ok(filtered.items.every(o=>o.warranty));
  const api=await req("/api/v1/products/chatgpt-plus/offers?limit=5");
  assert.equal(api.pagination.total,initial.total);
  assert.equal(api.data.length,5);
  const search=await req("/api/v1/offers/search?q=plus&limit=3");
  assert.equal(search.data.length,3);
  for(let i=0;i<8;i++){
    await delay(1100); // Keep fixture traffic below the same burst budget as normal clients.
    const at=new Date(seen+i*1000+1).toISOString();
    publish([{sourceId:seller,sourceMeta,offers:[{...shelf[0],capturedAt:at}],targeted:true}],new Map(),{},[],at);
    const [board,page,w]=await Promise.all([req("/channels"),req("/products/chatgpt-plus"),req("/api/catalog/window",{...query,page:2})]);
    assert.ok(page.includes("价格对比") && !page.includes(">普通成品<") && !page.includes(">月度独享<"));
    assert.ok(board.includes("ChatGPT")&&page.includes("ChatGPT")&&!page.includes("NEXT_HTTP_ERROR_FALLBACK;404"));
    assert.ok(page.length<1500000,"Full offer array leaked into RSC");
    assert.ok(w.items.length===24 && w.items[0].id!==initial.items[0].id);
    assert.equal((await req("/api/catalog")).generatedAt,at);
  }
  // Add only artificial offers to the disposable copy. Filter by shop to
  // prove that ordinary, monthly and long warranty survive a restricted low.
  const shop="fixture-v58";
  const titles=["反代专用 G Plus Codex","ChatGPT Plus 成品号","G Plus 一个月独享成品号","G PLUS独享成品号.质保15天"];
  const stamp=new Date(seen+100).toISOString();
  const offers=titles.map((sourceTitle,i)=>({sourceId:shop,id:"test-"+i,url:"https://example.org/"+i,
    sourceTitle,itemBuyerBps:0,price:40+5*i,listedPrice:40+5*i,status:"in_stock",stockCount:9,capturedAt:stamp}));
  publish([{sourceId:shop,sourceMeta:{id:shop,name:shop,platform:"shop16688"},offers,collectionComplete:true}],new Map(),{},[],stamp);
  const scoped=await req("/api/catalog/window",{...query,q:shop});
  assert.equal(scoped.live,4);
  assert.deepEqual(scoped.leaders.map(o=>o.price).sort(),[40,45,50,55]);
  assert.equal(scoped.items[0].comparison.restricted,"proxy");
  assert.equal(scoped.items[2].comparison.monthlyExclusive,true);
  assert.equal(scoped.items[3].warranty,true);
  // Confirm that restricted accounts survive scoped filtering but cannot
  // compete as ordinary/monthly. Tests write only to this disposable DB.
  const sid="fixture-v66",id=sid+"-one", listed=14.96;
  publish([{sourceId:sid,sourceMeta:{id:sid,name:"翻车测试店",platform:"liandong"},
    collectionComplete:true,offers:[{sourceId:sid,id,url:"https://example.org/item/one",
      sourceTitle:"Plus（upi渠道）CPA格式 已接马！ 没有质保！！！",price:listed,listedPrice:listed,
      status:"in_stock",stockCount:7,capturedAt:stamp}],
    feePolicy:{until:Date.now()+3600000,quotes:[{id,base:listed,bps:300,total:15.41,payer:1,until:Date.now()+3600000}]}
  }],new Map(),{},[],stamp);
  const feeWindow=await req("/api/catalog/window",{...query,q:"翻车测试店"});
  assert.equal(feeWindow.live,1);
  assert.deepEqual(feeWindow.leaders.map(x=>x.price),[15.41]);
  assert.equal(feeWindow.items[0].comparison.restricted,"proxy");
  assert.equal(feeWindow.items[0].buyerFee.amount,0.45);
  if(process.argv.includes("--public-api")){
    await delay(12000); // Separate the catalog burst from the API suite.
    process.env.TEST_API_ORIGIN=base;
    await import("./test-public-api.mjs");
  }
  console.log("WEB_PASS",{rows:meta.offerCount,plus:initial.total,peakSampledMiB:peak});
}finally{
  db.close();
  if(child.exitCode===null&&child.signalCode===null){const closed=once(child,"close");child.kill();await closed}
  if(basename(dir).startsWith("v57-web-"))fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
}
