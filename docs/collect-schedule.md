# 定时采集 — 内置 Worker（与前台进程分离）

架构：**`pnpm worker` 采集 → 落盘快照 → 前台只读**。  
不要把采集塞进 `next dev` / `next start`；页请求禁止直打发卡网。

中转站点同样由本Worker独立调度，无需额外cron。SoleAPI报价6小时、模型探测1小时、逐型号详情失败补采与十五日保存见 [SoleAPI采集运行说明](soleapi-collection.md)。

RunAPI报价6小时、公开对话探测5分钟，沿用同一独立任务调度；表达式时段价格本地重算，详见 [RunAPI采集运行说明](runapi-collection.md)。

Cubence公开基础报价与设置6小时，Logo每日检查，接入同一Worker；登录分组与监测未取得数据，不创建空转轮询或虚构15日历史，详见 [Cubence采集运行说明](cubence-collection.md)。

CrazyRouter报价/媒体矩阵6小时，活跃型号性能1小时、无流量型号6小时，源7日小时原点持续积累15日；独立队列、租约、时段重算和限流退避见 [CrazyRouter采集运行说明](crazyrouter-collection.md)。

## V5.1 阿里云 VPC 网络修复

仅在已实测阿里云 VPC 内网 DNS 可用的服务器上，给 V5 部署脚本传入第二个参数 `--vpc-16688`。脚本先检查 SS11 别名、正式编号与完整库存；通过后才创建共享的 `data/catalog/.shop16688-aliyun-vpc` 标记。Web 与常驻 Worker 均须从应用根目录启动并共用该目录。仅 16688 的两个 HTTPS 接口使用专用解析器；不修改主机 DNS。取消时将该标记改名，后续请求恢复系统解析。

单独验证：`node scripts/recover-16688.mjs --check`。仅在 Worker 暂停且已有数据库备份时使用 `--apply`：只提前 V5 原始错误为 `fetch failed` 的 16688 退避任务，不更改商品时间、失败计数、停用、休店或冷却状态。无需追加全平台重采。重复收录只表示首页核验通过，实际报价以公开快照为准。

查看 `node scripts/shop-collection-status.mjs` 的 vpc16688、gateway502、networkFailed，以及 `node scripts/stream-catalog.mjs data/catalog/public.json --audit --require-fresh-16688` 的 fresh16688、fresh16688Shops、freshS226314。连续两家出现网络失败或网关错误时，对相应平台主机退避 5 至 30 分钟。云猫 catfk.com 独立处理，不切换 DNS；HTTP 502 不能视作已恢复。

## 开箱用法（一键）

```bash
pnpm bootstrap
pnpm shops:migrate          # 首次
pnpm dev:all                # 开发：网站 + worker 同开
# 生产：
# pnpm build && pnpm start:all
```

浏览器打开 http://localhost:3000。Ctrl+C 会同时停掉两个进程。

仍可分开跑：`pnpm dev` / `pnpm start` + 另一个终端 `pnpm worker`。  
单次排障（必须先停止常驻 Worker，避免多个进程抢写快照）：`pnpm worker -- --once`（或 `WORKER_CLAIM_LIMIT=2 pnpm worker -- --once`）。

### V5.7 SQLite 增量发布（启用后取代 JSON 热路径）

- 只从 `6f83532` 通过 `scripts/deploy-catalog-v57.sh <完整提交>` 切换。先 fetch 并从目标提交取出脚本，不提前 pull。脚本校验实际 PM2 工作目录、同盘构建切换、Web 和 Worker 共用数据、可用空间及本机 SQLite 模块。编译、迁移和回归期间暂停两个服务。切换前失败会尝试恢复旧服务；已快进后失败则保留新库，不用旧 JSON 反向覆盖。
- `data/catalog/.use-v57` 同时控制 Web 与 Worker。启用后权威数据为 `market-v57.sqlite`（WAL）；旧版 latest/public JSON 冻结，不用于日常验收。标记存在时库缺失或版本异常应停止而非回退过期报价。不要运行旧版全量 JSON 采集脚本。店铺注册、租约、偏好、官方定价等独立数据库保持原路径。
- 迁移在新文件执行，保存原始商品整行、来源和元数据，按顺序校验完整库与公开投影的 SHA-256、条数、外键及 SQLite 完整性。重复键、两份快照代次不一致、分类规则版本变化等情况会停止切换，不能用去重或修改观测时间绕过。生产发布还逐类核对两种读路径的归属、可比数和价格。
- Worker 只读正在采集的店铺，事务内发布更新；定向采集不推断其他页下架，只有确认的完整采集才能累计缺失。热门提名扫描窄索引。单通道联动健康时最多两个在途店铺，仍共用主机请求时钟和限流退避；低内存时暂缓启动附加任务。实际刷新取决于上游响应和请求容量。
- Web 只读本地数据库。详情按完整筛选集计算价格，只返回当前页及头价候选。列表摘要与异常低价判断在同类别内进行，搜索 API 使用 SQL 分页；15 分钟提醒、60 分钟价格有效、24 小时展示规则不变。
- `bash scripts/check-catalog-v57.sh` 读取最新 SQLite，输出去标识报告及 PM2 进程树 RSS。只分享 report.json。清理旧构建执行 `bash scripts/cleanup-catalog-v57.sh` 预览，核对后再传 `--apply`；不删除整份发布目录、旧快照、数据库及回滚构建。
- 离线灾备：在 Worker 停止后用 `node scripts/market-v57.mjs export 新建空目录` 导出同一事务的两份 JSON，先核验再规划回切；不要直接删除启用标记或单独拷贝运行中 SQLite 主文件。冷备要包含 WAL 或使用 SQLite 备份接口。调度测试 `node scripts/test-shop-refresh.mjs --paced` 使用模拟网络，压力测试 `node scripts/test-market-v57.mjs 已检查点化的测试库 100`，生产构建后可运行 `node scripts/test-web-v57.mjs 已检查点化的测试库`。

