// Operator-only. A feed nominates a public shop; it never supplies prices,
// credentials or arbitrary fetch targets. No state outside production SQLite.
import {readFileSync,realpathSync,writeFileSync} from "node:fs";
import {setTimeout as wait} from "node:timers/promises";
import {pathToFileURL} from "node:url";
import {resolve} from "node:path";
import Database from "better-sqlite3";
import {scan} from "../collectors/catalog-scan.mjs";
import {feedRequest,recoverDue,repairAdapters} from "../collectors/recovery-v57.mjs";
import {enabled57,openMarket,sourceRows} from "../collectors/catalog-db.mjs";
import {numberOf} from "../collectors/registry16688.mjs";
import {insertShop,resolveShopsDbPath} from "../collectors/shops-db.mjs";
import {collectByKind} from "../collectors/dispatch.mjs";
import {transport16688} from "../collectors/network-16688.mjs";
import {kindToPlatform} from "../collectors/util.mjs";
import {loadEnvLocal} from "./load-env-local.mjs";

const kinds=new Map(JSON.parse(readFileSync(new URL("../config/collectors.json",import.meta.url))).kinds
  .flatMap(k=>(k.hosts??[]).map(h=>[h,k.kind])));
const origin="https://www.16688.com.cn";
const clean=s=>String(s??"").normalize("NFKC").replace(/\s+/g,"");
function candidate(id,host,name){
  if(!id || /^fixture|^demo/i.test(id) || !name || typeof name!=="string" || name.length>150)return;
  if(host==="www.16688.com.cn" && /^16688-s\d+$/i.test(id)){
    const shopNo=id.slice(6).toUpperCase();
    return {id:id.toLowerCase(),kind:"shop16688",baseUrl:origin,shopNo,name,shopUrl:origin+"/shop/"+shopNo};
  }
  if(host==="wzyp.cn" && /^(?:ldxp|liandong)-[A-Za-z0-9_-]{3,64}$/.test(id)){
    const shopToken=id.slice(id.indexOf("-")+1);
    return {id:"liandong-"+shopToken,kind:"shopApi",baseUrl:"https://wzyp.cn",shopToken,name,
      shopUrl:"https://wzyp.cn/shop/"+shopToken};
  }
  const kind=kinds.get(host);
  if(!["kami","dujiao","genericHtml","unicornHtml"].includes(kind) ||
     !/^(?:[a-z0-9-]+\.)+[a-z]{2,24}$/.test(host))return;
  return {id:kind+"-"+host,kind,baseUrl:"https://"+host,name,shopUrl:"https://"+host};
}
export function nominations(sources,feed){
  const all=new Map();
  for(const s of sources){
    const v=candidate(s.id,s.host,s.name);
    if(v)all.set(v.id,{...v,legacy:s.id});
  }
  const stack=[...(feed?.products??[])];
  while(stack.length){
    const o=stack.pop();
    if(!o||typeof o!=="object")continue;
    if(!o.source_id){stack.push(...Object.values(o));continue}
    let u;
    try{u=new URL(o.url)}catch{continue}
    if(u.protocol!=="https:"||u.port||u.username||u.password||!o.title)continue;
    const v=candidate(o.source_id,u.hostname,o.source_store_name||o.source_name);
    if(!v||v.baseUrl!==u.origin)continue;
    const row=all.get(v.id)??v;
    row.proofs??=[];
    if(row.proofs.length<10)row.proofs.push({title:clean(o.title),path:u.pathname+u.search});
    all.set(v.id,row);
  }
  return [...all.values()].sort((a,b)=>Number(!!b.proofs)-Number(!!a.proofs));
}

