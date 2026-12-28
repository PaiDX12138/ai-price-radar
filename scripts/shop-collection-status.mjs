#!/usr/bin/env node
/** Read-only aggregate diagnostics. Never print shop URLs, tokens, IDs or raw errors. */
import { shopHost } from "../collectors/collection-scheduler.mjs";
import Database from "better-sqlite3";
import { closeSync, existsSync, fstatSync, openSync, readSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnvLocal } from "./load-env-local.mjs";
import { resolveShopsDbPath } from "../collectors/shops-db.mjs";
import { marker16688 } from "../collectors/network-16688.mjs";
loadEnvLocal();

const now = new Date().toISOString();
const db = new Database(resolveShopsDbPath(), { readonly: true, fileMustExist: true });
const sinceArg=process.argv.find(a=>a.startsWith("--since="))?.slice(8);
const since=sinceArg ? new Date(sinceArg).toISOString() : new Date(Date.parse(now)-900000).toISOString();
let platforms, gates = [];
try {
  const hasGates = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='shop_host_pauses'").get();
  if (hasGates) gates=db.prepare("SELECT host,reason,until_at FROM shop_host_pauses WHERE until_at>?").all(now);
  const paused = new Set(gates.map(r=>r.host));
  db.function("blocked",(collector_kind,base_url)=>Number(paused.has(shopHost({collector_kind,base_url}))));
  platforms = db.prepare(`SELECT platform, COUNT(*) AS enabled,
    SUM(CASE WHEN last_collect_at >= @since THEN 1 ELSE 0 END) AS attemptedSince,
    SUM(CASE WHEN last_collect_ok=0 AND last_error LIKE '%HTTP 502%' THEN 1 ELSE 0 END) AS gateway502,
    SUM(CASE WHEN last_collect_ok=0 AND last_error LIKE '%fetch failed%' THEN 1 ELSE 0 END) AS networkFailed,
    SUM(CASE WHEN last_collect_ok=1 AND last_collect_at >= @five AND status='active' THEN 1 ELSE 0 END) AS successful5m,
    SUM(CASE WHEN last_collect_ok=1 AND last_collect_at >= @recent AND status='active' THEN 1 ELSE 0 END) AS successful15m,
    SUM(CASE WHEN last_collect_ok=0 AND (last_error LIKE '%HTTP 567%' OR last_error LIKE '%HTTP 403%' OR last_error LIKE '%HTTP 429%') THEN 1 ELSE 0 END) AS restricted,
    SUM(CASE WHEN status='resting' THEN 1 ELSE 0 END) AS resting,
    SUM(CASE WHEN COALESCE(next_collect_at,'')<=@now THEN 1 ELSE 0 END) AS scheduledDue,
    SUM(CASE WHEN COALESCE(next_collect_at,'')<=@now AND blocked(collector_kind,base_url) THEN 1 ELSE 0 END) AS hostBlockedDue,
    SUM(CASE WHEN status!='resting' AND COALESCE(last_collect_at,'')<@five THEN 1 ELSE 0 END) AS notChecked5m,
    SUM(CASE WHEN status!='resting' AND COALESCE(last_collect_at,'')<@recent THEN 1 ELSE 0 END) AS notChecked15m,
    SUM(CASE WHEN status!='resting' AND COALESCE(last_collect_at,'')<@hour THEN 1 ELSE 0 END) AS notChecked60m,
    SUM(CASE WHEN lease_until >= @now THEN 1 ELSE 0 END) AS leased,
    SUM(CASE WHEN blocked(collector_kind,base_url) THEN 1 ELSE 0 END) AS hostPaused,
    SUM(CASE WHEN cooldown_until>@now THEN 1 ELSE 0 END) AS shopCooling,
    SUM(CASE WHEN COALESCE(next_collect_at, '') <= @now AND COALESCE(lease_until, '') < @now
      AND COALESCE(cooldown_until,'') <= @now AND NOT blocked(collector_kind,base_url) THEN 1 ELSE 0 END) AS due,
    SUM(CASE WHEN fail_count > 0 THEN 1 ELSE 0 END) AS failing,
    SUM(CASE WHEN status != 'resting' AND (last_collect_at IS NULL OR last_collect_at < @cutoff) THEN 1 ELSE 0 END) AS notChecked2h
    FROM shops WHERE enabled=1 AND status NOT IN ('disabled','unsupported') GROUP BY platform ORDER BY enabled DESC`)
    .all({ now,since,hour:new Date(Date.parse(now)-3600000).toISOString(),five:new Date(Date.parse(now)-300000).toISOString(),recent:new Date(Date.parse(now)-900000).toISOString(), cutoff: new Date(Date.parse(now) - 7200000).toISOString() });
} finally {
  db.close();
}

