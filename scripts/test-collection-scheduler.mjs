import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHostPolicy, orderDue, hostGates, collectionLane } from "../collectors/collection-scheduler.mjs";
import { hotShops, runShopRead } from "../collectors/shop-refresh.mjs";
import { openShopsDb, closeShopsDb, claimDueShops, completeShopCollect } from "../collectors/shops-db.mjs";
import { promoteHot } from "./worker.mjs";

const m = 60000;
const pause = createHostPolicy();
const gateway = {error:"HTTP 502"};
assert.equal(pause("a",gateway,"one"),0);
assert.equal(pause("a",gateway,"one"),0);
assert.equal(pause("b",gateway,"two"),0);
assert.equal(pause("a",gateway,"three"),0);
assert.equal(pause("a",gateway,"one"),0);
assert.equal(pause("a",gateway,"four"),m);
assert.equal(pause("a",{ok:true},"one"),0);
assert.equal(pause("a",gateway,"three"),0);
assert.equal(pause("a",{error:"Non-JSON response HTTP 200: maintenance"},"one"),0);
assert.equal(pause("a",{httpStatus:429,retryAfterMs:3600000},"one"),3600000);
assert.equal(pause("b",{error:"arg1=challenge"},"two"),30*m);
const denied = await runShopRead(f=>f("https://other.invalid/shop"),{
  beforeRequest:()=>5000,transport:()=>assert.fail("must not send while cooling"),
});
assert.equal(denied.deferredMs,5000);
assert.equal(denied.requests,0);
assert.equal(denied.responseHost,"other.invalid");
assert.deepEqual(["https://wzyp.cn","https://catfk.com","https://independent.invalid"]
  .map(base_url=>collectionLane({platform:"yunmao",base_url})),["liandong","catfk","yunmao"]);
assert.equal(collectionLane({collector_kind:"shop16688"}),"shop16688");
assert.equal(collectionLane({collector_kind:"kami"}),"independent");
assert.equal(collectionLane({platform:"qxvx"}),"qxvx");
const contenders = [1,2,3,4,5,6].map(id=>({id}));
const schedule = new Map([[1,3*m],[2,4*m],[3,4*m],[4,5*m],[5,5*m]]);
assert.deepEqual([0,1,2,3].map(i=>orderDue(contenders,schedule,i)[0].id),[1,1,4,6]);
const start = Date.now(), iso = dt=>new Date(start+dt).toISOString();
const offers = [1,2,3].map(i=>({sourceId:"p"+i,price:i,productSlug:"chatgpt-plus",
  comparison:{slug:"chatgpt-plus",version:5,status:"eligible"},status:"in_stock",lastSeenAt:iso(-20*m)}));
