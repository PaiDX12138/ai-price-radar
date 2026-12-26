#!/usr/bin/env bash
# Read-only follow-up; only report.json is intended to be shared.
set -Eeuo pipefail
umask 077
cd /www/wwwroot/radar.ftuashcahs.xyz
OUT=$(mktemp -d /root/quote-v56-check-XXXXXXXX)
SINCE=$(cat /root/quote-v56-since)
small(){ nice -n 10 node --max-old-space-size=192 --max-semi-space-size=4 "$@"; }
WATCH=${1:-/root/quote-v55-watch-97sv5lmE}
if [[ ! -s "$WATCH" || -L "$WATCH" ]]; then WATCH=''; fi
BACK=$(cat /root/quote-v56-backup)
small scripts/shop-collection-status.mjs "--since=$SINCE" > "$OUT/status.json"
small scripts/shop-coverage.mjs "$OUT/private.json" >/dev/null
small scripts/stream-catalog.mjs data/catalog/public.json --audit "--since=$SINCE" > "$OUT/public.log"
small --input-type=module - "$OUT" "$SINCE" "$WATCH" "$BACK" <<'NODE'
import fs from "node:fs";
import {createHash} from "node:crypto";
const [dir,since,watch,back]=process.argv.slice(2);
const read=f=>fs.readFileSync(dir+"/"+f,"utf8");
const {platforms,lanes15mSample,priceLeaders15m,now}=JSON.parse(read("status.json"));
const {details,...coverage}=JSON.parse(read("private.json"));
const live=JSON.parse(read("public.log").split("\n").find(s=>s.startsWith("AUDIT_OK ")).slice(9));
const map=new Map(details.map(s=>[createHash("sha256").update(s.id).digest("hex"),s]));
const samples=watch?JSON.parse(fs.readFileSync(watch,"utf8")).map(({index,hash})=>{
  if(!Number.isSafeInteger(index))throw Error("invalid sample index");
  const s=map.get(hash);
  return {index,cause:s?.cause??"not_registered",counts:s?.counts,
    checkedSinceDeploy:Date.parse(s?.lastCheck)>=Date.parse(since)};
}):[];
const records=back+"/reconcile.json";
const verified=fs.existsSync(records)?JSON.parse(fs.readFileSync(records,"utf8")):null;
const reconciliation=verified?{feedAvailable:verified.feedAvailable,...verified.stats}:null;
const report={reconciliation,now,since,minutes:Math.floor((Date.parse(now)-Date.parse(since))/60000),
  platforms,lanes15mSample,priceLeaders15m,coverage,live,samples};
const file=dir+"/report.json";
fs.writeFileSync(file,JSON.stringify(report,null,2),{mode:0o600,flag:"wx"});
console.table(platforms.map(({platform,successful15m,due,notChecked2h})=>({platform,successful15m,due,notChecked2h})));
console.table(priceLeaders15m);
console.log("联动吞吐及热门店铺间隔",lanes15mSample.liandong);
console.log("补录核验",reconciliation??"未完成");
console.log("水水近15分钟商品行",live.freshS226314,"联动近15分钟商品行",live.freshLiandong);
console.log("仅回传脱敏文件",file);
NODE
