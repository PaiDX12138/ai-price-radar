#!/usr/bin/env node
// Serial batches through the real worker. Run with the PM2 worker paused.
// No flags = report only. --sync-16688 never re-enables a disabled shop.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as pause } from "node:timers/promises";
import { insertShop, listShops, requireShopsDb, closeShopsDb, openShopsDb, resolveShopsDbPath, shopsDbExists } from "../collectors/shops-db.mjs";
import { getSharedProxyPool, getLiandongChannelCount } from "../collectors/proxy-pool.mjs";
import { runTick } from "./worker.mjs";
import { PUBLIC_SNAPSHOT_PATH } from "../collectors/persist.mjs";

const origin = "https://www.16688.com.cn";
export const seeds = JSON.parse(readFileSync(new URL("../config/sources.16688.json",import.meta.url),"utf8")).sources;
const numberOf = row => String(row.shop_no || row.shop_url?.match(/\/shop\/([\w-]+)/)?.[1] || "").toUpperCase();

export function sync16688(db, entries = seeds) {
  return db.transaction(() => {
    const rows = listShops(db);
    const ids = new Map(rows.map(r => [r.id,r]));
    const known = new Set(rows.filter(r=>r.collector_kind==="shop16688").map(numberOf));
    const stats = { inserted:0, existing:0, repaired:0, conflict:0 };
    for (const entry of entries) {
      if (entry.enabled === false) continue;
      const key = String(entry.shopNo || "").toUpperCase();
      if (!/^[A-Z0-9_-]+$/.test(key) || entry.baseUrl!==origin || !/^16688-[\w-]+$/i.test(entry.id)) throw Error("Invalid public shop configuration");
      const old = ids.get(entry.id);
      if (old && (old.collector_kind!=="shop16688" || numberOf(old) && numberOf(old)!==key)) {
        stats.conflict++; continue;
      }
      if (old && old.enabled && !old.shop_no && (numberOf(old)===key || !known.has(key))) {
        db.prepare("UPDATE shops SET shop_no=? WHERE id=?").run(entry.shopNo,entry.id);
        stats.repaired++;
      }
      if (old || known.has(key)) { stats.existing++; continue; }
      insertShop(db,{id:entry.id, name:entry.name, collectorKind:"shop16688", platform:"shop16688",
        baseUrl:origin, shopUrl:origin+"/shop/"+entry.shopNo, shopNo:entry.shopNo, enabled:true, status:"active"});
      known.add(key);
      stats.inserted++;
    }
    return stats;
  })();
}

export function queue(db, only16688, now=new Date().toISOString()) {
  const targets=listShops(db,{enabled:true}).filter(r=>!only16688 || r.collector_kind==="shop16688");
  const shops=targets.filter(r=>!["unsupported","disabled"].includes(r.status) &&
    !(r.lease_until && r.lease_until>=now) &&
    !((r.status==="resting" || r.last_collect_ok===0 || r.fail_count>0) && r.next_collect_at>now));
  const priority = r=>r.collector_kind!=="shop16688"?2:["S921993","S805198"].includes(numberOf(r))?0:1;
  shops.sort((a,b)=>priority(a)-priority(b));
  return {targets:targets.length, shops};
}

function coverage(db, since) {
  const shops = listShops(db,{collectorKind:"shop16688",enabled:true});
  const sources = new Map(shops.map(r=>[r.id,r]));
  const data=JSON.parse(readFileSync(PUBLIC_SNAPSHOT_PATH,"utf8"));
  const healthy = new Set(data.sources.filter(s=>s.collectStatus!=="failed").map(s=>s.id));
  const live = data.offers.filter(o=>sources.has(o.sourceId) && healthy.has(o.sourceId) &&
    (!since || Date.parse(o.lastSeenAt || o.capturedAt)>=since) && !["pending","delisted"].includes(o.lifecycle));
  const result={configured:seeds.length, enabled:shops.length, successful:shops.filter(r=>r.last_collect_ok===1).length,
    publishedShops:new Set(live.map(o=>o.sourceId)).size, publishedRows:live.length,
    plus:live.filter(o=>o.productSlug==="chatgpt-plus").length};
  console.log("16688",result);
  for(const no of ["S921993","S805198"]){
    const target=shops.find(r=>numberOf(r)===no);
    const rows=live.filter(o=>o.sourceId===target?.id);
    console.log(no,{enabled:!!target,ok:target?.last_collect_ok,seen:target?.last_collect_at,
      rows:rows.length,plusCandidates:rows.filter(o=>o.productSlug==="chatgpt-plus" && o.comparison?.status==="eligible" && o.status!=="out_of_stock").length});
  }
  return result;
}

async function main() {
  const args=process.argv.slice(2);
  if(args.some(a=>!["--sync-16688","--all","--16688"].includes(a))) throw Error("Usage: refresh-shops.mjs [--sync-16688] [--all|--16688]");
  if(!shopsDbExists()) throw Error("Existing shops.sqlite required");
  const all=args.includes("--all"), refresh=all||args.includes("--16688"), sync=args.includes("--sync-16688");
  const db=refresh||sync ? requireShopsDb() : openShopsDb(resolveShopsDbPath(),{readonly:true});
  try {
    coverage(db);
    if(sync) console.log("16688 sync",sync16688(db));
    if(!refresh) return;
    const start=Date.now(), {targets,shops}=queue(db,!all);
    const pool=getSharedProxyPool({channelCount:getLiandongChannelCount()});
    const totals={targets,scheduled:shops.length,claimed:0,success:0,failed:0,deferred:0,withdrawn:0,partial:0};
    console.log("scheduled",shops.length,"of",targets);
    for(let i=0;i<shops.length;) {
      const kind=shops[i].collector_kind;
      const ids=[];
      while(i<shops.length && ids.length<12 && shops[i].collector_kind===kind) ids.push(shops[i++].id);
      const r=await runTick(db,pool,{shopIds:ids});
      for(const key of ["claimed","success","failed","deferred","withdrawn","partial"]) totals[key]+=r[key]||0;
      console.log("batch",kind,i,"/",shops.length,JSON.stringify(totals));
      if(global.gc) global.gc();
      if(i<shops.length) await pause(1200);
    }
    console.log("REFRESH_RESULT",totals);
    const published=coverage(db,start);
    if(!totals.success || !published.publishedRows || totals.claimed!==totals.success+totals.failed+totals.deferred)
      throw Error("Incomplete publication or no fresh 16688 rows; inspect worker log");
    console.log(totals.failed || totals.deferred || totals.partial || totals.claimed!==targets ? "REFRESH_PARTIAL" : "REFRESH_COMPLETE");
  } finally { if(refresh||sync) closeShopsDb(); else db.close(); }
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url))
  main().catch(e=>{console.error(e.message);process.exitCode=1;});