### V5.6 联动调度与全站归类

- 归类顺序：标题和类目提名 → 交付形态仲裁 → 生成对应分类的比价条件。补差、工具、验证、资格、独立成品、代充和混合商品不能只按品牌同词归类。无法确定交付时保留为其他商品或对应非标类。15 分钟提醒、60 分钟失去比价资格不变。
- 联动默认从 1500 ms 起步，每连续 16 次健康采集减 125 ms，最低 1000 ms；限制响应触发减速和已有的冷却。显式设置的 `COLLECTOR_LIANDONG_HOST_GAP_MS` 不会自动下调。间隔 ≥1400 ms 时沿用原有积压优先策略，不预支备选刷新。正常负载下，Plus 头价、其他头价、备选分别以 3、4、5 分钟为目标；普通店铺保留轮次。受限于实际请求成本，不保证所有商品都能按期更新。
- 同一货架定向核验失败后，全量回退复用本次首页；未观察的页不续期。相同规则版本下只复用分类输入相同的 SKU，不复用旧库存或旧售价。写入快照串行，分段让出事件循环。
- 生产部署从 614fb66 执行 `scripts/deploy-catalog-v56.sh <目标提交>`，不要提前 pull。编译暂停 Web；重新归类不重置库存时间。已有店铺按到期顺序恢复采集。自动对账只从本站快照和参考站公开快照提名，并在受支持域名核验，单轮最多探测 20 店；失效、限流、停用、别名不等于漏收。失败两次且明确返回店铺不存在则至少 6 小时后错峰复核，不删除记录。
- 验收：`bash scripts/check-catalog-v56.sh`。只分享 report.json。lanes15mSample.liandong 中 successPerMinute 是成功店次，distinctPerMinute 为不同非空成功店数除以分钟数；hotSuccessOnlyOnce 是窗口内仅一次热门成功的店铺，不会产生重复间隔样本。结合 priceLeaders15m 的同商品间隔、当前覆盖及 due、notChecked2h 查看。全站快照核验和调度模拟分别运行 `node scripts/test-catalog-partitions.mjs 输入快照 报告` 与 `node scripts/test-worker-v56.mjs`。

### V5.5 线上采集、缺失证据与对账

- 从 V5.4 发布：目标提交的 `scripts/deploy-catalog-v55.sh <完整提交 SHA>`。独立构建、备份两个快照和店铺库、流式重分类、全表比价回归，验收后再切换采集代码，不重置全量队列。实际在用分类清单仍为 127 类。严禁将商家清单、快照、令牌、探测输出及备份提交 Git。
- 联动保留营业状态探测和主机间隔。仅已验证的 wzyp.cn 使用 info.card_count 与聚合页 total、有效商品数、唯一商品键校验。若首页包含隐藏商品，则改用分类数和聚合页交叉验证并复用首页；校验不通过时回退。一个完整聚合页已覆盖全店时不重复请求分类；多页热点读只更新看到的商品。使用首页计数完整核验的店，最多 20 分钟后下一次热点调度强制全查；其余维持 12 分钟。限流、封禁、超时及休店不会跳过。
- 55 分钟以上的普通积压可提前获得一个尚未紧急的备选位置。联动有积压且上一批成功时，批次间额外等待从 1 秒降到 100 ms；不降低主机请求间隔。按单通道、每次至少 2 个请求、默认 1.5 秒间隔，30 分钟最多完成约 600 店次，尚未扣除热点重查、异常和分页。请用真实吞吐判断容量，不应把热榜新鲜度等同于全店 SLA。
- `scripts/shop-collection-status.mjs` 的 countVerified 为按首页计数核对的批次内店次；hotShopIntervals 统计最近 15 分钟内连续成功观察到的热门店铺间隔，不能推断未读取商品也更新；distinctPublishingShops 是取得非空成功结果的不同店数，实际发布以快照为准。
- 只读 `node --max-old-space-size=192 scripts/shop-coverage.mjs [私有报告的新路径]`：流式检查 latest.json 并与店铺库对照。explicit 是商家明确下架或禁用，absent 是多次完整清单缺失推定，pending 是详情失败、库存未知或暂不确定。过期、无展示行、失败或休店均不能推定商品已下架。仅汇总可对外分享；详细报告包含店名和 ID。
- 参考站的公开榜单并非全店名单。根据公开商品页反查商家身份，仅凭相同店名不合并。独立站需人工审核 HTTPS 主机、适配器及对应的公开商品路径，清单由运营人员在服务器 /root/ 下保管。仅服务器运行 `node scripts/import-verified-shops.mjs /root/quote-v55-approved.json` 预检；加 `--apply` 才会新增，已有和停用店不修改，排队后由唯一 Worker 采集。无需更改 config 或提交数据。
- 回归：`pnpm test:catalog`、`node scripts/test-coverage-v55.mjs`、`node scripts/test-offer-lifecycle.mjs`、`node scripts/test-engine-v53.mjs`。大快照回归独立流式建索引，避免在进程里重复保留两份完整报价。