const fallback = hotShops(offers,start,[{id:"p1",collectStatus:"failed"}]);
assert.deepEqual([...fallback],[["p2",3*m],["p3",5*m]]);
// Same-shop stale listings must not hide an active price. A 15m reminder
// still qualifies. Expired backups are cold; allow one recovery if all expired.
const targets = new Map();
const ranked = hotShops([
  {...offers[0],id:"expired",lastSeenAt:iso(-60*m)},
  {...offers[0],id:"same-shop",price:5},
  {...offers[1],id:"active",lastSeenAt:iso(-15*m)},
  {...offers[2],id:"old",lastSeenAt:iso(-60*m)},
],start,[],targets);
assert.equal(ranked.get("p2"),3*m);
assert.ok(!ranked.has("p3"));
assert.deepEqual([...hotShops(offers.map(o=>({...o,lastSeenAt:iso(-61*m)})),start,[])],[["p1",3*m]]);
assert.deepEqual([...targets.get("p1")],["same-shop"]);
const due = [{id:1,last_collect_at:iso(-260000)},{id:4,last_collect_at:iso(-13*m)},{id:6,last_collect_at:iso(-150*m)}];
assert.equal(orderDue(due,schedule,6,start)[0].id,1);
due[1].last_collect_at=iso(-14*m);
assert.equal(orderDue(due,schedule,6,start)[0].id,4);
assert.equal(orderDue(due,schedule,7,start)[0].id,6);
const db=openShopsDb(":memory:");
try {
  const create = db.prepare(`INSERT INTO shops(id,name,platform,collector_kind,base_url,listed_at,updated_at,
    last_collect_at,last_collect_ok,next_collect_at) VALUES(?, 'fixture','liandong','shopApi',?,?,?, ?,1,?)`);
  for (const id of ["promote","protected","leased","paused","slow"]) {
    create.run(id,"https://"+id+".invalid",iso(0),iso(0),iso(-10*m),iso(20*m));
  }
  db.prepare("UPDATE shops SET cooldown_until=? WHERE id='protected'").run(iso(30*m));
  db.prepare("UPDATE shops SET lease_until=? WHERE id='leased'").run(iso(30*m));
  const gates=hostGates(db);
  gates.pause("paused.invalid",30*m,"retry_after");
  gates.pause("paused.invalid",m,"outage");
  assert.ok(gates.remaining("paused.invalid")>29*m);
  promoteHot(db,new Map(["promote","protected","leased","paused"].map(id=>[id,4*m])),iso(0));
  const claim=claimDueShops(db,{owner:"fixture",nowIso:iso(0),lane:"liandong"});
  assert.deepEqual(claim.map(x=>x.id),["promote"]);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM shops WHERE next_collect_at=?").get(iso(20*m)).n,3);
  db.exec("DELETE FROM shops; DELETE FROM shop_host_pauses");

  const input=process.argv[2];
  if (input) {
    const {sources,offers,generatedAt}=JSON.parse(readFileSync(input));
    const hot=hotShops(offers,Date.parse(generatedAt),sources);
    const linked=sources.filter(s=>s.platform==="liandong").map(s=>s.id);
    while(linked.length<732) linked.push("extra-"+linked.length);
    const leaders=linked.filter(id=>hot.get(id)<=4*m), plus=leaders.filter(id=>hot.get(id)===3*m);
    assert.ok(plus.length && leaders.length>plus.length);
    // Virtual clock, not a network benchmark. Keep the same 732 shops queued
    // for 1h; use actual candidate ranks and real transactional lease/complete.
    db.transaction(()=>{
      for (const id of linked) create.run(id,"https://linked.invalid",iso(0),iso(0),iso(-180*m),iso(-m));
    })();
    const times=new Map(), owner="simulation";
    let t=0,phase=0;
    while(t<60*m) {
      const jobs=claimDueShops(db,{owner,nowIso:iso(t),lane:"liandong",balance:true,hot,phase});
      assert.equal(jobs.length,4);
      for (const {id} of jobs) {
        t+=4700;
        if(!times.has(id)) times.set(id,[]);
        times.get(id).push(t);
        assert.equal(completeShopCollect(db,id,{owner,ok:true,at:iso(t),successIntervalMs:hot.get(id)||30*m}).action,"completed");
      }
      t+=1000; phase=(phase+jobs.length)%8;
    }
    const gaps = ids=>ids.flatMap(id=>{
      const a=times.get(id);
      assert.ok(a?.length>=2,"leader not refreshed");
      return a.slice(1).map((at,i)=>at-a[i]);
    }).sort((a,b)=>a-b);
    const lag=gaps(leaders), core=gaps(plus);
    const backups=gaps(linked.filter(id=>hot.get(id)===5*m));
    const ordinary=[...times.keys()].filter(id=>!hot.has(id)).length;
    const p95=a=>Math.round(a[Math.ceil(.95*a.length)-1]/1000);
    console.log("SIMULATION",JSON.stringify({rows:offers.length,linked:linked.length,leaders:leaders.length,
      plus:plus.length,ordinary,leaderP95Seconds:p95(lag),plusP95Seconds:p95(core),backupP95Seconds:p95(backups),maxSeconds:Math.max(...lag)/1000}));
    assert.ok(ordinary>=175 && Math.max(...lag)<15*m && p95(core)<=300);
  }
} finally {closeShopsDb();}
console.log("PASS V5.2 gates, isolation, weighted rotation, promotion, leases");
