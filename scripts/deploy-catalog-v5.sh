#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
WEB=quote-web-home
WORKER=quote-worker
PORT=3112
BASE="http://127.0.0.1:$PORT"
NEW=${1:?请提供目标提交 SHA}
VPC=0
case "${2:-}" in
  --vpc-16688) VPC=1 ;;
  "") ;;
  *) echo "未知发布选项"; exit 1 ;;
esac
DOMAIN=radar.ftuashcahs.xyz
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
for n in public latest; do
  [[ -s "$CAT/$n.json" && ! -L "$CAT/$n.json" ]] || die "$n.json 缺失或为单独软链"
done
free -h
df -h /root "$LIVE" "$CAT"
node -v
du -h "$CAT/latest.json" "$CAT/public.json"
OLD=$(git rev-parse HEAD)
NEW=$(git rev-parse --verify "$NEW^{commit}")
git merge-base --is-ancestor "$OLD" "$NEW" || die '无法快进'
if (( VPC )); then
  git merge-base --is-ancestor d853818 "$OLD" || die '请先升级到 V5'
  git diff --quiet "$OLD" "$NEW" -- collectors/classify.mjs collectors/catalog-policy.mjs collectors/persist.mjs collectors/listing-identity.mjs collectors/catalog-membership.mjs scripts/reclassify-offers-once.mjs || die '分类规则变动，请使用全量分类发布'
