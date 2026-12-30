#!/usr/bin/env bash
# V6.5 -> V6.6. Stop both writers and promote only checked, private SQLite clones.
set -Eeuo pipefail
umask 077
ROOT=/root/quote-releases
APP=/www/wwwroot/radar.ftuashcahs.xyz
WEB=quote-web-home
WORKER=quote-worker
BASE=http://127.0.0.1:3112
OLD=cea74411d6ed3626b7d783cf46b0be1aa2ebd027
NEW=${1:?请提供目标提交的完整 SHA}
die(){ echo "停止：$*" >&2; exit 1; }
pid(){
  local n
  n=$(pm2 pid "$1")
  [[ "$n" =~ ^[1-9][0-9]*$ && -d "/proc/$n" ]] || die "$1 未在线或不是单实例"
  echo "$n"
}
get(){
  curl -fsS --max-time 35 -H 'X-Radar-Client-IP: 127.0.0.1' "$BASE/$1" -o "$2" || return 1
  test -s "$2"
}
ready(){
  local i
  for i in {1..30}; do
    if get '' "$BACK/home.html"; then return 0; fi
    sleep 2
  done
  return 1
}
clean_tree(){
  [[ $(git branch --show-current) == main && $(git rev-parse HEAD) == "$OLD" ]] || die '需从 V6.5 的 cea7441 更新，请勿先 pull'
  git diff --cached --quiet || die '有已暂存的改动'
  git diff --quiet HEAD -- . ':(exclude)public/brands/shops/hosts/manifest.json' ':(exclude)src/data/generated/shop-host-logos.json' || die '存在其他代码修改'
}
check_catalog(){
  get "api/catalog?board=$(date +%s)" "$BACK/$1.json"
  node - "$BACK/$1.json" <<'CHECK'
const m=JSON.parse(require("node:fs").readFileSync(process.argv[2],"utf8"));
if(!m.ok || m.isDemo || m.degraded || m.storage!=="sqlite" || m.productCount!==131 ||
  !(m.offerCount>0) || m.priceMaxAgeSeconds!==3600 || m.priceReminderSeconds!==900)
  throw Error("商品库或报价策略异常");
console.log("SQLITE_OK",m.productCount,m.offerCount,m.generatedAt);
CHECK
}

exec 9>/root/quote-mobile-update.lock
flock -n 9 || die '已有更新任务'
echo '========== 1. 核对 V6.5、Web、Worker 及 SQLite =========='
cd "$APP"
[[ $(git rev-parse --show-toplevel) == "$APP" && $(realpath -e "$ROOT") == "$ROOT" ]]
[[ "$NEW" =~ ^[0-9a-f]{40}$ && $(git rev-parse "$NEW^") == "$OLD" ]] || die '提交不匹配'
clean_tree
# Reuse dependencies only for this exact release range.
paths=$(git diff --name-only "$OLD" "$NEW")
while IFS= read -r path; do
  case "$path" in
    collectors/catalog-db.mjs|collectors/classify.mjs|collectors/collection-scheduler.mjs) ;;
    collectors/delivery-intent.mjs|collectors/fee-probe.mjs|collectors/governance65.mjs) ;;
    collectors/native-fees.mjs|collectors/shopApi.mjs|collectors/shopapi-plan.mjs) ;;
    collectors/shops-db.mjs|scripts/test-engine-v53.mjs|scripts/test-web-v57.mjs) ;;
    scripts/worker.mjs|scripts/diagnose-v66.mjs|scripts/market-v66.mjs) ;;
    scripts/test-v66.mjs|scripts/deploy-catalog-v66.sh|src/components/catalog/offer-card.tsx) ;;
    src/components/catalog/offer-heading.tsx|src/components/catalog/price-trend-button.tsx|src/components/catalog/product-offers-panel.tsx) ;;
    src/components/catalog/trend-series.tsx|src/lib/catalog/offer-window.ts) ;;
    *) die "本次更新包含范围外的文件：$path" ;;
  esac
done <<< "$paths"
WP=$(pid "$WEB")
CP=$(pid "$WORKER")
LIVE=$(realpath -e "/proc/$WP/cwd")
[[ "$LIVE" == "$ROOT"/home-* && $(realpath -e "/proc/$CP/cwd") == "$APP" ]] || die '运行路径不匹配'
[[ -s "$LIVE/.next/BUILD_ID" && ! -L "$LIVE/.next" && -s "$LIVE/.env.local" ]]
[[ $(stat -c %d "$ROOT") == $(stat -c %d "$LIVE/.next") ]]
[[ -s data/catalog/market-v57.sqlite && -f data/catalog/.use-v57 ]]
[[ $(realpath -e data/catalog) == $(realpath -e "$LIVE/data/catalog") ]]
for file in data/catalog/price-trends.sqlite{,-wal,-shm}; do
  [[ ! -L "$file" && ( ! -e "$file" || -f "$file" ) ]] || die "趋势文件路径异常：$file"
