import Database from "better-sqlite3";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Data, Sample } from "@/components/catalog/trend-series";

export function readTrends(slugs:string[], mini=false): Data {
  const today=Math.floor((Date.now()+28800000)/86400000);
  const count=mini?7:30;
  const dates=Array.from({length:count},(_,i)=>new Date((today-count+1+i)*86400000).toISOString().slice(0,10));
  const path=join(process.cwd(),"data/catalog/price-trends.sqlite");
  if(!existsSync(path))return {dates,rows:[]};
  const db=new Database(path,{readonly:true,fileMustExist:true,timeout:80});
  try{
    const rows=db.prepare(`SELECT slug,day,band,low,mean,shops,at FROM daily
      WHERE slug IN (SELECT value FROM json_each(?)) AND day BETWEEN ? AND ? ${mini?"AND band IN ('all','reference')":""} ORDER BY slug, day`)
      .all(JSON.stringify(slugs),dates[0],dates[count-1]) as Sample[];
    return {dates,rows};
  } finally {db.close()}
}

// Trend storage is optional and must never keep the product page from loading.
export function miniTrend(slug:string) {
  try {return readTrends([slug],true)}
  catch {return undefined}
}
