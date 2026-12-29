import {catalogIndex, marketFloor} from "./queries";
import {offerHay,matchesDeliveryType} from "./offer-match";
import {isSelfBuiltCardShop} from "./self-built";
import {offerPassedKyc} from "./kyc";
import {exclusionTest,OFFER_PRICE_MAX_AGE_MS,OFFER_VISIBLE_MS} from "./format";
import {resolveSourcePlatform} from "@/components/catalog/source-platform-logo";
import {OFFERS_PAGE_SIZE} from "./pagination";
import type {Preferences,Mark} from "./preferences";
import type {Product,OfferWithSource} from "./types";
export type OfferWindow={items:OfferWithSource[];leaders:OfferWithSource[];total:number;live:number;matched:number;available:number};
type Filter={page?:number;type?:string;shopPlatform?:string;warrantyOnly?:boolean;kycOnly?:boolean;
  hideSelfBuilt?:boolean;minPrice?:string;maxPrice?:string;q?:string;exclude?:string[];order?:Mark|null};
type Row={rid:number;oid:string;sid:string;title:string;tags:string;price:number;seen:number;warranty:number;
  standard:number;stocked:number;pending:number;status:string;restricted:number;monthly:number};
type Key={rid:number;rank:number;price:number;seen:number;pin:number;score:number};

// Scoped to the exact SQLite snapshot. Only anonymous, unfiltered page one;
// drop at the earliest stock/visibility transition even without a publication.
const windows = new WeakMap<object, Map<string,{ until:number; data:OfferWindow }>>();

// The cards.warranty bit means long coverage, not the presence of any
// warranty. Only inspect the already eligible, filtered non-long candidates.
function noWarrantyId(db: Extract<ReturnType<typeof catalogIndex>, {market: unknown}>["market"], ids:number[]) {
  if(!ids.length)return;
  return db.prepare(`SELECT c.rid FROM cards c JOIN raw r USING(rid)
    WHERE c.rid IN (SELECT value FROM json_each(?))
    AND json_extract(r.body,'$.comparison.warranty.kind')='none'
    ORDER BY c.price,c.seen DESC,c.rid LIMIT 1`).pluck().get(JSON.stringify(ids)) as number|undefined;
}

// Unfiltered browsing is the hot path. Page IDs, counts and band winners
// stay in SQLite, not thousands of JS objects on every navigation or poll.
function plainWindow(idx: Extract<ReturnType<typeof catalogIndex>, {market: unknown}>, slug:string,
  page:number, now:number, floor:number) {
  const db=idx.market;
  const pages=windows.get(idx.sources);
  const cached=pages?.get(slug);
  if(page===1 && cached && cached.until>now)return cached.data;
  const params={slug, now, since:now-OFFER_VISIBLE_MS, live:now-OFFER_PRICE_MAX_AGE_MS, floor};
  const from=` FROM cards c WHERE hidden=0 AND slug=@slug AND seen>=@since
    AND sid IN (SELECT sid FROM sources)`;
  const unknown="(pending=1 OR sid IN (SELECT sid FROM sources WHERE failed=1))";
  const active=`(NOT ${unknown} AND seen>@live AND seen<=@now AND stocked=1 AND status!='out_of_stock')`;
  const qualified=`(${active} AND standard=1 AND stocked=1 AND price>=@floor)`;
  const totals=db.prepare(`SELECT count(*) n,count(*) FILTER(WHERE ${active}) live,
    min(CASE WHEN seen>@now THEN seen WHEN seen>@live THEN seen+@valid ELSE seen+@visible+1 END) expiry ${from}`)
    .get({...params,valid:OFFER_PRICE_MAX_AGE_MS,visible:OFFER_VISIBLE_MS}) as {n:number;live:number;expiry:number|null};
  const offset=(Math.max(1,Math.min(page,Math.ceil(totals.n/OFFERS_PAGE_SIZE)))-1)*OFFERS_PAGE_SIZE;
  const ids=db.prepare(`SELECT rid ${from}
    ORDER BY CASE WHEN ${unknown} THEN 3 WHEN status='out_of_stock' THEN 2
      WHEN ${qualified} THEN 0 ELSE 1 END,price,seen DESC,rid LIMIT @limit OFFSET @offset`)
    .pluck().all({...params,limit:OFFERS_PAGE_SIZE,offset}) as number[];
  const winners=new Map<number,number>();
  const nonLong:number[]=[];
  const top=db.prepare(`SELECT rid,warranty,monthly,restricted FROM cards WHERE slug=@slug AND hidden=0
    AND standard=1 AND stocked=1 AND pending=0 AND price>=@floor AND seen>@live AND seen<=@now
    AND sid IN (SELECT sid FROM sources WHERE failed=0) ORDER BY price,seen DESC,rid`);
  for(const row of top.iterate(params) as Iterable<Row>){
    if(!winners.has(row.warranty))winners.set(row.warranty,row.rid);
    if(row.monthly&&!winners.has(2))winners.set(2,row.rid);
    if(slug==="chatgpt-plus"&&!row.restricted&&!winners.has(3))winners.set(3,row.rid);
    if(!row.warranty)nonLong.push(row.rid);
  }
  const none=noWarrantyId(db,nonLong);
  if(none!=null)winners.set(4,none);
  const cache=new Map<number,OfferWithSource>();
  const read=(rid:number)=>{
    const hit=cache.get(rid);
    if(hit)return hit;
    const offer=idx.readRow(rid,now);
    const value={...offer,source:idx.sources.get(offer.sourceId)!};
    cache.set(rid,value);
    return value;
  };
  const data={available:totals.n, matched:totals.n, total:totals.n, live:totals.live,
    items:ids.map(read),leaders:[...new Set(winners.values())].map(read)};
  if(page===1){
    const entries=pages??new Map();
    if(entries.size>=12)entries.delete(entries.keys().next().value!);
    entries.set(slug,{until:Math.min(now+5000,totals.expiry??Infinity),data});
    windows.set(idx.sources,entries);
  }
  return data;
}


