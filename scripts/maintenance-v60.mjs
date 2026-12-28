import {pageSample} from "../collectors/reference-pages.mjs";
import {connectionFailure} from "../collectors/recovery-v57.mjs";
import {join} from "node:path";
import {writer,getMeta,meta,repriceShelf,sourceRows} from "../collectors/catalog-db.mjs";
import {digest,storeRates} from "../collectors/fee-policy.mjs";
import {recoverDue,repairAdapters} from "../collectors/recovery-v57.mjs";
import {readFeed,nominations,reconcile} from "./reconcile-shops-v56.mjs";
import {collectByKind} from "../collectors/dispatch.mjs";
import {hostGates} from "../collectors/collection-scheduler.mjs";

export async function latest(read=readFeed){
  const index=await read("https://data.priceai.cc/latest.json");
  if(!index.snapshot_id||!/^https:\/\/data\.priceai\.cc\/v1\/snapshots\/[a-zA-Z0-9-]+\.json$/.test(index.snapshot_url))throw Error("Invalid feed index");
  const feed=await read(index.snapshot_url);
  if(index.snapshot_id!==feed.snapshot_id)throw Error("Snapshot mismatch");
  const at=Date.parse(feed.generated_at);
  if(feed.stale || !Array.isArray(feed.products) || !feed.products.length ||
    !(at>Date.now()-3600000 && at<=Date.now()+60000))throw Error("Invalid or expired feed");
  return {feed};
}

// Diagnostics only. A changed price, a missing shelf and a classification
// mismatch are different problems. Never write a reference price to a card.
export function compareFeed(db,feed){
  const lookup=db.prepare("SELECT slug,price,seen,hidden,pending,stocked,failed,raw.body FROM fee_keys JOIN cards USING(rid) JOIN raw USING(rid) JOIN sources USING(sid) WHERE k=? LIMIT 2");
  const seen=new Set(),stats={total:0,missing:0,ambiguous:0,inactive:0,unknownFee:0,different:0,equal:0,categoryDiff:0};
  const groups=new Set(getMeta(db,"header").products.map(p=>p.slug));
  for(const product of feed.products){
    for(const row of [product.lowest_offer,...(Array.isArray(product.top_offers)?product.top_offers:[])]){
      if(!row?.url || !row.title || row.currency!=="CNY" || !(row.price>0))continue;
      const k=digest(row.url,row.title);
      if(seen.has(k))continue;
      seen.add(k);stats.total++;
      const matches=lookup.all(k);
      if(!matches.length){stats.missing++;continue}
      if(matches.length>1){stats.ambiguous++;continue}
      const m=matches[0];
      if(groups.has(product.slug)&&m.slug!==product.slug)stats.categoryDiff++;
      if(m.failed||m.hidden||m.pending||!m.stocked||m.seen>Date.now()||m.seen<Date.now()-3600000)stats.inactive++;
      else if(["unknown","estimated"].includes(JSON.parse(m.body).feeStatus))stats.unknownFee++;
      else if(Math.round(m.price*100)!==Math.round(row.price*100))stats.different++;
      else stats.equal++;
    }
  }
  if(!stats.total)throw Error("Empty reference quotes");
  return stats;
}

export function refreshFees(db,stores,now=Date.now()){
  const prev=getMeta(db,"buyerFees");
  if(prev?.version!==60)throw Error("Missing V60 migration");
  const ids=new Set([...Object.keys(prev.stores),...Object.keys(stores)].filter(k=>stores[k]!==prev.stores[k]));
  for(const {key,value} of db.prepare("SELECT key,value FROM meta WHERE key LIKE 'fee:%'").iterate()){
    const p=JSON.parse(value);
    if(p.until<=now || p.quotes?.some(q=>q.until<=now))ids.add(key.slice(4));
  }
  const sink=writer(db);
  return db.transaction(()=>{
    let updated=0;
    for(const sid of ids){
      const key="fee:"+sid,p=getMeta(db,key);
      updated+=repriceShelf(db,sink,sid,stores,p,now);
      if(p?.until<=now)db.prepare("DELETE FROM meta WHERE key=?").run(key);
      else if(p?.quotes)meta(db,key,{...p,quotes:p.quotes.filter(q=>q.until>now)});
    }
    if(updated){
      const header=getMeta(db,"header");
      meta(db,"header",{...header,revision:(header.revision??0)+1});
    }
    meta(db,"buyerFees",{version:60,stores});
    return {updated,applied:db.prepare("SELECT count(*) FROM fee_keys WHERE applied=1").pluck().get()};
  }).immediate();
}

export async function maintain(db,shops,{read=readFeed,fallback=read===readFeed?pageSample:null,rateFile=join(process.cwd(),"data/catalog/buyer-fees.json"),afterUpdate=()=>{}}={}){
  const prev=getMeta(db,"maintenance60")||{};
  const status={...prev,attemptAt:Date.now(),feedAvailable:false,snapshotAt:null};
  const applied=refreshFees(db,storeRates(rateFile));
  if(applied.updated)afterUpdate();
  let ref;
  status.comparison=null;
  status.pageSample=null;
  status.pageError=null;
  try{
    const snapshot=await latest(read);
    status.comparison=compareFeed(db,snapshot.feed);
    ref=snapshot;
    status.snapshotAt=ref.feed.generated_at;
    status.feedAvailable=true;
    status.lastSuccessAt=Date.now();status.error=null;status.failureStreak=0;
  }catch(e){
    status.error=String(e.cause?.code||e.code||e.name).slice(0,45);
    status.failureStreak=(prev.failureStreak??0)+1;
    if(fallback && connectionFailure(e)){
      try{
        const sample=await fallback(prev.pageCursor??0);
        status.pageSample={at:Date.now(),boards:sample.feed.products.map(p=>p.slug),
          comparison:compareFeed(db,sample.feed)};
        status.pageCursor=sample.next;
        ref=sample;
      }catch(error){status.pageError=String(error.cause?.code||error.name).slice(0,45)}
    }
  }
  Object.assign(status,applied);
  meta(db,"maintenance60",status);
  // If PriceAI is unavailable, continue fee refresh and local registry
  // recovery, but do not report it as a successful remote reconciliation.
  if(!prev.lastReconcile || ref || Date.now()-prev.lastReconcile>=3600000){
    const candidates=nominations(sourceRows(db),ref?.feed);
    const start=(status.pageSample?0:prev.cursor||0)%Math.max(1,candidates.length);
    const gates=hostGates(shops);
    const {stats,resume}=await reconcile(shops,[...candidates.slice(start),...candidates.slice(0,start)],{
      apply:true,limit:3,delay:2500,onPause:(host,ms)=>gates.pause(host,ms,"restricted")});
    if(!status.pageSample)status.cursor=start+resume;
    status.lastReconcile=Date.now();status.reconciliation=stats;
    status.reconciliationSource=ref?(status.feedAvailable?"snapshot+local":"partial-pages+local"):"local";
  }
  if(!prev.lastRecovery || Date.now()-prev.lastRecovery>=3600000){
    status.recovery={queued:recoverDue(shops),...await repairAdapters(shops,collectByKind)};
    status.lastRecovery=Date.now();
  }
  meta(db,"maintenance60",status);
  return status;
}