export async function reconcile(db,entries,{apply=false,collect=collectByKind,limit=20,delay=1500,onPause}={}){
  const rows=()=>db.prepare("SELECT id,enabled,status,collector_kind,base_url,shop_url,shop_no,shop_token FROM shops").all();
  const registries=rows();
  const match=(s,c)=>s.id===c.id||s.id===c.legacy||
    (c.shopNo?numberOf(s)===c.shopNo:c.shopToken?s.shop_token===c.shopToken:
      [s.base_url,s.shop_url].some(url=>{try{return new URL(url).hostname===new URL(c.baseUrl).hostname}catch{return false}}));
  const seen=(c,all)=>all.find(s=>match(s,c));
  const stats={},details=[],cool=new Set();
  const bump=(c,outcome)=>{
    stats[outcome]=(stats[outcome]??0)+1;
    if(outcome!=="existing")details.push({id:c.id,previous:c.legacy,outcome});
  };
  let n=0,resume=0;
  for(const [index,c] of entries.entries()){
    const old=seen(c,registries);
    if(old){bump(c,!old.enabled||["disabled","unsupported"].includes(old.status)?"disabled":
      c.legacy&&old.id!==c.legacy?"alias":"existing");continue}
    if(cool.has(c.baseUrl)||db.prepare("SELECT 1 FROM shop_host_pauses WHERE host=? AND until_at>?")
      .get(new URL(c.baseUrl).host,new Date().toISOString())){bump(c,"cooldown");continue}
    if(n>=limit){bump(c,"deferred");continue}
    resume=index+1;
    if(n++ && delay)await wait(delay);
    const transport=c.shopNo?transport16688():fetch;
    let calls=0;
    const fetchImpl=async(u,opt)=>{
      if(db.prepare("SELECT 1 FROM shop_host_pauses WHERE host=? AND until_at>?").get(new URL(c.baseUrl).host,new Date().toISOString()))throw Error("paused");
      if(++calls>5||new URL(u).origin!==c.baseUrl||cool.has(c.baseUrl))throw Error("outside approved origin or budget");
      const resp=await transport(u,{...opt,redirect:"error",signal:AbortSignal.any(
        [AbortSignal.timeout(9000),opt?.signal].filter(Boolean))});
      if([401,403,429,567].includes(resp.status)||resp.headers.has("retry-after")){
        cool.add(c.baseUrl);
        const retry=resp.headers.get("retry-after")||"";
        const ms=/^\d+$/.test(retry)?Number(retry)*1000:Date.parse(retry)-Date.now();
        // A single shop's 401/403 stops this audit on that origin; it
        // does not prove a platform outage. Honour explicit limits globally.
        if(retry || [429,567].includes(resp.status)){
          onPause?.(new URL(c.baseUrl).host,Math.max(1800000,Number.isFinite(ms)?Math.min(ms,7*86400000):0));
        }
      }
      return resp;
    };
    const r=await collect({...c,platform:kindToPlatform(c.kind)},{adaptive:true,fetchImpl,maxPages:2})
      .catch(()=>({ok:false}));
    if(r.withdrawDisplay){bump(c,"withdrawn");continue}
    if(!r.ok||cool.has(c.baseUrl)){bump(c,"unreachable");continue}
    if(c.shopNo&&String(r.meta?.shopNo).toUpperCase()!==c.shopNo){bump(c,"canonical_review");continue}
    const proof=r.offers?.some(o=>{
      if(!o.sourceTitle||!(o.price>0)||o.lifecycle==="delisted")return false;
      try{
        const u=new URL(o.url);
        return u.origin===c.baseUrl && (!c.proofs||c.proofs.some(p=>p.path===u.pathname+u.search && p.title===clean(o.sourceTitle)));
      }catch{return false}
    });
    if(!proof){bump(c,"unconfirmed");continue}
    if(!apply){bump(c,"verified");continue}
    const outcome=db.transaction(()=>{
      if(seen(c,rows()))return "existing";
      const at=new Date().toISOString();
      return insertShop(db,{...c,collectorKind:c.kind,platform:kindToPlatform(c.kind),
        name:r.meta?.shopName||r.shopInfo?.name||c.name,source:"user",submittedBy:"user",
        status:"active",enabled:true,lastProbeAt:at,lastProbeOk:true,nextCollectAt:at}).action;
    }).immediate();
    bump(c,outcome);
  }
  return {stats,details,resume};
}

export async function readFeed(url){
  const res=await feedRequest(url);
  if(!res.ok)throw Error("feed unavailable");
  const chunks=[];let bytes=0;
  for await(const part of res.body){
    if((bytes+=part.byteLength)>4*1024*1024)throw Error("oversized feed");
    chunks.push(part);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const apply=process.argv.includes("--apply");
  if(process.platform!=="linux"||realpathSync(process.cwd())!=="/www/wwwroot/radar.ftuashcahs.xyz")
    throw Error("Production CLI only");
  loadEnvLocal();
  let data;
  if(enabled57()){
    const market=openMarket();
    try{data={sources:sourceRows(market)}}finally{market.close()}
  }else ({data}=await scan("data/catalog/latest.json"));
  let feed;
  try{
    const index=await readFeed("https://data.priceai.cc/latest.json");
    if(!/^https:\/\/data\.priceai\.cc\/v1\/snapshots\/[a-zA-Z0-9-]+\.json$/.test(index.snapshot_url))throw Error();
    const snapshot=await readFeed(index.snapshot_url);
    if(snapshot.stale || !Array.isArray(snapshot.products)||!snapshot.snapshot_id ||
      snapshot.snapshot_id!==index.snapshot_id || !(Math.abs(Date.now()-Date.parse(snapshot.generated_at))<86400000))throw Error();
    feed=snapshot;
  }catch(e){console.warn("FEED_UNAVAILABLE",e.cause?.code||e.name,"仅复核本站数据，未认定来源消失")}
  const db=new Database(resolveShopsDbPath(),{readonly:!apply,fileMustExist:true,timeout:5000});
  try{
    const result=await reconcile(db,nominations(data.sources,feed),{apply});
    if(apply&&enabled57()){
      result.stats.recoveryQueued=recoverDue(db);
      Object.assign(result.stats,await repairAdapters(db,collectByKind));
    }
    console.log("RECONCILE",JSON.stringify({feed:!!feed,...result.stats}));
    const dest=process.argv.find(x=>x.startsWith("--out="))?.slice(6);
    if(dest)writeFileSync(dest,JSON.stringify({...result,feedAvailable:!!feed}),{flag:"wx",mode:0o600});
  }finally{db.close()}
}
