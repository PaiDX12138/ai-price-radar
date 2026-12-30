import {numberOf} from "./registry16688.mjs";
import {getMeta,meta,writer} from "./catalog-db.mjs";
import {sanitizeShopDisplayName,looksLikeAgentCodeName} from "./sanitize-shop-name.mjs";

export function setupGovernance(db){
  db.exec(`CREATE TABLE IF NOT EXISTS shop_move66(alias TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS shop_alias65(alias TEXT PRIMARY KEY, canonical TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS shop_observation65(sid TEXT PRIMARY KEY, name TEXT, previous TEXT,
      successful TEXT, last_full TEXT, last_count INTEGER, empty_streak INTEGER DEFAULT 0,
      cause TEXT, probed TEXT)`);
}

// Do not merge on display name, inventory similarity, shared domain, or seller.
export function identity(s){
  if(s.collector_kind==="shop16688"){
    if(s.platform!=="shop16688")return null;
    if(s.base_url&&!/^https:\/\/(www\.)?16688\.com\.cn\/?$/i.test(s.base_url))return null;
    const no=numberOf(s);
    return /^S\d+$/.test(no)?"16688:"+no:null;
  }
  let url;
  try {url=new URL(s.shop_url||s.base_url)}catch{return null}
  if(!/^https?:$/.test(url.protocol)||url.username||url.password)return null;
  const key=[s.platform,s.collector_kind,url.host];
  if(s.collector_kind==="shopApi"&&s.shop_token)return JSON.stringify([...key,"token",s.shop_token]);
  if(s.shop_url&&!s.shop_token&&!s.shop_no&&!url.search&&!url.hash&&url.pathname.length>1)
    return JSON.stringify([...key,"url",url.pathname.replace(/\/+$/,"")]);
  return null;
}

function errorGroup(text=""){
  if(/不存在|失效|not found/i.test(text))return "missing_link";
  if(/封禁|关闭|打烊|打样/.test(text))return "closed";
  if(/429|403|限制|forbidden|restricted|captcha/i.test(text))return "restricted";
  if(/timeout|timedout|超时/i.test(text))return "timeout";
  if(/502|503|504|upstream/i.test(text))return "upstream";
  if(/fetch failed|enotfound|econn|dns/i.test(text))return "network";
  return "failed";
}

export function observedName(name){
  if(typeof name!=="string"||looksLikeAgentCodeName(name)&&!name.replace(/对接码\s*[:：]?\s*[\w.\-]+/gi,"").trim())return null;
  const clean=sanitizeShopDisplayName(name);
  return /^(?:店铺 [a-z\d_.-]+|sms\d+|未知店铺|店铺不存在|系统错误|访问受限|error|undefined|null|店铺链接不存在)$/i.test(clean)||clean.length>180?null:clean;
}

// Called only after the lease owner has successfully committed its result.
export function trackShop(db,s,r,at){
  const good=r.ok&&!r.withdrawDisplay&&!r.displayState?.match(/closed|resting|banned/);
  const name=good?observedName(r.meta?.shopName??r.shopInfo?.nickname??r.shopInfo?.name):null;
  const full=good&&r.collectionComplete===true&&r.refreshMode!=="targeted";
  const count=full?(r.offers?.length??0):null;
  const cause=r.withdrawDisplay?"closed":!good?errorGroup(r.error):count===0?"empty":r.refreshMode!=="targeted"&&!(r.offers?.length??0)?"incomplete":null;
  const no=s.collectorKind==="shop16688"&&good&&/^S\d+$/i.test(r.meta?.shopNo||"")?r.meta.shopNo.toUpperCase():null;
  db.transaction(()=>{
    const row=db.prepare("SELECT name FROM shops WHERE id=? AND last_collect_at=? AND enabled=1").get(s.id,at);
    if(!row)return;
    db.prepare(`INSERT INTO shop_observation65(sid,name,previous,successful,last_full,last_count,empty_streak,cause)
      VALUES(@sid,@name,@previous,@successful,@full,@count,@empty,@cause)
      ON CONFLICT(sid) DO UPDATE SET name=coalesce(@name,name),previous=coalesce(@previous,previous),
        successful=coalesce(@successful,successful),last_full=coalesce(@full,last_full),
        last_count=coalesce(@count,last_count),empty_streak=CASE WHEN @empty THEN empty_streak+1
          WHEN @count>0 OR @positive THEN 0 ELSE empty_streak END,cause=@cause`)
      .run({sid:s.id,name,previous:name&&row.name!==name?row.name:null,successful:good?at:null,full:full?at:null,
        count,empty:+(count===0||cause==="incomplete"),positive:+(good&&(r.offers?.length??0)>0),cause});
    if(name||no)db.prepare("UPDATE shops SET name=coalesce(?,name),shop_no=coalesce(?,shop_no) WHERE id=?").run(name,no,s.id);
    if(count===0 || cause==="incomplete"){
      const streak=db.prepare("SELECT empty_streak FROM shop_observation65 WHERE sid=?").pluck().get(s.id);
      // Repeated partial empty responses are not proof of removal.
      const mins=cause==="incomplete" ? (streak>=4?60:streak>=2?30:5)
        : streak>=6?240:streak>=4?120:streak>=2?30:5;
      db.prepare(`UPDATE shops SET next_collect_at=? WHERE id=? AND lease_owner IS NULL
        AND coalesce(cooldown_until,'')<=?`).run(new Date(Date.parse(at)+mins*60000).toISOString(),s.id,at);
    }
  })();
}

