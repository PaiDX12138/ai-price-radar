// Read-only. No shop URLs, tokens, titles, visitor data or raw HTTP errors.
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import Database from "better-sqlite3";
import {createHash} from "node:crypto";
import {createInterface} from "node:readline";
import {createReadStream,statSync,existsSync,writeFileSync} from "node:fs";
import {loadEnvLocal} from "./load-env-local.mjs";
import {resolveShopsDbPath} from "../collectors/shops-db.mjs";
import {path57,getMeta,hotMarket} from "../collectors/catalog-db.mjs";
import {identity} from "../collectors/governance65.mjs";
loadEnvLocal();
const marketFileArg=process.argv[3];
const [, ,file,marketFile=path57(),registry=resolveShopsDbPath()]=process.argv;
if(!file)throw Error("Provide a new output filename");
function read(path){
  const db=new Database(path,{readonly:true,fileMustExist:true});
  db.exec("PRAGMA cache_size=-4096; PRAGMA temp_store=FILE; PRAGMA busy_timeout=4000");
  return db;
}
const db=read(marketFile), shops=read(registry), now=Date.now(), iso=new Date(now).toISOString();
const hash=s=>createHash("sha256").update(s).digest("hex").slice(0,16);
const bump=(obj,key,n=1)=>obj[key]=(obj[key]||0)+n;
const report={at:iso,platforms:{},issues:[],categories:[],states:{},watch:{},duplicateGroups:[],aliases:[],unregistered:[]};
const offers=new Map(),names=new Map(),groups=new Map();
const market=db.transaction(()=>{
  const h=getMeta(db,"header");
  report.published=h.generatedAt;
  report.lastWave=Object.fromEntries(Object.entries(h.stats||{}).filter(([,v])=>Number.isFinite(v)));
  for(const [a,b] of Object.entries(getMeta(db,"aliases65")||{}))report.aliases.push([hash(a),hash(b)]);
  for(const s of db.prepare("SELECT sid,body FROM sources").iterate())names.set(s.sid,JSON.parse(s.body).name);
  for(const row of db.prepare(`SELECT sid,count(*) total,
      sum(hidden=0 AND seen BETWEEN ? AND ?) visible,
      sum(hidden=0 AND pending=0 AND stocked=1 AND standard=1 AND seen BETWEEN ? AND ?) freshCandidates
    FROM cards GROUP BY sid`).iterate(now-86400000,now,now-3600000,now))offers.set(row.sid,row);
  const categories=new Map(db.prepare(`SELECT slug,count(*) total,
    sum(hidden=0 AND seen BETWEEN ? AND ?) visible,
    sum(hidden=0 AND pending=0 AND stocked=1 AND standard=1 AND seen BETWEEN ? AND ?) freshCandidates
    FROM cards GROUP BY slug`).all(now-86400000,now,now-3600000,now).map(x=>[x.slug,x]));
  report.categories=h.products.map(({slug})=>categories.get(slug)||{slug,total:0,visible:0,freshCandidates:0});
  report.linkedHealth=getMeta(db,"linkedHealth");
  report.feeWatch=db.prepare(`SELECT slug,count(*) n,sum(retry>?) deferred
      FROM fee_watch67 JOIN cards USING(rid,slug)
      WHERE hidden=0 AND pending=0 AND stocked=1 AND seen BETWEEN ? AND ?
      GROUP BY slug`).all(now,now-86400000,now);
  // Partition the in-stock population before counting empty minima. Don't
  // confuse a missing unit with a failed source or a stale checkout.
  report.noComparable=db.prepare(`WITH reasons AS (
    SELECT c.slug,CASE
      WHEN c.pending=1 THEN 'pending'
      WHEN s.failed=1 THEN 'source_failed'
      WHEN c.seen<=? THEN 'expired'
      WHEN c.standard=1 THEN 'eligible'
      WHEN w.rid IS NOT NULL THEN 'checkout'
      ELSE coalesce(json_extract(r.body,'$.comparison.status'),'unclassified')||':'||
        coalesce(json_extract(r.body,'$.feeStatus'),'unset') END reason
    FROM cards c JOIN sources s USING(sid) JOIN raw r USING(rid)
      LEFT JOIN fee_watch67 w ON w.rid=c.rid
    WHERE c.stocked=1 AND c.hidden=0 AND c.seen BETWEEN ? AND ?)
    SELECT slug,reason,count(*) n FROM reasons GROUP BY slug,reason`)
    .all(now-3600000,now-86400000,now);
  const ranked=new Set(report.noComparable.filter(x=>x.reason==="eligible").map(x=>x.slug));
  report.noComparable=report.noComparable.filter(x=>!ranked.has(x.slug));
  // Group only active stock; count unresolved fees separately from free checkout.
  report.fees={};
  for(const r of db.prepare(`SELECT sid,json_extract(body,'$.feeStatus') state,
      json_extract(body,'$.feePayer') payer,count(*) n
    FROM cards JOIN raw USING(rid)
    WHERE hidden=0 AND pending=0 AND stocked=1 AND seen>? AND seen<=?
    GROUP BY sid,state,payer`).iterate(now-3600000,now)){
    const key=hash(r.sid);
    const bucket=report.fees[key]??={};
    bump(bucket,["charged","free","estimated"].includes(r.state)?r.state:"unknown",r.n);
    if(r.payer===0||r.payer===1)bump(bucket,r.payer?"buyer":"merchant",r.n);
  }
  return hotMarket(db,now);
})();
const rows=shops.prepare(`SELECT s.*,o.successful,o.previous,o.empty_streak,o.cause,o.last_count FROM shops s
  LEFT JOIN shop_observation65 o ON o.sid=s.id`).all();