### V5.4 卡网比价时效

从 6a4eba6 或 02223be 快进时使用目标提交中的 `scripts/deploy-catalog-v54.sh <完整 SHA>`，同时更新 Web 和 Worker。无需重写历史快照。检查 `/api/catalog` 的 priceReminderSeconds=900、priceMaxAgeSeconds=3600；商品 API 的 stale 是提醒（也包括采集失败），comparable 才表示当前可参与比价。快照 meta.stale 是独立的全站数据指标。

### V5.3 采集引擎（延续使用）

- 仅对已验证的 wzyp.cn 使用 500 件聚合页，最多 20 页。每轮全量先看营业状态与分类总数，逐页核对总数、商品键和唯一性；聚合不全回退原分类路径，并在内存中短时记录失败路径。不同店铺是否支持聚合不能互相推断。
- 经完整验证后缓存商品所在页（最多 128 家，重启失效）。热门复查先看营业状态，读取 1–2 个目标页，优先 Plus 头名，跨页备选轮换。未读取的商品不续期、不累计缺失、不恢复下架；目标不见时重读全店。距上次全量满 12 分钟后，下次调度必须全量，不是承诺 12 分钟内一定完成。单独手动采集总是全量。
- 同通道连续读 3 个商品页后可让出给下一家，挂起的店铺保留游标，最多两个店铺上下文，仍串行、共享原有主机间隔，不新增进程。超时、限流和不完整列表不得充当成功全量。相同分类规则且商品标识、标题、价格、链接和标签均未改变时可复用分类，不复用旧库存。
- 六路通用调度在普通任务积压 2 小时以上时，可每 8 个名额借用 1 个未接近过期的备选名额。16688 快速小批次连续成功时下一批可扩至 8 家，慢批或失败退回 4 家。云猫 catfk.com 独立检查：无到期任务且 5 分钟无人尝试时，仅提前一条由内置退避产生的纯 HTTP 502 记录。验证完整有效商品后才将其余同类旧失败按 3 秒间隔排队；不更改 DNS，不提前解锁 Retry-After、停用、租约或休店任务。持续 502 仍报告失败。
- 从 6a4eba6 升级使用目标提交内的 `scripts/deploy-worker-v53.sh <完整提交>`，保留 VPC 标记、站点构建与数据，脚本自动入队。首次重采前无分页索引；全量建索引后才会出现 targeted。不要同时执行 --all。日志 WORKER_V53_PUBLISHED 仅代表联动及 16688 发布；云猫看 YUNMAO_PUBLISHED、YUNMAO_502 或 YUNMAO_PENDING。15 分钟后查看 `node scripts/shop-collection-status.mjs --since="$(cat /root/quote-v53-since)"`，其中 aggregate/targeted/categories 是聚合全量/热点页/逐分类次数；responseMs 是各类请求到响应头的累计毫秒，不含读体与限速等待。再用 `node --max-old-space-size=160 scripts/stream-catalog.mjs data/catalog/public.json --audit` 核验新鲜商品。离线回归：`node scripts/test-engine-v53.mjs`。

### V5.4 卡网调度

联动、16688、catfk、其他 ShopApi、QXVX 和独立站六路共用一个常驻进程和一份快照。空闲最多等 15 秒，积压批间等 1 秒；联动每通道最多 4 店、16688 每批 4–8 店。各路最多一批等待合并发布，允许下一批先读取，不新增写入进程。SQLite 租约互斥。

