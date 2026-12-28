#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
WEB=quote-web-home
WORKER=quote-worker
PORT=3112
BASE="http://127.0.0.1:$PORT"
NEW=${1:?请提供目标提交 SHA}
exec 9>/root/quote-mobile-update.lock
flock -n 9 || { echo '已有更新任务，停止'; exit 1; }

die(){ echo "停止：$*" >&2; exit 1; }
pidof_pm(){ local p; p=$(pm2 pid "$1"); [[ "$p" =~ ^[1-9][0-9]*$ ]] || die "$1 不是单个在线实例"; echo "$p"; }
get(){ curl -fsS --max-time 30 -H 'X-Radar-Client-IP: 127.0.0.1' "$BASE/$1" -o "$2"; }

echo '========== 1. 核对实际运行目录、端口及版本 =========='
WP=$(pidof_pm "$WEB")
CP=$(pidof_pm "$WORKER")
LIVE=$(readlink -f "/proc/$WP/cwd")
APP=$(readlink -f "/proc/$CP/cwd")
echo "Web: $LIVE  Worker: $APP"
ss -H -lntp "sport = :$PORT" | grep -F "pid=$WP," || die '3112 不是目标 Web 监听的端口'
get '' /dev/null
[[ -s "$LIVE/.next/BUILD_ID" && ! -L "$LIVE/.next" && -s "$LIVE/.env.local" ]] || die 'Web 构建目录或环境配置不符合预期'
cd "$APP"
[[ $(git rev-parse --show-toplevel) == "$APP" && $(git branch --show-current) == main ]] || die 'Worker 工作目录不是 main 仓库根目录，不要在旧发布目录盲目拉取'
git diff --quiet HEAD -- . ":(exclude)public/brands/shops/hosts/manifest.json" ":(exclude)src/data/generated/shop-host-logos.json" || die '有未提交的跟踪文件，先处理后再更新'
CAT=$(realpath -e "$APP/data/catalog")
[[ "$CAT" == "$(realpath -e "$LIVE/data/catalog")" ]] || die 'Web 与 Worker 没有共用商品目录'
DBFILE="$CAT/market-v57.sqlite"
MARKER="$CAT/.use-v57"
[[ -s "$DBFILE" && ! -L "$DBFILE" && -f "$MARKER" && ! -L "$MARKER" ]] || die '需要已启用的 V6.0 SQLite 数据库'
free -h
df -h /root "$LIVE" "$CAT"
node -v
du -h "$DBFILE"
OLD=$(git rev-parse HEAD)
NEW=$(git rev-parse --verify "$NEW^{commit}")
git merge-base --is-ancestor "$OLD" "$NEW" || die '无法快进'
[[ "$OLD" != "$NEW" ]] || die '目标已上线，不重复发布'
[[ "$OLD" == 0c0d9a98c2fef82714568bf300399d111af04299 ]] || die '仅支持从 0c0d9a9 快进，请核对当前版本'
git diff --cached --quiet || die '有已暂存的修改'
git diff --quiet "$OLD" "$NEW" -- pnpm-lock.yaml package.json public next.config.ts scripts/reclassify-offers-once.mjs || die '依赖、静态资源或快照协议变化，需重新检查'
[[ -f "$CAT/.shop16688-aliyun-vpc" ]] || die '缺少原 VPC 标记，未改动线上服务'
[[ "$APP" == /www/wwwroot/radar.ftuashcahs.xyz && "$APP" != "$LIVE" ]] || die 'Web/Worker 目录与本机部署方式不匹配'
B=$(mktemp -d /root/quote-releases/catalog-v61-XXXXXXXX)
BACK="$B/backup"
mkdir "$BACK"
echo "独立备份与报告目录：$BACK"
[[ "$(stat -c %d "$B")" == "$(stat -c %d "$LIVE/.next")" && "$(stat -c %d "$B")" == "$(stat -c %d "$CAT")" ]] || die '构建和 Web 不在同一文件系统'
need=$(stat -c %s "$DBFILE")
if [[ -f "$DBFILE-wal" ]]; then need=$((need+$(stat -c %s "$DBFILE-wal"))); fi
for dir in "$CAT" "$BACK"; do
  avail=$(df -B1 --output=avail "$dir" | tail -n1)
  (( avail > 6*need + 1342177280 )) || die "磁盘空间不足 $dir"
