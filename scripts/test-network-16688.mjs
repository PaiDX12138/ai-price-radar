import assert from "node:assert/strict";
import { makeLookup, networkError, vpcFetch16688 } from "../collectors/network-16688.mjs";
import { openShopsDb, closeShopsDb, insertShop, getShop, deferShopsOnChannel } from "../collectors/shops-db.mjs";
import { check16688, recover16688 } from "./recover-16688.mjs";
import { hostPause } from "./worker.mjs";
import { resolveWorkingBase } from "../collectors/shopApi.mjs";

const host="www.16688.com.cn";
const lookup=(fn,name=host,all=false)=>new Promise((resolve,reject)=>
  fn(name,{all},(err,res)=>err ? reject(err) : resolve(res)));
let queries=0, clock=0;
const resolve4=makeLookup(async (name,opts)=>{
  assert.equal(name,host);assert.equal(opts.ttl,true);
  queries++;
  return [{address:"150.139.230.193",ttl:2},{address:"144.7.103.55",ttl:10}];
},()=>clock);
assert.deepEqual(await Promise.all([lookup(resolve4),lookup(resolve4)]),["150.139.230.193","144.7.103.55"]);
assert.equal(queries,1);
clock=2000;
assert.equal((await lookup(resolve4,host,true))[0].family,4);
assert.equal(queries,2);
await assert.rejects(lookup(resolve4,"catfk.com"),/mismatch/);
for(const address of ["127.0.0.1","10.10.0.3","169.254.169.254","100.100.100.200","::1","0.0.0.0","invalid"]){
  await assert.rejects(lookup(makeLookup(async()=>[{address,ttl:30}])));
}
for(const url of ["http://www.16688.com.cn/shopApi/shop/detail","https://catfk.com/shopApi/shop/detail","https://www.16688.com.cn:8080/shopApi/shop/detail","https://www.16688.com.cn/not-allowed"]){
  await assert.rejects(vpcFetch16688(url,{}),/Unexpected/);
}
assert.equal(networkError({message:"fetch failed",cause:{code:"ETIMEDOUT",errors:[{code:"ENETUNREACH"}]}}),
  "fetch failed: ETIMEDOUT,ENETUNREACH");
const seen=[];
const probe=await check16688(async (url,init)=>{
  seen.push(JSON.parse(init.body).shop_no);
  assert.equal(init.redirect,"error");
  return Response.json({code:1,data:url.endsWith("/detail")?
    {shop_no:"S226314",name:"test"}:{list:[{goods_no:"a",name:"G Plus 成品号",price:35,stock_available_quantity:2}]}});
});
assert.deepEqual(seen,["SS11","S226314","S226314"]);
assert.equal(probe.offers,1);
await assert.rejects(check16688(async()=>Response.json({code:0,msg:"not found"})),/not verified/);
const gateway=await resolveWorkingBase("fixture",["https://catfk.com"],{fetchImpl:async()=>new Response("<html>bad gateway</html>",{status:502})});
assert.equal(gateway.error,"catfk.com:HTTP 502");
assert.equal(hostPause("catfk",gateway,"a"),0);
assert.equal(hostPause("catfk",gateway,"b"),0);
assert.equal(hostPause("catfk",gateway,"c"),60000);
assert.equal(hostPause("shop16688",{error:"fetch failed: ETIMEDOUT"}),0);
assert.equal(hostPause("catfk",{ok:true}),0);
assert.equal(hostPause("catfk",gateway),0);

const now=Date.now(), iso=ms=>new Date(now+ms).toISOString();
const db=openShopsDb(":memory:");
try {
  for(const id of ["other","ss","disabled","lease","cool","rest","denied","protected","cat","different"]){
    const cat=["cat","different"].includes(id);
    insertShop(db,{id,name:id,platform:cat?"yunmao":"shop16688",collectorKind:cat?"shopApi":"shop16688",
      baseUrl:cat?(id==="cat"?"https://catfk.com":"https://example.com"):"https://www.16688.com.cn",
      shopNo:id==="ss"?"S226314":id});
  }
  db.prepare(`UPDATE shops SET status='probe_failed',fail_count=7,last_collect_ok=0,last_error='fetch failed',
    last_collect_at=?,next_collect_at=?`).run(iso(-60000),iso(21540000));
  db.exec(`UPDATE shops SET enabled=0 WHERE id='disabled';
    UPDATE shops SET status='resting' WHERE id='rest';
    UPDATE shops SET last_error='HTTP 429' WHERE id='denied';`);
  db.prepare("UPDATE shops SET lease_until=? WHERE id='lease'").run(iso(30000));
  db.prepare("UPDATE shops SET cooldown_until=? WHERE id='cool'").run(iso(90000));
  db.prepare("UPDATE shops SET next_collect_at=? WHERE id='protected'").run(iso(86400000));
  assert.equal(recover16688(db,now).scheduled,2);
  assert.equal(getShop(db,"ss").next_collect_at,iso(0));
  assert.equal(getShop(db,"other").next_collect_at,iso(3000));
  assert.equal(getShop(db,"ss").last_collect_ok,0);
  for(const id of ["disabled","lease","cool","rest","denied","cat","different"])
    assert.equal(getShop(db,id).next_collect_at,iso(21540000),id);
  assert.equal(getShop(db,"protected").next_collect_at,iso(86400000));
  db.prepare("UPDATE shops SET next_collect_at=? WHERE platform='yunmao'").run(iso(-60000));
  deferShopsOnChannel(db,{channelIndex:0,channelCount:1,platforms:["yunmao"],host:"catfk.com",delayMs:300000});
  assert.ok(getShop(db,"cat").cooldown_until>iso(0));
  assert.equal(getShop(db,"different").cooldown_until,null);
} finally {closeShopsDb()}
console.log("PASS 16688 DNS TTL, isolation, aliases, protected recovery, gateway cooldown");
