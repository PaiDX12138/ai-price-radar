#!/usr/bin/env bash
# Read-only follow-up; only report.json is intended to be shared.
set -Eeuo pipefail
umask 077
cd /www/wwwroot/radar.ftuashcahs.xyz
OUT=$(mktemp -d /root/quote-v61-check-XXXXXXXX)
SINCE=$(cat /root/quote-v61-since)
small(){ nice -n 10 node --max-old-space-size=192 --max-semi-space-size=4 "$@"; }
WATCH=${1:-/root/quote-v55-watch-97sv5lmE}
if [[ ! -s "$WATCH" || -L "$WATCH" ]]; then WATCH=''; fi
BACK=$(cat /root/quote-v61-backup)
small scripts/shop-collection-status.mjs "--since=$SINCE" > "$OUT/status.json"
small scripts/shop-coverage.mjs "$OUT/private.json" >/dev/null
small scripts/stream-catalog.mjs data/catalog/market-v57.sqlite --audit "--since=$SINCE" > "$OUT/public.log"
# Only record a count. Never export kernel messages or process commands.
if command -v journalctl >/dev/null && journalctl -k --since="@$(date -d "$SINCE" +%s)" --no-pager -q 2>/dev/null |
  awk 'BEGIN{n=0} /[Kk]illed process [0-9]+/ && /[Oo]ut of memory|oom-kill/{n++} END{if(NR>0)print n;else print "null"}' > "$OUT/oom"; then :
else echo null > "$OUT/oom"; fi
pm2 jlist | node -e '
const fs=require("fs");
const apps=JSON.parse(fs.readFileSync(0,"utf8"));
function rss(pid,visited=new Set()) {
  if(!(pid>1)||visited.has(pid))return 0;
  visited.add(pid);
  try{
    const self=Number(fs.readFileSync("/proc/"+pid+"/status","utf8").match(/VmRSS:\s*(\d+)/)?.[1]||0);
    const pids=fs.readFileSync("/proc/"+pid+"/task/"+pid+"/children","utf8").trim().split(/\s+/);
    return self+pids.reduce((s,v)=>s+rss(Number(v),visited),0);
  }catch{return 0}
}
const services=apps.filter(p=>["quote-worker","quote-web-home"].includes(p.name)).map(p=>({
  service:p.name,started:p.pm2_env.pm_uptime,status:p.pm2_env.status,restarts:p.pm2_env.restart_time,treeMiB:Math.round(rss(p.pid)/1024)}));
const available=Number(fs.readFileSync("/proc/meminfo","utf8").match(/MemAvailable:\s*(\d+)/)?.[1]||0);
console.log(JSON.stringify({services,availableMiB:Math.floor(available/1024)}));' > "$OUT/memory.json"
small --input-type=module - "$OUT" "$SINCE" "$WATCH" "$BACK" <<'NODE'
import fs from "node:fs";
import {createHash} from "node:crypto";
const [dir,since,watch,back]=process.argv.slice(2);
const read=f=>fs.readFileSync(dir+"/"+f,"utf8");
const {hostPauses,platforms,lanes15mSample,priceLeaders15m,now}=JSON.parse(read("status.json"));
const {details,...coverage}=JSON.parse(read("private.json"));
const live=JSON.parse(read("public.log").split("\n").find(s=>s.startsWith("AUDIT_OK ")).slice(9));
const map=new Map(details.map(s=>[createHash("sha256").update(s.id).digest("hex"),s]));
const samples=watch?JSON.parse(fs.readFileSync(watch,"utf8")).map(({index,hash})=>{
  if(!Number.isSafeInteger(index))throw Error("invalid sample index");
  const s=map.get(hash);
  return {index,cause:s?.cause??"not_registered",counts:s?.counts,
    checkedSinceDeploy:Date.parse(s?.lastCheck)>=Date.parse(since)};
}):[];
import Database from "better-sqlite3";
import {getMeta} from "./collectors/catalog-db.mjs";
const market=new Database("data/catalog/market-v57.sqlite",{readonly:true,fileMustExist:true});
const reconciliation=getMeta(market,"maintenance60")??null;
const feeCoverage=market.prepare(`SELECT json_extract(s.body,'$.platform') AS platform,
  json_extract(r.body,'$.feeStatus') AS feeStatus,count(*) AS products,
  count(distinct c.sid) AS shops,sum(c.standard) AS comparable
  FROM cards c JOIN raw r USING(rid) JOIN sources s USING(sid)
  WHERE c.hidden=0 AND c.seen>=? GROUP BY 1,2`).all(Date.now()-86400000);
