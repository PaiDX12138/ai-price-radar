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

// Evaluate all filters before pagination and before computing the heading.
// Only hydrate 24 selected offers and up to three winners, never the shelf.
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
    const keys:Key[]=[],best=new Map<number,Key>();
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
      const inStock=!unknown&&r.seen<=now&&now-r.seen<OFFER_PRICE_MAX_AGE_MS&&r.status!=="out_of_stock";
      if(inStock)live++;
      const priced=inStock&&r.standard&&r.stocked&&r.price>=floor;
      const key={rid:r.rid,price:r.price,seen:r.seen,rank:unknown?3:r.status==="out_of_stock"?2:priced?0:1,
        pin:+pins.has(r.oid),score:f.order==="favorite"?prefs.favoriteCounts[r.oid]??0:f.order==="block"?prefs.blockCounts[r.sid]??0:0};
      keys.push(key);
      if(priced){
        nominate(r.warranty,key);
        if(r.monthly)nominate(2,key);
        if(p.slug==="chatgpt-plus" && !r.restricted)nominate(3,key);
      }
    }
    keys.sort((a,b)=>b.pin-a.pin||b.score-a.score||a.rank-b.rank||compare(a,b));
    const offset=(Math.max(1,Math.min(f.page??1,Math.ceil(keys.length/OFFERS_PAGE_SIZE)))-1)*OFFERS_PAGE_SIZE;
    const read=({rid}:Key)=>{
      const o=idx.readRow(rid,now);
      return {...o,source:idx.sources.get(o.sourceId)!};
    };
    return {available,matched,live,total:keys.length,items:keys.slice(offset,offset+OFFERS_PAGE_SIZE).map(read),
      leaders:[...new Map([...best.values()].map(r=>[r.rid,r])).values()].map(read)};
  })();
}
