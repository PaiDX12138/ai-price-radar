// Run while the daemon is stopped, before taking Web offline. Read only
// local store identifiers. Do not change catalog prices or collection times.
import Database from "better-sqlite3";
import {writeFileSync} from "node:fs";
import {setTimeout as sleep} from "node:timers/promises";
import {loadEnvLocal} from "./load-env-local.mjs";
import {resolveShopsDbPath,shopRowToCollectTarget} from "../collectors/shops-db.mjs";
import {hostGates} from "../collectors/collection-scheduler.mjs";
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
const candidates=[...targets.keys()].sort((a,b)=>hot.get(a)-hot.get(b));
const until=Date.now()+105000;
const lookup=shops.prepare("SELECT * FROM shops WHERE id=? AND enabled=1 AND status='active' AND coalesce(cooldown_until,'')<=?");
const warm=[],counts={};
async function lane(host,limit){
  const stats=counts[host]={tried:0,confirmed:0};
  const is166=host==="www.16688.com.cn";
  for(const sid of candidates){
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
        result.meta={shopNo:shop.shopNo||shop.shopToken};
        result.offers=inventory(db,sid).filter(o=>targets.get(sid).has(o.id));
      }else{
        if(!shop.shopToken)continue;
        const res=await postJson(origin+"/shopApi/Shop/info",{token:shop.shopToken},{
          timeoutMs:5000,fetchImpl:async(u,init)=>{
            const r=await fetch(u,{...init,redirect:"error"});
            const retry=r.headers.get("retry-after");
            if((retry&&r.status>=400)||[429,567].includes(r.status)){
              const delay=Number.isFinite(Number(retry))?Number(retry)*1000:Date.parse(retry)-Date.now();
              gates.pause(host,Math.max(1800000,delay||0),"fee_restricted");
              await r.body?.cancel();throw Error("paused");
            }
            return r;
          }});
        if(res.code!==1 || res.data?.token!==shop.shopToken)continue;
        result.shopInfo={feePayer:res.data?.params?.default_fee_payer};
      }
      const p=await probeFee(shop,result,{}, {gates,targets:targets.get(sid)});
      if(!p?.until)continue;
      warm.push([sid,p]);stats.confirmed++;
    }catch(e){if(isWafError(e))break}
  }
}
try{
  await Promise.all([lane("wzyp.cn",18),lane("catfk.com",4),lane("www.16688.com.cn",12)]);
  console.log("NATIVE_FEE_WARM",counts);
  if(!warm.length && !candidates.some(k=>Object.hasOwn(manual,k)))throw Error("No confirmed leader fees; retaining old release");
  writeFileSync(out,JSON.stringify(warm),{flag:"wx",mode:0o600});
}finally{db.close();shops.close()}
