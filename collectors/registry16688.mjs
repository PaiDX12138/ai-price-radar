import { readFileSync } from "node:fs";
import { insertShop, listShops } from "./shops-db.mjs";

const origin = "https://www.16688.com.cn";
export const seeds = JSON.parse(readFileSync(new URL("../config/sources.16688.json",import.meta.url),"utf8")).sources;
const aliases = new Map(seeds.flatMap(s=>(s.aliases || []).map(alias=>[alias.toUpperCase(),s.shopNo])));
const canonical = no => aliases.get(no) ?? no;
export const numberOf = row => canonical(String(row.shop_no || row.shop_url?.match(/\/shop\/([\w-]+)/)?.[1] || "").toUpperCase());

export function sync16688(db, entries = seeds) {
  return db.transaction(() => {
    const rows = listShops(db);
    const ids = new Map(rows.map(r => [r.id,r]));
    const known = new Set(rows.filter(r=>r.collector_kind==="shop16688").map(numberOf));
    const stats = { inserted:0, existing:0, repaired:0, conflict:0 };
    for (const entry of entries) {
      if (entry.enabled === false) continue;
      const key = String(entry.shopNo || "").toUpperCase();
      if (!/^[A-Z0-9_-]+$/.test(key) || entry.baseUrl!==origin || !/^16688-[\w-]+$/i.test(entry.id)) throw Error("Invalid public shop configuration");
      const old = ids.get(entry.id);
      if (old && (old.collector_kind!=="shop16688" || numberOf(old) && numberOf(old)!==key)) {
        stats.conflict++; continue;
      }
      if (old && old.enabled && !old.shop_no && (numberOf(old)===key || !known.has(key))) {
        db.prepare("UPDATE shops SET shop_no=? WHERE id=?").run(entry.shopNo,entry.id);
        stats.repaired++;
      }
      if (old || known.has(key)) { stats.existing++; continue; }
      insertShop(db,{id:entry.id, name:entry.name, collectorKind:"shop16688", platform:"shop16688",
        baseUrl:origin, shopUrl:origin+"/shop/"+entry.shopNo, shopNo:entry.shopNo, nextCollectAt:new Date().toISOString(), enabled:true, status:"active"});
      known.add(key);
      stats.inserted++;
    }
    return stats;
  })();
}
