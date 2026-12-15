# Quote Board 开放 API：首次上线与回滚

适用单机 Linux + systemd + Nginx/宝塔 + PM2。按项目记录示例：域名 `radar.ftuashcahs.xyz`，项目目录 `/www/wwwroot/radar.ftuashcahs.xyz`，原站 `quote-web`、定时采集 `quote-worker`。这些是仓库记录，不是实时服务器探测结果。命令中的旧端口 3000、新端口 3101、独立 Redis 6389 都要先核对。

**思路：旧站和 Worker 原地运行，另建 Web 发布目录，链接同一个 data，构建成功后只改本站反代。** 新服务只启动 Next，不启动 Worker。观察期保留旧站，失败直接切回。不要在运行中的目录覆盖 .next 或 node_modules，不执行 bootstrap、数据库迁移、重分类、导入或全量采集。站点首次上线前做一次服务器/磁盘快照；不要把旧 SQLite 或 WAL 文件覆盖回线上。

## 0. 已有 Redis：git pull 后快速发布

仅供已配置独立 PM2 Web / Worker、服务器现有 Redis 可用时使用。此快捷流程替代第 2～4 节。先按第 1 节预检。下面假设旧站在 3000，新 Web 用空闲的 3101，**不要在原站运行目录直接重建**。先在原仓库执行 `git pull --ff-only origin main`，核对提交号。复用现有 Redis，不安装、不清库、不改 Redis 配置。使用已获准给本项目使用的 Redis 实例/库；需支持 Lua、事务和有序集合，密码含特殊字符时用 URL 编码。不要将密码发到聊天或写入 Git。

```bash
DOMAIN=radar.ftuashcahs.xyz
APP=/www/wwwroot/$DOMAIN
BASE="$HOME/quote-releases"
NEW=quote-web-api-v1
REL="$BASE/api-$(git -C "$APP" rev-parse --short HEAD)"
WORKER_PID=$(pm2 pid quote-worker)
set +x
(
  set -euo pipefail
  umask 077
  cd "$APP"
  test -f src/lib/public-api/limit.ts
  test -r .env.local && test -d data || exit 1
  test -z "$(ss -H -lnt 'sport = :3101')"
  if pm2 describe "$NEW" >/dev/null 2>&1; then echo '新进程名已占用，停止'; exit 1; fi
  mkdir -p "$BASE"
  mkdir "$REL"
  git archive HEAD | tar -x -C "$REL"
  cd "$REL"
  test ! -e data && test ! -L data || exit 1
  ln -s "$APP/data" data
  read -rsp '现有 Redis URL（如 redis://:密码@127.0.0.1:6379/0）: ' URL
  echo
  case "$URL" in redis://*|rediss://*) ;; *) echo 'URL 格式错误'; exit 1;; esac
  awk '!/^[[:space:]]*(export[[:space:]]+)?RADAR_API_(TRUST_PROXY|REDIS_URL|LIMIT_DB|LOG)[[:space:]]*=/' "$APP/.env.local" > .env.local
  printf '\nRADAR_API_TRUST_PROXY=1\nRADAR_API_REDIS_URL=%s\nRADAR_API_LOG=1\n' "$URL" >> .env.local
  unset URL RADAR_API_TRUST_PROXY RADAR_API_REDIS_URL RADAR_API_LIMIT_DB RADAR_API_LOG
  chmod 600 .env.local
  pnpm install --frozen-lockfile
  pnpm test:api-limits
  nice -n 10 pnpm build:server
  pm2 start "$REL/node_modules/next/dist/bin/next" --name "$NEW" --cwd "$REL" --interpreter "$(command -v node)" -- start -H 127.0.0.1 -p 3101
  curl -fsS --retry 5 --retry-connrefused --retry-delay 2 -H 'X-Radar-Client-IP: 127.0.0.1' http://127.0.0.1:3101/api/v1/status
  echo 'READY'
)
```

必须看到 READY 且数据时间正常，再做第 5～8 节的 Nginx 切换、验收、回滚准备。使用已有 Redis 时忽略专属 6389 服务的 radar_redis 命令，改用现有监控确认。若原应用依赖额外环境变量、非默认数据路径或未跟踪的本地配置，先按第 4 节核对并补齐。不要启动第二个 Worker。

## 1. 服务器预检

