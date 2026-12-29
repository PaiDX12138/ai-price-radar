// Read-only. No shop URLs, tokens, titles, visitor data or raw HTTP errors.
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
  return hotMarket(db,now);
})();
const rows=shops.prepare(`SELECT s.*,o.successful,o.previous,o.empty_streak,o.cause,o.last_count FROM shops s
  LEFT JOIN shop_observation65 o ON o.sid=s.id`).all();
const ids=new Set(rows.map(r=>r.id));
const watch=(process.env.V65_PUBLIC_SHOPS||"").split(/\s+/).filter(Boolean);
watch.forEach((_,i)=>report.watch["probe"+(i+1)]="missing");
for(const s of rows){
  const sid=s.id, key=hash(sid);
  const p=report.platforms[s.platform]??={};
  const o=offers.get(sid);
  const due=s.enabled&&Date.parse(s.next_collect_at)<=now;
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
    if(due&&!leased&&!cooling)bump(p,"due");
    if(market.hot.has(sid))bump(p,"hotShops");
    if(state!=="visible"||mismatch)report.issues.push({key,platform:s.platform,state,mismatch,
      due:!!due,leased,cooling,attempt:s.last_collect_at,success:s.successful,next:s.next_collect_at,
      consecutiveEmpty:s.empty_streak,visible:o?.visible||0,lastFullCount:s.last_count});
  }
  for(const [i,url] of watch.entries())if(s.shop_url===url)
    report.watch["probe"+(i+1)]={key,state,visible:o?.visible||0};
  for(const label of ["水水ai小铺","AI聚合小铺","Muse海贼团","数卡星球","AI订阅补给站","MyPlayer"])
    if(s.name?.toLowerCase()===label.toLowerCase())(report.watch[label]??=[]).push({key,state,visible:o?.visible||0});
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
db.close();shops.close();
// Bounded tail only: never read an unbounded collection log into memory.
const log="data/crawl_runs.jsonl";
if(!marketFileArg && existsSync(log)){
  const length=statSync(log).size,start=Math.max(0,length-8*1024*1024);
  const lanes=Object.create(null),seen=new Map(),last=new Map(),intervals=new Map();
  const sample=report.last15Minutes={lanes,tailLimited:!!start};
  let skip=!!start;
  if(length)for await(const line of createInterface({input:createReadStream(log,{start,end:length-1}),crlfDelay:Infinity})){
    if(skip){skip=false;continue}
    let row;
    try{row=JSON.parse(line)}catch{continue}
    const time=Date.parse(row.finishedAt);
    if(!(time>now-900000&&time<=now)||!row.sourceId||!row.lane||
      !["success","failed","partial","withdrawn"].includes(row.status))continue;
    const lane=/^[a-z0-9_-]{1,24}$/.test(row.lane)?row.lane:"other";
    const stat=lanes[lane]??={};
    bump(stat,row.status);
    if(row.status!=="success")continue;
    if(!seen.has(lane))seen.set(lane,new Set());
    seen.get(lane).add(row.sourceId);
    if(row.refreshMode==="targeted")bump(stat,"targeted");
    if(row.targetMs>0){
      const prior=last.get(row.sourceId);
      if(prior&&time>prior){
        if(!intervals.has(lane))intervals.set(lane,[]);
        intervals.get(lane).push(Math.round((time-prior)/1000));
      }
      last.set(row.sourceId,time);
    }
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
console.log("COVERAGE65",rows.length,names.size,report.states,"leader ages",ages,"report:",file);
