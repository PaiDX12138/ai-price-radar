import {scan} from "../collectors/catalog-scan.mjs";
import {writer,openMarket,meta,getMeta,sourceRows,path57,streamDigest,DAY} from "../collectors/catalog-db.mjs";
import {classificationVersion} from "../collectors/persist.mjs";
import {createHash} from "node:crypto";
import {openSync,closeSync,writeFileSync,fsyncSync,existsSync} from "node:fs";
import {resolve,join} from "node:path";
import {pathToFileURL} from "node:url";
import assert from "node:assert/strict";

export async function migrate(input,publicFile,destination){
  if(existsSync(destination))throw Error("Destination must be new");
  const db=openMarket(destination,true);
  const sink=writer(db);
  const original=createHash("sha256");
  try{
    db.exec("BEGIN IMMEDIATE");
    const {data,count}=await scan(input,(o,i)=>{
      const json=JSON.stringify(o);
      original.update(json+"\n");
      sink.write(o,undefined,json);
      if(i%2000===1999)db.exec("COMMIT; BEGIN IMMEDIATE");
    });
    const {sources,...header}=data;
    assert.equal(header.classificationVersion,classificationVersion(),"Classifier version mismatch");
    assert.equal(header.products.length,127);
    for(const s of sources)sink.source(s);
    meta(db,"header",header);
    db.exec("COMMIT");
    assert.deepEqual(getMeta(db,"header"),header);
    assert.deepEqual(sourceRows(db),sources);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM cards").get().n,count);
    assert.equal(db.prepare("SELECT count(*) n FROM cards c LEFT JOIN sources s USING(sid) WHERE s.sid IS NULL").get().n,0);
    const digest=streamDigest(db);
    assert.deepEqual(digest,{count,hash:original.digest("hex")});
    const check=createHash("sha256");
    const p=await scan(publicFile,o=>check.update(JSON.stringify(o)+"\n"));
    assert.equal(p.data.generatedAt,header.generatedAt,"Public and latest snapshots not from same publication");
    assert.deepEqual(p.data.products,header.products);
    assert.deepEqual(p.data.sources,sources);
    assert.deepEqual(streamDigest(db,Date.parse(header.generatedAt)),{count:p.count,hash:check.digest("hex")},"Public projection mismatch");
    assert.equal(db.pragma("integrity_check",{simple:true}),"ok");
    assert.equal(db.pragma("foreign_key_check").length,0);
    meta(db,"ready",true);
    db.pragma("wal_checkpoint(TRUNCATE)");
    console.log("MIGRATION_OK",JSON.stringify({rows:count,publicRows:p.count,shops:sources.length,sha256:digest.hash,
      peakMiB:Math.ceil(process.resourceUsage().maxRSS/1024)}));
  }finally{db.close()}
}
// For offline regression / rollback only. Never overwrite a live snapshot.
export function exportMarket(db,directory){
  db.transaction(()=>{
    const header=getMeta(db,"header"),sources=sourceRows(db);
    const cutoff=Date.parse(header.generatedAt)-DAY;
    for(const name of ["latest","public"]){
      const fd=openSync(join(directory,name+".json"),"wx",0o600);
      try{
        const visible=name==="public";
        const q=visible?"SELECT body FROM raw JOIN cards USING(rid) WHERE hidden=0 AND seen>=? ORDER BY rid":"SELECT body FROM raw ORDER BY rid";
        let n=0,buf='{"offers":[';
        for(const row of db.prepare(q).iterate(...(visible?[cutoff]:[]))){
          buf+=(n++?",":"")+row.body;
          if(buf.length>131072){writeFileSync(fd,buf);buf=""}
        }
        writeFileSync(fd,buf+"],"+JSON.stringify({...header,publicView:visible,sources}).slice(1)+"\n");
        fsyncSync(fd);
      }finally{closeSync(fd)}
    }
  })();
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [, ,mode,arg,path]=process.argv;
  if(mode==="migrate")await migrate(join(arg,"latest.json"),join(arg,"public.json"),path);
  else if(mode==="export"){
    const db=openMarket(path||path57());
    try{exportMarket(db,arg)}finally{db.close()}
  }else throw Error("Expected migrate INPUT_DIR NEW_DB or export NEW_DIR [DB]");
}