- 按商品分长保、短保及月度独享，按不同店铺选价。Plus 头名目标 3 分钟，其他头名 4 分钟，热门备选 5 分钟；每四位优先分配 2 个头名、1 个备选、1 个最老普通任务，无到期任务时互相补位。每 8 位中的第 7 位，若仍有头名已等待 4 分 20 秒且最老备选未满 14 分钟，优先借给头名，保留普通任务名额。启动和发布后按上次采集时间提前新头名，不覆盖租约、退避和冷却。失败店不占据头名；优先复查有效最低价，同价取最近观测，过期商品只在没有有效候选的位置补位。上游耗时、限流和积压会延长实际间隔，不能将目标当成 SLA。
- 只有通道本身不可用才暂停该通道。单次 403、普通 HTML、超时等只处理该店；明确限流、挑战或 Retry-After 按实际响应主机持久化暂停，跨通道生效。连续不同店的网关/网络故障才触发同主机退避；不会把全平台的排期统一改到半小时后。旧版尚未到期的冷却和租约自然到期后恢复。联动每轮最多追加 1 个缺失详情核验，使用同主机限速。
- 报价按最后一次商品观测时间计算，满 15 分钟显示待更新，满 60 分钟退出最低价，历史记录仍可展示；列表残缺时没看到的商品标成待核验，不计入下架次数。库存异常、失败店铺也不参与比价。页面沿用 30 秒偏好轮询，服务端会在报价到期时失效缓存。
- 店铺收录验证 16688 店铺详情返回的正式编号。新增店只写排期，不从 Web 启动第二个 Worker。开机补齐种子，尊重已停用店铺。全量重采使用 `node scripts/refresh-shops.mjs --sync-16688 --enqueue`，由常驻 Worker 消费，不要同时执行 `--all`。用 `node scripts/shop-collection-status.mjs --since=<入队输出的ISO时间>` 看去重店铺尝试数、最近 15 分钟成功数和积压；`node scripts/stream-catalog.mjs data/catalog/public.json --audit --require-fresh` 检查双平台新观测，不是全队列完成证明。

- 普通店铺价格或库存变化、低库存、库存未知、列表不完整或售罄均按 15 分钟排期；其他正常店 30 分钟。确认关店、打烊或封禁后撤下报价，北京时间次日 00:00–00:30 分散复查，期间指定单店也不会强采。
- 单请求默认上限 15 秒，单店含翻页和详情核验默认 90 秒。联动和 catfk 串行队列失败走店铺退避，不立即重试；其余每店最多为暂时性网络错误、超时或 500/502/503/504 追加一次请求。限流、拒绝访问不立即重试；失败按 5、15、30、60、120、360 分钟退避，考虑 Retry-After。通道暂停时未发起的任务单列为 deferred，不累计失败。
- 未知库存标记待核验，库存 0 是缺货而非下架。请求失败不改旧库存或采价时间。仅成功完整列表能累计缺失次数：首次缺失待核验，至少两次且跨度不少于 30 分钟才撤展；明确下架无需等待。残缺列表只合入已确认的商品。
- 慢批次默认每 20 秒提交已完成部分，批末再提交剩余结果。常驻各路合并写盘，写入间隔至少 12 秒。分类规则未变时只重新分类变化店铺。`latest.json` 保留核验记录，`public.json` 排除已下架和超过 24 小时未确认的报价。两文件分别原子替换。
- `node scripts/shop-collection-status.mjs` 只读汇总各平台积压、休店和最近批次；最多读取日志尾部 2 MiB、最近 2 批及进行中记录。单店延迟和失败类型只统计新版日志。离线回归：`node scripts/test-shop-refresh.mjs`。

顺带低频任务：官网订阅价按 `dueOfficialMode`（**每天 06:00 Asia/Shanghai 日更汇率**；已过点且今日未更则兜底补跑 / 周更全量）；邮箱/接码平台价约每 **6 小时** `collect:otp`（`OTP_COLLECT_INTERVAL_MS`）。

## 两轮采集历史与存量清理

历史统一上限为最近两轮，优先于各站旧文档的按天保留配置。按每个站点、报价、接口或监测对象独立计算，不是全站只剩两条数据。高频监测不会挤掉报价。对于一次请求带回的多时点数据，以采集时间分组保留整组；可展示的历史趋势可能变短。原文按内容去重，重复出现时刷新采集时间。现行报价、库存、调度、店铺、收藏、拉黑、手工备份和导入备份不在清理范围内。

