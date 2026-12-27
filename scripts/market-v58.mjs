// Always build a new database. Never mutate the live catalog during reclassification.
import {pricePolicy,storeRates,observations} from "../collectors/fee-policy.mjs";
import Database from "better-sqlite3";
import {openMarket,writer,getMeta,meta,sourceRows,streamDigest,withBuyerFee,feeKey,DAY} from "../collectors/catalog-db.mjs";
import {reclassifyOffer,classificationVersion} from "../collectors/persist.mjs";
import {seedProducts} from "../collectors/classify.mjs";
import {createHash} from "node:crypto";
import {readFileSync,existsSync,writeFileSync,openSync,closeSync} from "node:fs";
import {pathToFileURL} from "node:url";
import assert from "node:assert/strict";

export function referencePrices(feed,now=Date.now()){
  const byItem=new Map();
  if(!feed || feed.stale || !(Math.abs(now-Date.parse(feed.generated_at))<3600000))return byItem;
  for(const product of feed.products){
    for(const row of [product.lowest_offer,...(product.top_offers??[])]){
      if(!row?.url || !row.title || row.currency!=="CNY" || !(row.price>0))continue;
      const key=JSON.stringify([row.url,row.title]);
      byItem.set(key,byItem.has(key)&&byItem.get(key)!==row.price?null:row.price);
    }
  }
  return byItem;
}
export function inferQuote(o,refs,policy){
  if(!refs.size || !o.url || !o.sourceTitle || o.price<1 || o.price!==o.listedPrice)return;
  const match=refs.get(JSON.stringify([o.url,o.sourceTitle]));
  if(!match || match<=o.price)return;
  if(!URL.canParse(o.url))return;
  const host=new URL(o.url).hostname;
  const rate=host==="www.16688.com.cn"?280:host==="wzyp.cn"?300:0;
  const c=Math.round(o.price*100);
  if(rate && (c+Math.round(c*rate/10000))/100===match)policy.quotes[feeKey(o)]=rate;
}
function publicProjection(db,file){
  const fd=openSync(file,"wx",0o600);
  const header=getMeta(db,"header");
  let buf='{"offers":[',n=0;
  try{
    for(const {body} of db.prepare("SELECT body FROM raw JOIN cards USING(rid) WHERE hidden=0 AND seen>=? ORDER BY rid").iterate(Date.parse(header.generatedAt)-DAY)){
      buf+=(n++?",":"")+body;
      if(buf.length>131072){writeFileSync(fd,buf);buf=""}
    }
    writeFileSync(fd,buf+'],'+JSON.stringify({...header,sources:sourceRows(db)}).slice(1));
  }finally{closeSync(fd)}
  return n;
}
export function rebuild(input,output,projection,feesFile,feed){
  const stores=storeRates(feesFile);
  const snapshot=feed ? observations(feed) : JSON.parse(readFileSync(new URL("../config/fee-observations.json",import.meta.url)));
  const old=new Database(input,{readonly:true,fileMustExist:true});
  old.pragma("cache_size=-4096");
  const db=openMarket(output,true),sink=writer(db);
  const audit={total:0,changed:0,restricted:0,verified:0,estimated:0,transitions:{},groups:{}};
  const hash=createHash("sha256");
  try{
    old.exec("BEGIN");
    assert.equal(old.pragma("quick_check",{simple:true}),"ok");
    assert.equal(old.pragma("user_version",{simple:true}),57);
    assert.ok(getMeta(old,"ready"));
    const header=getMeta(old,"header"),sources=sourceRows(old);
    const fees=pricePolicy(stores,getMeta(old,"buyerFees"),snapshot);
    audit.evidenceAt=fees.evidence.at??null;
    const products=seedProducts(),groups=new Set(products.map(p=>p.slug));
    for(const p of header.products)assert.ok(groups.has(p.slug),"Missing product group: "+p.slug);
    for(const slug of groups)audit.groups[slug]={total:0,eligible:0};
    db.exec("BEGIN IMMEDIATE");
    for(const s of sources)sink.source(s);
    for(const row of old.prepare("SELECT rid,body FROM raw ORDER BY rid").iterate()){
      const prev=JSON.parse(row.body);
      const o=reclassifyOffer(withBuyerFee(prev,fees));
      delete o.classified;delete o.goodsKey;
      assert.ok(groups.has(o.productSlug) && o.comparison?.slug===o.productSlug);
      assert.equal(o.comparison.status==="eligible",!o.comparison.reasons.length);
      for(const key of ["id","sourceId","sourceTitle","stockCount","capturedAt","lastSeenAt","lifecycle","status"])assert.equal(o[key],prev[key]);
      if(o.price!==prev.price)assert.ok((o.buyerFee||prev.buyerFee) && o.listedPrice===(prev.listedPrice??prev.price));
      audit.total++;
      if(o.buyerFee)audit[o.buyerFee.estimated?"estimated":"verified"]++;
      if(o.comparison.restricted)audit.restricted++;
      const group=audit.groups[o.productSlug];group.total++;
      if(o.comparison.status==="eligible")group.eligible++;
      if(prev.productSlug!==o.productSlug){
        audit.changed++;
        const key=prev.productSlug+" -> "+o.productSlug;
        audit.transitions[key]=(audit.transitions[key]||0)+1;
      }
      const body=JSON.stringify(o);
      hash.update(body+"\n");sink.write(o,undefined,body);
      if(audit.total%2000===0)db.exec("COMMIT; BEGIN IMMEDIATE");
    }
    assert.equal(audit.total,old.prepare("SELECT count(*) FROM cards").pluck().get());
    assert.ok(audit.total);
    meta(db,"header",{...header,products,classificationVersion:classificationVersion(),revision:(header.revision??0)+1});
    meta(db,"buyerFees",fees);
    db.exec("COMMIT");
    assert.deepEqual(sourceRows(db),sources);
    assert.deepEqual(streamDigest(db),{count:audit.total,hash:hash.digest("hex")});
    assert.equal(db.prepare("SELECT count(*) FROM cards").pluck().get(),audit.total);
    assert.equal(db.prepare("SELECT count(*) FROM cards LEFT JOIN sources USING(sid) WHERE sources.sid IS NULL").pluck().get(),0);
    assert.equal(db.pragma("integrity_check",{simple:true}),"ok");
    assert.equal(db.pragma("foreign_key_check").length,0);
    audit.visible=publicProjection(db,projection);
    meta(db,"ready",true);
    db.pragma("wal_checkpoint(TRUNCATE)");
    return audit;
  }finally{db.close();old.close()}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [input,output,report,projection,feesFile,refFile]=process.argv.slice(2);
  let feed;
  if(refFile==="--reference"){
    try{
      const {readFeed}=await import("./reconcile-shops-v56.mjs");
      const ref=await readFeed("https://data.priceai.cc/latest.json");
      if(!/^https:\/\/data\.priceai\.cc\/v1\/snapshots\/[a-zA-Z0-9-]+\.json$/.test(ref.snapshot_url))throw Error();
      const snapshot=await readFeed(ref.snapshot_url);
      if(!ref.snapshot_id || ref.snapshot_id!==snapshot.snapshot_id || !Array.isArray(snapshot.products) ||
        !referencePrices(snapshot).size)throw Error();
      observations(snapshot);
      feed=snapshot;
      console.log("REFERENCE_OK",snapshot.generated_at);
    }catch{console.warn("REFERENCE_UNAVAILABLE: using unexpired evidence, verified rates or raw prices")}
  }else if(refFile)feed=JSON.parse(readFileSync(refFile,"utf8"));
  const {groups,transitions,...summary}=rebuild(input,output,projection,feesFile,feed);
  writeFileSync(report,JSON.stringify({...summary,groups,transitions},null,2),{flag:"wx",mode:0o600});
  console.log("V59_REBUILT",summary,"peakMiB",Math.ceil(process.resourceUsage().maxRSS/1024));
}
