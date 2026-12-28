import {readFileSync,existsSync} from "node:fs";
import {marker16688,createTransport} from "./network-16688.mjs";

const approved=new Set(JSON.parse(readFileSync(new URL("../config/collectors.json",import.meta.url))).kinds
  .filter(k=>k.kind!=="shopApi"&&k.kind!=="shop16688").flatMap(k=>k.hosts??[]));
export const connectionFailure=e=>/^(?:ENOTFOUND|EAI_AGAIN|ECONNRESET|ENETUNREACH|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|TimeoutError)$/
  .test(e?.cause?.code||e?.codeName||(typeof e?.code==="string"?e.code:e?.name)||"");

// Keep the original per-shop retry budget. A retry may use the VPC resolver
// only after connection failure. No second attempt for an HTTP refusal.
export function shopTransport(source,primary=fetch,vpc=existsSync(marker16688()),create=createTransport){
  if(!vpc||!approved.has(source.host)||!source.baseUrl.startsWith("https://"))return primary;
  let retry=false,transport;
  const request=async(url,init)=>{
    const target=new URL(url);
    if(target.origin!=="https://"+source.host||target.username||target.password)return primary(url,init);
    if(retry){
      retry=false;
      transport??=await create(source.host);
      return transport(url,init);
    }
    try{return await primary(url,init)}
    catch(error){retry=connectionFailure(error)||init.signal?.reason?.name==="TimeoutError";throw error}
  };
  request.close=async()=>transport?.close();
  return request;
}

// Explicit public feed origin only. Never use a URL in an offer for DNS fallback.
export async function feedRequest(url,primary=fetch,vpc=existsSync(marker16688()),create=createTransport){
  const target=new URL(url);
  if(target.origin!=="https://data.priceai.cc"||target.username||target.password||target.search||target.hash||
     !/^\/(?:latest|v1\/snapshots\/[a-zA-Z0-9-]+)\.json$/.test(target.pathname))throw Error("Invalid feed path");
  const init=()=>({redirect:"error",signal:AbortSignal.timeout(12000)});
  // Optional operator-managed HTTPS egress for these two feed paths only.
  if(primary===fetch && process.env.PRICEAI_HTTPS_PROXY){
    const proxy=new URL(process.env.PRICEAI_HTTPS_PROXY);
    if(proxy.protocol!=="https:")throw Error("Expected HTTPS proxy");
    const {ProxyAgent,fetch:request}=await import("undici");
    const dispatcher=new ProxyAgent(proxy.href);
    try{return await request(url,{...init(),dispatcher})}
    finally{void dispatcher.close().catch(()=>{})}
  }
  try{return await primary(url,init())}
  catch(error){
    if(!vpc||!connectionFailure(error))throw error;
    const transport=await create(target.hostname);
    try{
      try{return await transport(url,init())}
      catch(next){
        if(!connectionFailure(next)||create!==createTransport)throw next;
        // Rotate public A records only on connection errors, not HTTP/TLS errors.
        return await transport(url,init());
      }
    }finally{void transport.close().catch(()=>{})}
  }
}

// Advance a bounded sample of old network failures once per maintenance cycle.
// Never reset daily rest, operator exclusions, active leases or shop/host cooldowns.
export function recoverDue(db,now=Date.now()){
  const iso=new Date(now).toISOString();
  const candidates=db.prepare(`SELECT id,base_url,last_error FROM shops WHERE status='probe_failed' AND enabled=1
    AND platform IN ('kami','dujiao','public','yunmao','shop16688','liandong') AND last_collect_at<=? AND next_collect_at>?
    AND COALESCE(cooldown_until,'')<=? AND COALESCE(lease_until,'')<=? ORDER BY last_collect_at LIMIT 120`);
  const paused=db.prepare("SELECT 1 FROM shop_host_pauses WHERE host=? AND until_at>?");
  const schedule=db.prepare("UPDATE shops SET next_collect_at=? WHERE id=? AND next_collect_at>?");
  return db.transaction(()=>{
    let count=0;
    const hosts=new Set();
    for(const row of candidates.all(new Date(now-3600000).toISOString(),iso,iso,iso)){
      if(count>=8)break;
      if(!/ETIMEDOUT|EAI_AGAIN|ENOTFOUND|ECONNRESET|ENETUNREACH|fetch failed|shop timeout|HTTP 50[234]|店铺链接不存在/i.test(row.last_error)||
          /403|429|567|401|频率|验证|禁止访问/.test(row.last_error))continue;
      let host;
      try{host=new URL(row.base_url).host}catch{continue}
      if(hosts.has(host)||paused.get(host,iso))continue;
      const due=new Date(now+count*20000).toISOString();
      if(schedule.run(due,row.id,due).changes){hosts.add(host);count++}
    }
    return count;
  }).immediate();
}