done
printf '%s\n' "$OLD" > "$BACK/worker-commit"
git archive "$NEW" | tar -x -C "$B"
ln -sT "$LIVE/data" "$B/data"
for f in .env .env.local .env.production .env.production.local; do
  if [[ -f "$LIVE/$f" ]]; then cp -p "$LIVE/$f" "$B/$f"; fi
done
for f in public/brands/shops/hosts/manifest.json src/data/generated/shop-host-logos.json; do
  cp -p "$APP/$f" "$BACK/${f##*/}"
done
small(){ nice -n 10 node --max-old-space-size=192 --max-semi-space-size=4 "$@"; }
STAGE=$(mktemp -d "$CAT/.v61-stage-XXXXXXXX")
paused=0
webpaused=0
switching=0
committed=0
finish(){
  rc=$?
  trap - EXIT ERR INT TERM
  set +e
  if (( switching && !committed )) && [[ "$(git -C "$APP" rev-parse HEAD)" == "$NEW" ]]; then committed=1; fi
  if (( switching && !committed )); then
    echo '新版未通过验收，恢复旧构建和 V6.0 SQLite'
    pm2 stop "$WEB" >/dev/null 2>&1
    ok=1
    if [[ -d "$BACK/previous-next" ]]; then
      if [[ -d "$LIVE/.next" ]]; then mv -T "$LIVE/.next" "$BACK/failed-next" || ok=0; fi
      mv -T "$BACK/previous-next" "$LIVE/.next" || ok=0
    fi
    if [[ -s "$BACK/previous.sqlite" ]]; then
      for f in "$DBFILE" "$DBFILE-wal" "$DBFILE-shm"; do
        if [[ -e "$f" ]]; then mv -T "$f" "$STAGE/failed-$(basename "$f")" || ok=0; fi
      done
      if (( ok )); then mv -T "$BACK/previous.sqlite" "$DBFILE" || ok=0; fi
    fi
    if (( ok )); then pm2 restart "$WEB" || ok=0; fi
    if (( !ok )); then echo "回滚异常，保持 Worker 暂停，请检查 $BACK"; exit 1; fi
  fi
  if (( webpaused && !switching )); then pm2 restart "$WEB" || rc=1; fi
  if (( paused )); then
    echo '恢复 Worker'
    pm2 restart "$WORKER" || rc=1
  fi
  if (( rc )); then
    echo "任务失败，备份：$BACK"
    if (( committed )); then echo '新版已切换；后续检查未完成，不覆盖新采集数据。'; fi
  fi
  exit "$rc"
}
trap finish EXIT
trap 'echo "错误：第 $LINENO 行，状态 $?" >&2' ERR
trap 'exit 130' INT
trap 'exit 143' TERM

test -d "$APP/node_modules"
test -d "$LIVE/node_modules"
echo '========== 2. 暂停 Worker，备份原始商品快照 =========='
# Verify that the two PM2 services do not point at separate shop registries.
node --input-type=module - "$WP" "$CP" "$LIVE" "$APP" <<'PATHS'
import {existsSync,readFileSync,realpathSync} from "node:fs";
import {resolve} from "node:path";
import {parseEnv} from "node:util";
import {loadEnvLocal} from "./scripts/load-env-local.mjs";
import {resolveShopsDbPath} from "./collectors/shops-db.mjs";
const [, ,wp,cp,web,app]=process.argv;
function dbPath(pid,dir) {
 const pair=readFileSync("/proc/"+pid+"/environ","utf8").split("\0").find(v=>v.startsWith("SHOPS_DB_PATH="));
 const file=resolve(dir,".env.local");
 const local=existsSync(file)?parseEnv(readFileSync(file,"utf8")):{};
 return realpathSync(resolve(dir,pair?.slice("SHOPS_DB_PATH=".length)||local.SHOPS_DB_PATH||"data/shops.sqlite"));
}
loadEnvLocal();
const db=realpathSync(resolveShopsDbPath());
if(dbPath(wp,web)!==db || dbPath(cp,app)!==db) throw Error("Web / Worker / CLI 店铺数据库路径不一致，先检查 SHOPS_DB_PATH 或 data 软链");
PATHS
paused=1
pm2 stop "$WORKER"
sleep 5
for proc in /proc/[0-9]*/cwd; do
  if [[ $(readlink -f "$proc" 2>/dev/null || true) == "$APP" ]] &&
     grep -aqE 'scripts/worker[.]mjs' "${proc%/cwd}/cmdline" 2>/dev/null; then
    die '仍有 Worker 子进程，请检查 PM2 进程树'
  fi
