import Database from "better-sqlite3";
import {join} from "node:path";
import {OFFER_PRICE_MAX_AGE_MS, OFFER_VISIBLE_MS, priceFloors} from "../src/lib/catalog/format.ts";

export function openTrends(file=join(process.cwd(),"data","catalog","price-trends.sqlite")) {
  const db=new Database(file,{timeout:1000});
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA cache_size=-1024; PRAGMA synchronous=NORMAL;
    CREATE TABLE IF NOT EXISTS daily(
      slug TEXT NOT NULL, day TEXT NOT NULL, band TEXT NOT NULL,
      low INTEGER NOT NULL, mean INTEGER NOT NULL, shops INTEGER NOT NULL, at INTEGER NOT NULL,
      PRIMARY KEY(slug,day,band)
    ) WITHOUT ROWID;`);
  return db;
}

// Only replace the paired mean when the daily low changes (or is matched).
// All stored prices are integer fen. Each source has one vote in each band.
export function recordTrends(market, history, now=Date.now()) {
  const date=t=>new Date(t+8*3600000).toISOString().slice(0,10);
  const day=date(now);
  const rows=market.prepare(`SELECT c.sid,c.price,c.seen,c.warranty,c.monthly,c.restricted,
    CASE WHEN c.slug='chatgpt-plus' THEN c.title ELSE '' END title
    FROM cards c JOIN sources s USING(sid)
    WHERE c.slug=? AND c.hidden=0 AND c.standard=1 AND c.stocked=1 AND c.pending=0
    AND s.failed=0 AND c.seen BETWEEN ? AND ? ORDER BY c.rid`);
  // Mixed specifications never enter the comparable bands. Record a separate
  // in-stock reference using the same eligibility window as the board range.
  const references=market.prepare(`SELECT c.sid,MIN(c.price) price
    FROM cards c JOIN sources s USING(sid)
    WHERE c.slug=? AND c.hidden=0 AND c.standard=0 AND c.stocked=1 AND c.pending=0
    AND s.failed=0 AND c.price>0 AND c.seen>? AND c.seen<=?
    GROUP BY c.sid ORDER BY price LIMIT 5`);
  const samples=market.transaction(()=>{
    const result=[];
    function sample(slug,key,prices){
      const mean=Math.round(prices.reduce((a,b)=>a+b,0)/prices.length);
      result.push([slug,day,key,prices[0],mean,prices.length,now]);
    }
    const header=JSON.parse(market.prepare("SELECT value FROM meta WHERE key='header'").pluck().get());
    if(header.isDemo || header.mode==="demo") throw Error("Refusing to sample a demo catalog");
    const products=header.products;
    for(const {slug,priceUnit} of products) {
      if(priceUnit==="仅展示") {
        const prices=references.all(slug,now-OFFER_PRICE_MAX_AGE_MS,now).map(r=>Math.round(r.price*100));
        if(prices.length) sample(slug,"reference",prices);
        continue;
      }
      const minima=new Map(), votes=[], active=[];
      for(const r of rows.iterate(slug,now-OFFER_VISIBLE_MS,now)){
        minima.set(r.sid,Math.min(minima.get(r.sid)??Infinity,r.price));
        if(slug==="chatgpt-plus") votes.push({sourceId:r.sid,sourceTitle:r.title,price:r.price,productSlug:slug});
        if(now-r.seen<OFFER_PRICE_MAX_AGE_MS) active.push(r);
      }
      if(!active.length) continue;
      const floor=priceFloors(new Map([[slug,minima]]),votes).get(slug)??0;
      const bands=new Map();
      function add(key,r){
        if(!bands.has(key)) bands.set(key,new Map());
        const shops=bands.get(key);
        shops.set(r.sid,Math.min(shops.get(r.sid)??Infinity,Math.round(r.price*100)));
      }
      for(const r of active){
        if(r.price<floor) continue;
        add("all",r);
        if(slug==="chatgpt-plus"){
          if(!r.restricted) add("ordinary",r);
          if(r.monthly) add("monthly",r);
        } else if(!r.warranty) add("short",r);
        if(r.warranty) add("long",r);
      }
      for(const [key,shops] of bands) {
        const prices=[...shops.values()].sort((a,b)=>a-b).slice(0,5);
        sample(slug,key,prices);
      }
    }
    return result;
  })();
  const upsert=history.prepare(`INSERT INTO daily VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(slug,day,band) DO UPDATE SET low=excluded.low,mean=excluded.mean,shops=excluded.shops,at=excluded.at
    WHERE excluded.low<=daily.low AND excluded.at>=daily.at`);
  history.transaction(()=>{
    for(const row of samples)upsert.run(...row);
    history.prepare("DELETE FROM daily WHERE day<?").run(date(now-34*86400000));
  })();
  return samples.length;
}