- 中转站本轮结束后清理历史表和失去引用的原始响应；报价、监测任务分开计算。只处理本站归档目录内、文件名匹配哈希的普通文件，不跟随符号链接。官网采集记录按模式保留两条。
- 店铺 worker 在启动及批次结束时清除已退出进程遗留的分类输入输出文件。采集日志按店铺和批次类型各留两条，流式读取、原子替换。单店原始文件仍为覆盖式写入。
- 旧数据首次清理：先将代码更新至服务器。默认仅预览；实际清理前确认已有可恢复备份并停止所有采集写入。不要手工删除 SQLite、WAL、SHM 或整个 raw 目录。

```bash
node scripts/prune-collection-history.mjs
(
  set -e
  pm2 stop quote-worker
  trap 'pm2 restart quote-worker --update-env' EXIT
  node scripts/prune-collection-history.mjs --apply --compact
  df -h /www
)
```

`--apply` 分批删除，重复执行安全；不压缩时 SQLite 会复用空页。可选的 `--compact` 仅限停采时执行，检查剩余空间和 WAL 后用 `VACUUM INTO` 在相同磁盘生成紧凑副本，通过完整性、外键和关键表计数校验后才原子替换。空间不足或库忙不会替换原库；常驻进程不做整库压缩。预览 rawBytes 是候选字节上限，实际仍被引用的文件保留。离线测试：`node scripts/test-collection-retention.mjs`。

## 并发（内置默认）

| 分组 | 并发 | 代理 |
|------|------|------|
| 链动 liandong | 有 `PROXY_API_URL`：4 通道；否则 1 通道慢采 | 可选，见下 |
| 云猫等 ShopApi / QXVX | 各 2，同主机串行 | 否（直连） |
| 16688 / catfk | 各 1，独立排期 | 否 |
| kami / dujiao / 独立站 | 4，同主机串行 | 否 |

V5.1 分目录生产环境从目标提交提取 `scripts/deploy-worker-v52.sh`，传入完整 SHA。仅升级 Worker，不编译 Web，不同时启动第二个采集器。先备份、再全量排期；只检查新发布，不能据此宣布全量完成。不要用清库、批量重置冷却或刷新旧快照时间来加速。

- `node scripts/shop-collection-status.mjs --since=<入队时间>`：平台 successful5m/15m、due、shopCooling、hostPaused、notChecked2h 为店数；冷却和主机暂停可以重叠。lanes15mSample 为最近 2 MiB 日志中的 15 分钟样本，可能包含重复店，不能代替覆盖率。
- `node --max-old-space-size=160 scripts/stream-catalog.mjs data/catalog/public.json --audit`：hotCoverage 按过去 24h 候选头名的实际观测时间计算，单位为价格分组（可重复店）；plusSeconds 单位秒。它不是现价表，within15m 表示无需提醒，within60m 表示观测未满一小时，满 3600 秒不再参加最低价。用 --since 可只统计新发布的 fresh* 行数。
- `node scripts/test-collection-scheduler.mjs` 为离线自检；可追加 36,050 行历史快照路径复现 732 店虚钟模拟（单店 4.7 秒，批间 1 秒），不是线上测速。

## 代理（可选，主要服务链动）

在 `.env.local` 任选其一：

```bash
PROXY_API_URL=你的按量提取IP接口
# 或固定代理
PROXY_URL=http://用户名:密码@IP:端口
# 兼容旧名
# COLLECTOR_HTTP_PROXY=http://用户名:密码@IP:端口
```

不配代理也能跑：其它平台照常并发；链动单出口 + host 间隔慢采。

内置节约策略：全局 IP 池、standby 复用、每 **10 分钟最多提取 2 次**；通道冷却只推迟该通道上的链动店。

采完后若设置了 `PREWARM_BASE_URL`（或 `NEXT_PUBLIC_SITE_URL`），会 `POST /api/catalog/revalidate` 并预热公开读路径。

## 手工全量（排障）

```bash
pnpm collect:shopapi -- --all
pnpm collect:16688 -- --all
pnpm collect:prices -- --all
pnpm collect:otp                 # 邮箱/接码平台公开价（约 6h 由 worker 自动跑）
# 或
pnpm collect:all
```

可选 `.env.local`（有 Key 才采对应站，无 Key 不影响公开站）：

```bash
SMS_MAN_TOKEN=
ONLINE_SIM_APIKEY=
HERO_SMS_API_KEY=
# OTP_COLLECT_INTERVAL_MS=21600000   # worker 默认 6h
```

## 写出路径

- `data/catalog/public.json` / `latest.json`
- `data/crawl_runs.jsonl` / `data/raw/*`

## 前台缓存

### 修改分类规则后离线刷新存量报价

```bash
node scripts/reclassify-catalog-snapshot.mjs          # 只预览分类迁移数量，不写文件
node scripts/reclassify-catalog-snapshot.mjs --apply  # 不额外备份，原子替换 public/latest
```

