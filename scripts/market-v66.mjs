// Offline only: never edit either input file. Switch both outputs together.
import Database from "better-sqlite3";
import {existsSync,writeFileSync} from "node:fs";
import assert from "node:assert/strict";
import {getMeta,meta,openMarket,writer,publisher} from "../collectors/catalog-db.mjs";
import {seedProducts} from "../collectors/classify.mjs";
import {classificationVersion,reclassifyOffer} from "../collectors/persist.mjs";
import {openShopsDb} from "../collectors/shops-db.mjs";
import {sync16688} from "../collectors/registry16688.mjs";
import {reconcileRegistry} from "../collectors/governance65.mjs";
import {probeShopUrl,upsertShopFromProbe} from "../collectors/probe-shop-url.mjs";
import {loadEnvLocal} from "./load-env-local.mjs";

import {nativePrice} from "../collectors/native-fees.mjs";
loadEnvLocal();
const [input,out,report,registry,dest]=process.argv.slice(2);
assert(input&&out&&report&&!!registry===!!dest,"market-v66 INPUT OUTPUT REPORT [REGISTRY NEW_REGISTRY]");
const start=performance.now();
async function copy(path,file){
  assert(!["","-wal","-shm","-journal"].some(s=>existsSync(file+s)),"Output already exists");
  const src=new Database(path,{fileMustExist:true,readonly:true});
  try{await src.backup(file)}finally{src.close()}
}
function close(db){
  assert.equal(db.pragma("quick_check",{simple:true}),"ok");
  assert(!db.prepare("PRAGMA foreign_key_check").get());
  assert.equal(db.pragma("wal_checkpoint(TRUNCATE)")[0].busy,0);
  db.close();
}
await copy(input,out);
const db=openMarket(out),sink=writer(db),header=getMeta(db,"header");
assert(!header.isDemo&&header.mode!=="demo"&&getMeta(db,"buyerFees")?.version===60);
const products=seedProducts(),slugs=new Set(products.map(p=>p.slug));
const now=Date.now(),stores=getMeta(db,"buyerFees").stores,policies=new Map();
function price(prev){
  const sid=prev.sourceId;
  if(!policies.has(sid)){
    if(policies.size>=32)policies.delete(policies.keys().next().value);
    policies.set(sid,getMeta(db,"fee:"+sid));
  }
  const policy=policies.get(sid);
  if(!policy && !Object.hasOwn(stores,sid) && prev.itemBuyerBps==null)return prev;
  const next=nativePrice(prev,stores,policy,now);
  if(next.price!==prev.price)stats.repriced++;
  if(next.price===prev.price && next.feeStatus===prev.feeStatus && next.feePayer===prev.feePayer &&
    JSON.stringify(next.buyerFee)===JSON.stringify(prev.buyerFee))return prev;
  return next;
}
const stats={repriced:0,scanned:0,updated:0,moved:0,transitions:{},byCategory:{},probes:[]};
const page=db.prepare("SELECT rid,body FROM raw WHERE rid>? ORDER BY rid LIMIT 256");
meta(db,"ready",false);
let last=0;
const batch=db.transaction(rows=>{
  for(const {rid,body} of rows){
    last=rid;
    const prev=JSON.parse(body);
    const priced=price(prev);
    const {productSlug,warranty,comparison}=reclassifyOffer(priced);
    assert(slugs.has(productSlug)&&comparison?.slug===productSlug,"Invalid classification at "+rid);
    stats.scanned++;
    if(productSlug!==prev.productSlug){
      stats.moved++;
      const k=prev.productSlug+" -> "+productSlug;
      stats.transitions[k]=(stats.transitions[k]||0)+1;
    }
    if(priced!==prev||productSlug!==prev.productSlug||prev.warranty!==warranty||JSON.stringify(prev.comparison)!==JSON.stringify(comparison)){
      sink.write({...priced,productSlug,warranty,comparison},rid);
      stats.updated++;
    }
  }
});
while(true){
  const rows=page.all(last);
  if(!rows.length)break;
  batch.immediate(rows);
}
const count=()=>db.prepare("SELECT count(*) FROM cards JOIN raw USING(rid) JOIN fee_keys USING(rid)").pluck().get();
assert(stats.scanned>0&&stats.scanned===count());
meta(db,"header",{...header,classificationVersion:classificationVersion(),products,revision:(header.revision??0)+1});
if(registry){
  await copy(registry,dest);
  const shops=openShopsDb(dest);
  stats.seeds=sync16688(shops);
  for(const url of (process.env.V66_PUBLIC_SHOPS||"").trim().split(/\s+/).filter(Boolean).slice(0,10)){
    assert(/^https:\/\/(?:www\.16688\.com\.cn|wzyp\.cn)\/shop\/[a-zA-Z0-9_-]+$/.test(url));
    let result;
    try{result=await probeShopUrl(url,{timeoutMs:10000})}catch{}
    stats.probes.push(result?.ok?upsertShopFromProbe(result,{db:shops,submittedBy:"self",inputUrl:url}).action:"unverified");
  }
  stats.registry=reconcileRegistry(shops,db);
  // Give previously unpriceable candidates one staggered opportunity.
  // Only production workers fetch quotes, behind the normal host pacing.
  const due=shops.prepare(`UPDATE shops SET next_collect_at=? WHERE id=? AND platform='liandong'
    AND enabled=1 AND status='active' AND fail_count=0 AND lease_owner IS NULL
    AND coalesce(cooldown_until,'')<=? AND next_collect_at>?`);
  stats.checkoutsQueued=0;
  const threshold=Date.now();
  const shortlist=db.prepare(`SELECT c.sid,min(c.price) AS price FROM cards c JOIN raw r USING(rid)
    WHERE c.slug='chatgpt-plus' AND c.hidden=0 AND c.pending=0 AND c.stocked=1
    AND c.standard=0 AND c.price>0 AND c.seen BETWEEN ? AND ?
    AND json_extract(r.body,'$.feeStatus')='unknown'
    AND json_extract(r.body,'$.comparison.status')='eligible'
    GROUP BY c.sid ORDER BY price LIMIT 24`).all(threshold-86400000,threshold);
  for(const {sid} of shortlist){
    const next=new Date(threshold+stats.checkoutsQueued*10000).toISOString();
    stats.checkoutsQueued+=due.run(next,sid,new Date(threshold).toISOString(),next).changes;
  }
  close(shops);
}
stats.retained=count();
stats.collisions=stats.scanned-stats.retained;
assert(stats.collisions>=0);
for(const {slug,n,eligible} of db.prepare("SELECT slug,count(*) n,sum(standard) eligible FROM cards GROUP BY slug").iterate())
  stats.byCategory[slug]={n,eligible};
meta(db,"ready",true);
publisher(db);
close(db);
stats.ms=Math.round(performance.now()-start);
stats.peakMiB=Math.ceil(process.resourceUsage().maxRSS/1024);
writeFileSync(report,JSON.stringify(stats,null,2),{flag:"wx",mode:0o600});
const {transitions,byCategory,...summary}=stats;
console.log("RECLASSIFIED66",summary);