以下假设用 Bash，同一 SSH 窗口分段执行，**任何一步错误先停下**。用当前管理 quote-worker 的 Linux 账号执行 pm2、pnpm、git；系统操作才用 sudo。若已经是 root 且系统没有 sudo，请去掉 sudo。多账号部署先核对应用目录及数据文件所属人。

```bash
DOMAIN=radar.ftuashcahs.xyz
APP=/www/wwwroot/$DOMAIN
BASE="$HOME/quote-releases"
REL="$BASE/api-v1-$(date +%Y%m%d-%H%M%S)"
NEW=quote-web-api-v1
cd "$APP" || exit 1
whoami
cat /etc/os-release | head
node -v
pnpm -v
pm2 ls
pm2 describe quote-web
pm2 describe quote-worker
WORKER_PID=$(pm2 pid quote-worker)
printf 'Worker PID: %s\n' "$WORKER_PID"
free -h
df -h "$APP" "$HOME"
sudo ss -lntp | grep -E ':(80|443|3000|3101|6379|6389)\b' || true
stat -c '%y %n' data/{catalog/public,official-prices/latest,transit/latest}.json
grep -E '^(NEXT_PUBLIC_SITE_URL|PREWARM_BASE_URL)=' .env.local || true
test -d data && test -r .env.local && echo '项目路径正确'
```

- 确认 quote-web 和 quote-worker 为独立进程，Worker 只有一份。若原进程为 start:all，先不要停它，也不要创建另一份 worker；先按原托管方式核对。新进程名、3101、6389 必须未占用。原有 6379 可继续使用，本文不修改它。
- 该版本依赖建议 Node 22.19+ 的 22.x 或兼容的 24.x、pnpm 10.28.1。不要为升级 Web 覆盖在用的系统 Node / PM2。先确认原站可用、构建有足够内存。此项目有过低内存构建中断记录；余量不足请在同架构、同 Node 版本的独立 Linux 构建机上构建或扩容，不要通过停止 Worker 腾内存。
- 如果 Nginx 前面有 CDN、负载均衡、宝塔防火墙或另一层代理，先完成第 5 节的真实 IP 核对。无法还原则不要切流。
- 预热地址若是正式域名，切流后自然访问新站。若直连 localhost:3000，旧站仍会收到预热。新站仍通过共享快照更新，但在调整 Worker 环境前不要关旧站；见第 7 节。

## 2. 取发布版本：不改原站和 Worker 的工作目录

第一次用独立目录检出 main，后续也建议使用全新发布目录。下面的 git pull 是在新目录执行，刚 clone 后显示 Already up to date 正常。仓库是私有时改用服务器已经配置好的 SSH 仓库地址，不在命令里写 Token。

```bash
mkdir -p "$BASE"
git clone --branch main --single-branch https://github.com/PaiDX12138/ai-price-radar.git "$REL"
cd "$REL" || exit 1
git pull --ff-only origin main
git rev-parse HEAD
test -f 'src/app/api/v1/[...path]/route.ts' && test -f src/lib/public-api/limit.ts && echo 'API 代码已到位'
node -p 'require("./package.json").dependencies.next'
```

核对提交号、文件和 Next 版本（此次 16.4.6）。**不一致就停止**。此时旧站和 Worker 仍使用原目录；之后不要把新目录接入第二个采集任务。

## 3. 独立 Redis，避免修改现有实例

单机如果暂时不装 Redis：不设置 RADAR_API_REDIS_URL，使用共享目录 data/api-limits.sqlite，仍有 IP 限流。多服务器必须共用同一 Redis。本节为推荐的专用 Redis 实例，避免重启宝塔或其他项目的 6379。按下面创建的是单机 Redis，不是 Cluster。只监听 127.0.0.1，不开放公网端口。

### 3.1 确认已有程序

```bash
command -v redis-server || true
command -v redis-cli || true
command -v openssl
ls -l /www/server/redis/{src,bin}/redis-{server,cli} 2>/dev/null || true
```

若宝塔已经装了 Redis，直接复用可执行文件；**不改已有 redis.conf、不重启已有 Redis**。没有任何 Redis 且为 Debian/Ubuntu 时才执行：

```bash
sudo apt-get update
sudo apt-get install -y redis-server redis-tools openssl
```