done
ss -H -lntp 'sport = :3112' | grep -F "pid=$WP," || die '端口不匹配'
echo "Web=$LIVE  Worker=$APP"
for dir in "$LIVE" "$APP"; do
  (cd "$dir"; node -e 'const DB=require("better-sqlite3");new DB(":memory:").close();console.log(process.version,require("next/package.json").version)')
done
B=$(mktemp -d "$ROOT/catalog-v66-XXXXXXXX")
BACK="$B/backup"
BUILD="$B/build"
mkdir "$BACK" "$BUILD"
echo "备份：$BACK"
SF=$(node --input-type=module - "$WP" "$CP" "$LIVE" "$APP" <<'PATHS'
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
console.log(db);
PATHS
)
MF=$(realpath -e data/catalog)/market-v57.sqlite
[[ "$MF" != "$SF" && -s "$SF" && -s "$MF" ]] || die '数据库文件异常'
for f in "$MF" "$SF"; do
  [[ $(stat -c %d "$f") == $(stat -c %d "$ROOT") && $(stat -c %h "$f") == 1 ]] || die "备份分区或硬链接异常"
  for part in "$f"{,-wal,-shm,-journal}; do
    [[ ! -L "$part" && ( ! -e "$part" || -f "$part" ) ]] || die '数据库路径异常'
  done
done
printf '%s\n' "$SF" > "$BACK/shops-path"
check_catalog before
echo "$OLD" > "$BACK/worker-commit"

echo '========== 2. 仅回收旧版本的 Webpack 编译缓存 =========='
# Never follow a release/data link. Only pack files, never .next/server,
# static assets, databases, logs, node_modules or whole backup directories.
trim_packs(){
  local d="$1"
  [[ -d "$d" && ! -L "$d" && $(realpath -e "$d") == "$d" ]] || return 0
  [[ "$d" != "$LIVE/"* && "$d" != "$APP/"* ]] || return 0
  [[ $(stat -c %d "$d") == $(stat -c %d "$ROOT") ]] || return 0
  [[ "$d" == "$ROOT/"*"/cache/webpack" ]] || die "缓存路径异常"
  du -sh "$d"
  find "$d" -xdev -type f \( -name '*.pack' -o -name '*.pack.old' \) -delete
}
df -h "$ROOT"
shopt -s nullglob
for dir in "$ROOT"/catalog-v*-* "$ROOT"/board-v*-*; do
  [[ "$dir" =~ ^/root/quote-releases/(catalog|board)-v[0-9]+-[[:alnum:]]{8}$ ]] || continue
  [[ "$dir" != "$B" && "$dir" != "$LIVE" && -d "$dir" && ! -L "$dir" ]] || continue
  trim_packs "$dir/.next/cache/webpack"
  trim_packs "$dir/backup/previous-next/cache/webpack"
  trim_packs "$dir/backup/failed-next/cache/webpack"
  trim_packs "$dir/build/.next/cache/webpack"
done
df -h "$ROOT"
free -h
space=$(df -B1 --output=avail "$ROOT" | tail -1)
db_bytes=$(du -cb "$MF" "$SF" "$MF"-wal* "$SF"-wal* | awk 'END{print $1}')
need=$((2147483648 + 2 * db_bytes))
echo "需要 $need 字节，可用 $space 字节"
(( space >= need )) || die '清理后空间仍不足，未停服务'

echo '========== 3. 隔离准备源码，复用已安装依赖 =========='
[[ -z $(git ls-tree -r --name-only "$NEW" -- data/catalog) ]] || die '不接受内置商品库'
git archive "$NEW" | tar -x -C "$BUILD"
ln -sT "$APP/node_modules" "$BUILD/node_modules"
ln -sT "$LIVE/data" "$BUILD/data"
for f in .env .env.local .env.production .env.production.local; do
  if [[ -f "$LIVE/$f" ]]; then ln -sT "$LIVE/$f" "$BUILD/$f"; fi
done
for f in public/brands/shops/hosts/manifest.json src/data/generated/shop-host-logos.json; do
  cp -p "$APP/$f" "$BUILD/$f"
