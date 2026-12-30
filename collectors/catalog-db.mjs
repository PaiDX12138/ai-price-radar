// One writer, independent read-only Web connections. A commit is a publication.
// Preserve the entire input row, including fields unknown to this version.
import Database from "better-sqlite3";
import {existsSync} from "node:fs";
import {join} from "node:path";
import {reclassifyOffer,classificationVersion} from "./persist.mjs";
import {classificationChanges} from "./shopapi-plan.mjs";
import {reconcileOffers} from "./offer-lifecycle.mjs";
import {priceCandidates} from "./shop-refresh.mjs";
import {createHash} from "node:crypto";

export const path57=()=>join(process.cwd(),"data","catalog","market-v57.sqlite");
export const enabled57=()=>existsSync(join(process.cwd(),"data","catalog",".use-v57"));
export const DAY=86400000;
export function openMarket(path=path57(),create=false) {
  if(create && existsSync(path))throw Error("Refusing to replace existing catalog");
  const db=new Database(path,{fileMustExist:!create,timeout:4000});
  try{
    db.exec("PRAGMA foreign_keys=ON; PRAGMA cache_size=-6144; PRAGMA temp_store=FILE; PRAGMA busy_timeout=4000;");
    if(create)db.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE sources (sid TEXT PRIMARY KEY, failed INTEGER NOT NULL, body TEXT NOT NULL);
      CREATE TABLE raw (rid INTEGER PRIMARY KEY, body TEXT NOT NULL);
      CREATE TABLE cards (
        rid INTEGER PRIMARY KEY REFERENCES raw ON DELETE CASCADE,
        sid TEXT NOT NULL, oid TEXT NOT NULL, slug TEXT NOT NULL, seen INTEGER NOT NULL,
        captured TEXT NOT NULL, status TEXT NOT NULL, pending INTEGER NOT NULL, hidden INTEGER NOT NULL,
        price REAL, warranty INTEGER NOT NULL, standard INTEGER NOT NULL, stocked INTEGER NOT NULL,
        monthly INTEGER NOT NULL, restricted INTEGER NOT NULL, title TEXT NOT NULL, url TEXT NOT NULL, tags TEXT NOT NULL,
        UNIQUE(sid,oid)
      );
      CREATE TABLE fee_keys(rid INTEGER PRIMARY KEY REFERENCES raw ON DELETE CASCADE, k TEXT NOT NULL, applied INTEGER NOT NULL);
      CREATE INDEX by_evidence ON fee_keys(k);
      CREATE INDEX active_fee ON fee_keys(rid) WHERE applied=1;
      CREATE INDEX per_product ON cards(slug,seen) WHERE hidden=0;
      CREATE INDEX by_id ON cards(oid);
      CREATE INDEX hot_market ON cards(slug,sid,price,seen,oid,warranty,monthly)
        WHERE hidden=0 AND pending=0 AND standard=1 AND stocked=1;
      CREATE INDEX visible_market ON cards(seen) WHERE hidden=0;
      PRAGMA user_version=57;`);
    else if(db.pragma("user_version",{simple:true})!==57 || !getMeta(db,"ready"))
      throw Error("Missing or incomplete SQLite catalog");
    db.pragma("journal_mode=WAL");
    db.exec("PRAGMA synchronous=FULL; PRAGMA wal_autocheckpoint=512; PRAGMA journal_size_limit=8388608;");
    return db;
  }catch(e){db.close();throw e}
}
export function getMeta(db,key){
  const row=db.prepare("SELECT value FROM meta WHERE key=?").get(key);
  return row && JSON.parse(row.value);
}
export function meta(db,key,value){
  db.prepare("INSERT OR REPLACE INTO meta VALUES(?,?)").run(key,JSON.stringify(value));
}
// Must match isStandardOffer in src/lib/catalog/format.ts. Verified via the
// actual Web query oracle at migration. Keep failed-shop status dynamic.
import {watchWriter} from "./fee-watch.mjs";
export function standard(o){
  return o.feeStatus!=="unknown" && o.feeStatus!=="estimated" && standardShape(o);
}
export function standardShape(o){
  const c=o.comparison;
  return !!(Number.isFinite(o.price)&&o.price>0&&/^https?:\/\/[^/\s]+/i.test(o.url??"")&&
    c?.version===5&&c.slug===o.productSlug&&c.status==="eligible"&&
    (c.slug!=="chatgpt-plus"||(c.unit==="试用成品"&&c.delivery==="account"&&c.access!=="shared"))&&
    c.unit&&c.unit!=="仅展示"&&c.reasons?.length===0&&c.warranty&&
    (c.warranty.kind==="long")===o.warranty&&(!o.warranty||c.warranty.days>=15));
}
export function writer(db){
  const watch=watchWriter(db);
  const source=db.prepare("INSERT OR REPLACE INTO sources VALUES(?,?,?)");
  const insert=db.prepare("INSERT INTO raw(body) VALUES(?)");
  const update=db.prepare("UPDATE raw SET body=? WHERE rid=?");
  const drop=db.prepare("DELETE FROM cards WHERE rid=?");
  const key=db.prepare("INSERT OR REPLACE INTO fee_keys VALUES(?,?,?)");
  const card=db.prepare("INSERT INTO cards VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  return {
    watch(rid,o){watch(rid,o,standardShape(o))},
    source(s){source.run(s.id,+(s.collectStatus==="failed"),JSON.stringify(s))},
    write(o,rid,body=JSON.stringify(o)){
      if(!o.sourceId||!o.id||!o.productSlug)throw Error("Invalid offer key");
      if(rid==null)rid=insert.run(body).lastInsertRowid;
      else { update.run(body,rid); drop.run(rid); }
      watch(rid,o,standardShape(o));
      key.run(rid,digest(o.url,o.sourceTitle),+!!o.buyerFee);
      const seen=Date.parse(o.lastSeenAt||o.capturedAt);
      card.run(rid,o.sourceId,o.id,o.productSlug,Number.isFinite(seen)?seen:0,o.capturedAt??"",
        o.status??"unknown",+(o.lifecycle==="pending"),+(o.lifecycle==="delisted"||!Number.isFinite(seen)),
        o.price??null,+!!o.warranty,+standard(o),+(["in_stock","low_stock"].includes(o.status)&&(o.stockCount==null||o.stockCount>0)),
        +!!o.comparison?.monthlyExclusive,+!!o.comparison?.restricted,o.sourceTitle??"",o.url??"",JSON.stringify(o.tags??[]));
    }
  };
}
export function sourceRows(db){
  return db.prepare("SELECT body FROM sources ORDER BY rowid").all().map(r=>JSON.parse(r.body));
}
const shopSQL="SELECT c.rid,r.body FROM cards c JOIN raw r USING(rid) WHERE c.sid=? ORDER BY c.rid";
export function inventory(db,sid){
  return Array.from(db.prepare(shopSQL).iterate(sid),r=>JSON.parse(r.body));
}
export function hotMarket(db,now=Date.now()){
  const candidates=priceCandidates(now);
  const sources=sourceRows(db);
  const failed=new Set(sources.filter(s=>s.collectStatus==="failed").map(s=>s.id));
  for(const r of db.prepare(`SELECT slug,sid,oid,price,seen,warranty,monthly,restricted,CASE WHEN slug='chatgpt-plus' THEN title ELSE '' END title
    FROM cards INDEXED BY hot_market WHERE hidden=0 AND pending=0 AND standard=1 AND stocked=1
    AND seen>? AND seen<=?`).iterate(now-DAY,now)){
    if(failed.has(r.sid))continue;
    candidates.add({sourceTitle:r.title,id:r.oid,sourceId:r.sid,productSlug:r.slug,price:r.price,status:"in_stock",
      capturedAt:new Date(r.seen).toISOString(),warranty:!!r.warranty,
      comparison:{slug:r.slug,version:5,status:"eligible",monthlyExclusive:!!r.monthly,restricted:!!r.restricted}});
  }
  const targets=new Map(), observations=new Map(),oldest=new Map();
  const {hot,leaders}=candidates.rank(sources,targets);
  const linked=new Set(sources.filter(s=>s.platform==="liandong").map(s=>s.id));
  for(const r of leaders)oldest.set(r.id,Math.min(oldest.get(r.id)??Infinity,now-r.age));
  for(const r of leaders)observations.set(JSON.stringify([r.id,r.offerId]),
    {at:now-r.age,linked:linked.has(r.id),plus:r.key.startsWith("chatgpt-plus:")});
  return {hot,targets,observations,oldest};
}

// A verified source override (basis points, including zero) takes precedence.
// Optional public reference hints are SKU + title + exact base price scoped:
// never infer fees for a platform, another SKU or a changed price.
export function feeKey(o){
  return createHash("sha256").update(JSON.stringify([o.url,o.sourceTitle,o.listedPrice??o.price])).digest("hex");
}
import {applyFee as withBuyerFee,digest} from "./fee-policy.mjs";
export {withBuyerFee};
import {nativePrice} from "./native-fees.mjs";

// Materialize IDs for one shelf only; never hold a cursor across index changes.
export function repriceShelf(db,sink,sid,stores,policy,now=Date.now()){
  const ids=db.prepare("SELECT rid FROM cards WHERE sid=?").pluck().all(sid);
  const read=db.prepare("SELECT body FROM raw WHERE rid=?").pluck();
  let changed=0;
  for(const rid of ids){
    const old=JSON.parse(read.get(rid));
    const next=nativePrice(old,stores,policy,now);
    if(next.price===old.price && old.feeStatus===next.feeStatus && old.feePayer===next.feePayer &&
       JSON.stringify(old.buyerFee)===JSON.stringify(next.buyerFee))continue;
    const o=reclassifyOffer(next);
    delete o.classified;delete o.goodsKey;
    sink.write(o,rid);changed++;
  }
  return changed;
}
export function publisher(db){
  const version=classificationVersion();
  if(getMeta(db,"header").classificationVersion!==version)throw Error("Catalog rules changed: rebuild migration first");
  const sink=writer(db), prior=db.prepare(shopSQL);
  const targetedPrior=db.prepare("SELECT c.rid,r.body FROM cards c JOIN raw r USING(rid) WHERE c.sid=? AND c.oid IN (SELECT value FROM json_each(?))");
  const getSource=db.prepare("SELECT body FROM sources WHERE sid=?");
  const remove=db.prepare("DELETE FROM raw WHERE rid IN (SELECT rid FROM cards WHERE sid=?)");
  const removeSource=db.prepare("DELETE FROM sources WHERE sid=?");
  const commit=db.transaction((done,failures,stats,removed,at)=>{
    const fees=getMeta(db,"buyerFees");
    const aliases=getMeta(db,"aliases65")??{};
    const withdrawn=new Set(removed);
    let written=0,classified=0;
    for(const sid of withdrawn){
      remove.run(sid);removeSource.run(sid);
      db.prepare("DELETE FROM meta WHERE key=?").run("fee:"+sid);
    }
    for(const item of done){
      const sid=item.sourceId;
      if(Object.hasOwn(aliases,sid)||withdrawn.has(sid)||(!item.offers.length&&!item.collectionComplete))continue;
      const keys=new Map(),old=[];
      const selected=item.targeted ? targetedPrior.iterate(sid,JSON.stringify(item.offers.map(o=>o.id))) : prior.iterate(sid);
      for(const r of selected){
        const o=JSON.parse(r.body);
        keys.set(o.id,r);
        old.push(o);
      }
      // Reconcile against the last committed shelf, not the one from
      // before a slow HTTP request. Omitted targeted pages are not misses.
      const native=fees?.version===60;
      const key="fee:"+sid,prev=native?getMeta(db,key):null;
      const policy=item.feePolicy??prev;
      if(native && item.feePolicy)meta(db,key,policy);
      const fresh=native?item.offers.map(o=>nativePrice(o,fees.stores,policy)):
        fees?item.offers.map(o=>withBuyerFee(o,fees)):item.offers;
      const next=item.targeted ? [...new Map(fresh.map(o=>[o.id,o])).values()] : reconcileOffers(old,fresh,{complete:item.collectionComplete===true,at});
      const reusable=new Set();
      classificationChanges({offers:old},next,new Set([sid]),reusable);
      for(let o of next){
        if(o.sourceId!==sid)throw Error("Cross-shop offer");
        const p=keys.get(o.id);
        if(item.targeted && p && Date.parse(o.capturedAt)<Date.parse(JSON.parse(p.body).capturedAt))continue;
        if(!reusable.has(o)){
          o=reclassifyOffer(o);delete o.classified;delete o.goodsKey;classified++;
        }
        const body=JSON.stringify(o);
        if(body===p?.body)continue;
        sink.write(o,p?.rid,body);written++;
      }
      if(native && item.feePolicy && (item.targeted || !item.collectionComplete || old.length>fresh.length) &&
        (prev?.payer!==policy.payer || prev?.conflict!==policy.conflict || prev?.bps!==policy.bps || prev?.estimate!==policy.estimate || prev?.until<=Date.now() ||
         JSON.stringify(prev?.quotes)!==JSON.stringify(policy.quotes))){
        written+=repriceShelf(db,sink,sid,fees.stores,policy);
      }
      if(next.length||old.length||item.collectionComplete)sink.source({...item.sourceMeta,id:sid,collectStatus:"ok",collectError:undefined});
    }
    for(const [sid,f] of failures){
      const row=getSource.get(sid);
      if(row)sink.source({...JSON.parse(row.body),collectStatus:"failed",collectError:f.kind,lastAttemptAt:f.at});
    }
    const header=getMeta(db,"header");
    meta(db,"header",{...header,generatedAt:at,mode:"worker",runId:stats.runId,
      revision:(header.revision??0)+1,stats:{sourcesAttempted:stats.attempted,sourcesSuccess:stats.success,
        sourcesFailed:stats.failed,classifiedThisWave:classified,rowsWritten:written}});
    return {written,classified,overlay:done.length,retained:0,catalogPath:db.name};
  });
  return (done,failures,stats,removed,at=new Date().toISOString())=>commit.immediate(done,failures,stats,removed,at);
}

export function streamDigest(db,visibleAt){
  const hash=createHash("sha256");
  const q=visibleAt==null ? "SELECT body FROM raw ORDER BY rid" :
    "SELECT body FROM raw JOIN cards USING(rid) WHERE hidden=0 AND seen>=? ORDER BY rid";
  let count=0;
  for(const r of db.prepare(q).iterate(...(visibleAt==null?[]:[visibleAt-DAY]))){
    hash.update(r.body+"\n");count++;
  }
  return {count,hash:hash.digest("hex")};
}
