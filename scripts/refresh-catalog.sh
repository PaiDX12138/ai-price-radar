#!/usr/bin/env bash
# Linux PM2 deployment. Run from the worker checkout AFTER git pull --ff-only.
# Usage: bash scripts/refresh-catalog.sh quote-web [--collect]
set -euo pipefail
umask 077
cd "$(git rev-parse --show-toplevel)"
APP=$(pwd -P)
if (( $# == 0 )); then echo "用法：bash scripts/refresh-catalog.sh quote-web [--collect]"; exit 2; fi
WEB=$1
WORKER=quote-worker
case "$WEB" in quote-web|quote-web-api-v1) ;; *) echo "请指定实际接流的 quote-web 或 quote-web-api-v1"; exit 1;; esac
if (( $# > 2 )) || { (( $# == 2 )) && [[ $2 != --collect ]]; }; then echo '只允许第二个参数 --collect'; exit 1; fi
[[ $(git branch --show-current) == main ]]
git diff --quiet HEAD -- || { echo '存在未提交的跟踪文件，停止'; exit 1; }

cwd_of() {
  pm2 jlist | node -e '
    const rows=JSON.parse(require("node:fs").readFileSync(0,"utf8")).filter(p=>p.name===process.argv[1]);
    if(rows.length!==1 || rows[0].pm2_env.status!=="online") throw Error(process.argv[1]+": 需要一个在线实例");
    console.log(require("node:fs").realpathSync(rows[0].pm2_env.pm_cwd));' "$1"
}
WEBROOT=$(cwd_of "$WEB")
[[ $(cwd_of "$WORKER") == "$APP" ]] || { echo 'Worker 目录与 Git 仓库不一致'; exit 1; }
[[ $(realpath -e "$WEBROOT/data") == "$(realpath -e "$APP/data")" ]] || { echo 'Web、Worker 未共用 data'; exit 1; }
[[ -f "$WEBROOT/.env.local" && -f data/catalog/public.json && -f data/catalog/latest.json ]]
if [[ "$WEBROOT" != "$APP" ]]; then
  # Only replace a dedicated archive deployment created per deploy-public-api.md.
  [[ "$WEBROOT" == "$HOME"/quote-releases/api-* && -L "$WEBROOT/data" && ! -e "$WEBROOT/.git" ]] ||
    { echo "不是受支持的独立发布目录：$WEBROOT；请按部署文档发布 Web"; exit 1; }
fi
stamp=$(date -u +%Y%m%d-%H%M%S)-$$
backup="$HOME/quote-catalog-backups/$stamp"
mkdir -p "$backup"
echo "version=$(git rev-parse --short HEAD) web=$WEBROOT worker=$APP backup=$backup"
# Build away from the live .next. No shop collection or DB migration at build time.
stage=$(mktemp -d "$(dirname "$WEBROOT")/.catalog-release-XXXXXXXX")
cleanup_stage() {
  if [[ -d "$stage" && ! -L "$stage" && "$stage" == "$(dirname "$WEBROOT")"/.catalog-release-???????? ]]; then
    # Only the private mktemp build tree. Symlinked data is never traversed.
    node -e 'require("node:fs").rmSync(process.argv[1],{recursive:true,force:true})' "$stage"
  fi
}
trap cleanup_stage EXIT
git archive HEAD | tar -x -C "$stage"
ln -s "$APP/data" "$stage/data"
for file in .env .env.local .env.production .env.production.local; do
  if [[ -f "$WEBROOT/$file" ]]; then cp -p "$WEBROOT/$file" "$stage/$file"; fi
done
(cd "$stage" && pnpm install --frozen-lockfile && pnpm build:server)
test -s "$stage/.next/BUILD_ID"

worker_stopped=0
web_stopped=0
swapped=0
published=0
finish() {
  rc=$?
  trap - EXIT
  set +e
  if (( web_stopped )); then
    # If the cutover failed, restore both snapshots and the previous build.
    if (( published )); then
      for name in public latest; do
        cp -p "$backup/$name.json" "data/catalog/.$name.rollback-$stamp" &&
          mv -f "data/catalog/.$name.rollback-$stamp" "data/catalog/$name.json"
      done
    fi
    if (( swapped )); then
      if [[ -e "$target" ]]; then mv "$target" "$target.failed-$stamp"; fi
      mv "$prior" "$target"
    fi
    pm2 restart "$WEB"
  fi
  if (( worker_stopped )); then pm2 restart "$WORKER"; fi
  cleanup_stage
  if (( rc != 0 )); then echo "更新未完成，请检查 pm2 ls 和备份：$backup" >&2; fi
  exit "$rc"
}
trap finish EXIT
pm2 stop "$WORKER"
worker_stopped=1
for name in public latest; do
  cp -p "data/catalog/$name.json" "$backup/$name.json"
  cp -p "$backup/$name.json" "data/catalog/.$name.new-$stamp"
  (cd "$stage" && node scripts/reclassify-catalog-snapshot.mjs --snapshot "data/catalog/.$name.new-$stamp" --preserve-urls --apply)
done
(cd "$stage" && node scripts/test-catalog-comparison.mjs --snapshot "data/catalog/.public.new-$stamp")
for name in public latest; do cmp -s "$backup/$name.json" "data/catalog/$name.json" || { echo '采集仍在写入，停止'; exit 1; }; done

pm2 stop "$WEB"
web_stopped=1
pnpm install --frozen-lockfile
if [[ "$WEBROOT" == "$APP" ]]; then
  target="$APP/.next"
  incoming="$stage/.next"
else
  target="$WEBROOT"
  incoming="$stage"
fi
prior="$target.before-$stamp"
if [[ "$target" == "$APP/.next" ]]; then prior="$backup/previous-next"; fi
test ! -e "$prior"
mv "$target" "$prior"
swapped=1
mv "$incoming" "$target"
published=1
for name in latest public; do mv -f "data/catalog/.$name.new-$stamp" "data/catalog/$name.json"; done
pm2 restart "$WEB"
web_stopped=0

if (( $# == 2 )); then
  # Keep the live worker paused until all three collector families have finished.
  pnpm collect:all
  node scripts/test-catalog-comparison.mjs --snapshot data/catalog/public.json --report "$backup/after.json"
fi
pm2 restart "$WORKER"
worker_stopped=0
pm2 save
echo "完成。旧版本：$prior；快照备份：$backup。请核对公网 /api/catalog 的 comparisonVersion、productCount、generatedAt。"
