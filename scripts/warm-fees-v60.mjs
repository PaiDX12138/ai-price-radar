// Run while the daemon is stopped, before taking Web offline. Read only
// local store identifiers. Do not change catalog prices or collection times.
import Database from "better-sqlite3";
import {writeFileSync} from "node:fs";
import {setTimeout as sleep} from "node:timers/promises";
import {loadEnvLocal} from "./load-env-local.mjs";
import {resolveShopsDbPath,shopRowToCollectTarget} from "../collectors/shops-db.mjs";
import {hostGates,feeCooldown} from "../collectors/collection-scheduler.mjs";
import {postJson,isWafError} from "../collectors/shopApi.mjs";
import {probeFee} from "../collectors/fee-probe.mjs";
import {hotMarket,getMeta,inventory} from "../collectors/catalog-db.mjs";
import {storeRates} from "../collectors/fee-policy.mjs";

loadEnvLocal();
const [input,out,manualFile]=process.argv.slice(2);
const db=new Database(input,{readonly:true,fileMustExist:true});
const shops=new Database(resolveShopsDbPath(),{fileMustExist:true});
const manual=storeRates(manualFile);
const gates=hostGates(shops);
const {targets,hot}=hotMarket(db,Date.parse(getMeta(db,"header").generatedAt));
// V60 excluded unquoted offers from hotMarket. Bootstrap 16688 from
// stocked candidates, not the price index, or an empty index stays empty.
export function seed16688(market,prior){
  const keys=new Map();
  const query=market.prepare(`SELECT c.sid,c.oid FROM cards c JOIN sources s USING(sid)
    WHERE c.hidden=0 AND c.pending=0 AND c.stocked=1 AND c.price>0 AND s.failed=0
    AND c.sid LIKE '16688-%' AND c.slug='chatgpt-plus'
    ORDER BY c.price,c.seen DESC`);
  for(const {sid,oid} of query.iterate()){
    if(!keys.has(sid))keys.set(sid,new Set());
    keys.get(sid).add(oid);
  }
  const preferred=market.prepare("SELECT sid FROM sources WHERE sid LIKE '16688-%' AND (lower(json_extract(body,'$.name')) IN ('ai聚合小铺','水水ai小铺') OR sid='16688-s226314')").pluck().all();
  for(const [sid,ids] of keys)prior.set(sid,ids);
  return [...new Set([...preferred.filter(id=>keys.has(id)),...keys.keys(),...prior.keys()])];
}
const ranked=[...targets.keys()].sort((a,b)=>hot.get(a)-hot.get(b));
const initial=seed16688(db,targets);
const relevant=initial.filter(id=>id.startsWith("16688-")&&!Object.hasOwn(manual,id));
const until=Date.now()+105000;
const lookup=shops.prepare("SELECT * FROM shops WHERE id=? AND enabled=1 AND status='active' AND coalesce(cooldown_until,'')<=?");
const warm=[],counts={};
async function lane(host,limit){
  const stats=counts[host]={tried:0,confirmed:0};
  const is166=host==="www.16688.com.cn";
  for(const sid of (is166?initial:ranked)){
    if(stats.tried>=limit||Date.now()>until||gates.remaining(host))break;
    const row=lookup.get(sid,new Date().toISOString());
    if(!row||row.last_collect_ok===0 || Object.hasOwn(manual,sid))continue;
    const shop=shopRowToCollectTarget(row);
    if(shop.host!==host || shop.collectorKind!==(is166?"shop16688":"shopApi"))continue;
    const origin="https://"+host;
    const result={resolvedBase:origin};
    stats.tried++;
    try{
      if(is166){
        await sleep(1000);
        result.meta={shopNo:shop.shopNo||shop.shopToken||sid.slice(6).toUpperCase()};
        result.offers=inventory(db,sid).filter(o=>targets.get(sid).has(o.id))
          .sort((a,b)=>Number(b.comparison?.status==="eligible")-Number(a.comparison?.status==="eligible"));
        if(result.offers.some(o=>o.comparison?.status==="eligible"))
          result.offers=result.offers.filter(o=>o.comparison?.status==="eligible");
      }else{
        if(!shop.shopToken)continue;
        const res=await postJson(origin+"/shopApi/Shop/info",{token:shop.shopToken},{
          timeoutMs:5000,fetchImpl:async(u,init)=>{
            const r=await fetch(u,{...init,redirect:"error"});
            const cooldown=feeCooldown(host,r);
            if(cooldown){
              gates.pause(host,cooldown,"fee_http_"+r.status);
              await r.body?.cancel();throw Error("paused");
            }
            return r;
          }});
        if(res.code!==1 || res.data?.token!==shop.shopToken)continue;
        result.shopInfo={feePayer:res.data?.params?.default_fee_payer};
      }
      const p=await probeFee(shop,result,{}, {gates,targets:targets.get(sid)});
      if(!p?.until){
        const code=p?.error||"unavailable";stats[code]=(stats[code]??0)+1;continue;
      }
      warm.push([sid,p]);stats.confirmed++;
    }catch(e){stats.errors=(stats.errors??0)+1;if(isWafError(e))break}
  }
}
try{
  await Promise.all([lane("wzyp.cn",18),lane("catfk.com",4),lane("www.16688.com.cn",12)]);
  console.log("NATIVE_FEE_WARM",counts);
  if(relevant.length && !counts["www.16688.com.cn"].confirmed)
    throw Error("No successful 16688 quote; old site retained. Check host cooldown and VPC.");
  if(!warm.length && !initial.some(k=>Object.hasOwn(manual,k)))throw Error("No confirmed leader fees; retaining old release");
  writeFileSync(out,JSON.stringify(warm),{flag:"wx",mode:0o600});
}finally{db.close();shops.close()}