此命令重分类当前快照，并将已确认属于 Kami 的旧 `/?cid=商品ID` 链接修正为官方 `/item/商品ID` 详情路由（预览输出 `urlsChanged`）。保留报价数量、商品 ID、价格、库存、原始采价时间、最后看到时间及下架状态；不请求店铺，也不从旧 raw 复活下架商品。无法确定分类的报价保留为 `other-product`，不参与订阅卡统计。默认处理 `data/catalog/public.json` 和 `latest.json`；可用 `--snapshot <路径>` 处理单份快照。应用时不额外生成备份文件，仍保留并发修改检查和原子替换。要修复所有 Kami 商品链接时不要限定单一商品平台。

Kami 新采集使用原站公开的详情链接，未提供时采用官方列表已验证的 `/item/{id}` 路由；不再生成首页查询链接。已有明确的 `/buy/`、`/products/`、`/item/` 等详情路径及非 Kami 平台链接保持不变。URL 限定分类证据同时兼容旧查询链接与修正后的详情链接，避免修链接后失去已核实分类。

接码分类按交付内容判断：`Plus / Pro / 渠道 / 20–30天 / 卡密` 本身不是账号证据。实卡、长效/长期接码、多账号绑定容量属于接码服务；`成品号 / 账密 / JSON交付 / 首登` 等才是账号交付证据。账号的已/未接码、附带接码链接、不保接码等说明不独立拆成接码商品。

回归：`pnpm assert:classify` + `node scripts/test-classification-sms-integration.mjs`。

进程 TTL：`CATALOG_CACHE_TTL_SECONDS`（默认 60，夹紧 30–300）。  
公开 API：`Cache-Control: public, max-age=0, s-maxage=<60-300>, stale-while-revalidate=60`。

## 生产建议

### 中转站点独立调度

2026-11-02：鸡哥AI通过独立`chickener_v1`正式接入，价格6小时、性能1小时、持久化逐型号续采。ZetaAPI按维护者要求暂停展示并移除全部定时任务，不再每日探测停服站；旧说明中的Zeta频率只描述历史。详见[鸡哥AI运行说明](chickener-collection.md)。

SudoCode已接入同一调度：报价/公式/目录每6小时，版本性能每1小时，Logo每日复核；独立持久化next-due、租约、失败退避，不需要新增cron。接口可直接回填15日，小时事实持续保存35日。版本性能不会伪装成渠道独立观测，详见 [SudoCode运行说明](sudocode-collection.md)。

`pnpm worker` 每分钟发现并检查 `config/transit/*.json` 的到期任务，按站点启动独立采集子进程，不需要为每个站点单独新增cron。报价默认6小时，Right Code可用率每小时，ZetaAPI公开心跳每5分钟；详细的分表保存、35日保留和监控范围见 `docs/zetaapi-integration-plan.md`。`start`只读快照，不负责持续采集。

### 停采诊断与自动恢复

- 调度器默认同时运行2个站点子进程（`TRANSIT_WORKER_CONCURRENCY=1..4`），只启动已到期且没有活跃租约的任务。不再每分钟同时启动8个无事可做的Node进程。单个站点配置损坏、启动失败、网络失败不阻断其他站点；4分钟超时后终止，5秒后强制清理，过期租约可接管。
- 运行心跳写入 `transit_worker_heartbeats`，记录进程、主机、最后轮询、活跃子进程及错误；不进入公开数据基线。`pnpm transit:status`现在必须区分心跳缺失/超过3分钟、任务缺失、逾期、失败退避和正在采集。不能仅凭旧的`last_collect_ok=1`判定任务正常。
- PackyAPI报价仍默认6小时，但监测改为独立小时任务，不再依赖报价到期或报价成功。逐型号游标写入 `transit_packy_metric_subjects`，时间预算中止后下次先采尚未完成的型号，失败型号按退避重试，避免永远只采前几个型号。可用率、首Token、总耗时与吞吐仍取同一模型/分组/小时接口事实，最多保留35日，不补造缺失小时。
- RightCode报价失败不再跳过可用率；监测成功和失败均记录独立`performance`运行。RightCode公共源的逐小时点只有约24小时；另有7日/30日各24个粗粒度区间，完整响应仍归档，但不能把7小时/30小时平均值复制成逐小时事实。所以离线超过逐小时源窗口的缺口无法据此精确回填；公共源不含TTFT/耗时/吞吐，界面保留未知，不能冒充网络故障或填0。Cubence公共基础价无公开监测，不创建虚构监测轮询。
- 启动立即检查全部到期任务；常驻每分钟持续检查。原`pnpm worker`已集成，无需新增cron。只想运行中转采集可选择`pnpm worker:transit`（30秒轮询）；已有`quote-worker`时不必另起重复服务。一次性排障可运行`pnpm worker:transit -- --once`，会等待所有到期站点而不是只启动子进程就退出；它不是常驻替代品。
- 可选目录/模型元数据刷新移到真实采集之后，不再阻塞站点网络请求。采集完成原子导出快照，页面仍仅只读快照，不能依赖用户访问页面来触发采集。
- 低于64MiB可用磁盘空间时暂停启动新的采集子进程并明确告警，保留last-good，释放空间后自动恢复。排障时不要删除正式`data/transit.sqlite`、采集原始历史或备份来“修复”缺口。
- 官网明确停服时，不把停服公告的HTTP200当作价格页。ZetaAPI于2026-10-31停服的公告已实测：保留历史报价/监测、记录来源与日期，沿用原有状态标签显示停服，任务每日自动复核，不继续高频轮询已返回410的监控。诊断明确显示`source_closed`，不是调度器漏跑。