const ids=new Set(rows.map(r=>r.id));
const watch=(process.env.V67_PUBLIC_SHOPS||"").split(/\s+/).filter(Boolean);
watch.forEach((_,i)=>report.watch["probe"+(i+1)]="missing");
for(const s of rows){
  const sid=s.id, key=hash(sid);
  const p=report.platforms[s.platform]??={};
  const o=offers.get(sid);
  const due=s.enabled&&(!s.next_collect_at||Date.parse(s.next_collect_at)<=now);
  const leased=s.lease_until>iso,cooling=s.cooldown_until>iso;
  const state=!s.enabled?s.disabled_reason==="merged65"?"merged":"disabled":
    s.cause|| (s.last_collect_ok===0?"failed":!names.has(sid)?"noSnapshot":!o?"zero":!o.visible?"expiredOrRemoved":"visible");
  const mismatch=names.has(sid)&&names.get(sid)!==s.name;
  bump(report.states,state);bump(p,"registered");bump(p,state);
  if(s.enabled){
    const id=identity(s);
    if(id){if(!groups.has(id))groups.set(id,[]);groups.get(id).push(key)}
    if(!o?.visible)bump(p,"noVisibleOffers");
    if(mismatch)bump(p,"nameMismatch");
    if(s.previous)bump(p,"nameChanges");
    if(leased)bump(p,"inFlight");
    if(cooling)bump(p,"cooldown");
    if(due&&!leased&&!cooling){
      bump(p,"due");
      const wait=Math.floor((now-(Date.parse(s.next_collect_at)||now))/60000);
      p.longestDueMinutes=Math.max(p.longestDueMinutes||0,wait);
      if(wait>=30)bump(p,"overdue30");
      if(wait>=60)bump(p,"overdue60");
    }
    for(const [kind,n] of Object.entries(report.fees[key]||{}))bump(p.fees??={},kind,n);
    if(market.hot.has(sid))bump(p,"hotShops");
    if(state!=="visible"||mismatch)report.issues.push({key,platform:s.platform,state,mismatch,
      due:!!due,leased,cooling,attempt:s.last_collect_at,success:s.successful,next:s.next_collect_at,
      consecutiveEmpty:s.empty_streak,visible:o?.visible||0,lastFullCount:s.last_count});
  }
  for(const [i,url] of watch.entries())if(s.shop_url===url)
    report.watch["probe"+(i+1)]={key,state,visible:o?.visible||0};
  for(const label of ["欧安AI充值","翻车咩萝","球音AI·低价源头","水水ai小铺","AI聚合小铺","Muse海贼团","数卡星球","AI订阅补给站","MyPlayer"])
    if(s.name?.toLowerCase()===label.toLowerCase()){
      const plus=db.prepare(`SELECT c.price,c.standard,c.seen,c.warranty,c.restricted,
        json_extract(r.body,'$.feeStatus') fee,json_extract(r.body,'$.feePayer') payer,
        json_extract(r.body,'$.listedPrice') listed,json_extract(r.body,'$.buyerFee.amount') amount,
        json_extract(r.body,'$.comparison.status') comparison
        FROM cards c JOIN raw r USING(rid) WHERE c.sid=? AND c.slug='chatgpt-plus'
        AND c.stocked=1 AND c.hidden=0 AND c.pending=0 AND c.seen>? AND c.seen<=?
        ORDER BY c.price LIMIT 4`).all(sid,now-3600000,now);
      (report.watch[label]??=[]).push({key,state,visible:o?.visible||0,plus});
    }
}
for(const group of groups.values())if(group.length>1)report.duplicateGroups.push(group);
for(const sid of names.keys())if(!ids.has(sid))report.unregistered.push(hash(sid));
const ages={};
for(const {at} of market.observations.values()){
  const minutes=(now-at)/60000;
  bump(ages,minutes<=3?"le3":minutes<=5?"3to5":minutes<=15?"5to15":minutes<=60?"15to60":"gt60");
}
report.leaderAgeMinutes=ages;
report.registered=rows.length;
report.sources=names.size;
report.issueSamples={};
for(const key of ["G11111916","mgoxte","dhgwkh"]){
  report.issueSamples[key]=db.prepare("SELECT slug,count(*) n,sum(hidden=0 AND seen BETWEEN ? AND ?) visible FROM cards WHERE oid LIKE ? GROUP BY slug").all(now-86400000,now,"%-"+key);
}
delete report.fees;
report.rotations=shops.prepare("SELECT count(*) FROM shop_move66").pluck().get();
db.close();shops.close();
if(!marketFileArg && process.platform==="linux"){
  const system=report.system={};
  try{
    const info=readFileSync("/proc/meminfo","utf8");
    for(const k of ["MemTotal","MemAvailable","SwapFree"])system[k+"MiB"]=Math.floor(Number(info.split(k+":")[1].trim().split(/\s/)[0])/1024);
    const ps=JSON.parse(execFileSync("pm2",["jlist"],{timeout:5000,encoding:"utf8",stdio:["ignore","pipe","ignore"]}));
    system.processes=ps.filter(x=>["quote-worker","quote-web-home"].includes(x.name)).map(x=>({
      name:x.name,status:x.pm2_env.status,uptimeSeconds:Math.floor((now-x.pm2_env.pm_uptime)/1000),
      rssMiB:Math.ceil(x.monit.memory/1048576),restarts:x.pm2_env.restart_time
    }));
  }catch{system.pm2Unavailable=true}
  try{
    const kernel=execFileSync("journalctl",["-k","--since","1 hour ago","--no-pager","-q","-g","Killed process|oom-kill"],{timeout:4000,encoding:"utf8",stdio:["ignore","pipe","ignore"]});
    system.kernelOomMatches1h=kernel.split("\n").filter(s=>/Killed process|oom-kill/i.test(s)).length;
  }catch{system.kernelOomMatches1h=null}
}
// Bounded tail only: never read an unbounded collection log into memory.
const log="data/crawl_runs.jsonl";
if(!marketFileArg && existsSync(log)){
  const length=statSync(log).size,start=Math.max(0,length-8*1024*1024);
  const lanes=Object.create(null),seen=new Map(),last=new Map(),intervals=new Map();
  const sample=report.last15Minutes={lanes,tailLimited:!!start};
  const samples={all:[],liandong:[],plus:[]};
  let skip=!!start;
  if(length)for await(const line of createInterface({input:createReadStream(log,{start,end:length-1}),crlfDelay:Infinity})){
    if(skip){skip=false;continue}
    let row;
    try{row=JSON.parse(line)}catch{continue}
    const time=Date.parse(row.finishedAt);
    if(row.type==="price_intervals" && time>now-900000 && time<=now){
      for(const [name,data] of Object.entries(samples)){
        const values=row.groups?.[name]?.intervals;
        if(Array.isArray(values))for(const n of values)if(Number.isFinite(n)&&n>0)data.push(n);
      }
      continue;
    }
    if(!(time>now-900000&&time<=now)||!row.sourceId||!row.lane||
      !["success","failed","partial","withdrawn"].includes(row.status))continue;
    const lane=/^[a-z0-9_-]{1,24}$/.test(row.lane)?row.lane:"other";
    const stat=lanes[lane]??={};
    bump(stat,row.status);
    if(row.feeCandidate)bump(stat,"feeCandidates");
    bump(stat,"requests",Number(row.requests)||0);
    bump(stat,"feeRequests",Number(row.feeRequests)||0);
    if(row.countSource==="verified-count")bump(stat,"savedCategoryReads");
    if(row.httpStatus===429||row.feeHttpStatus===429)bump(stat,"rateLimited");
    if(row.status!=="success")continue;
    if(row.offerCount===0)bump(stat,"zeroSuccess");
    else if(row.offerCount>0)bump(stat,"withOffers");
    if(!seen.has(lane))seen.set(lane,new Set());
    seen.get(lane).add(row.sourceId);
    if(row.refreshMode==="targeted")bump(stat,"targeted");
    if(row.targetMs>0 && row.targetMs<=240000){
      const prior=last.get(row.sourceId);
      if(prior&&time>prior){
        if(!intervals.has(lane))intervals.set(lane,[]);
        intervals.get(lane).push(Math.round((time-prior)/1000));
      }
      last.set(row.sourceId,time);
    }
  }
  sample.leaderIntervals={};
  for(const [key,seconds] of Object.entries(samples)){
    seconds.sort((a,b)=>a-b);
    sample.leaderIntervals[key]={count:seconds.length,within300Seconds:seconds.filter(n=>n<=300).length,
      p95Seconds:seconds[Math.ceil(seconds.length*.95)-1]??null,maxSeconds:seconds.at(-1)??null};
  }
  for(const [lane,stat] of Object.entries(lanes)){
    stat.uniqueSuccess=seen.get(lane)?.size||0;
    const seconds=(intervals.get(lane)||[]).sort((a,b)=>a-b);
    stat.hotShopIntervals=seconds.length;
    if(seconds.length){
      stat.hotShopP95Seconds=seconds[Math.ceil(seconds.length*.95)-1];
      stat.within300Seconds=seconds.filter(n=>n<=300).length;
    }
  }
}
writeFileSync(file,JSON.stringify(report,null,2),{flag:"wx",mode:0o600});
console.log("COVERAGE67",rows.length,names.size,report.states,"leader ages",ages,"report:",file);
