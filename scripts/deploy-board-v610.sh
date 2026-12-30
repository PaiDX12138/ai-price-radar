#!/usr/bin/env bash
# Web-only release from V6.9. Run a copy extracted from the target commit
# before updating the checkout. Never migrate data or enqueue a full crawl.
set -Eeuo pipefail
umask 077
ROOT=/root/quote-releases
APP=/www/wwwroot/radar.ftuashcahs.xyz
WEB=quote-web-home
WORKER=quote-worker
BASE=http://127.0.0.1:3112
OLD=afc08024626391ff21e75b4706265cdfe824aa77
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
  [[ $(git branch --show-current) == main && $(git rev-parse HEAD) == "$OLD" ]] || die '需从 V6.9 的 afc0802 更新，请勿先 pull'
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
echo '========== 1. 核对 V6.9、Web、Worker 及 SQLite =========='
cd "$APP"
[[ $(git rev-parse --show-toplevel) == "$APP" && $(realpath -e "$ROOT") == "$ROOT" ]]
[[ "$NEW" =~ ^[0-9a-f]{40}$ && $(git rev-parse "$NEW^") == "$OLD" ]] || die '提交不匹配'
git merge-base --is-ancestor "$NEW" origin/main || die "目标不在 origin/main"
clean_tree
# This shortcut is valid only for the Web-only diff, with unchanged runtime dependencies.
WP=$(pid "$WEB")
CP=$(pid "$WORKER")
LIVE=$(realpath -e "/proc/$WP/cwd")
[[ "$LIVE" == "$ROOT"/home-* && $(realpath -e "/proc/$CP/cwd") == "$APP" ]] || die '运行路径不匹配'
[[ -s "$LIVE/.next/BUILD_ID" && ! -L "$LIVE/.next" && -s "$LIVE/.env.local" ]]
[[ $(stat -c %d "$ROOT") == $(stat -c %d "$LIVE/.next") ]]
[[ -s data/catalog/market-v57.sqlite && -f data/catalog/.use-v57 ]]
[[ $(realpath -e data/catalog) == $(realpath -e "$LIVE/data/catalog") ]]
ss -H -lntp 'sport = :3112' | grep -F "pid=$WP," || die '端口不匹配'
echo "Web=$LIVE  Worker=$APP"
for dir in "$LIVE" "$APP"; do
  (cd "$dir"; node -e 'const DB=require("better-sqlite3");new DB(":memory:").close();console.log(process.version,require("next/package.json").version)')
done
B=$(mktemp -d "$ROOT/board-v610-XXXXXXXX")
BACK="$B/backup"
BUILD="$B/build"
mkdir "$BACK" "$BUILD"
echo "备份：$BACK"
echo "$BACK" > /root/quote-board-v610-backup
git diff --no-renames --name-only -z "$OLD" "$NEW" > "$BACK/paths"
test -s "$BACK/paths"
while IFS= read -r -d '' path; do
  case "$path" in
    'src/components/catalog/price-trend-button.tsx') ;;
    'src/components/catalog/price-trend.tsx') ;;
    'src/components/catalog/trend-series.tsx') ;;
    'scripts/deploy-board-v610.sh') ;;
    *) die "本次更新包含范围外的文件：$path" ;;
  esac
  if [[ ! -e "$APP/$path" && ! -L "$APP/$path" ]]; then continue; fi
  git --literal-pathspecs ls-files --error-unmatch -- "$path" >/dev/null || die "目标路径已占用：$path"
done < "$BACK/paths"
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
(( space >= 2147483648 )) || die '清理后仍不足 2 GiB，未停服务'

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
(cd "$BUILD"; node --max-old-space-size=192 --experimental-strip-types scripts/test-board-sections.mjs)
[[ $(pid "$WEB") == "$WP" && $(pid "$WORKER") == "$CP" ]] || die '进程发生变化'
clean_tree