// Only repair an explicit host-to-adapter mismatch. No hostname guessing,
// token migration, redirects, or automatic reactivation of disabled shops.
export async function repairAdapters(db,collect,now=Date.now()){
  const config=JSON.parse(readFileSync(new URL("../config/collectors.json",import.meta.url)));
  const hosts=new Map();
  for(const {kind,hosts:list=[]} of config.kinds){
    for(const h of list)hosts.set(h,hosts.has(h)?null:kind);
  }
  const at=new Date(now).toISOString();
  const select=`SELECT id,base_url,collector_kind,last_error,updated_at FROM shops
    WHERE enabled=1 AND status='probe_failed' AND fail_count>=2
    AND platform IN ('kami','dujiao','public') AND COALESCE(shop_token,'')=''
    AND COALESCE(shop_no,'')='' AND COALESCE(lease_until,'')<=? AND COALESCE(cooldown_until,'')<=? ORDER BY last_collect_at`;
  const paused=db.prepare("SELECT 1 FROM shop_host_pauses WHERE host=? AND until_at>?");
  const update=db.prepare(`UPDATE shops SET collector_kind=?, platform=?,next_collect_at=?,updated_at=?
    WHERE id=? AND status='probe_failed' AND enabled=1 AND updated_at=? AND COALESCE(lease_until,'')<=?
    AND COALESCE(cooldown_until,'')<=?`);
  let checked=0,repaired=0;
  const seen=new Set();
  for(const row of db.prepare(select).all(at,at)){
    if(checked>=4)break;
    let url;
    try{url=new URL(row.base_url)}catch{continue}
    const host=url.hostname,kind=hosts.get(host);
    if(!approved.has(host)||!kind||row.collector_kind===kind||seen.has(host)||
       !["kami","dujiao","publicProductsApi","genericHtml","unicornHtml"].includes(kind)||
       url.href!=="https://"+host+"/"||paused.get(host,at)||
       /403|429|567|401|频率|验证|禁止访问|限流/.test(row.last_error))continue;
    checked++;
    seen.add(host);
    const entry={id:row.id,kind,baseUrl:url.origin,host,sourceUrl:url.origin};
    const transport=shopTransport(entry);
    let requests=0,denied=false;
    const signal=AbortSignal.timeout(12000);
    const fetchImpl=async(path,init={})=>{
      const u=new URL(path);
      if(u.origin!==url.origin||u.username||u.password||++requests>4||denied)throw Error("invalid adapter target");
      const r=await transport(path,{...init,redirect:"error",signal:AbortSignal.any([signal,init.signal].filter(Boolean))});
      if(r.headers.has("retry-after")||[401,403,429,567].includes(r.status))denied=true;
      return r;
    };
    let result;
    try{result=await collect(entry,{fetchImpl,maxPages:1})}catch{continue}
    finally{await transport.close?.()}
    if(!result?.ok||result.withdrawDisplay||denied||!result.offers?.some(o=>{
      try{return o.sourceTitle&&o.price>0&&o.lifecycle!=="delisted"&&new URL(o.url).origin===url.origin}catch{return false}
    }))continue;
    if(!paused.get(host,at))repaired+=update.run(kind,kind==="kami"||kind==="dujiao"?kind:"public",at,at,row.id,row.updated_at,at,at).changes;
  }
  return {adaptersChecked:checked,adaptersRepaired:repaired};
}