done
(
  cd "$BUILD"
  node --check scripts/worker.mjs
  node --max-old-space-size=192 scripts/test-v65.mjs
  node --max-old-space-size=192 --experimental-strip-types scripts/test-v66.mjs
  node --max-old-space-size=192 --experimental-strip-types scripts/test-board-sections.mjs
  # Validate this server's actual Node runtime and read the real market. The
  # preflight writes only to an in-memory SQLite DB, not to the shared catalog.
  node --max-old-space-size=160 --input-type=module <<'REAL'
import Database from "better-sqlite3";
import {openTrends,recordTrends} from "./collectors/catalog-trends.mjs";
const db=new Database("data/catalog/market-v57.sqlite",{readonly:true,fileMustExist:true});
const header=JSON.parse(db.prepare("SELECT value FROM meta WHERE key='header'").pluck().get());
if(header.isDemo || header.mode==="demo" || !header.products?.length)throw Error("不是线上采集数据");
const scratch=openTrends(":memory:");
console.log("REAL_SAMPLE_PREFLIGHT",recordTrends(db,scratch),header.generatedAt);
scratch.close();db.close();
REAL
)
[[ $(pid "$WEB") == "$WP" && $(pid "$WORKER") == "$CP" ]] || die '进程发生变化'
clean_tree

worker_down=0
web_down=0
switching=0
accepted=0
restore_db(){
  local file=$1 kind=$2 suffix
  [[ -f "$BACK/previous-$kind.sqlite" ]] || return 0
  for suffix in -wal -shm -journal ""; do
    if [[ -e "$file$suffix" ]]; then
      mv -T "$file$suffix" "$BACK/failed-$kind.sqlite$suffix" || return 1
    fi
  done
  mv -T "$BACK/previous-$kind.sqlite" "$file"
}
finish(){
  local rc=$? ok=1
  trap - EXIT ERR INT TERM
  set +e
  if (( switching && !accepted )) && [[ $(git -C "$APP" rev-parse HEAD) == "$NEW" ]]; then
    # Reverse our own fast-forward only, never discard local work or reset a
    # different commit. --keep leaves the two generated logo files untouched.
    pm2 stop "$WORKER" >/dev/null || ok=0
    if (( ok )) && git diff --cached --quiet && git diff --quiet HEAD -- . \
      ':(exclude)public/brands/shops/hosts/manifest.json' ':(exclude)src/data/generated/shop-host-logos.json'; then
      git reset --keep "$OLD" || ok=0
    else ok=0; fi
    worker_down=1
  fi
  if (( ok && switching && !accepted )) && [[ -d "$BACK/previous-next" ]]; then
    echo '新版未完成验收，恢复旧版 Web 构建'
    pm2 stop "$WEB" >/dev/null || ok=0
    if (( ok )) && [[ -d "$LIVE/.next" ]]; then mv -T "$LIVE/.next" "$BACK/failed-next" || ok=0; fi
    if (( ok )); then mv -T "$BACK/previous-next" "$LIVE/.next" || ok=0; fi
    web_down=1
  fi
  if (( ok && switching && !accepted )); then
    restore_db "$SF" shops && restore_db "$MF" market || ok=0
  fi
  if (( web_down && ok )); then
    pm2 restart "$WEB" >/dev/null && ready || ok=0
  fi
  if (( worker_down && ok )); then pm2 restart "$WORKER" >/dev/null || ok=0; fi
  if (( !ok )); then echo "自动恢复异常，请检查 pm2 status 和 $BACK"; rc=1; fi
  if (( rc )); then echo "任务未完成，备份：$BACK"; fi
  exit "$rc"
}
trap finish EXIT
trap 'echo "出错行 $LINENO，状态 $?" >&2' ERR
trap 'exit 130' INT
trap 'exit 143' TERM

echo '========== 4. 暂停采集与 Web，单线程低内存构建 =========='
worker_down=1
pm2 stop "$WORKER"
sleep 4
[[ ! -d "/proc/$CP" ]] || die 'Worker 尚未停止'
web_down=1
pm2 stop "$WEB"
[[ ! -d "/proc/$WP" ]] || die 'Web 尚未停止'
free -h
(
  cd "$BUILD"
  export NEXT_TELEMETRY_DISABLED=1 RADAR_BUILD_HEAP_MB=832 RAYON_NUM_THREADS=1 UV_THREADPOOL_SIZE=2
  export NODE_OPTIONS=--max-semi-space-size=8
  nice -n 10 node scripts/build-server.mjs
)
test -s "$BUILD/.next/BUILD_ID"
test -d "$BUILD/.next/server"
test -n "$(find "$BUILD/.next/static" -name '*.css' -size +0c -print -quit)"
trim_packs "$BUILD/.next/cache/webpack"
ID=$(cat "$BUILD/.next/BUILD_ID")
clean_tree