// Evaluate all filters before pagination and before computing the heading.
// Only hydrate the selected page and distinct price leaders.
export function offerWindow(p:Product,prefs:Preferences,f:Filter):OfferWindow|undefined {
  const idx=catalogIndex();
  if(!("market" in idx))return;
  const db=idx.market;
  const blocked=new Set(prefs.blocked),pins=new Set(prefs.favorites);
  const q=f.q?.trim().toLowerCase(),excluded=exclusionTest(f.exclude);
  const type=f.type==="__all__"?"":f.type,platform=f.shopPlatform==="__all__"?"":f.shopPlatform;
  const min=f.minPrice?.trim()?Number(f.minPrice):-Infinity,max=f.maxPrice?.trim()?Number(f.maxPrice):Infinity;
  const text=!!(q||f.exclude?.length||f.kycOnly||type);
  return db.transaction(()=>{
    const now=Date.now(),floor=marketFloor(p.slug,now);
    if(!text&&!platform&&!f.warrantyOnly&&!f.hideSelfBuilt&&!pins.size&&!blocked.size&&
        !f.order&&min===-Infinity&&max===Infinity) return plainWindow(idx,p.slug,f.page??1,now,floor);
    const keys:Key[]=[],best=new Map<number,Key>(),nonLong:number[]=[];
    const compare=(a:Key,b:Key)=>a.price-b.price||b.seen-a.seen;
    const nominate=(i:number,k:Key)=>{const prior=best.get(i);if(!prior||compare(k,prior)<0)best.set(i,k)};
    let matched=0,available=0,live=0;
    const fields=text?",title,tags":"";
    const sql=db.prepare(`SELECT rid,oid,sid,price,seen,warranty,standard,stocked,pending,status,monthly,restricted`+fields+
      " FROM cards WHERE hidden=0 AND slug=? AND seen>=? ORDER BY rid");
    for(const r of sql.iterate(p.slug,now-OFFER_VISIBLE_MS) as Iterable<Row>){
      const source=idx.sources.get(r.sid);
      if(!source)continue;
      available++;
      if(r.price<min||r.price>max||(f.warrantyOnly&&!r.warranty))continue;
      if(platform&&resolveSourcePlatform(source.platform,source.host)!==platform)continue;
      if(f.hideSelfBuilt&&isSelfBuiltCardShop(source))continue;
      if(text){
        const o={source,sourceTitle:r.title,tags:JSON.parse(r.tags) as string[]};
        const hay=(offerHay(o)+"\n"+source.host).toLowerCase();
        if((q&&!hay.includes(q))||excluded(hay)||(type&&!matchesDeliveryType(o,type,p.deliveryType))||
          (f.kycOnly&&!offerPassedKyc(o)))continue;
      }
      matched++;
      if(blocked.has(r.sid))continue;
      const unknown=source.collectStatus==="failed"||!!r.pending;
      const inStock=!!r.stocked&&!unknown&&r.seen<=now&&now-r.seen<OFFER_PRICE_MAX_AGE_MS&&r.status!=="out_of_stock";
      if(inStock)live++;
      const priced=inStock&&r.standard&&r.stocked&&r.price>=floor;
      const key={rid:r.rid,price:r.price,seen:r.seen,rank:unknown?3:r.status==="out_of_stock"?2:priced?0:1,
        pin:+pins.has(r.oid),score:f.order==="favorite"?prefs.favoriteCounts[r.oid]??0:f.order==="block"?prefs.blockCounts[r.sid]??0:0};
      keys.push(key);
      if(priced){
        if(!r.warranty)nonLong.push(r.rid);
        nominate(r.warranty,key);
        if(r.monthly)nominate(2,key);
        if(p.slug==="chatgpt-plus" && !r.restricted)nominate(3,key);
      }
    }
    keys.sort((a,b)=>b.pin-a.pin||b.score-a.score||a.rank-b.rank||compare(a,b));
    const offset=(Math.max(1,Math.min(f.page??1,Math.ceil(keys.length/OFFERS_PAGE_SIZE)))-1)*OFFERS_PAGE_SIZE;
    const read=({rid}:Pick<Key,"rid">)=>{
      const o=idx.readRow(rid,now);
      return {...o,source:idx.sources.get(o.sourceId)!};
    };
    const none=noWarrantyId(db,nonLong);
    const winners=new Set([...best.values()].map(row=>row.rid));
    if(none!=null)winners.add(none);
    return {available,matched,live,total:keys.length,items:keys.slice(offset,offset+OFFERS_PAGE_SIZE).map(read),
      leaders:[...winners].map(rid=>read({rid}))};
  })();
}
