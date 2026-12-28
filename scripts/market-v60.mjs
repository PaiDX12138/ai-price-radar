// V6 offline, bounded snapshot migration. Never reuse external price hints.
import {nativePrice} from "../collectors/native-fees.mjs";
import {storeRates} from "../collectors/fee-policy.mjs";
import Database from "better-sqlite3";
import {openMarket,writer,getMeta,meta,sourceRows,streamDigest,DAY} from "../collectors/catalog-db.mjs";
import {reclassifyOffer,classificationVersion} from "../collectors/persist.mjs";
import {seedProducts} from "../collectors/classify.mjs";
import {createHash} from "node:crypto";
import {readFileSync,writeFileSync,openSync,closeSync} from "node:fs";
import {pathToFileURL} from "node:url";
import assert from "node:assert/strict";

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
export function rebuild(input,output,projection,feesFile,warmFile){
  const stores=storeRates(feesFile);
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
    const fees={version:60,stores},policies=new Map();
    if(getMeta(old,"buyerFees")?.version===60){
      for(const {key,value} of old.prepare("SELECT key,value FROM meta WHERE key LIKE 'fee:%'").iterate()){
        const p=JSON.parse(value);
        if(p.until>Date.now()){policies.set(key.slice(4),p);meta(db,key,p)}
      }
    }
    if(warmFile){
      for(const [sid,p] of JSON.parse(readFileSync(warmFile,"utf8"))){
        if(!sources.some(s=>s.id===sid)||!(p.until>Date.now()))continue;
        policies.set(sid,p);meta(db,"fee:"+sid,p);
      }
    }
    audit.fees={};
    const products=seedProducts(),groups=new Set(products.map(p=>p.slug));
    for(const p of header.products)assert.ok(groups.has(p.slug),"Missing product group: "+p.slug);
    for(const slug of groups)audit.groups[slug]={total:0,eligible:0};
    db.exec("BEGIN IMMEDIATE");
    for(const s of sources)sink.source(s);
    for(const row of old.prepare("SELECT rid,body FROM raw ORDER BY rid").iterate()){
      const prev=JSON.parse(row.body);
      const o=reclassifyOffer(nativePrice(prev,stores,policies.get(prev.sourceId)));
      delete o.classified;delete o.goodsKey;
      assert.ok(groups.has(o.productSlug) && o.comparison?.slug===o.productSlug);
      assert.equal(o.comparison.status==="eligible",!o.comparison.reasons.length);
      for(const key of ["id","sourceId","sourceTitle","capturedAt","lastSeenAt","lifecycle"])assert.equal(o[key],prev[key]);
      for(const key of ["status","stockCount"]){
        if(o[key]!==prev[key]){
          assert.equal(o.pausedInventory?.[key],prev[key]);
          assert.equal(o.status,"out_of_stock");assert.equal(o.stockCount,0);
        }
      }
      if(o.price!==prev.price)assert.ok((o.buyerFee||prev.buyerFee) && o.listedPrice===(prev.listedPrice??prev.price));
      audit.total++;
      audit.fees[o.feeStatus]=(audit.fees[o.feeStatus]??0)+1;
      if(o.buyerFee)audit[o.buyerFee.estimated?"estimated":"verified"]++;
      if(o.comparison.restricted)audit.restricted++;
      const group=audit.groups[o.productSlug];group.total++;
      if(!["unknown","estimated"].includes(o.feeStatus)&&o.comparison.status==="eligible")group.eligible++;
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
  const [input,output,report,projection,feesFile,warmFile]=process.argv.slice(2);
  const {groups,transitions,...summary}=rebuild(input,output,projection,feesFile,warmFile);
  writeFileSync(report,JSON.stringify({...summary,groups,transitions},null,2),{flag:"wx",mode:0o600});
  console.log("V61_REBUILT",summary,"peakMiB",Math.ceil(process.resourceUsage().maxRSS/1024));
}
