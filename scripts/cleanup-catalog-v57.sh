#!/usr/bin/env bash
# Default is an inventory. Remove only verified obsolete build artifacts;
# never remove a release tree, an env file, a database or previous-next.
set -Eeuo pipefail
umask 077
[[ "$#" == 0 || ( "$#" == 1 && "$1" == --apply ) ]] || exit 2
exec 9>/root/quote-mobile-update.lock
flock -n 9 || { echo '有发布或清理任务运行，停止'; exit 1; }
ROOT=/root/quote-releases
APP=/www/wwwroot/radar.ftuashcahs.xyz
[[ "$(realpath -e "$ROOT")" == "$ROOT" && -s /root/quote-v57-backup ]]
BACK=$(realpath -e "$(cat /root/quote-v57-backup)")
[[ "$BACK" =~ ^/root/quote-releases/catalog-v57-[a-zA-Z0-9]{8}/backup$ ]]
[[ -s "$BACK/latest.json" && -s "$BACK/public.json" && -d "$BACK/previous-next" ]]
[[ "$(cat "$BACK/verified-commit")" == "$(git -C "$APP" rev-parse HEAD)" ]] || {
  echo '未完成本版本发布验收，停止清理'; exit 1;
}
[[ -s "$APP/data/catalog/.use-v57" && -s "$APP/data/catalog/market-v57.sqlite" ]]
for svc in quote-web-home quote-worker; do
  pid=$(pm2 pid "$svc")
  [[ "$pid" =~ ^[1-9][0-9]*$ && -d "/proc/$pid" ]]
done
curl -fsS --max-time 15 -H 'X-Radar-Client-IP: 127.0.0.1' http://127.0.0.1:3112/api/catalog |
  node -e 'const m=JSON.parse(require("node:fs").readFileSync(0));if(!m.ok||m.degraded||m.storage!=="sqlite"||!(Date.now()-Date.parse(m.generatedAt)<300000))process.exit(1)'
# Protect PM2 configuration (including stopped services), all active cwd
# and dependency symlinks from the two production trees.
protected=$(pm2 jlist | node -e 'for(const p of JSON.parse(require("fs").readFileSync(0)))for(const k of ["pm_cwd","pm_exec_path"])if(p.pm2_env[k])console.log(p.pm2_env[k])')
live=$(realpath -e "/proc/$(pm2 pid quote-web-home)/cwd")
protected+=$'\n'"$(find "$APP/node_modules" "$live/node_modules" -type l -printf '%p\n' | while IFS= read -r link; do realpath -m "$link"; done)"
for proc in /proc/[0-9]*/cwd; do
  if cwd=$(readlink -f "$proc" 2>/dev/null); then protected+=$'\n'"$cwd"; fi
done
df -h "$ROOT"
shopt -s nullglob
for dir in "$ROOT"/catalog-v5[0-6]-*; do
  [[ "$dir" =~ ^/root/quote-releases/catalog-v5[0-6]-[a-zA-Z0-9]{8}$ ]] || continue
  [[ -d "$dir" && ! -L "$dir" && "$(realpath -e "$dir")" == "$dir" ]] || continue
  [[ -s "$dir/backup/worker-commit" && -f "$dir/scripts/build-server.mjs" ]] || continue
  if grep -Fq "$dir" <<< "$protected"; then echo "跳过被引用目录 $dir"; continue; fi
  for item in node_modules .next; do
    target="$dir/$item"
    [[ -d "$target" && ! -L "$target" && "$(realpath -e "$target")" == "$target" ]] || continue
    data=$(find "$target" -type f \( -name '*.sqlite*' -o -name '*.db' -o -name '.env*' -o -name 'latest.json' -o -name 'public.json' \) -print -quit)
    if [[ -n "$data" ]]; then
      echo "发现数据文件，跳过 $target"; continue
    fi
    du -sh "$target"
    if [[ "${1:-}" == --apply ]]; then
      rm -rf --one-file-system -- "$target"
    fi
  done
done
if [[ "$#" == 0 ]]; then echo '仅预览，未删除；核对后加 --apply 执行。'; fi
df -h "$ROOT"
