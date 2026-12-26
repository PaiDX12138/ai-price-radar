import assert from "node:assert/strict";
import fs from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import Database from "better-sqlite3";
import {inventory,publisher,openMarket,getMeta,streamDigest,sourceRows,hotMarket} from "../collectors/catalog-db.mjs";
import {openShopsDb,closeShopsDb,insertShop} from "../collectors/shops-db.mjs";
import {feedRequest,shopTransport,recoverDue,repairAdapters} from "../collectors/recovery-v57.mjs";
import {makeLookup} from "../collectors/network-16688.mjs";
import {exportMarket} from "./market-v57.mjs";
import {scan} from "../collectors/catalog-scan.mjs";
import {createHash} from "node:crypto";

const tmp=fs.mkdtempSync(join(tmpdir(),"market-stress-"));
const input=resolve(process.argv[2]),file=join(tmp,"stress.sqlite");
assert.ok(!fs.existsSync(input+"-wal")||!fs.statSync(input+"-wal").size);
fs.copyFileSync(input,file);
const db=openMarket(file);
const reader=new Database(file,{readonly:true});
const shops=openShopsDb(":memory:");
try{
  const fake=async()=>{throw Object.assign(Error("network"),{cause:{code:"ETIMEDOUT"}})};
  let calls=0;
  const alternate=async host=>Object.assign(async()=>{calls++;return host},{close:async()=>{}});
  assert.equal(await feedRequest("https://data.priceai.cc/latest.json",fake,true,alternate),"data.priceai.cc");
  await assert.rejects(feedRequest("https://invalid.invalid/latest.json",fake,true,alternate));
  await assert.rejects(feedRequest("https://data.priceai.cc/latest.json",fake,false,alternate));
  const denied=async()=>({status:403});
  assert.equal((await feedRequest("https://data.priceai.cc/latest.json",denied,true,alternate)).status,403);
  const source={host:"acg.nbcode.xyz",baseUrl:"https://acg.nbcode.xyz"};
  const retry=shopTransport(source,fake,true,alternate);
  await assert.rejects(retry(source.baseUrl,{}));
  assert.equal(await retry(source.baseUrl,{}),source.host);
  assert.equal(calls,2);
  const lookup=makeLookup(async()=>[{address:"192.168.0.1",ttl:50}],Date.now,source.host);
  await new Promise(ok=>lookup(source.host,{},e=>{assert.equal(e.code,"INVALID_DNS_RECORD");ok()}));
  for(const id of ["ready","restricted","disabled","cooling"]){
    insertShop(shops,{id,baseUrl:"https://"+id+".invalid",platform:"kami",collectorKind:"kami"});
    shops.prepare(`UPDATE shops SET status='probe_failed',enabled=?,last_error=?,last_collect_at=?,
      next_collect_at=?,cooldown_until=? WHERE id=?`).run(+(id!=="disabled"),id==="restricted"?"HTTP 429":"fetch failed",
      new Date(Date.now()-86400000).toISOString(),new Date(Date.now()+3600000).toISOString(),
      id==="cooling"?new Date(Date.now()+3600000).toISOString():null,id);
  }
  assert.equal(recoverDue(shops),1);
  assert.equal(recoverDue(shops),0);
  shops.prepare("UPDATE shops SET base_url=?,collector_kind='genericHtml',fail_count=3 WHERE id='ready'").run(source.baseUrl);
  const probe=async o=>({ok:true,offers:[{sourceTitle:"example",price:3,url:o.baseUrl+"/test"}]});
  assert.equal((await repairAdapters(shops,probe)).adaptersRepaired,1);
  assert.equal((await repairAdapters(shops,probe)).adaptersChecked,0);
  const head=getMeta(db,"header"),now=Date.parse(head.generatedAt);
  const original=streamDigest(db),initial=hotMarket(db,now);
  const publish=publisher(db);
  const sid=db.prepare("SELECT sid FROM cards GROUP BY sid ORDER BY count(*) DESC LIMIT 1").pluck().get();
  const meta=sourceRows(db).find(s=>s.id===sid);
  const before=inventory(db,sid),o=before[0],sibling=before[1];
  assert.ok(sibling);
  const base={sourceId:sid,sourceMeta:meta,targeted:true};
  const at=ms=>new Date(now+ms).toISOString();
  const update=(row,i=1)=>publish([{...base,offers:[row]}],new Map(),{},[],at(i));
  const changed={...o,sourceTitle:"ChatGPT Plus 订单补款",capturedAt:at(1000),lastSeenAt:at(1000)};
  const getRow=(id)=>JSON.parse(reader.prepare("SELECT body FROM raw JOIN cards USING(rid) WHERE sid=? AND oid=?").pluck().get(sid,id));
  reader.transaction(()=>{
    assert.deepEqual(getRow(o.id),o);
    assert.equal(update(changed).classified,1);
    assert.deepEqual(getRow(o.id),o);
  })();
  assert.equal(getRow(o.id).productSlug,"other-product");
  assert.deepEqual(getRow(sibling.id),sibling);
  assert.equal(update({...changed,stockCount:0}).classified,0);
  assert.equal(update({...o,capturedAt:at(-1000)}).written,0);
  const rev=getMeta(db,"header").revision;
  assert.throws(()=>publish([{...base,offers:[{...changed,price:111},{...o,sourceId:"bad",id:"bad"}]}],new Map(),{},[]));
  assert.equal(getMeta(db,"header").revision,rev);
  assert.notEqual(getRow(o.id).price,111);
  publish([],new Map([[sid,{kind:"timeout",at:at(2000)}]]),{},[],at(2000));
  assert.equal(getRow(o.id).lastSeenAt,at(1000));
  assert.ok(!hotMarket(db,now+2000).hot.has(sid));
  const t=Date.now();
  const cycles=Number(process.argv[3]||20);
  for(let i=0;i<cycles;i++){
    const row={...changed,capturedAt:at(3000+i),lastSeenAt:at(3000+i),stockCount:i};
    assert.equal(update(row,3000+i).written,1);
    hotMarket(db,now+3000+i);
  }
  assert.deepEqual(getRow(sibling.id),sibling);
  assert.equal(db.prepare("SELECT count(*) FROM cards").pluck().get(),original.count);
  console.log("STRESS_PASS",{rows:original.count,largestShop:before.length,hot:initial.hot.size,cycles,ms:Date.now()-t,
    peakMiB:Math.ceil(process.resourceUsage().maxRSS/1024)});
  const out=join(tmp,"export");
  fs.mkdirSync(out);
  exportMarket(db,out);
  const hash=createHash("sha256");
  const result=await scan(join(out,"latest.json"),o=>hash.update(JSON.stringify(o)+"\n"));
  assert.deepEqual(streamDigest(db),{count:result.count,hash:hash.digest("hex")});
  publish([],new Map(),{},[sid]);
  assert.equal(inventory(db,sid).length,0);
  assert.equal(db.pragma("integrity_check",{simple:true}),"ok");
  console.log("PASS snapshot isolation / SKU / rollback / expiry / withdrawal / export / recovery");
}finally{
  closeShopsDb();reader.close();db.close();
  fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3});
}