包管理器可能自动启动默认 6379 服务；核对其绑定地址和防火墙。若不希望有额外实例，或服务器不是 Debian/Ubuntu，优先在宝塔安装 Redis 程序并确认路径再继续。以下假设 Redis 6+、systemd 支持 StateDirectory，Redis 程序对服务用户可执行。

```bash
REDIS_BIN=$(command -v redis-server || true)
RCLI=$(command -v redis-cli || true)
for d in /www/server/redis/bin /www/server/redis/src; do
  if [ -z "$REDIS_BIN" ] && [ -x "$d/redis-server" ]; then REDIS_BIN="$d/redis-server"; fi
  if [ -z "$RCLI" ] && [ -x "$d/redis-cli" ]; then RCLI="$d/redis-cli"; fi
done
"$REDIS_BIN" --version
"$RCLI" --version
```

### 3.2 首次创建专用服务

以下只执行一次。生成 32 字节随机密码，不显示在命令参数或日志里。禁用 shell 跟踪，不要将密码、完整配置或 .env.local 发到聊天中。配置写入 /etc/quote-radar-redis，数据单独落盘 /var/lib/quote-radar-redis。若同名用户、文件或端口已存在，先查清用途，不要覆盖。

```bash
set +x
(
  set -eu
  test -x "$REDIS_BIN"
  test -x "$RCLI"
  command -v openssl >/dev/null
  test ! -e /etc/quote-radar-redis
  test ! -e /etc/systemd/system/quote-radar-redis.service
  test -z "$(sudo ss -H -lnt 'sport = :6389')"
  if id quote-redis >/dev/null 2>&1; then echo 'quote-redis 已存在，停止'; exit 1; fi
  sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin quote-redis
  sudo install -d -o root -g quote-redis -m 0750 /etc/quote-radar-redis
  sudo install -o root -g quote-redis -m 0640 /dev/null /etc/quote-radar-redis/redis.conf
  PASS=$(openssl rand -hex 32)
  test "${#PASS}" = 64
  sudo tee /etc/quote-radar-redis/redis.conf >/dev/null <<EOF
bind 127.0.0.1
port 6389
protected-mode yes
requirepass $PASS
daemonize no
supervised no
dir /var/lib/quote-radar-redis
logfile ""
appendonly yes
appendfsync everysec
maxmemory 128mb
maxmemory-policy noeviction
EOF
  unset PASS
  sudo tee /etc/systemd/system/quote-radar-redis.service >/dev/null <<EOF
[Unit]
Description=Quote Board API quota Redis
After=network.target

[Service]
Type=simple
User=quote-redis
Group=quote-redis
StateDirectory=quote-radar-redis
StateDirectoryMode=0700
ExecStart=$REDIS_BIN /etc/quote-radar-redis/redis.conf
Restart=on-failure
RestartSec=3
NoNewPrivileges=yes
PrivateTmp=yes
UMask=0077

[Install]
WantedBy=multi-user.target
EOF
  sudo systemctl daemon-reload
  sudo systemctl enable --now quote-radar-redis
)
```

验证：状态 active、只监听 127.0.0.1:6389，认证后 PONG。内存限制为示例，不是系统总内存上限；关注 AOF 磁盘和内存，达到上限后写入会失败，公开 API 将拒绝请求而不是丢失限流记录。

```bash
sudo systemctl is-active quote-radar-redis
sudo ss -lntp | grep ':6389'
radar_redis() (
  set +x
  REDISCLI_AUTH=$(sudo awk '$1=="requirepass"{print $2}' /etc/quote-radar-redis/redis.conf)
  test -n "$REDISCLI_AUTH" || exit 1
  export REDISCLI_AUTH
  "$RCLI" -h 127.0.0.1 -p 6389 "$@"
)
radar_redis PING
radar_redis INFO persistence | grep -E 'aof_enabled|aof_last_write_status'
```

如未启动，查看 `sudo journalctl -u quote-radar-redis -n 40 --no-pager`，不要直接粘贴可能包含配置内容的原始日志。不要执行 FLUSHALL/FLUSHDB。

## 4. 配置新 Web、低内存构建、先在回环端口验收

