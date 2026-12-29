import assert from "node:assert/strict";
import Database from "better-sqlite3";
import {openTrends,recordTrends} from "../collectors/catalog-trends.mjs";

const market=new Database(":memory:"),history=openTrends(":memory:");
const now=Date.parse("2026-12-28T15:50:00Z");
market.exec(`CREATE TABLE meta(key,value);
CREATE TABLE cards(rid INTEGER PRIMARY KEY,sid,slug,seen,price,warranty,restricted,monthly,stocked,pending,standard,hidden,title);
CREATE TABLE sources(sid PRIMARY KEY,failed);`);
const products=["chatgpt-plus","claude-pro-month","grok-account","kiro-pro"].map(slug=>({slug}));
products.push({slug:"chatgpt-plus-shared",priceUnit:"仅展示"});
market.prepare("INSERT INTO meta VALUES('header',?)").run(JSON.stringify({products}));
const insert=market.prepare("INSERT INTO cards VALUES(null,?,?,?,?,?,?,?,?,?,?,?,?)");
function add(sid,price,{slug="chatgpt-plus",age=1000,warranty=0,restricted=0,monthly=0,stocked=1,pending=0,standard=1,hidden=0,failed=0}={}){
  market.prepare("INSERT OR IGNORE INTO sources VALUES(?,?)").run(sid,failed);
  insert.run(sid,slug,now-age,price,warranty,restricted,monthly,stocked,pending,standard,hidden,sid);
}
add("a",20,{restricted:1});add("a",22);add("b",25,{monthly:1});
add("c",30);add("d",35);add("e",40,{warranty:1});add("f",45);
for(const [i,bad] of [{stocked:0},{failed:1},{pending:1},{standard:0},{age:3600000},{age:-4000000},{hidden:1},{}].entries())add("bad"+i,.01,bad);
add("k",4.25,{slug:"kiro-pro"});
add("c",9,{slug:"claude-pro-month",warranty:1});
const read=(band="all",slug="chatgpt-plus",day="2026-12-28")=>history.prepare("SELECT low,mean,shops FROM daily WHERE slug=? AND day=? AND band=?").get(slug,day,band);
const mixed={slug:"chatgpt-plus-shared",standard:0};
add("a",31,mixed);add("a",32,mixed);add("b",40,mixed);
for(const [i,bad] of [{stocked:0},{failed:1},{pending:1},{age:3600000},{age:-1},{hidden:1},{standard:1}].entries())
  add("ref"+i,1,{...mixed,...bad});
assert.equal(recordTrends(market,history,now),9);
assert.deepEqual(read("reference",mixed.slug),{low:3100,mean:3550,shops:2});
assert.equal(read("all",mixed.slug),undefined);
assert.deepEqual(read(),{low:2000,mean:3000,shops:5});
assert.equal(read("ordinary").low,2200);
assert.equal(read("monthly").low,2500);
assert.equal(read("long").low,4000);
assert.deepEqual(read("short","kiro-pro"),{low:425,mean:425,shops:1});
assert.equal(read("short","claude-pro-month"),undefined);
assert.equal(read("all","grok-account"),undefined);
market.exec("UPDATE cards SET price=29 WHERE sid='a'");
recordTrends(market,history,now+300000);
assert.equal(read().low,2000);
recordTrends(market,history,now+600000);
assert.equal(read("all","chatgpt-plus","2026-12-29").low,2500);
recordTrends(market,history,now+36*86400000);
assert.equal(history.prepare("SELECT count(*) FROM daily").pluck().get(),0);
market.prepare("UPDATE meta SET value=? WHERE key='header'").run(JSON.stringify({products,isDemo:true}));
assert.throws(()=>recordTrends(market,history,now),/demo catalog/);
assert.equal(history.prepare("SELECT count(*) FROM daily").pluck().get(),0);
market.close();history.close();
console.log("PASS daily sampled lows, fee eligibility, 60 min expiry, outlier floor, shop dedup, variants, Beijing midnight, retention");