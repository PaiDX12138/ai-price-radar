import Database from "better-sqlite3";
import {getMeta,sourceRows,DAY} from "./catalog-db.mjs";

// An audit is a single, read-only WAL snapshot. Never fall back to stale JSON.
export function scanMarket(path,visible,visit){
  const db=new Database(path,{readonly:true,fileMustExist:true,timeout:4000});
  try{
    db.exec("PRAGMA cache_size=-3072; PRAGMA query_only=ON");
    return db.transaction(()=>{
      if(!getMeta(db,"ready"))throw Error("Catalog incomplete");
      const header=getMeta(db,"header");
      const query=visible
        ?"SELECT body FROM cards JOIN raw USING(rid) WHERE hidden=0 AND seen>=? ORDER BY rid"
        :"SELECT body FROM raw ORDER BY rid";
      let count=0;
      for(const body of db.prepare(query).pluck().iterate(...(visible?[Date.parse(header.generatedAt)-DAY]:[]))){
        visit?.(JSON.parse(body),count++);
      }
      return {count,data:{...header,sources:sourceRows(db)}};
    })();
  }finally{db.close()}
}