const log = join(dirname(fileURLToPath(import.meta.url)), "../data/crawl_runs.jsonl");
const batches = [];
const lanes = Object.create(null);
const failures = { timeout: 0, restricted: 0, transient: 0, other: 0 };
const durations = [];
const priceLeaders15m={};
// Logs are walked newest first. Report real repeated successes, not a
// snapshot's age or scheduled delay. A shop interval isn't an item SLA.
const lastSuccess=new Map(), intervals=new Map(), checked=new Map(), hotVisits=new Map();
if (existsSync(log)) {
  const fd = openSync(log, "r");
  try {
    const size = fstatSync(fd).size;
    // Busy hosts can emit >2 MiB in 15 minutes. Parse backwards with a
    // bounded buffer, keeping split multibyte UTF-8 sequences intact.
    function* newest(){
      let end=size,tail=Buffer.alloc(0);
      while(end>0){
        const n=Math.min(end,131072),buf=Buffer.alloc(n);
        end-=n;
        if(readSync(fd,buf,0,n,end)!==n)break;
        const chunk=Buffer.concat([buf,tail]);
        let right=chunk.length;
        for(let i=chunk.length-1;i>=0;i--){
          if(chunk[i]!==10)continue;
          if(right>i+1)yield chunk.toString("utf8",i+1,right);
          right=i;
        }
        tail=right<2097152?Buffer.from(chunk.subarray(0,right)):Buffer.alloc(0);
      }
      if(tail.length)yield tail.toString("utf8");
    }
    for (const line of newest()) {
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      if(Date.parse(row.finishedAt)<Date.parse(now)-1200000)break;
      if (!row.finishedAt || !(Date.parse(row.finishedAt)>=Math.max(Date.parse(since),Date.parse(now)-900000)) ||
          Date.parse(row.finishedAt)>Date.parse(now)) continue;
      if (row.type === "price_intervals") {
        for(const k of ["all","liandong","plus"]){
          const g=row.groups?.[k];
          if(!Array.isArray(g?.intervals))continue;
          const sample=priceLeaders15m[k]??={at:row.finishedAt,leaders:g.leaders,within5m:g.within5m,
            within15m:g.within15m,intervals:[]};
          for(const s of g.intervals)if(Number.isFinite(s)&&s>0)sample.intervals.push(s);
        }
      } else if (row.type === "worker_batch") {
        if (batches.length >= 2) continue;
        const { finishedAt, attempted, success, failed, deferred, partial, withdrawn, retries, timeouts, durationMs } = row;
        batches.push({ finishedAt, attempted, success, failed, deferred, partial, withdrawn, retries, timeouts, durationMs });
      } else if (row.sourceId && Number.isFinite(row.durationMs) && /^(success|partial|withdrawn|failed)$/.test(row.status)) {
        const name = /^[a-z0-9]{1,24}$/.test(row.lane || "") ? row.lane : "legacy";
        const sample = lanes[name] ??= {attempts:0,leaders:0,success:0,failed:0,slow:0,
          aggregate:0,targeted:0,categories:0,gateway502:0,requests:0,feeRequests:0,durations:[],
          responseMs:{info:0,categories:0,goods:0,other:0}};
        sample.lastFinishedAt??=row.finishedAt;
        if(row.status==="success")sample.lastSuccessAt??=row.finishedAt;
        if(row.pauseMs>0)sample.lastPause??={at:row.finishedAt,ms:row.pauseMs,
          stage:row.feeHttpStatus?"fees":"inventory",status:row.feeHttpStatus||row.httpStatus||null};
        if(row.feeResult && /^[a-z]+(?::[a-zA-Z_0-9]{1,45})?$/.test(row.feeResult)){
          const tally=sample.feeResults??={};
          tally[row.feeResult]=(tally[row.feeResult]??0)+1;
        }
        if(row.countSource==="info") sample.countVerified=(sample.countVerified??0)+1;
        if(Number.isFinite(row.gapMs))sample.latestGapMs??=row.gapMs;
        if(row.status==="partial") sample.partial=(sample.partial??0)+1;
        if(row.status==="withdrawn") sample.withdrawn=(sample.withdrawn??0)+1;
        if(row.status==="success" && row.offerCount>0){
          if(!checked.has(name))checked.set(name,new Set());
          checked.get(name).add(row.sourceId);
          if(row.targetMs>0 && row.targetMs<=300000){
            if(!hotVisits.has(name))hotVisits.set(name,new Map());
            const visits=hotVisits.get(name);
            visits.set(row.sourceId,1+(visits.get(row.sourceId)??0));
          }
          const last=lastSuccess.get(row.sourceId);
          const at=Date.parse(row.finishedAt);
          if(last && last.time>at && last.target && last.target<=300000 && row.targetMs && row.targetMs<=300000){
            if(!intervals.has(name)) intervals.set(name,[]);
            intervals.get(name).push(Math.round((last.time-at)/1000));
          }
          lastSuccess.set(row.sourceId,{time:at,target:row.targetMs});
        }
        if (["aggregate","targeted","categories"].includes(row.refreshMode)) sample[row.refreshMode]++;
        if (row.httpStatus===502) sample.gateway502++;
        sample.requests+=row.requests || 0;
        sample.feeRequests+=row.feeRequests || 0;
        sample.durations.push(row.durationMs);
        for (const k of Object.keys(sample.responseMs)) sample.responseMs[k]+=row.timings?.[k]||0;
        sample.attempts++;
        if (row.targetMs && row.targetMs<=240000) sample.leaders++;
        if (row.status==="success") sample.success++;
        if (row.status==="failed") sample.failed++;
        if (row.durationMs>15000) sample.slow++;
        durations.push(row.durationMs);
        if (row.status === "failed") failures[Object.hasOwn(failures, row.message) ? row.message : "other"]++;
      }
    }
  } finally {
    closeSync(fd);
  }
}
for (const [name,lane] of Object.entries(lanes)) {
  lane.distinctPublishingShops=checked.get(name)?.size??0;
  const visits=[...(hotVisits.get(name)?.values()??[])];
  lane.hotSuccessShops=visits.length;
  lane.hotSuccessOnlyOnce=visits.filter(n=>n===1).length;
  const gaps=(intervals.get(name)??[]).sort((a,b)=>a-b);
  lane.hotShopIntervals={samples:gaps.length,within5m:gaps.filter(x=>x<=300).length,p95Seconds:gaps[Math.ceil(gaps.length*.95)-1]??null};
  const d=lane.durations.sort((a,b)=>a-b);
  lane.avgMs=Math.round(d.reduce((n,x)=>n+x,0)/d.length);
  lane.avgRequests=+(lane.requests/d.length).toFixed(2);
  const mins=Math.max(1,Math.min(15,(Date.parse(now)-Date.parse(since))/60000));
  lane.requestsPerMinute=+(lane.requests/mins).toFixed(2);
  const count=platforms.find(r=>r.platform===name);
  lane.minSweepMinutes=count && lane.distinctPublishingShops ? Math.ceil((count.enabled-count.resting)*mins/lane.distinctPublishingShops) : null;
  lane.successPerMinute=+(lane.success/mins).toFixed(2);
  lane.distinctPerMinute=+(lane.distinctPublishingShops/mins).toFixed(2);
  lane.p95Ms=d[Math.ceil(.95*d.length)-1];
  delete lane.durations;
}
durations.sort((a, b) => a - b);
for(const sample of Object.values(priceLeaders15m)){
  const gaps=sample.intervals.sort((a,b)=>a-b);
  sample.samples=gaps.length;
  sample.gapsWithin5m=gaps.filter(x=>x<=300).length;
  sample.p95Seconds=gaps[Math.ceil(.95*gaps.length)-1]??null;
  delete sample.intervals;
}
const percentile = p => durations[Math.ceil(durations.length * p) - 1] ?? null;
console.log(JSON.stringify({ now,since, vpc16688:existsSync(marker16688()), platforms, hostPauses:gates.map(({host,reason,until_at})=>({linked:host==="wzyp.cn",reason,until_at})), lanes15mSample:lanes, priceLeaders15m, batches, recentShopSample: {
  size: durations.length, p50Ms: percentile(0.5), p95Ms: percentile(0.95), failures,
} }, null, 2));