// Archive colliding rows, retaining the most recent observation in the canonical
// shelf. Never reuse a fee policy from a different shop or timestamp a quote now.
function mergeShelf(db,alias,canonical,retire){
  db.transaction(()=>{
    const read=db.prepare("SELECT body FROM sources WHERE sid=?").pluck();
    const from=read.get(alias),to=read.get(canonical);
    const sink=writer(db);
    if(from){
      const a=JSON.parse(from),b=to?JSON.parse(to):a;
      sink.source({...b,id:canonical,listedAt:[a.listedAt,b.listedAt].filter(Boolean).sort()[0]});
    }
    db.exec("CREATE TABLE IF NOT EXISTS alias_archive65(sid TEXT,oid TEXT,body TEXT,PRIMARY KEY(sid,oid))");
    const archive=db.prepare("INSERT OR IGNORE INTO alias_archive65 VALUES(?,?,?)");
    const rows=db.prepare("SELECT rid,oid,seen,body FROM cards JOIN raw USING(rid) WHERE sid=? AND rid>? ORDER BY rid LIMIT 100");
    const find=db.prepare("SELECT rid,body,seen FROM cards JOIN raw USING(rid) WHERE sid=? AND oid=?");
    const remove=db.prepare("DELETE FROM raw WHERE rid=?");
    let last=0;
    while(true){
      const page=rows.all(alias,last);
      if(!page.length)break;
      for(const r of page){
        last=r.rid;
        if(!r.oid.startsWith(alias+"-"))throw Error("Unsupported duplicate offer identity");
        // A rotated link has its own authoritative successor inventory.
        if(retire){archive.run(alias,r.oid,r.body);remove.run(r.rid);continue}
        const o=JSON.parse(r.body);
        o.id=canonical+r.oid.slice(alias.length);o.sourceId=canonical;
        const prev=find.get(canonical,o.id);
        if(prev){
          archive.run(alias,r.oid,r.body);
          if(r.seen>prev.seen){
            archive.run(canonical,o.id,prev.body);
            sink.write(o,prev.rid);
          }
          remove.run(r.rid);
        }else sink.write(o,r.rid);
      }
    }
    db.prepare("DELETE FROM sources WHERE sid=?").run(alias);
    db.prepare("DELETE FROM meta WHERE key=?").run("fee:"+alias);
    const redirects=getMeta(db,"aliases65")??{};
    for(const k of Object.keys(redirects))if(redirects[k]===alias)redirects[k]=canonical;
    redirects[alias]=canonical;
    meta(db,"aliases65",redirects);
    const h=getMeta(db,"header");
    meta(db,"header",{...h,revision:(h.revision??0)+1});
  }).immediate();
}