原项目的 data 必须是可信的实际线上数据目录。Web 进程应与原站使用同一 Linux 身份，对偏好、提交库有相同文件权限；不要用 chmod 777。若有自定义数据库路径、.env.production.local、PM2 专有环境变量或本地未跟踪的必要站点配置，先对照补到新 Web；不要复制整个旧 node_modules、.next 或用旧版本的 config 覆盖新代码。

```bash
cd "$REL" || exit 1
set +x
(
  set -eu
  umask 077
  test "$PWD" != "$APP"
  test -d "$APP/data"
  test ! -e data && test ! -L data || { echo '发布目录已有 data，停止'; exit 1; }
  test ! -e .env.local && test ! -L .env.local || exit 1
  ln -s "$APP/data" data
  PASS=$(sudo awk '$1=="requirepass"{print $2}' /etc/quote-radar-redis/redis.conf)
  test "${#PASS}" = 64
  awk '!/^[[:space:]]*(export[[:space:]]+)?RADAR_API_(TRUST_PROXY|REDIS_URL|LIMIT_DB|LOG)[[:space:]]*=/' "$APP/.env.local" > .env.local
  printf '\nRADAR_API_TRUST_PROXY=1\nRADAR_API_REDIS_URL=redis://:%s@127.0.0.1:6389/0\nRADAR_API_LOG=1\n' "$PASS" >> .env.local
  unset PASS
  chmod 600 .env.local
  test "$(readlink -f data)" = "$(readlink -f "$APP/data")"
  pnpm install --frozen-lockfile
  pnpm test:api-limits
  nice -n 10 pnpm build:server
  echo 'BUILD_OK'
)
```

必须看到 BUILD_OK 才继续。若不用 Redis，先跳过上述 PASS 两行，并将 printf 一行改成 `printf '\nRADAR_API_TRUST_PROXY=1\nRADAR_API_LOG=1\n' >> .env.local`。配置错误的 Redis URL 不会自动降级 SQLite。若退回 SQLite，要删除**新 Web** 的 Redis 配置再重启新进程，不能直接停止 Redis 碰运气。

```bash
cd "$REL" || exit 1
unset RADAR_API_TRUST_PROXY RADAR_API_REDIS_URL RADAR_API_LIMIT_DB RADAR_API_LOG
pm2 start "$REL/node_modules/next/dist/bin/next" --name "$NEW" --cwd "$REL" --interpreter "$(command -v node)" -- start -H 127.0.0.1 -p 3101
pm2 describe "$NEW"
sudo ss -lntp | grep ':3101'
curl -sS -o /dev/null -w 'docs: %{http_code}\n' http://127.0.0.1:3101/docs/api
curl -sS -o /dev/null -w 'missing trusted header: %{http_code}\n' http://127.0.0.1:3101/api/v1/status
curl -i -H 'X-Radar-Client-IP: 127.0.0.1' http://127.0.0.1:3101/api/v1/status
radar_redis INFO keyspace
```

**预期依次为 200、503、200**，末次应有 X-RateLimit-* 响应头且 Redis db0 出现带过期时间的记录。在仅监听本机的测试端口用固定测试标识验证应用；上线后必须由代理覆盖，不让外部请求自行提供。若缺头仍为 200，说明可信代理开关未生效。带头仍为 503 先检查 Redis、环境和日志，不切流。检查 status 的各模块 generatedAt 与线上文件是否一致。

## 5. Nginx：只作用于公开查询 API

### 5.1 找对配置，备份

```bash
if [ -x /www/server/nginx/sbin/nginx ]; then
  NG=/www/server/nginx/sbin/nginx
  MAIN=/www/server/nginx/conf/nginx.conf
  SITE=/www/server/panel/vhost/nginx/$DOMAIN.conf
else
  NG=$(command -v nginx)
  MAIN=/etc/nginx/nginx.conf
  SITE=/etc/nginx/sites-available/$DOMAIN
fi
sudo "$NG" -t
sudo "$NG" -T 2>&1 | grep -E '^# configuration file|server_name |location |proxy_pass |real_ip_header|limit_req_zone' | less
```

按 q 退出。核对正在运行的 Nginx 使用哪个二进制和主配置。若使用 -c 自定义配置，检查和 reload 都要带相同 -c。宝塔常把反代放在 `/www/server/panel/vhost/nginx/proxy/域名/*.conf`，其他系统可能在 /etc/nginx/conf.d。**SITE 必须是该域名的 HTTPS server 所在文件，PROXY 必须是已有业务 location / 的文件**；按实际路径改变量。不要把完整 nginx -T 或配置文件公开。

