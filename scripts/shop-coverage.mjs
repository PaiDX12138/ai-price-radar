// Server-only, read-only streaming audit. The detailed report remains private.
import {writeFileSync} from "node:fs";
import Database from "better-sqlite3";
import {loadEnvLocal} from "./load-env-local.mjs";
import {resolveShopsDbPath} from "../collectors/shops-db.mjs";
import {shopEvidence,itemEvidence} from "../collectors/coverage.mjs";
import {scan} from "../collectors/catalog-scan.mjs";
import {scanMarket} from "../collectors/scan-market.mjs";
import {enabled57,path57} from "../collectors/catalog-db.mjs";
loadEnvLocal();
const now=Date.now(), byShop=new Map(), items={}, pending={}, platforms={}, causes={};
function add(obj,key){obj[key]=(obj[key]||0)+1;}
const walk=enabled57()?visit=>scanMarket(path57(),false,visit):visit=>scan("data/catalog/latest.json",visit);
const {data,count}=await walk(o=>{
  if (!byShop.has(o.sourceId)) byShop.set(o.sourceId,{rows:0,recent:0,explicit:0,absent:0,pending:0});
  const entry=byShop.get(o.sourceId), label=itemEvidence(o,now);
  entry.rows++;add(entry,label);add(items,label);
  if (label==="pending") add(pending,["unknown_stock","missing_from_complete_list","partial_list_unconfirmed","detail_http_error","detail_request_failed","detail_present_list_missing","detail_unconfirmed"].includes(o.lifecycleReason)?o.lifecycleReason:"unknown");
});
const db=new Database(resolveShopsDbPath(),{readonly:true,fileMustExist:true});
let shops;
try {
  shops=db.prepare("SELECT id,name,enabled,status,platform,last_error,last_collect_at,last_collect_ok,next_collect_at FROM shops").all();
}finally{db.close()}
const details=shops.map(s=>{
  const counts=byShop.get(s.id), cause=shopEvidence(s,counts,now);
  add(causes,cause);
  const p=platforms[s.platform]??={};
  add(p,cause);
  return {id:s.id,name:s.name,platform:s.platform,cause,counts,lastCheck:s.last_collect_at,next:s.next_collect_at};
});
const report={at:new Date(now).toISOString(),snapshot:data.generatedAt,count,shops:shops.length,causes,items,pending,platforms};
if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify({...report,details},null,2),{flag:"wx",mode:0o600});
console.log("COVERAGE",JSON.stringify(report));