// Only recover an explicitly dead public link with a unique, independently
// verified successor. No fuzzy match, product title matching or name-only joins.
function rotations(shops,market,groups,now,at){
  const candidates=new Map();
  const observation=shops.prepare("SELECT last_full,last_count,cause FROM shop_observation65 WHERE sid=?");
  for(const group of groups.values())for(const r of group){
    if(r.platform!=="liandong"||r.collector_kind!=="shopApi"||!r.shop_token||
       r.shop_url!=="https://wzyp.cn/shop/"+r.shop_token||!observedName(r.name))continue;
    if(!candidates.has(r.name))candidates.set(r.name,[]);
    candidates.get(r.name).push(r);
  }
  const current=market.prepare("SELECT oid,json_extract(body,'$.url') url FROM cards JOIN raw USING(rid) WHERE sid=? AND hidden=0 AND seen BETWEEN ? AND ? LIMIT 201");
  const previous=market.prepare("SELECT json_extract(body,'$.url') FROM cards JOIN raw USING(rid) WHERE sid=? AND oid=?").pluck();
  const moves=[];
  for(const pair of candidates.values()){
    if(pair.length!==2||pair.some(r=>r.lease_owner||r.cooldown_until>at||groups.get(identity(r))?.length!==1))continue;
    const old=pair.find(r=>r.last_collect_ok===0 && r.fail_count>=2 && /店铺链接不存在/.test(r.last_error));
    const live=pair.find(r=>r.status==="active"&&r.last_collect_ok===1&&!r.fail_count);
    if(!old||!live||old.shop_token===live.shop_token)continue;
    const obs=observation.get(live.id);
    if(!obs||obs.cause||!(Date.parse(obs.last_full)>=now-3600000)||obs.last_full>at||obs.last_count<3||obs.last_count>200)continue;
    const items=current.all(live.id,now-3600000,now);
    if(items.length!==obs.last_count||new Set(items.map(x=>x.url)).size!==items.length)continue;
    if(items.every(({oid,url})=>{
      const key=oid.slice(live.id.length+1);
      return oid===live.id+"-"+key && /^[\w-]{3,100}$/.test(key) &&
        url==="https://wzyp.cn/item/"+key && previous.get(old.id,old.id+"-"+key)===url;
    }))moves.push([live,old]);
  }
  return moves;
}

export function reconcileRegistry(shops,market,now=Date.now()){
  setupGovernance(shops);
  const groups=new Map(),stats={merged:0,rotations:0,queued:0,conflicts:0};
  const at=new Date(now).toISOString();
  const rows=shops.prepare("SELECT * FROM shops WHERE enabled=1 AND status NOT IN ('disabled','unsupported') ORDER BY listed_at,id").all();
  const ids=new Map(rows.map(r=>[r.id,r]));
  for(const row of rows){
    const key=identity(row);
    if(!key)continue;
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(row);
  }
  for(const pair of rotations(shops,market,groups,now,at))groups.set("move:"+pair[1].id,pair);
  // Persist the intent first. A crash between databases is repaired on
  // restart before taking new leases. Operator-disabled rows are never revived.
  shops.transaction(()=>{
    for(const [key,group] of groups){
      if(group.length<2||group.some(r=>r.lease_until>at))continue;
      const main=key.startsWith("move:")?group[0]:group.find(r=>r.id==="16688-"+key.slice(6).toLowerCase())??group[0];
      for(const row of group){
        if(row.id===main.id)continue;
        if(market.prepare("SELECT 1 FROM cards WHERE sid=? AND substr(oid,1,?)<>? LIMIT 1").get(row.id,row.id.length+1,row.id+"-")){
          stats.conflicts++;continue;
        }
        if(key.startsWith("move:"))shops.prepare("INSERT OR IGNORE INTO shop_move66 VALUES(?)").run(row.id);
        shops.prepare("UPDATE shop_alias65 SET canonical=? WHERE canonical=?").run(main.id,row.id);
        shops.prepare("INSERT OR REPLACE INTO shop_alias65 VALUES(?,?)").run(row.id,main.id);
        shops.prepare("UPDATE shops SET enabled=0,status='disabled',disabled_reason='merged65',lease_owner=NULL,lease_until=NULL WHERE id=?").run(row.id);
        shops.prepare("UPDATE shops SET listed_at=min(listed_at,?) WHERE id=?").run(row.listed_at,main.id);
        ids.delete(row.id);
      }
    }
  }).immediate();
  const registered=getMeta(market,"aliases65")??{};
  for(const {alias,canonical} of shops.prepare("SELECT * FROM shop_alias65").all()){
    if(registered[alias]===canonical&&!market.prepare("SELECT 1 FROM sources WHERE sid=?").get(alias))continue;
    const moved=shops.prepare("SELECT 1 FROM shop_move66 WHERE alias=?").get(alias);
    mergeShelf(market,alias,canonical,!!moved);stats.merged++;
    if(moved)stats.rotations++;
  }
  // One bounded recovery wave. Never cancel a lease, host cooldown or
  // operator decision; do not turn permanent failures into a busy loop.
  const visible=new Set(market.prepare("SELECT DISTINCT sid FROM cards WHERE hidden=0 AND seen>=? AND seen<=?").pluck().all(now-3600000,now));
  const update=shops.prepare(`UPDATE shops SET next_collect_at=? WHERE id=? AND enabled=1 AND status='active'
    AND lease_owner IS NULL AND coalesce(cooldown_until,'')<=? AND coalesce(next_collect_at,'')>? AND fail_count=0`);
  const retryOrder=[...ids.values()].sort((a,b)=>(Date.parse(a.last_collect_at)||0)-(Date.parse(b.last_collect_at)||0));
  shops.transaction(()=>{
    for(const row of retryOrder){
      if(stats.queued>=20)break;
      if(visible.has(row.id)||row.status!=="active"||row.last_collect_ok===0||Date.parse(row.last_collect_at)>now-900000)continue;
      const last=shops.prepare("SELECT probed,empty_streak,cause FROM shop_observation65 WHERE sid=?").get(row.id);
      if(last?.cause==="restricted"||last?.cause==="closed"||last?.empty_streak>=2||Date.parse(last?.probed)>now-21600000)continue;
      const due=new Date(now+stats.queued*12000).toISOString();
      if(update.run(due,row.id,at,due).changes){
        shops.prepare("INSERT INTO shop_observation65(sid,probed) VALUES(?,?) ON CONFLICT(sid) DO UPDATE SET probed=excluded.probed").run(row.id,at);
        stats.queued++;
      }
    }
  })();
  return stats;
}

