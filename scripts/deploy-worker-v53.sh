#!/usr/bin/env bash
# V5.2 -> V5.3 on the split Web / Worker host. Run from a git show copy.
set -Eeuo pipefail
umask 077
NEW=${1:?missing commit}
APP=/www/wwwroot/radar.ftuashcahs.xyz
WEB=quote-web-home
WORKER=quote-worker
BASE=http://127.0.0.1:3112
exec 9>/root/quote-mobile-update.lock
flock -n 9 || { echo '已有更新任务，停止'; exit 1; }
die(){ echo "停止：$*" >&2; exit 1; }
pid(){ local p; p=$(pm2 pid "$1"); [[ "$p" =~ ^[1-9][0-9]*$ ]] || die "$1 非单一在线实例"; echo "$p"; }
small(){ nice -n 10 node --max-old-space-size=160 --max-semi-space-size=4 "$@"; }
http(){ curl -fsS --max-time 25 -H 'X-Radar-Client-IP: 127.0.0.1' "$BASE/$1" -o "$2"; }
echo '========== 1. 核对进程、共享目录和版本 =========='
cd "$APP"
WP=$(pid "$WEB")
CP=$(pid "$WORKER")
LIVE=$(readlink -f "/proc/$WP/cwd")
[[ $(readlink -f "/proc/$CP/cwd") == "$APP" && $(git rev-parse --show-toplevel) == "$APP" ]]
[[ "$LIVE" != "$APP" && -s "$LIVE/.next/BUILD_ID" && -s .env.local && -d node_modules ]]
CAT=$(realpath -e data/catalog)
[[ $(realpath -e "$LIVE/data/catalog") == "$CAT" && -f "$CAT/.shop16688-aliyun-vpc" ]] || die '共享目录或 V5.2 VPC 标记不符合预期'
http '' /dev/null
OLD=$(git rev-parse HEAD)
NEW=$(git rev-parse --verify "$NEW^{commit}")
[[ $(git branch --show-current) == main && "$OLD" == "$(git rev-parse 6a4eba6007b86c3bc27357f4febaa3af77dd0ba5)" ]] || die '仅适用于 V5.2，已升级请勿重复入队'
[[ $(git rev-parse "$NEW^") == "$OLD" ]] || die '不是预期的单次快进'
git diff --cached --quiet || die '存在暂存的修改'
git diff --quiet HEAD -- . ':(exclude)public/brands/shops/hosts/manifest.json' ':(exclude)src/data/generated/shop-host-logos.json' || die '有其他已跟踪文件变更'
git diff --quiet "$OLD" "$NEW" -- src public package.json pnpm-lock.yaml next.config.ts collectors/persist.mjs collectors/classify.mjs config || die '非纯采集版'
[[ -s "$CAT/public.json" && -s "$CAT/latest.json" ]]
free -h; df -h /root "$APP"
need=$(du -cb "$CAT/latest.json" "$CAT/public.json" | tail -1 | cut -f1)
(( $(df -B1 --output=avail /root | tail -1) > need + 1073741824 )) || die '备份空间不足'
BACK=$(mktemp -d /root/quote-v53-backup-XXXXXXXX)
echo "备份与报告：$BACK"
printf '%s\n' "$OLD" > "$BACK/old"
small scripts/shop-collection-status.mjs > "$BACK/before.json"
paused=0
switched=0
finish(){
  rc=$?
  trap - EXIT INT TERM
  set +e
  if (( paused )); then
    # No new worker has started yet. Keep local logo edits, VPC marker and DB.
    if (( switched )) && [[ $(git rev-parse HEAD) == "$NEW" ]]; then
      git reset --keep "$OLD" || echo '版本恢复失败，请检查工作区'
    fi
    echo '恢复采集进程'
    pm2 restart "$WORKER" || rc=1
  fi
  echo "报告：$BACK"
  exit "$rc"
}
trap finish EXIT
trap 'exit 130' INT TERM
echo '========== 2. 仅暂停 Worker，备份 SQLite 与快照 =========='
paused=1
pm2 stop "$WORKER"
sleep 3
[[ ! -d "/proc/$CP" ]] || die 'Worker 尚未停止'
for n in latest public; do cp -p "$CAT/$n.json" "$BACK/$n.json"; done
small --input-type=module - "$BACK/shops.sqlite" <<'NODE'
import {loadEnvLocal} from "./scripts/load-env-local.mjs";
import Database from "better-sqlite3";
import {resolveShopsDbPath} from "./collectors/shops-db.mjs";
loadEnvLocal();
const db=new Database(resolveShopsDbPath(),{readonly:true,fileMustExist:true});
if (db.pragma("quick_check",{simple:true})!=="ok") throw Error("SQLite quick_check");
await db.backup(process.argv[2]);
db.close();
NODE
echo '========== 3. 快进、离线自检和逐行审核（不构建 Web） =========='
git merge --ff-only "$NEW"
switched=1
[[ $(git rev-parse HEAD) == "$NEW" ]]
small scripts/test-collection-scheduler.mjs
small scripts/test-engine-v53.mjs
small scripts/stream-catalog.mjs "$CAT/public.json" --audit | tee "$BACK/audit-before.log"
echo '========== 4. 全平台重采入队，保留退避、休店、租约和限流 =========='
SINCE=$(date -u +%Y-%m-%dT%H:%M:%S.000Z)
echo "$SINCE" > "$BACK/since"
small scripts/refresh-shops.mjs --sync-16688 --enqueue | tee "$BACK/enqueue.log"
grep -q '^REFRESH_ENQUEUED ' "$BACK/enqueue.log"
pm2 restart "$WORKER"
paused=0
sleep 6
NP=$(pid "$WORKER")
[[ "$NP" != "$CP" && $(pid "$WEB") == "$WP" ]]
echo "WORKER_V53_STARTED $NEW since=$SINCE"
printf '%s\n' "$SINCE" > /root/quote-v53-since
echo '========== 5. 验证更新后的真实发布（最多约 3 分钟） =========='
valid=0
for i in {1..6}; do
  sleep 30
  [[ $(pid "$WORKER") == "$NP" ]] || die 'Worker 出现意外重启，检查 pm2 logs quote-worker --lines 50 --nostream'
  if small scripts/stream-catalog.mjs "$CAT/public.json" --audit --require-fresh "--since=$SINCE" > "$BACK/fresh.log" 2>&1; then
    valid=1; break
  fi
  grep '^AUDIT_OK' "$BACK/fresh.log" || true