fi
git merge-base --is-ancestor 007f6d9 "$OLD" || die '当前版本过旧'
git diff --quiet 007f6d9 "$NEW" -- pnpm-lock.yaml package.json public next.config.ts || die '依赖或静态资源变动，不能只换构建'
[[ "$APP" == /www/wwwroot/radar.ftuashcahs.xyz && "$APP" != "$LIVE" ]] || die 'Web/Worker 目录与本机部署方式不匹配'
B=$(mktemp -d /root/quote-releases/catalog-v5-XXXXXXXX)
BACK="$B/backup"
mkdir "$BACK"
echo "独立备份与报告目录：$BACK"
[[ "$(stat -c %d "$B")" == "$(stat -c %d "$LIVE/.next")" ]] || die '构建和 Web 不在同一文件系统'
need=$(du -cb "$CAT/latest.json" "$CAT/public.json" | tail -n1 | cut -f1)
for dir in "$CAT" "$BACK"; do
  avail=$(df -B1 --output=avail "$dir" | tail -n1)
  (( avail > 4*need + 2147483648 )) || die "磁盘空间不足 $dir"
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
stream(){ nice -n 10 node --max-old-space-size=192 --max-semi-space-size=4 "$B/scripts/stream-catalog.mjs" "$@"; }
regress(){
  stream "$1" --audit
  if (( $(stat -c %s "$1") > 44040192 )); then
    echo '公开快照超过 42 MiB，已逐行校验；仅执行隔离 UI/API 固定样例，避免整表多份拷贝'
    nice -n 10 node --max-old-space-size=320 --max-semi-space-size=4 "$B/scripts/test-catalog-comparison.mjs" > "$BACK/$2.log"
  else
    nice -n 10 node --max-old-space-size=416 --max-semi-space-size=4 "$B/scripts/test-catalog-comparison.mjs" --snapshot "$1" --report "$BACK/$2.json" > "$BACK/$2.log"
  fi
  tail -n 1 "$BACK/$2.log"
  grep -q '^PASS groups=127 ' "$BACK/$2.log" || die '回归未通过'
}
verify(){ stream "$CAT/public.json" --verify "$1"; }
STAGE=$(mktemp -d "$CAT/.v5-stage-XXXXXXXX")
paused=0
switching=0
committed=0
finish(){
  rc=$?
  trap - EXIT ERR INT TERM
  set +e
  if (( switching && !committed )); then
    echo '新版未通过验收，恢复旧构建与原快照'
    pm2 stop "$WEB" >/dev/null 2>&1
    ok=1
    if [[ -d "$BACK/previous-next" ]]; then
      if [[ -d "$LIVE/.next" ]]; then mv -T "$LIVE/.next" "$BACK/failed-next" || ok=0; fi
      mv -T "$BACK/previous-next" "$LIVE/.next" || ok=0
    fi
    for n in latest public; do
      tmp="$STAGE/$n.rollback"
      cp -p "$BACK/$n.json" "$tmp" && mv -fT "$tmp" "$CAT/$n.json" || ok=0
    done
    if (( ok )); then pm2 restart "$WEB" || ok=0; fi
    if (( !ok )); then echo "回滚异常，保持 Worker 暂停，请检查 $BACK"; exit 1; fi
  fi
  if (( paused )); then
    echo '恢复 Worker'
    pm2 restart "$WORKER" || rc=1
  fi
  if (( rc )); then
    echo "任务失败，备份：$BACK 暂存：$STAGE"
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
sleep 3
for n in latest public; do cp -p "$CAT/$n.json" "$BACK/$n.json"; done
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
echo '========== 低内存构建；旧网站继续运行 =========='
(
 cd "$B"
 export NEXT_TELEMETRY_DISABLED=1 RADAR_BUILD_HEAP_MB=832 RAYON_NUM_THREADS=1 UV_THREADPOOL_SIZE=2
 export NODE_OPTIONS=--max-semi-space-size=8
 pnpm install --prefer-offline --frozen-lockfile --prod=false
 if (( VPC )); then
   node --max-old-space-size=192 scripts/recover-16688.mjs --check
 fi
 nice -n 10 node scripts/build-server.mjs
)
test -s "$B/.next/BUILD_ID"
test -d "$B/.next/server"
test -n "$(find "$B/.next/static" -name '*.css' -size +0c -print -quit)"
NEXT_ID=$(cat "$B/.next/BUILD_ID")

if (( VPC )); then
echo '========== 3. V5.1 网络修复，保留现有快照 =========='
regress "$BACK/public.json" before-collect
else
echo '========== 3. 逐条重分类，保留原采集时间及链接 =========='
for n in latest public; do
  tmp="$STAGE/$n.json"
  stream "$BACK/$n.json" "$tmp"
  chown --reference="$BACK/$n.json" "$tmp"
  chmod --reference="$BACK/$n.json" "$tmp"
done
echo '========== 4. 公开快照全量回归 =========='
regress "$STAGE/public.json" before-collect
fi
for n in latest public; do
  cmp -s "$CAT/$n.json" "$BACK/$n.json" || die '存在并发写入，取消切换'
done
[[ $(git rev-parse HEAD) == "$OLD" && $(pidof_pm "$WEB") == "$WP" ]] || die '线上版本发生变化'
git diff --quiet HEAD -- . ":(exclude)public/brands/shops/hosts/manifest.json" ":(exclude)src/data/generated/shop-host-logos.json" || die '工作区在发布时发生变化'

echo '========== 5. 切换构建、最新快照及公开快照 =========='
switching=1
pm2 stop "$WEB"
mv -T "$LIVE/.next" "$BACK/previous-next"
mv -T "$B/.next" "$LIVE/.next"
if (( !VPC )); then
  for n in latest public; do mv -fT "$STAGE/$n.json" "$CAT/$n.json"; done
fi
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
verify "$BACK/catalog.json"
[[ $(cat "$LIVE/.next/BUILD_ID") == "$NEXT_ID" ]] || die 'BUILD_ID 不匹配'

echo '========== 7. 确认切换结果 =========='
[[ $(git rev-parse HEAD) == "$OLD" ]] || die '版本已变化'
git merge --ff-only "$NEW"
[[ $(git rev-parse HEAD) == "$NEW" ]]
committed=1
rmdir "$STAGE"
echo 'CATALOG_V5_SWITCH_SUCCESS'
SINCE=$(date -u +%Y-%m-%dT%H:%M:%S.000Z)
echo "$SINCE" > "$BACK/since"
if (( VPC )); then
echo '========== 8. 验证 16688 正式店号及库存，分批恢复网络失败店铺 =========='
node --max-old-space-size=192 scripts/recover-16688.mjs --apply | tee "$BACK/refresh.log"
grep -q '^VPC_16688_ENABLED ' "$BACK/refresh.log"
requirement=--require-fresh-16688
else
echo '========== 8. 全量入队，常驻 Worker 按优先级持续重采 =========='
nice -n 10 node --max-old-space-size=192 --max-semi-space-size=4 scripts/refresh-shops.mjs --sync-16688 --enqueue | tee "$BACK/refresh.log"
grep -q '^REFRESH_ENQUEUED ' "$BACK/refresh.log"
requirement=--require-fresh
fi
pm2 restart "$WORKER"
sleep 4
pidof_pm "$WORKER" >/dev/null
paused=0
pidof_pm "$WEB" >/dev/null
echo "已入队；下列检查验证首批实际发布，不代表所有店铺已完成。"
echo "检查进度：cd $APP && node scripts/shop-collection-status.mjs --since=$SINCE"
valid=0
for i in {1..18}; do
  sleep 10
  if stream "$CAT/public.json" --audit "$requirement" "--since=$SINCE" > "$BACK/fresh.log" 2>&1; then
    valid=1; break
  fi
  grep '^AUDIT_OK' "$BACK/fresh.log" || true
done
cat "$BACK/fresh.log"
node scripts/shop-collection-status.mjs "--since=$SINCE" | tee "$BACK/health.json"
pm2 ls
free -h
echo "备份与回归报告：$BACK"
echo "本机部署完成：$NEW"
curl -fsS --max-time 30 "https://$DOMAIN/api/catalog?check=$(date +%s)" -o "$BACK/public-api.json"
node - "$BACK/public-api.json" <<'JS'
const m=JSON.parse(require("node:fs").readFileSync(process.argv[2],"utf8"));
console.log({version:m.comparisonVersion,groups:m.productCount,offers:m.offerCount,time:m.generatedAt});
if(!m.ok || m.isDemo!==false || m.degraded || m.comparisonVersion!==5 || m.productCount!==127 || !(m.offerCount>0)) {
  console.error("公网仍不是目标版本，请检查 Nginx 反代端口和缓存，不要反复重采。"); process.exit(1);
}
JS
if (( !valid )); then
  if (( VPC )); then
    echo "REFRESH_PARTIAL：尚未看到此次发布后的 16688 新报价，勿重复部署。"
    exit 2
  fi
  echo "REFRESH_PARTIAL：暂未同时收到 16688 和联动的有效新报价；请检查 health.json 与 Worker 日志，勿重复部署。"
  exit 2
fi
pidof_pm "$WORKER" >/dev/null
if (( VPC )); then
  echo 'CATALOG_V51_DEPLOY_SUCCESS'
else
  echo 'CATALOG_V5_DEPLOY_SUCCESS'
fi