done
[[ ! -d "/proc/$CP" ]] || die '采集进程尚未停止'
small - "$DBFILE" "$BACK/before.sqlite" <<'SQL'
const Db=require("better-sqlite3");
(async()=>{
  const db=new Db(process.argv[2],{readonly:true,fileMustExist:true});
  db.pragma("cache_size=-4096");
  await db.backup(process.argv[3]);db.close();
})().catch(e=>{console.error(e);process.exitCode=1});
SQL
free -h

node --input-type=module - "$BACK/shops.sqlite" <<'DB'
import {loadEnvLocal} from "./scripts/load-env-local.mjs";
import {openShopsDb,shopsDbExists,resolveShopsDbPath} from "./collectors/shops-db.mjs";
loadEnvLocal();
if(!shopsDbExists()) throw Error("missing shops.sqlite");
const db=openShopsDb(resolveShopsDbPath(),{readonly:true});
await db.backup(process.argv[2]);
db.close();
DB
echo '========== 3. 低内存构建；编译期间暂停 Web =========='
sqlite_check(){
  (cd "$1"; node -e 'const D=require("better-sqlite3");const db=new D(":memory:");db.prepare("select 1").get();db.close()')
}
sqlite_check "$APP"
sqlite_check "$LIVE"
(cd "$B"; npm_config_child_concurrency=1 NODE_OPTIONS='--max-old-space-size=384 --max-semi-space-size=4' pnpm install --prefer-offline --frozen-lockfile --prod=false)
# Reuse the exact working native binding; new prebuilds may require newer glibc.
test -L "$B/node_modules/better-sqlite3"
ln -sfnT "$APP/node_modules/better-sqlite3" "$B/node_modules/better-sqlite3"
sqlite_check "$B"
echo 'Web 仍在线：预采热门店铺原站费率，不提前修改商品库'
small "$B/scripts/warm-fees-v60.mjs" "$BACK/before.sqlite" "$BACK/fees.json" "$CAT/buyer-fees.json"
[[ $(pidof_pm "$WEB") == "$WP" ]] || die 'Web 进程已发生变化'
webpaused=1
pm2 stop "$WEB"
free -h
(
 cd "$B"
 export NEXT_TELEMETRY_DISABLED=1 RADAR_BUILD_HEAP_MB=832 RAYON_NUM_THREADS=1 UV_THREADPOOL_SIZE=2
 export NODE_OPTIONS=--max-semi-space-size=8
 nice -n 10 node scripts/build-server.mjs
)
test -s "$B/.next/BUILD_ID"
test -d "$B/.next/server"
test -n "$(find "$B/.next/static" -name '*.css' -size +0c -print -quit)"
NEXT_ID=$(cat "$B/.next/BUILD_ID")

echo '========== 4. 全量重分类、逐行核对、全分类 Web / SQLite 回归 =========='
export TMPDIR="$B"
(cd "$B"; small scripts/test-v60.mjs; small scripts/test-v61.mjs)
# Guard against a deployment where Git filters or line endings differ
# between git archive (Web) and the eventual checkout (Worker).
[[ "$(git config --get core.autocrlf || true)" != true ]] || die 'Linux Worker 不应开启 core.autocrlf=true'
small "$B/scripts/market-v60.mjs" "$BACK/before.sqlite" "$STAGE/market-v57.sqlite" "$BACK/migration.json" "$BACK/public.json" "$CAT/buyer-fees.json" "$BACK/fees.json"
test -s "$STAGE/market-v57.sqlite"
node - "$BACK/migration.json" <<'FEES'
const {fees,groups}=require(process.argv[2]);
if(!(fees.charged||fees.free)||!Object.values(groups).some(g=>g.eligible>0))throw Error("No confirmed fees for eligible offers");
console.log("NATIVE_FEES_OK",fees);
FEES
small "$B/scripts/test-catalog-partitions.mjs" "$BACK/public.json" "$BACK/oracle.json" > "$BACK/oracle.log" 2>&1 || die "分片回归失败：$BACK/oracle.log"
tail -n 1 "$BACK/oracle.log"
nice -n 10 node --max-old-space-size=416 --max-semi-space-size=4 "$B/scripts/test-catalog-comparison.mjs" \
  --snapshot "$BACK/public.json" --sqlite "$STAGE/market-v57.sqlite" --report "$BACK/sqlite.json" > "$BACK/sqlite.log" 2>&1 || die "SQLite 回归失败：$BACK/sqlite.log"