echo '========== 5. 切换 Web，检查页面、CSS 和二级筛选 =========='
echo '全量重算、店铺去重与副本完整性检查'
# Only move standalone main files once both services have exited and
# every committed WAL frame has reached the corresponding main database.
checkpoint(){
node - "$@" <<'WAL'
const Database=require("better-sqlite3");
for(const f of process.argv.slice(2)){
  const db=new Database(f,{fileMustExist:true,timeout:5000});
  if(db.pragma("wal_checkpoint(TRUNCATE)")[0].busy)throw Error("SQLite busy");
  db.close();
}
WAL
}
checkpoint "$MF" "$SF"
(
  cd "$BUILD"
  nice -n 10 node --max-old-space-size=280 --max-semi-space-size=4 scripts/market-v66.mjs \
    "$MF" "$BACK/new-market.sqlite" "$BACK/audit.json" "$SF" "$BACK/new-shops.sqlite"
  node --max-old-space-size=160 scripts/diagnose-v66.mjs "$BACK/preflight.json" "$BACK/new-market.sqlite" "$BACK/new-shops.sqlite"
)
checkpoint "$MF" "$SF" "$BACK/new-market.sqlite" "$BACK/new-shops.sqlite"
for f in "$MF" "$SF" "$BACK/new-market.sqlite" "$BACK/new-shops.sqlite"; do
  [[ -s "$f" && ! -s "$f-wal" && ! -s "$f-journal" ]] || die '数据库仍有未合并日志'
done
for f in "$MF" "$SF"; do
  [[ ! -e "$f-shm" && ! -e "$f-wal" && ! -e "$f-journal" ]] || die '仍有连接或数据库辅助文件'
done
for kind in shops market; do
  original=$MF
  if [[ "$kind" == shops ]]; then original=$SF; fi
  chmod --reference="$original" "$BACK/new-$kind.sqlite"
  chown --reference="$original" "$BACK/new-$kind.sqlite"
done
clean_tree
switching=1
mv -T "$MF" "$BACK/previous-market.sqlite"
mv -T "$BACK/new-market.sqlite" "$MF"
mv -T "$SF" "$BACK/previous-shops.sqlite"
mv -T "$BACK/new-shops.sqlite" "$SF"
mv -T "$LIVE/.next" "$BACK/previous-next"
mv -T "$BUILD/.next" "$LIVE/.next"
pm2 restart "$WEB"
web_down=0
ready || die '新 Web 启动超时'
NWP=$(pid "$WEB")
[[ $(cat "$LIVE/.next/BUILD_ID") == "$ID" ]]
get channels "$BACK/board.html"
grep -Fq 'data-section="chatgpt"' "$BACK/board.html"
grep -Fq 'data-section="other"' "$BACK/board.html"
grep -ohE '/_next/static/[a-zA-Z0-9_./-]+\.css' "$BACK/home.html" "$BACK/board.html" | sort -u > "$BACK/css.list"
test -s "$BACK/css.list"
while IFS= read -r css; do get "${css#/}" "$BACK/style.css"; done < "$BACK/css.list"
get 'channels?platform=chatgpt&section=chatgpt-plus&product=chatgpt-plus' "$BACK/plus.html"
grep -Fq 'data-section="chatgpt-plus"' "$BACK/plus.html"
if grep -Fq 'data-section="chatgpt-pro"' "$BACK/plus.html"; then die '二级筛选异常'; fi
for path in products/chatgpt-plus official api-transit; do
  get "$path" "$BACK/page.html"
  echo "$path OK"
done
get 'api/catalog/trend?slug=chatgpt-plus' "$BACK/series.json"
node - "$BACK/series.json" <<'TREND'
const t=JSON.parse(require("node:fs").readFileSync(process.argv[2]));
const items=t.sections.find(s=>s.id===t.groupId)?.items;
if(t.groupId!=="chatgpt-plus"||items?.length!==4||t.dates.length!==30||
  !t.rows.every(r=>items.some(i=>i.slug===r.slug)&&t.dates.includes(r.day)&&r.low>0))
  throw Error("趋势接口异常");
