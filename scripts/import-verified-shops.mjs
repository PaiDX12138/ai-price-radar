// Operator reviewed HTTPS origins only. No automatic requests to feed URLs.
// Never read store data from tracked seed files or create a new registry.
import {readFileSync, realpathSync} from "node:fs";
import {isIP} from "node:net";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import Database from "better-sqlite3";
import {collectByKind} from "../collectors/dispatch.mjs";
import {loadEnvLocal} from "./load-env-local.mjs";
import {insertShop,resolveShopsDbPath} from "../collectors/shops-db.mjs";

export async function importVerified(db,rows,{apply=false,collect=collectByKind}={}){
  if(!Array.isArray(rows)||rows.length>100) throw Error("Expected up to 100 reviewed sites");
  const find=db.prepare("SELECT id,enabled,status FROM shops WHERE id=? OR lower(rtrim(base_url,'/')) IN (?,?) OR lower(rtrim(shop_url,'/')) IN (?,?) LIMIT 1");
  const all=[];
  for(const {kind,host,name,product} of rows){
    if(!["kami","dujiao"].includes(kind)||typeof host!=="string"||host.length>200||
      !/^(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,24}$/.test(host)||isIP(host)||/\.(?:local|localhost|internal)$/.test(host)||
      !/^\/(?:item|products)\/[a-zA-Z0-9_-]{1,96}$/.test(product)||!name||typeof name!=="string"||name.length>100)
      throw Error("Invalid operator manifest");
    const id=kind+"-"+host,baseUrl="https://"+host;
    const origins=[baseUrl,"http://"+host];
    const existing=()=>find.get(id,...origins,...origins);
    const prior=existing();
    if(prior){all.push({id:prior.id,status:prior.enabled&&!["disabled","unsupported"].includes(prior.status)?"existing":"disabled"});continue;}
    const fetchImpl=async(url,init)=>{
      const u=new URL(url);
      if(u.origin!==baseUrl||u.username||u.password) throw Error("unexpected origin");
      return fetch(u,{...init,redirect:"error",signal:AbortSignal.timeout(15000)});
    };
    const r=await collect({id,baseUrl,kind,name},{fetchImpl,maxPages:1}).catch(()=>({ok:false}));
    if(!r.ok||!r.offers?.some(o=>o.price>0 && o.sourceTitle && o.url===baseUrl+product)){
      all.push({id,status:r.ok?"product_unconfirmed":"probe_failed"});continue;
    }
    const status=apply?db.transaction(()=>{
      if(existing())return "existing";
      const at=new Date().toISOString();
      return insertShop(db,{id,platform:kind,collectorKind:kind,baseUrl,name,shopUrl:baseUrl,
        submittedBy:"user",source:"user",enabled:true,status:"active",lastProbeAt:at,lastProbeOk:true,nextCollectAt:at}).action;
    }).immediate():"verified";
    all.push({id,status,verifiedRows:r.offers.length});
  }
  return all;
}

if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  loadEnvLocal();
  const file=realpathSync(process.argv[2]),apply=process.argv.includes("--apply");
  if(apply && (process.platform!=="linux"||realpathSync(process.cwd())!=="/www/wwwroot/radar.ftuashcahs.xyz"||!file.startsWith("/root/")))throw Error("Apply only in production with operator manifest under /root");
  const rows=JSON.parse(readFileSync(file,"utf8"));
  const db=new Database(resolveShopsDbPath(),{fileMustExist:true,readonly:!apply,timeout:5000});
  try{
    const result=await importVerified(db,rows,{apply});
    console.log("VERIFIED_SHOPS",JSON.stringify(result));
    if(result.some(r=>!["inserted","existing","verified"].includes(r.status)))process.exitCode=2;
  }finally{db.close()}
}