tail -n 1 "$BACK/sqlite.log"
grep -q '^PASS groups=131 ' "$BACK/sqlite.log" || die 'SQLite 回归失败'
node - "$BACK" <<'COMPARE'
const assert=require('node:assert/strict'),fs=require('node:fs');
const load=name=>JSON.parse(fs.readFileSync(process.argv[2]+"/"+name+".json")).sort((a,b)=>a.slug.localeCompare(b.slug));
const a=load("oracle"),b=load("sqlite");
assert.equal(a.length,131);
for(let i=0;i<a.length;i++){
  for(const k of ["slug","visible","unit","eligible","min","long"])
    assert.equal(a[i][k],b[i][k],a[i].slug+" "+k);
}
console.log("PARITY_OK 131");
COMPARE
unset TMPDIR
# Compare committed rows, metadata and sources, not mtime or just counts.
small - "$DBFILE" "$BACK/before.sqlite" <<'DB'
const D=require('better-sqlite3'),assert=require('node:assert/strict');
const db=new D(process.argv[2],{fileMustExist:true});
db.pragma("cache_size=-4096");
assert.equal(db.pragma("wal_checkpoint(TRUNCATE)")[0].busy,0);
db.prepare("ATTACH DATABASE ? AS prior").run(process.argv[3]);
for(const [t,id] of [["raw","rid"],["sources","sid"],["meta","key"]]){
  assert.equal(db.prepare("SELECT count(*) FROM main."+t).pluck().get(),db.prepare("SELECT count(*) FROM prior."+t).pluck().get());
  const field=t==="meta"?"value":"body";
  assert.ok(!db.prepare("SELECT 1 FROM main."+t+" a LEFT JOIN prior."+t+" b USING("+id+") WHERE b."+field+" IS NOT a."+field+" LIMIT 1").get(),"catalog changed during migration");
}
db.close();
DB
[[ ! -e "$DBFILE-wal" && ! -e "$DBFILE-shm" && ! -s "$STAGE/market-v57.sqlite-wal" ]] || die '检测到活跃 SQLite 连接，停止切换'
[[ $(git rev-parse HEAD) == "$OLD" && ! -d "/proc/$WP" ]] || die '线上版本发生变化'
git diff --quiet HEAD -- . ":(exclude)public/brands/shops/hosts/manifest.json" ":(exclude)src/data/generated/shop-host-logos.json" || die '工作区在发布时发生变化'

echo '========== 5. 切换 Web 和分类快照 =========='
switching=1
mv -T "$LIVE/.next" "$BACK/previous-next"
mv -T "$B/.next" "$LIVE/.next"
mv -T "$DBFILE" "$BACK/previous.sqlite"
mv -T "$STAGE/market-v57.sqlite" "$DBFILE"
webpaused=0
pm2 restart "$WEB"

echo '========== 6. 回环验收首页、CSS、分类版本及价格页面 =========='
ready=0
for i in {1..30}; do
  if curl -fsS --max-time 8 "$BASE/" -o "$BACK/home.html" && [[ -s "$BACK/home.html" ]]; then ready=1; break; fi
  sleep 2
done
(( ready )) || die 'Web 启动超时'
CSS=$(grep -oE '/_next/static/[^" ]+\.css' "$BACK/home.html" | sed -n '1p')
[[ -n "$CSS" ]] || die '首页无 CSS'
get "${CSS#/}" "$BACK/check.css"
test -s "$BACK/check.css"
for path in channels products/chatgpt-plus official api-transit; do
  get "$path" "$BACK/page.html"
  test -s "$BACK/page.html"
  echo "$path OK"