worker_down=0
web_down=0
switching=0
accepted=0
finish(){
  local rc=$? ok=1
  trap - EXIT ERR INT TERM
  set +e
  if (( switching && !accepted )) && [[ $(git -C "$APP" rev-parse HEAD) == "$NEW" ]]; then accepted=1; fi
  if (( switching && !accepted )) && [[ -d "$BACK/previous-next" ]]; then
    echo '新版未完成验收，恢复旧版 Web 构建'
    pm2 stop "$WEB" >/dev/null || ok=0
    if (( ok )) && [[ -d "$LIVE/.next" ]]; then mv -T "$LIVE/.next" "$BACK/failed-next" || ok=0; fi
    if (( ok )); then mv -T "$BACK/previous-next" "$LIVE/.next" || ok=0; fi
    web_down=1
  fi
  if (( web_down && ok )); then
    pm2 restart "$WEB" >/dev/null && ready || ok=0
  fi
  if (( worker_down )); then pm2 restart "$WORKER" >/dev/null || ok=0; fi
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

echo '========== 5. 切换 Web，检查分类选择、趋势数据和其他页面 =========='
switching=1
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
for slug in chatgpt-plus chatgpt-plus-recharge chatgpt-plus-shared chatgpt-plus-flex-recharge; do
  get "products/$slug" "$BACK/product.html"
  for label in 商品分类切换 商品平台 一级分类 二级分类; do
    grep -Fq "aria-label=\"$label\"" "$BACK/product.html" || die "$slug 缺少 $label"
  done
  grep -Fq 'data-tooltip-anchor="element"' "$BACK/product.html" || die "$slug 缺少固定悬停锚点"
  echo "$slug SELECTORS_OK"
done
for path in official api-transit; do
  get "$path" "$BACK/page.html"
  echo "$path OK"
done
get 'api/catalog/trend?slug=chatgpt-plus' "$BACK/series.json"
get 'api/catalog/trend?slug=chatgpt-plus&mini=1' "$BACK/mini.json"
node - "$BACK/series.json" "$BACK/mini.json" <<'TREND'
const t=JSON.parse(require("node:fs").readFileSync(process.argv[2]));
const items=t.sections.find(s=>s.id===t.groupId)?.items;
if(t.groupId!=="chatgpt-plus"||items?.length!==4||t.dates.length!==30||
  !t.rows.every(r=>items.some(i=>i.slug===r.slug)&&t.dates.includes(r.day)&&r.low>0))
  throw Error("趋势接口异常");
const mini=JSON.parse(require("node:fs").readFileSync(process.argv[3]));
if(mini.dates.length!==7 || !mini.rows.every(r=>r.slug==="chatgpt-plus" && mini.dates.includes(r.day) && r.low>0 && r.mean>0))
  throw Error("七天趋势接口异常");
// A run straddling Beijing midnight can legitimately have a new day in the mini window.
const samples=rows=>rows.filter(r=>r.slug==="chatgpt-plus" && ["all","reference"].includes(r.band)
  && mini.dates.includes(r.day) && t.dates.includes(r.day)).map(r=>[r.day,r.band,r.low,r.mean]).sort();
require("node:assert/strict").deepEqual(samples(mini.rows),samples(t.rows),"小图与弹窗的采样价格不一致");
console.log("MINI_TREND_OK", mini.rows.length, "observations");
console.log("TREND_API_OK",t.sections.length,"sections",t.rows.length,"observations");
TREND
grep -Fq '在售报价' "$BACK/product.html" || die '缺少在售报价区域'
node --max-old-space-size=96 --input-type=module - "$BASE" <<'RANGE'
import assert from "node:assert/strict";
import {setTimeout as wait} from "node:timers/promises";
const query={slug:"chatgpt-plus-flex-recharge",page:1,type:"__all__",shopPlatform:"__all__",
  warrantyOnly:false,kycOnly:false,hideSelfBuilt:false,minPrice:"",maxPrice:"",q:"",exclude:[],order:null};
async function check(maxPrice=""){
  const res=await fetch(process.argv[2]+"/api/catalog/window",{
    method:"POST",redirect:"error",signal:AbortSignal.timeout(20000),
    headers:{"Content-Type":"application/json","X-Radar-Client-IP":"127.0.0.1"},
    body:JSON.stringify({...query,maxPrice})
  });
  assert.equal(res.status,200,"报价窗口请求失败");
  const {live,referenceRange:range,leaders}=await res.json();
  assert.equal(leaders.length,0,"仅展示报价不应参与最低价排名");
  if(live>0){
    assert.ok(range && range.low>0 && Number.isFinite(range.high) && range.high>=range.low,"在售区间异常");
    if(maxPrice)assert.ok(range.high<=Number(maxPrice),"筛选后仍有超出上限的价格");
  }else{
    assert.equal(live,0);
    assert.equal(range,undefined,"无在售报价时不应显示区间");
  }
  return range;
}
const range=await check();
await wait(1200);
await check(String(range?.low ?? 0));
console.log("PRICE_RANGE_OK",range ?? "no active quotes");
RANGE
check_catalog after
[[ $(pid "$WEB") == "$NWP" ]]
echo '========== 6. 快进 main，恢复原增量采集 =========='
clean_tree
git merge --ff-only "$NEW"
[[ $(git rev-parse HEAD) == "$NEW" ]]
accepted=1
pm2 restart "$WORKER"
sleep 5
NP=$(pid "$WORKER")
worker_down=0
[[ $(pid "$WEB") == "$NWP" ]]
# The previous build stays usable; compile packs are not runtime assets.
trim_packs "$BACK/previous-next/cache/webpack" || echo "旧构建缓存清理未完成"
echo "$NEW" > "$BACK/verified-commit"
echo "BOARD_V610_DEPLOYED $NEW"
echo "旧构建：$BACK/previous-next"
pm2 status
df -h "$ROOT"
free -h
for i in {1..12}; do
  sleep 10
  if get "api/catalog?board=$(date +%s)" "$BACK/live.json" &&
      node - "$BACK/after.json" "$BACK/live.json" <<'PUBLISH'
const [before,live]=process.argv.slice(2).map(f=>JSON.parse(require("node:fs").readFileSync(f)));
if(!live.ok || live.isDemo || live.degraded || live.storage!=="sqlite" ||
   !(Date.parse(live.generatedAt)>Date.parse(before.generatedAt)))process.exit(1);
console.log("SQLITE_PUBLISHED",live.generatedAt);
PUBLISH
  then
    [[ $(pid "$WEB") == "$NWP" && $(pid "$WORKER") == "$NP" ]] || die '上线后 PID 发生变化，请检查 PM2'
    echo "BOARD_V610_HEALTH_OK $NEW"
    exit 0
  fi
done
echo '新版已上线，尚未观察到新的增量发布；不要重复部署，请检查 Worker 日志'
exit 2