沿用本站现有PM2名称的检查/恢复（不是新增未知进程，也不会重启其他业务）：

```bash
cd /www/wwwroot/radar.ftuashcahs.xyz
pm2 describe quote-worker
pm2 restart quote-worker --update-env
pm2 save
pnpm transit:status
pm2 logs quote-worker --lines 50 --nostream
```

若`describe`显示worker并不是本项目`scripts/worker.mjs` / `pnpm worker`或工作目录不同，先修正其原始启动配置；`restart`不会把另一套脚本自动变成本项目Worker。只有`pnpm start`没有采集进程时，数据不会自行更新。系统重启后的拉起仍由已有PM2/systemd启动服务负责；应用无法替代操作系统守护。`transit:status -- --strict`在发现异常时退出2，便于外部监控，不会暴露代理密钥。

用 systemd / Docker / pm2 各起两个进程：`start` 与 `worker`。  
外挂 cron / Windows 计划任务**不是**主路径；仅在无法常驻 worker 时作兜底触发 `pnpm worker` 单次（worker 本身是长循环，一般不需要 cron）。

示例脚本（非推荐主路径）：`scripts/windows-schtasks-collect.example.ps1`。

### V5.5 上线验收

- `bash scripts/check-catalog-v55.sh` 只读生成报告。只分享 `report.json`；同目录的 `private.json` 含店铺标识。若有站外复查清单，可传入保存在 /root 的 JSON 数组（index 为样本序号，hash 为店铺 ID 的 SHA-256）。清单不提交。
- `priceLeaders15m` 对连续发布中仍为候选头价的同一商品按观测时间差计数，同一商品命中多个桶只计一次。换榜、只刷新其他页、发布旧库存均不计新样本。P95 为 null 表示无样本，须同时看最新的 within5m / leaders 及未采集积压，不代表已达标。
- 已注销、被关闭交易、打烊走撤展与错峰复查。失效链接、HTTP 错误、空列表不能证明商户注销。核验完整货架时，店铺总数和公开商品数分别对照自己的基准；定向刷新不会把其他页当成下架。
- 回归用 `node scripts/test-catalog-partitions.mjs 输入快照 新报告文件`，同一品类不拆分，按品类分批顺序核验全部报价。4 万是分组目标，不是截断上限。

### V5.9：单进程增量发布与核验

- 仅从 d2faa63 升级。由 Worker 仓库获取目标提交，先用 git show 提取目标的 scripts/deploy-catalog-v59.sh，再传入完整 SHA。不要提前 pull。维护窗口中暂停 Worker、备份两库、暂停 Web 低内存构建，在新文件中重建 131 个分类并逐行比对，验收后才快进 Worker。沿用 market-v57.sqlite 与 .use-v57 文件名，不能用新 Worker 直接打开未升级库。
- 单通道联动常驻 Worker 每次按剩余时限领取一店，健康时最多两个在途店铺，共享请求时钟、租约和公平轮次。内存不足、通道减速时不再开启第二个任务。成本高的店铺不占满整批。三家不同店铺的连续网关错误才触发暂退，限流及 Retry-After 独立处理。不要手工清空退避、重复启动 Worker 或全站强制并发采集。
- 热门目标 3–5 分钟，非保证；只按同商品实际采集时间计算。普通 15–30 分钟是调度目标，受积压影响。最低价 15 分钟提示，60 分钟失效。过期备选不抢热位，全档过期只优先复查一个。费率更新、重建与展示排序不刷新观测时间。
- 启动约 1 分钟后首轮、之后每 15 分钟检查 PriceAI 公开快照和本地 data/catalog/buyer-fees.json。店铺 ID 对应整数基点 0–2000，显式 0 表示不收费，原子替换文件。不提供则只对 URL 与标题摘要、金额均严格匹配的 16688 / 联动商品估算，逐项 48 小时过期，最多保留 4096 项。不推断整店费率。PriceAI 不可达时保留未过期证据，不删除店铺。可选 PRICEAI_HTTPS_PROXY 仅供两个公开快照路径使用，不在 Git 中写入代理配置。
- 每小时按游标核验最多 3 个遗漏候选、每域最多 1 个失败复查（总计最多 8 个），最多检查 4 个明确的适配器错配。已禁用店铺不自动恢复。内存不足或上一轮未结束时跳过维护。只在本地公开商品可核实后补录。
- 部署后执行 bash scripts/check-catalog-v59.sh，回传 report.json。scheduledDue 含被挡住的到期店；due 仅可领取，hostBlockedDue 为主机暂停子集。leased 与 shopCooling 可重叠。结合 notChecked60m、distinctPerMinute、同 SKU 间隔、当前覆盖率判断；minSweepMinutes 为按最近去重速度外推的乐观下界，非承诺。不要仅凭发布心跳或 due=0 判断达标。内核 OOM 为 null 表示日志不可用。
- 本地执行 node scripts/test-v59.mjs --pressure 做无网络模拟，node scripts/test-shop-refresh.mjs --paced 验证实际共享时钟；Web 生产构建后 test-web-v57.mjs 可传测试库与 --public-api，需具备官方、转站和两种验证码平台的本地快照。严禁使用线上写库做压力测试。

