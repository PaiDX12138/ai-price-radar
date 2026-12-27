import {join} from "node:path";
import {writer,getMeta,meta,withBuyerFee,sourceRows} from "../collectors/catalog-db.mjs";
import {pricePolicy,observations,storeRates} from "../collectors/fee-policy.mjs";
import {recoverDue,repairAdapters} from "../collectors/recovery-v57.mjs";
import {readFeed,nominations,reconcile} from "./reconcile-shops-v56.mjs";
import {reclassifyOffer} from "../collectors/persist.mjs";
import {collectByKind} from "../collectors/dispatch.mjs";
import {hostGates} from "../collectors/collection-scheduler.mjs";

export async function latest(read=readFeed){
  const index=await read("https://data.priceai.cc/latest.json");
  if(!index.snapshot_id||!/^https:\/\/data\.priceai\.cc\/v1\/snapshots\/[a-zA-Z0-9-]+\.json$/.test(index.snapshot_url))throw Error("Invalid feed index");
  const feed=await read(index.snapshot_url);
  if(index.snapshot_id!==feed.snapshot_id)throw Error("Snapshot mismatch");
  return {feed,evidence:observations(feed)};
}

// Update the affected SKUs only. Never advance observed timestamps.
export function reprice(db,stores,evidence,now=Date.now()){
  const prev=getMeta(db,"buyerFees")??{stores:{}};
  const policy=pricePolicy(stores,prev,evidence,now);
  const changed=(a={},b={})=>[...new Set([...Object.keys(a),...Object.keys(b)])].filter(k=>a[k]!==b[k]);
  const ids=changed(prev.stores,policy.stores);
  const keys=changed(prev.evidence?.refs,policy.evidence.refs);
  const sink=writer(db), read=db.prepare("SELECT body FROM raw WHERE rid=?");
  return db.transaction(()=>{
    let updated=0;
    const selected=db.prepare("SELECT rid FROM fee_keys WHERE k IN (SELECT value FROM json_each(?)) UNION SELECT rid FROM cards WHERE sid IN (SELECT value FROM json_each(?))").pluck().all(JSON.stringify(keys),JSON.stringify(ids));
    for(const rid of selected){
      const old=JSON.parse(read.get(rid).body), next=withBuyerFee(old,policy);
      if(next.price===old.price&&JSON.stringify(next.buyerFee)===JSON.stringify(old.buyerFee))continue;
      const o=reclassifyOffer(next);delete o.classified;delete o.goodsKey;
      sink.write(o,rid);updated++;
    }
    if(updated){
      const header=getMeta(db,"header");
      meta(db,"header",{...header,revision:(header.revision??0)+1});
    }
    meta(db,"buyerFees",policy);
    return {updated,evidenceAt:policy.evidence.at??null,applied:db.prepare("SELECT count(*) FROM fee_keys WHERE applied=1").pluck().get()};
  }).immediate();
}

export async function maintain(db,shops,{read=readFeed,rateFile=join(process.cwd(),"data/catalog/buyer-fees.json"),afterUpdate=()=>{}}={}){
  const prev=getMeta(db,"maintenance59")||{};
  const status={...prev,attemptAt:Date.now(),feedAvailable:false};
  let ref;
  try{
    ref=await latest(read);
    status.feedAvailable=true;
    status.lastSuccessAt=Date.now();status.error=null;
  }catch(e){
    status.error=String(e.cause?.code||e.code||e.name).slice(0,45);
  }
  const applied=reprice(db,storeRates(rateFile),ref?.evidence);
  if(applied.updated)afterUpdate();
  Object.assign(status,applied);
  meta(db,"maintenance59",status);
  if(!prev.lastReconcile || Date.now()-prev.lastReconcile>=3600000 || (ref && !prev.feedAvailable)){
    const candidates=nominations(sourceRows(db),ref?.feed);
    const start=(prev.cursor||0)%Math.max(1,candidates.length);
    const gates=hostGates(shops);
    const {stats,resume}=await reconcile(shops,[...candidates.slice(start),...candidates.slice(0,start)],{
      apply:true,limit:3,delay:2500,onPause:(host,ms)=>gates.pause(host,ms,"restricted")});
    status.cursor=start+resume;status.lastReconcile=Date.now();status.reconciliation=stats;
  }
  if(!prev.lastRecovery || Date.now()-prev.lastRecovery>=3600000){
    status.recovery={queued:recoverDue(shops),...await repairAdapters(shops,collectByKind)};
    status.lastRecovery=Date.now();
  }
  meta(db,"maintenance59",status);
  return status;
}