console.table(feeCoverage);
const linkedHealth=getMeta(market,"linkedHealth")??null;
console.log("联动运行状态",linkedHealth);
const focus=market.prepare(`SELECT lower(json_extract(s.body,'$.name')) AS shop,
  json_extract(r.body,'$.feeStatus') AS feeStatus, count(*) AS plusOffers,
  sum(c.stocked) AS stocked, sum(c.seen>=?) AS seen15m,
  min(case when c.stocked=1 AND c.pending=0 AND c.standard=1 AND c.seen>=?
    AND json_extract(r.body,'$.feeStatus') IN ('charged','free') then c.price end) AS comparablePrice
  FROM cards c JOIN raw r USING(rid) JOIN sources s USING(sid)
  WHERE c.hidden=0 AND c.slug='chatgpt-plus' AND s.failed=0 AND c.sid LIKE '16688-%'
    AND (lower(json_extract(s.body,'$.name')) IN ('ai聚合小铺','水水ai小铺') OR c.sid='16688-s226314')
  GROUP BY 1,2`).all(Date.now()-900000,Date.now()-3600000);
console.table(focus);
market.close();
const memory=JSON.parse(read("memory.json"));
memory.kernelOomKills=JSON.parse(read("oom"));
console.log("部署以来内核 OOM 记录数（null=未获得日志）",memory.kernelOomKills);
console.table(memory.services);
console.log("系统可用 MiB",memory.availableMiB);
const migration=JSON.parse(fs.readFileSync(back+"/migration.json","utf8"));
const report={linkedHealth,focus,feeCoverage,hostPauses,migration,memory,reconciliation,now,since,minutes:Math.floor((Date.parse(now)-Date.parse(since))/60000),
  platforms,lanes15mSample,priceLeaders15m,coverage,live,samples};
const file=dir+"/report.json";
fs.writeFileSync(file,JSON.stringify(report,null,2),{mode:0o600,flag:"wx"});
console.table(platforms.map(({platform,successful15m,scheduledDue,due,hostBlockedDue,shopCooling,leased,notChecked60m,notChecked2h})=>({platform,successful15m,scheduledDue,due,hostBlockedDue,shopCooling,leased,notChecked60m,notChecked2h})));
console.table(hostPauses);
console.table(priceLeaders15m);
console.log("当前热门报价覆盖",live.hotCoverage);
const intervals=priceLeaders15m.all;
const target=!intervals?.leaders || !(intervals.samples>=Math.max(10,intervals.leaders)) || Date.parse(now)-Date.parse(intervals.at)>300000 ?"样本不足":intervals.gapsWithin5m===intervals.samples &&
  intervals.within5m===intervals.leaders && live.hotCoverage.within5m===live.hotCoverage.buckets?"观测窗口达标":"存在超时";
console.log("同商品热门报价5分钟目标",target);
console.log("联动吞吐及热门店铺间隔",lanes15mSample.liandong??"最近15分钟无采集记录，请检查暂停与租约");
console.log("联动实际商品复查",priceLeaders15m.liandong??"样本不足");
console.log("补录核验",reconciliation??"未完成");
console.log("水水近15分钟商品行",live.freshS226314,"联动近15分钟商品行",live.freshLiandong);
console.log("仅回传脱敏文件",file);
NODE