## V6.0 原站费率与增量调度（替代上面的 V5.9 计价规则）

- 升级基线 c7a7f0b。使用 scripts/deploy-catalog-v60.sh 的目标提交版本，勿先在运行目录 pull 或直接替换 market-v57.sqlite。先停 Worker、备份、预采一批热门店原站费率；没有可用证据则停止，保留旧站。构建和全库重分类时暂停 Web，校验 131 组后换库、恢复 Web，再快进 Worker。切换提交前失败尝试回滚，提交后不能覆盖新采集的数据。
- V6 计价从未加费的原价开始；旧版外部价格推断全部作废。优先顺序：自有核实的 data/catalog/buyer-fees.json（店 ID → 0–2000 整数基点，0 表示免收）；显式商品买家费率；原站同商品、同标价的单件无券报价；店铺渠道。禁止把商户成本、标题或 PriceAI 报价当作买家手续费。费率单独更新不刷新商品观测时间。
- 联动 wzyp.cn、云猫 catfk.com：读取 Shop/info 的承担方及 getUserChannel 的可用渠道费率，6 小时刷新，渠道冲突不选最低，失联最多保留 24 小时；承担方变化即时重查。16688 只请求公开支付方式和首选渠道的单件预报价，不下单；总额校验后按 SKU 及原价保存 6 小时，每店单轮最多新增一次预报价，轮换最多 32 份；其他商品外推仅展示。同店不同报价可能采用不同费率，不能把某家店样本作为平台费率。
- JSON 和通用 HTML 仅接受明确的买家基点字段；无证据时仍显示原价，但 unknown 和 estimated 不参与四档最低价，供应商未公开费用时可用本地核实表。首轮恢复期间可比商品少于全部商品。保持提醒 15 分钟、最低价有效期 60 分钟。
- 共享主机时钟仍生效；低内存降为单槽。热门首位目标 3–4 分钟，备选 5 分钟。普通店用标价比较变动，避免含费差额触发重复采集。限流和主机暂停优先于时效目标。
- 15 分钟后及一小时后运行 bash scripts/check-catalog-v60.sh。报告的 feeCoverage 显示各平台费用状态；lanes15mSample 包含 feeRequests；priceLeaders15m 是同一商品的实测间隔。PriceAI 只比对公开快照中的头部报价及提名店铺，不是全量商品真值。feedAvailable=false 时查看 error、failureStreak 和 lastSuccessAt；如机房无法连接可配置原有的 PRICEAI_HTTPS_PROXY，未恢复前不把本地补录当作远端对账。

### V6.1：部署与观察

- 从 0c0d9a9 的 SQLite 线上版本更新：先 fetch，提取目标提交的 `scripts/deploy-catalog-v61.sh`，传入完整提交号。不要先 pull。脚本暂停 Worker、备份并在 Web 停机前预采原站费用；没有成功的 16688 报价且存在候选时中止。构建及重分类期间 Web 会停机。Worker 快进后不自动覆盖新数据。
- 16688 使用默认支付渠道单件报价，按 SKU 和标价缓存。估算和未知费用不进入最低价。只读接口，无下单。PriceAI 快照仅用于核对；网络故障下抽样页面用 partial-pages+local 标识，不算完整对账。
- 执行 `bash scripts/check-catalog-v61.sh` 看最近 15 分钟的价格领先商品间隔、联动成功店次/队列、限流、费用、内存和内核 OOM。linkedHealth 是每 30 秒更新的槽位状态，finished 不表示数据已对外发布。实际发布看 API 的 generatedAt，商品更新看逐商品观测。3～5 分钟是热品目标，限流、容量和低内存降载时以实测为准。只分享 report.json，不分享备份库、私有日志或密钥。