console.log("TREND_API_OK",t.sections.length,"sections",t.rows.length,"observations");
TREND
check_catalog after
[[ $(pid "$WEB") == "$NWP" ]]
echo '核对分类摘要、报价窗口及收录分类校验'
node --max-old-space-size=96 --input-type=module - "$BASE" <<'CHECKUI'
import assert from "node:assert/strict";
const post = async (path, body, status = 200) => {
  const res = await fetch(process.argv[2] + "/api/" + path, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(20000),
    headers: {"Content-Type": "application/json", "X-Radar-Client-IP": "127.0.0.1"},
    body: JSON.stringify(body)
  });
  assert.equal(res.status, status, path + ": HTTP " + res.status);
  return res.json();
};
const grid = await post("catalog/board", {platform:"chatgpt",overview:false,exclude:[]});
assert.ok(grid.rows.some(item => item.slug === "chatgpt-plus"));
const page = await post("catalog/window", {
  slug:"chatgpt-plus", page:1, type:"__all__", shopPlatform:"__all__",
  warrantyOnly:false, kycOnly:false, hideSelfBuilt:false, minPrice:"", maxPrice:"",
  q:"", exclude:[], order:null
});
assert.ok(page.items.length > 0 && page.items.length <= 24 && page.total >= page.items.length);
assert.ok(page.items.every(item => item.productSlug === "chatgpt-plus"));
// Deliberate invalid selection: rejected before any shop request or DB write.
const invalid = await post("shops/submit", {
  mode:"other", productLine:"claude", productSlug:"chatgpt-plus", url:"https://example.invalid/item/test"
}, 400);
assert.equal(invalid.code,"invalid_selection");
console.log("BOARD_UI_OK", grid.rows.length, page.items.length);
CHECKUI

echo '========== 6. 快进 main，恢复原增量采集 =========='
clean_tree
git merge --ff-only "$NEW"
[[ $(git rev-parse HEAD) == "$NEW" ]]
node --input-type=module - "$MF" <<'RULES'
import Database from "better-sqlite3";
import {classificationVersion} from "./collectors/persist.mjs";
import {getMeta} from "./collectors/catalog-db.mjs";
const db=new Database(process.argv[2],{readonly:true,fileMustExist:true});
if(getMeta(db,"header").classificationVersion!==classificationVersion())throw Error("分类规则版本与迁移库不符");
db.close();
RULES
started=$(date +%s)
pm2 restart "$WORKER"
sleep 5
NP=$(pid "$WORKER")
sleep 18
[[ $(pid "$WEB") == "$NWP" && $(pid "$WORKER") == "$NP" ]] || die '新版服务启动不稳定'
check_catalog started
worker_down=0
accepted=1
echo "$BACK" > /root/quote-catalog-v66-backup
# The previous build stays usable; compile packs are not runtime assets.
trim_packs "$BACK/previous-next/cache/webpack" || echo "旧构建缓存清理未完成"
echo "$NEW" > "$BACK/verified-commit"
echo "CATALOG_V66_DEPLOYED $NEW"
echo "旧构建：$BACK/previous-next"
pm2 status
df -h "$ROOT"
free -h
echo '========== 7. 等待真实增量发布与首批趋势样本 =========='
published=0
sampled=0
for i in {1..36}; do
  [[ $(pid "$WEB") == "$NWP" && $(pid "$WORKER") == "$NP" ]] || die '上线后 PID 发生变化，请检查 PM2'
  if (( !published )) && get "api/catalog?board=$(date +%s)" "$BACK/live.json" &&
      node - "$BACK/after.json" "$BACK/live.json" <<'PUBLISH'
const [before,live]=process.argv.slice(2).map(f=>JSON.parse(require("node:fs").readFileSync(f)));
if(!live.ok || live.isDemo || live.degraded || live.storage!=="sqlite" ||
   !(Date.parse(live.generatedAt)>Date.parse(before.generatedAt)))process.exit(1);
console.log("SQLITE_PUBLISHED",live.generatedAt);
PUBLISH
  then published=1; fi
  if (( !sampled )) && [[ -s data/catalog/price-trends.sqlite ]] &&
      node - "$started" <<'SAMPLE'
const DB=require("better-sqlite3");
const db=new DB("data/catalog/price-trends.sqlite",{readonly:true,fileMustExist:true});
const row=db.prepare("SELECT count(*) n,count(distinct slug) products,max(at) latest FROM daily WHERE at>=? AND at<=? AND low>0").get(Number(process.argv[2])*1000,Date.now());
db.close();
if(!row.n)process.exit(1);
console.log("TREND_REAL_OK",row.products,"products",row.n,"samples",new Date(row.latest).toISOString());
SAMPLE
  then sampled=1; fi
  if (( published && sampled )); then
    check_catalog verified
    node --max-old-space-size=160 scripts/diagnose-v66.mjs "$BACK/report.json"
    echo "CATALOG_V66_HEALTH_OK $NEW"
    exit 0
  fi
  sleep 10
done
echo "新版已上线，验收未完成：增量发布=$published，真实趋势=$sampled。请查看 Worker 日志，勿重复部署。"
exit 2
