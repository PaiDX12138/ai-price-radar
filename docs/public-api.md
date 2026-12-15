# 开放 API v1

- 网页：`/docs/api`，可用 `?endpoint=productOffers` 直接打开某个 operationId。
- 机器可读：`/docs/api/openapi.json`（OpenAPI 3.1）、`/docs/api/llms.txt`。两者均从 `src/lib/public-api/contract.ts` 生成。JSON 的 servers 使用同源相对地址 `/api/v1`。
- 数据入口：`GET /api/v1/…`，免登录、不读取 Cookie、不访问第三方、不启动采集。调试器请求与独立调用共用额度。普通页面和静态文档不消耗配额。旧的 `/api/catalog`、`/api/transit` 也经过同一个网关。偏好、提交和内部刷新接口不在此范围。
- 仅返回允许字段，原始快照和采集错误不会透传。页面中的“响应示例”为模拟值，以“实际响应”为准。参数区分大小写，不允许重复；页码 1–10000，每页 1–50 条。查询参数或资源 ID 需 URL 编码。
- 200 数据可以带 ETag；用 If-None-Match 复查，未变化返回 304。命中缓存、无效参数、未命中资源仍消耗额度。响应缓存按快照对象和筛选条件隔离，最多 256 项、8 MiB，随快照读取器更新失效。不对 API 做共享 HTTP 缓存。
- 卡网遵守现有可见窗口，待核实或采集失败不参与最低在售价。官网汇率和价格按快照时间展示，历史或估算状态不代表当前可成交价格。中转站不同货币、额度口径、单位不直接比较。数据源缺失返回 503；有效空列表为 200。`meta.stale` 为模块快照过期或降级提示（卡网 2 小时，中转 24 小时，其他 48 小时），逐条价格另看时间和状态。

## 上线前必须设置客户端 IP

Next 路由拿不到可信客户端套接字。默认 `RADAR_API_TRUST_PROXY=0` 忽略客户端传入的所有 IP 头，所有请求共用一个保守配额，适合本机调试，**不能直接作为公网按访客限流部署**。

1. 让 Next 仅监听回环地址（如 `pnpm exec next start -H 127.0.0.1 -p 3000`），或用防火墙只允许最后一层代理连接源站。先确认无法绕过代理访问源站。
2. 在现有 Nginx 的代理 location 中强制覆盖 `X-Radar-Client-IP`。如果前面还有 CDN，必须先通过可信 CDN 网段和真实 IP 模块还原 `$remote_addr`，不要直接传入客户端自带的 X-Forwarded-For。所有内部预热、健康检查也应走这个入口。
3. 线上设置 `RADAR_API_TRUST_PROXY=1` 并重启 Next 服务。此时缺失、多值或非法 IP 头的公开 API 会返回 503，不会影响页面。IPv4 按单个 IP，IPv6 按 /64 计数。数据库不保存原始 IP。
4. 多台机器必须共享同一个 `RADAR_API_REDIS_URL`（独立 Redis，支持 redis:// 或 rediss://、Lua 和事务）。不配置时使用本机 `data/api-limits.sqlite`，可由 `RADAR_API_LIMIT_DB` 指定独立文件；同机进程共享，禁止放在网络盘。配置 Redis 后连接失败仅 API 返回 503，不回退到各自独立的计数。不要向前端暴露连接串。
5. 推荐在网关增加高于应用配额的流量上限，限制大流量到达 Node。以下示例只限制公开数据入口，**不要把 limit_req 或 limit_conn 写在全站 location /**。上线前按机器能力调整全站上限。

```nginx
# http 块
limit_req_zone $binary_remote_addr zone=radar_client:10m rate=10r/s;
limit_req_zone $server_name zone=radar_total:1m rate=120r/s;
limit_conn_zone $binary_remote_addr zone=radar_conn:10m;

# server 块（已有的 location / 保留）
location ~ ^/api/(v1(?:/|$)|catalog/?$|transit/?$) {
    limit_req zone=radar_client burst=20 nodelay;
    limit_req zone=radar_total burst=120 nodelay;
    limit_req_status 429;
    limit_conn radar_conn 8;
    limit_conn_status 429;
    error_page 429 = @radar_throttled;
    proxy_cache off;
    proxy_intercept_errors off;
    proxy_read_timeout 5s;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Radar-Client-IP $remote_addr;
    proxy_pass http://127.0.0.1:3000;
}
location @radar_throttled {
    default_type application/json;
    add_header Access-Control-Allow-Origin "*" always;
    add_header Access-Control-Expose-Headers Retry-After always;
    add_header Retry-After 1 always;
    add_header Cache-Control no-store always;
    return 429 '{"code":429,"message":"请求过于频繁","error":"RATE_LIMITED","retryAfter":1,"data":null}';
}
```

Nginx 先执行语法检查再重载；CDN 也应跳过公开 API 的共享缓存。`RADAR_API_LOG=1` 仅记录操作名、状态和耗时。若设置 `PREWARM_BASE_URL`，应指向经过可信代理的站点地址。

## 配额与验证

- 同 IP 5 次/秒；20 次/10 秒；60 次/分钟。按 60、30、15、10 四档另计共享分钟额度，修改参数或资源 ID 不会重置计数。1,000 次/整点小时，5,000 次/北京时间自然日。每 IP 最多 3 个并发，全服务最多 48 个业务处理租约，进程异常后 10 秒自动释放。
- 超过秒级或并发峰值短暂退避；小时和日额度耗尽等窗口重置。10 秒突发首次冷却 30 秒，分钟或档位超限首次 60 秒。滚动 24 小时内重复超限升至 5 分钟、15 分钟、1 小时、6 小时、24 小时。冷却期间不重复处罚。以 429 的 Retry-After 秒数为准。
- `pnpm test:api-limits` 用虚拟时钟验证限流，不向网站发请求。`pnpm test:api` 在本地站点运行后按正常速率检查 32 条路径和参数校验；默认 http://localhost:3000，可用 TEST_API_ORIGIN 指定本机测试实例。需有各板块快照，过期或无有效报价时部分详情预期为 404。
- 上线验收：从两个不同真实出口访问 `/api/v1/status`，确认各自剩余额度独立；确认 `/docs/api` 不消耗额度。不要在生产环境执行高频测试。