// Operator-selected link rotation on PRIVATE deployment clones. Require
// independent storefront evidence in addition to the operator's mapping.
export async function verifyRotation(shops,db,from,to,probe){
  setupGovernance(shops);
  if(from===to||![from,to].every(x=>/^https:\/\/wzyp\.cn\/shop\/[\w-]{1,80}$/.test(x)))return "invalid";
  const find=shops.prepare("SELECT * FROM shops WHERE platform='liandong' AND collector_kind='shopApi' AND (shop_url=? OR shop_token=?)");
  const match=url=>find.all(url,url.split("/").pop());
  const a=match(from),b=match(to);
  if(a.length!==1||b.length!==1)return "ambiguous";
  const old=a[0],live=b[0];
  if(old.id===live.id||!old.enabled||!live.enabled||!observedName(live.name)||
     old.name!==live.name||[old,live].some(x=>x.status==="disabled"||x.status==="unsupported"||
      x.lease_until>new Date().toISOString()||x.cooldown_until>new Date().toISOString()))return "protected";
  if(old.last_collect_ok!==0||!/店铺链接不存在/.test(old.last_error))return "unconfirmed";
  const prev=await probe(from,{timeoutMs:7000}).catch(()=>null);
  if(!prev||prev.ok||!/店铺链接不存在/.test(prev.error)||/429|captcha|forbidden|受限|限制|timeout/i.test(prev.error))return "not_retired";
  const next=await probe(to,{timeoutMs:7000}).catch(()=>null);
  if(!next?.ok||next.name!==live.name)return "not_verified";
  const rows=db.prepare(`SELECT oid,url FROM cards WHERE sid=? AND hidden=0 AND seen>? LIMIT 201`).all(live.id,Date.now()-86400000);
  const prior=db.prepare("SELECT 1 FROM cards WHERE sid=? AND oid=? AND url=?");
  if(rows.length<3||rows.length>200||new Set(rows.map(o=>o.url)).size!==rows.length||
     !rows.every(o=>{
       const key=o.oid.slice(live.id.length+1);
       return o.oid===live.id+"-"+key && /^[\w-]+$/.test(key) && o.url==="https://wzyp.cn/item/"+key &&
         prior.get(old.id,old.id+"-"+key,o.url);
     }))return "inventory_mismatch";
  shops.transaction(()=>{
    shops.prepare("INSERT OR IGNORE INTO shop_move66 VALUES(?)").run(old.id);
    shops.prepare("UPDATE shop_alias65 SET canonical=? WHERE canonical=?").run(live.id,old.id);
    shops.prepare("INSERT OR REPLACE INTO shop_alias65 VALUES(?,?)").run(old.id,live.id);
    shops.prepare("UPDATE shops SET enabled=0,status='disabled',disabled_reason='merged65' WHERE id=?").run(old.id);
    shops.prepare("UPDATE shops SET listed_at=min(listed_at,?),next_collect_at=? WHERE id=?").run(old.listed_at,new Date().toISOString(),live.id);
  }).immediate();
  return "confirmed";
}