done
get "api/catalog?check=$(date +%s)" "$BACK/catalog.json"
node - "$BACK/catalog.json" "$BACK/migration.json" <<'COUNTS'
const [site,audit]=process.argv.slice(2).map(p=>JSON.parse(require('fs').readFileSync(p)));
if(!site.ok||site.isDemo||site.degraded||site.productCount!==131||site.offerCount!==audit.visible)throw Error("SQLite totals mismatch");
COUNTS
[[ $(cat "$LIVE/.next/BUILD_ID") == "$NEXT_ID" ]] || die 'BUILD_ID 不匹配'
NWP=$(pidof_pm "$WEB")

node - "$BACK/catalog.json" <<'VERIFY'
const m=JSON.parse(require("node:fs").readFileSync(process.argv[2],"utf8"));
if(m.storage!=="sqlite")throw Error("Expected sqlite");
if(m.priceMaxAgeSeconds!==3600 || m.priceReminderSeconds!==900) throw Error("price TTL mismatch");
console.log("PRICE_POLICY_OK",m.priceReminderSeconds,m.priceMaxAgeSeconds);
VERIFY
echo '========== 7. 快进 Worker，保留现有排队、失败退避及商品观测时间 =========='
[[ $(git rev-parse HEAD) == "$OLD" ]] || die '版本已变化'
git merge --ff-only "$NEW"
committed=1
[[ $(git rev-parse HEAD) == "$NEW" ]]
echo '========== 8. 恢复增量队列，由 Worker 定时核验漏店、失效及费率 =========='
printf '%s\n' "$BACK" > /root/quote-v61-backup
SINCE=$(date -u +%Y-%m-%dT%H:%M:%S.000Z)
echo "$SINCE" > "$BACK/since"
echo "$SINCE" > /root/quote-v61-since
pm2 restart "$WORKER"
sleep 6
NP=$(pidof_pm "$WORKER")
paused=0
pidof_pm "$WEB" >/dev/null
rmdir "$STAGE" || echo "迁移临时目录保留：$STAGE"
echo "CATALOG_V61_DEPLOYED $NEW"
echo "备份和日志：$BACK"
echo '========== 9. 核对 Worker 提交与网站实际读取 =========='
for i in {1..8}; do
  sleep 15
  if get "api/catalog?check=$(date +%s)" "$BACK/live.json" &&
     node - "$BACK/live.json" "$SINCE" <<'JS'
const m=JSON.parse(require("fs").readFileSync(process.argv[2]));
if(m.storage!=="sqlite"||!m.ok||m.degraded||!(Date.parse(m.generatedAt)>Date.parse(process.argv[3])))process.exit(1);
console.log("SQLITE_PUBLISHED",m.offerCount,m.generatedAt);
JS
  then break; fi
done
pm2 status
free -h
df -h "$CAT"
echo '等待累计 15 分钟输出实测报告，可断开终端，不要重复更新'
left=$(( $(date -d "$SINCE" +%s) + 900 - $(date +%s) ))
if (( left>0 )); then sleep "$left"; fi
bash scripts/check-catalog-v61.sh
[[ $(pidof_pm "$WORKER") == "$NP" ]] || die 'Worker PID 已变化，检查上面的报告'
[[ $(pidof_pm "$WEB") == "$NWP" ]] || die 'Web PID 已变化，检查上面的报告'
get "api/catalog?check=$(date +%s)" "$BACK/final.json"
node - "$BACK/final.json" "$SINCE" <<'HEALTH'
const m=JSON.parse(require('fs').readFileSync(process.argv[2]));
const t=Date.parse(m.generatedAt);
if(!m.ok||m.degraded||m.storage!=="sqlite"||!(t>Date.parse(process.argv[3])&&Date.now()-t<300000))
  throw Error("检查采集：未确认五分钟内增量发布");
HEALTH
printf '%s\n' "$NEW" > "$BACK/verified-commit"
# Keep the checkpointed pre-upgrade original for rollback. Discard only
# the redundant input copy and temporary projection after verified health.
if [[ -s "$BACK/previous.sqlite" && -s "$BACK/verified-commit" ]]; then
  rm -f -- "$BACK/before.sqlite" "$BACK/public.json"
fi
echo "CATALOG_V61_HEALTH_OK $NEW 备份：$BACK"