```bash
PROXY="$SITE"   # 如果反代是独立 include 文件，改成那个文件的绝对路径
BK="$BASE/nginx-$(date +%Y%m%d-%H%M%S)"
mkdir -p -m 700 "$BK"
sudo cp -pL "$MAIN" "$BK/main.before"
sudo cp -pL "$SITE" "$BK/site.before"
sudo cp -pL "$PROXY" "$BK/proxy.before"
printf '备份 %s\n主配置 %s\n站点 %s\n反代 %s\n新项目 %s\n' "$BK" "$MAIN" "$SITE" "$PROXY" "$REL"
```

备份不要放在 *.conf 自动加载目录内。保存以上路径；最好保持当前 SSH 窗口不要退出。

### 5.2 核实真实 IP

- **浏览器直连 Nginx**：默认使用 $remote_addr，无需添加 real_ip_header。分别用电脑和手机流量访问，检查本站访问日志确实为不同出口。
- **有 CDN 或上层代理**：只信任其官方公布且及时更新的回源网段，在对应 server 中配置 real_ip。示意：`set_real_ip_from <可信上游网段>;`，`real_ip_header <上游保证覆盖的真实IP头>;`。多层可信 X-Forwarded-For 链才考虑 `real_ip_recursive on;`。按上游文档配置，不能照抄占位符、不能使用 0.0.0.0/0 或 ::/0。必要时在防火墙限制源站只允许 CDN 回源。未确认前停止切换。CDN 关闭本域名 /api/v1/*、/api/catalog、/api/transit 的边缘缓存，确保每次到达网关。
- 若使用宝塔防火墙、已有 limit_req 或访问控制：新增 location 不会自动继承其他同级 location 的设置。把需要保留的规则同步进新块；已有 API location 时合并，不要重复定义。保留现有 SSL、证书验证、WebSocket、静态资源和其他站点配置。

### 5.3 编辑主配置（只添加一次）

`sudoedit "$MAIN"` 或宝塔 → Nginx → 配置修改。只在 **http { … } 内、加载各站点 server 配置之前** 加以下三行，不要套第二层 http。只声明共享区不限制普通页面。

```nginx
limit_req_zone  $binary_remote_addr zone=quote_api_ip:10m rate=10r/s;
limit_req_zone  $server_name        zone=quote_api_site:1m rate=120r/s;
limit_conn_zone $binary_remote_addr zone=quote_api_conn:10m;
```

### 5.4 建立本站 API 专用片段

使用不属于 *.conf 自动加载范围的绝对路径。已有同名文件先检查，不能盲目覆盖。

```bash
SNIP="$(dirname "$MAIN")/quote-api-v1.inc"
sudo test ! -e "$SNIP" && sudo tee "$SNIP" >/dev/null <<'NGINX'
limit_req zone=quote_api_ip burst=20 nodelay;
limit_req zone=quote_api_site burst=120 nodelay;
limit_req_status 429;
limit_conn quote_api_conn 8;
limit_conn_status 429;
error_page 429 = @quote_api_busy;
proxy_intercept_errors off;
proxy_cache off;
proxy_connect_timeout 2s;
proxy_read_timeout 10s;
proxy_http_version 1.1;
proxy_set_header Host $host;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_set_header X-Radar-Client-IP $remote_addr;
proxy_pass http://127.0.0.1:3101;
NGINX
echo "$SNIP"
```

宝塔示例 SNIP 为 /www/server/nginx/conf/quote-api-v1.inc。若是标准 Nginx，下方 include 路径改成 /etc/nginx/quote-api-v1.inc，以 echo 的实际路径为准。

### 5.5 编辑本站 server 并切流

`sudoedit "$SITE"` 或宝塔 → 网站 → 本站 → 配置文件。下列内容放在 **HTTPS server 内、与原 location / 平级**。不要放到 location / 里面，也不要对整个 /api/ 限流。

```nginx
location ^~ /api/v1/     { include /www/server/nginx/conf/quote-api-v1.inc; }
location = /api/catalog  { include /www/server/nginx/conf/quote-api-v1.inc; }
location = /api/catalog/ { include /www/server/nginx/conf/quote-api-v1.inc; }
location = /api/transit  { include /www/server/nginx/conf/quote-api-v1.inc; }
location = /api/transit/ { include /www/server/nginx/conf/quote-api-v1.inc; }

location @quote_api_busy {
    default_type application/json;
    add_header Access-Control-Allow-Origin "*" always;
    add_header Access-Control-Expose-Headers Retry-After always;
    add_header Retry-After 1 always;
    add_header Cache-Control no-store always;
    return 429 '{"code":429,"message":"Too many requests","error":"RATE_LIMITED","retryAfter":1,"data":null}';
}
```

再执行 `sudoedit "$PROXY"`。**只改本站已有的业务代理，不新建第二个 location /**。把旧 Web 对应的 proxy_pass 改为新端口，保留原有头、超时等。若已有单独的 /_next/、静态资源、/docs 或 /api/ 等代理到旧 Web，也要逐项核对；一个页面与其 JS/CSS 必须来自同一版本。若 Nginx 直接读取旧 .next/static，调整到新站或改为代理。对代理到 Next 的通用 location 也应覆盖 X-Radar-Client-IP，避免经过路径规范化后信任了客户端传入的同名头。

```nginx
# 原 location / 内，替换 proxy_pass，合并请求头；不要重复
proxy_pass http://127.0.0.1:3101;
proxy_set_header Host $host;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_set_header X-Radar-Client-IP $remote_addr;
```

不要将 limit_req、limit_conn 加到通用 location。以上精确匹配不包含 /api/catalog/revalidate、/api/preferences 和 /api/shops/submit。保留原有内部刷新权限限制及 COLLECTOR_REVALIDATE_SECRET，Worker 和新 Web 的值必须一致。如原站没有刷新密钥，不应向公网新增开放刷新权限；先通过可信内网入口保护该路径，另行安排密钥同步。

### 5.6 检查再平滑重载

```bash
sudo "$NG" -t && sudo "$NG" -s reload
```

若 nginx -t 失败，不要 restart；原服务仍运行旧配置，修复或按第 8 节回退。使用宝塔自动保存重载时，确保主配置先加载、片段路径正确、新应用已就绪。不要混用另一套系统 Nginx 命令。

## 6. 验收：新 Web、真实 IP、Redis 和限流

```bash
for p in / /official /api-transit /docs/api /docs/api/openapi.json /docs/api/llms.txt /api/v1/status '/api/v1/products?limit=1' '/api/v1/official/plans?limit=1' '/api/v1/transit/stations?limit=1'; do
  curl -sS --max-time 15 -o /dev/null -w "%{http_code} $p\n" "https://$DOMAIN$p"
done
curl -sS -D - -o /dev/null "https://$DOMAIN/api/v1/status" | grep -iE '^HTTP/|^x-ratelimit|^retry-after|^cache-control'
radar_redis INFO keyspace
pm2 logs "$NEW" --lines 25 --nostream
pm2 ls
```

预期全部 200，status 应有 X-RateLimit-Limit / Remaining / Reset，v1 Cache-Control 为 private, no-cache。检查页面样式、导航、调试请求能成功，浏览器控制台无新版本 JS/CSS 404。**仅看到响应头还不能证明按真实 IP 隔离**：

1. 等 61 秒，让测试设备所在出口的分钟额度恢复。电脑和手机关闭代理，手机关闭 Wi-Fi，确保公网出口不同，IPv6 为不同 /64。
2. 电脑在文档选择「数据更新状态」，连续手动请求两次，查看剩余额度；手机用流量请求同一接口一次。若没有其他调用，分别应看到电脑 59→58、手机 59。电脑刷新首页再请求应为 57；仅浏览网页不扣额度。
3. Redis 专用实例 db0 的 keys 和 expires 应出现增长，PM2 日志能看到对应调用。若使用本机 SQLite，改查 data/api-limits.sqlite 是否创建并更新。
4. `cd "$REL" && pnpm test:api-limits` 使用模拟时间验证秒级、10 秒、分钟、小时、自然日和阶梯冷却，不向生产发批量 HTTP。不要将压测、持续超限测试或测试夹具脚本直接指向生产。

应用内策略：每 IP 5 次/秒、20 次/10 秒、60 次/分钟、1,000 次/整点小时、5,000 次/北京时间自然日；各档共享 60/30/15/10 次分钟额度。并发 3，业务全局 48。短时峰值先退避，首次突发/分钟超限冷却 30 或 60 秒，24 小时内重复处罚为 5 分钟、15 分钟、1 小时、6 小时、24 小时。冷却期请求不延长处罚。Nginx 是额外的入口保护，只有到达应用的请求参与 Redis 阶梯计数。应用 429 应保留原始 Retry-After，不得统一改为 1 秒。

## 7. 验收采集和保存进程

```bash
printf '发布前 PID=%s，当前 PID=%s\n' "$WORKER_PID" "$(pm2 pid quote-worker)"
pm2 logs quote-worker --lines 50 --nostream
stat -c '%y %n' "$APP"/data/{catalog/public,official-prices/latest,transit/latest}.json
readlink -f "$REL/data"
curl -fsS "https://$DOMAIN/api/v1/status"
```

确认 Worker 仍 online、PID 未变。等下一次原有任务到期后，按模块比对文件时间和接口 generatedAt；各模块周期不同，不能要求几分钟内都刷新。不要启动第二份 Worker，不要手工全量采集。页面能否自动看到新数据取决于同一 data 和现有读取缓存时效，不靠 API 请求触发采集。

- PREWARM_BASE_URL 已是正式域名：检查 Worker 下次日志的 revalidate 和 GET /api/catalog 均为 200。
- 若是 localhost:3000：此刻**保留旧 Web**。另选采集批次间隙，将原目录 .env.local 的 PREWARM_BASE_URL 改为正式可信 HTTPS 域名，确认 PM2 没有同名旧环境覆盖。已有 Worker 在启动时读环境，改文件不会自动改变常驻进程。需要时另行安排仅重启 quote-worker，确保没有采集在途；这不是本次 Web 上线的必要步骤。不要执行 pm2 restart all。若原先未启用预热，可继续不启用。
- 不再需要旧进程前，先确认没有指向 3000 的内网调用、没有公网直达源站端口。保留旧目录，因为 Worker 仍在这里运行且新站链接其 data。不要把 Web 升级误当作已升级 Worker。

全部正常后执行：

```bash
pm2 save
```

观察期后仅当确认原站是独立 Web、没有旧端口依赖、回滚方案就绪时，才考虑 `pm2 stop quote-web`。不要删除原目录。日后上线应更新当前实际生效的 Web 发布目录，不要只在 Worker 目录中 pull 后重启旧站。

## 8. 一键回退本站 Nginx（使用同一终端变量）

如果旧站停止过，先启动它并确认 3000 正常。以下命令假设备份以后没有其他人修改这些配置。若有，先 diff 并手动回退本次变更，不要覆盖别人的修改。

```bash
(
  set -eu
  curl -fsS --max-time 10 http://127.0.0.1:3000/ -o /dev/null
  test -s "$BK/main.before"
  test -s "$BK/site.before"
  test -s "$BK/proxy.before"
  sudo cp -p "$BK/main.before" "$MAIN"
  sudo cp -p "$BK/site.before" "$SITE"
  if [ "$PROXY" != "$SITE" ]; then sudo cp -p "$BK/proxy.before" "$PROXY"; fi
  sudo "$NG" -t
  sudo "$NG" -s reload
  curl -fsS --max-time 15 "https://$DOMAIN/" -o /dev/null
  echo 'ROLLBACK_OK'
)
```

确认旧站已经恢复、已有连接排空，再 `pm2 stop "$NEW"`、`pm2 save`。不回滚 data、不清 Redis、不操作 quote-worker。若仅 API 报 503，优先查 X-Radar-Client-IP、Redis PING、内存及快照，不要先重启采集。

## 参考

- [项目接口与数据口径](public-api.md)、[定时采集](collect-schedule.md)
- [Nginx 真实 IP](https://nginx.org/en/docs/http/ngx_http_realip_module.html)、[请求限速](https://nginx.org/en/docs/http/ngx_http_limit_req_module.html)、[平滑重载](https://nginx.org/en/docs/control.html)
- [Redis 安全配置](https://redis.io/docs/latest/operate/oss_and_stack/management/security/)、[PM2 进程管理](https://pm2.keymetrics.io/docs/usage/process-management/)、[Next.js 自托管](https://nextjs.org/docs/app/guides/self-hosting)