done
cat "$BACK/fresh.log"
small scripts/shop-collection-status.mjs "--since=$SINCE" | tee "$BACK/health.json"
small - "$BACK/health.json" "$BACK/fresh.log" <<'HEALTH'
const fs=require("node:fs");
const h=JSON.parse(fs.readFileSync(process.argv[2],"utf8"));
const line=fs.readFileSync(process.argv[3],"utf8").split("\n").find(s=>s.startsWith("AUDIT_OK "));
const a=line && JSON.parse(line.slice(9));
const cat=h.lanes15mSample?.catfk;
if (a?.freshYunmaoShops>0) console.log("YUNMAO_PUBLISHED",a.freshYunmaoShops,a.freshYunmao);
else if (cat?.gateway502) console.log("YUNMAO_502：未恢复，保留历史时间与受控退避");
else console.log("YUNMAO_PENDING：本轮尚无新鲜商品，等待在途任务或冷却");
HEALTH
http 'api/catalog' "$BACK/web.json"
small - "$BACK/web.json" <<'NODE'
const m=JSON.parse(require("node:fs").readFileSync(process.argv[2],"utf8"));
console.log("Web",{groups:m.productCount,offers:m.offerCount,time:m.generatedAt});
if (!m.ok || m.isDemo!==false || m.degraded || m.comparisonVersion!==5 || m.priceMaxAgeSeconds!==900 || m.productCount!==127 || !(m.offerCount>0)) process.exit(1);
NODE
pm2 ls; free -h
echo "复查：cd $APP && node scripts/shop-collection-status.mjs --since=$SINCE"
if (( !valid )); then
  echo 'V5.3 已启动，尚未确认双平台新发布。等待冷却结束后复查，不要重复部署或清空队列。'
  exit 2
fi
echo 'WORKER_V53_PUBLISHED：已确认双平台首批发布，不代表全量重采结束。'
