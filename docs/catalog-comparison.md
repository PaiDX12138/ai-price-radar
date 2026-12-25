# 卡网分类和最低价

商品归组和标准价资格分别判断。未确认的报价仍可搜索；没有可比报价时目录返回空价，最低价 API 返回 404，统计返回 count=0、min=null。不要使用报价列表第一条作为最低价。规则只作用于卡网目录，不改变官网、独立短信/邮箱平台或中转站的独立计费表。

## Linux 发布（PM2）

先核对 Nginx 实际端口、PM2 名称、工作目录及备份空间。另有 cron 写入目录时先暂停。只支持单实例 quote-worker 在 Git 仓库，接流的 Web 在同一目录，或按 deploy-public-api.md 建立的 $HOME/quote-releases/api-* 独立归档目录（共享 data 软链，独立 .env.local；若还有自定义文件请不要使用自动切换）。需有相邻目录写权限，保留旧构建和备份所需的空间。运行前做好服务器快照。

~~~bash
cd /www/wwwroot/radar.ftuashcahs.xyz
pm2 ls
grep -n proxy_pass /www/server/panel/vhost/nginx/radar.ftuashcahs.xyz.conf
git pull --ff-only origin main
# 仅选实际接流的一个。省略 --collect 可只发布并重标，不重新抓取。
bash scripts/refresh-catalog.sh quote-web --collect
# bash scripts/refresh-catalog.sh quote-web-api-v1 --collect
curl -fsS "https://radar.ftuashcahs.xyz/api/catalog?check=$(date +%s)"
~~~

脚本先在临时目录用锁文件安装并构建，暂停 Worker 后备份两份快照、重标并验证公开快照，短暂停 Web 切换构建和数据。带 --collect 时恢复 Web 后执行 pnpm collect:all，运行公开快照回归并将逐组结果写入备份目录 after.json，最后恢复 Worker。单店采集失败需看各采集器日志，进程退出成功不代表所有店铺都已更新。公网应为 isDemo=false、comparisonVersion=3、productCount=127，且 generatedAt 与数据目录一致。否则先核对反代、缓存、Web 工作目录，勿反复重采。失败时检查 pm2 ls 和打印的备份位置，已完成切换后重采失败不会回滚到旧分类。未验证的自定义发布环境请手动按下文停写、备份和回放。

## 规则与数据

- collectors/catalog-membership.mjs 在最低价判定之前确定商品最终归属，含缺货、失效和不参与比价的报价。按实际交付拆分共享、资格、链接、环境、邀请、额度、邮箱收码和联合订阅；无法证明代充的标题归入相应平台的交付未明组。通用多模型中转不归单一订阅。每个新组必须有独立价格单位或声明仅展示。
- node scripts/test-catalog-comparison.mjs --snapshot data/catalog/public.json --report /tmp/catalog-v3.json 校验每组可见商品 ID 和最低价，输出含原始标题，请保存在受控目录并使用未占用文件名。

- Plus 列表按实际交付归组。仅卖验证、工具源码、按 U 计价的升级额度、Team 平替、拼车及优惠代充不能作为 Plus 试用订阅。缺乏账号或订阅证据的 GPlus 套餐卡归其他商品，已核实的镜像链接和明确镜像分类仍归中转。

- `collectors/classify.mjs` 解析原始标题、SKU 和来源上下文。URL 与标题共同命中的人工证据可指定分类，不绕过比价条件。版本 3 先由 `collectors/listing-identity.mjs` 统一识别商品主体、别名和冲突。ChatGPT Pro、Claude Pro / Max、Cursor、Grok、Gemini Plus / Ultra 分开代充和成品账号。Gemini Ultra 5x、20x 分开，未知倍率仅展示；Kiro 额度成品按 1000、2000、5000、10000 分档。手机短信按目标分类，邮箱验证码、多个平台混售不能充当单次手机短信。原链接保留在代充分组。
- `collectors/catalog-policy.mjs` 保存各 slug 的统一单位、交付、独享/共享、付款声明、期限、质保和排除原因。新分类必须声明单位，并补正反例。月度指月卡、一个月或 30 天，年度指年卡、12 个月或一年。充值、成品、席位不能串价；“月度成品号”要求明确的成品交付且无共享/残缺等信号，并不代表已核实独享；“月度独享成品”还要求明确独享。优惠资格、附条件、协议不明、工具等不得进入标准订阅价。混合币种、面额或交付不一致的目录默认仅展示。仅展示不等于缺货。
- 每条报价的 `comparison` 记录规则结构版本、单位、命中片段、语义字段、是否有人工归类依据和排除原因。快照级 `classificationVersion` 随分类相关文件变化，worker 在版本变化时执行全量重标。统计中 `offersClassified` 不含“其他商品”，`offersComparable` 是通过规格检查的条数，不代表有效有货数。
- 质保期限和订阅期限分开。仅首登、只保开通、短保、期限未知都不算长期。长期要求明确至少 15 天；有多个时长时从严。保留兼容字段 `warranty`（是否长保），`nonWarrantyLowestPrice` 意为未确认长保组最低，不等于卖家声明无质保。
- `src/lib/catalog/format.ts` 的 `canSetPrice` 是统一入口：规格合格、匹配当前 slug、正数价格、有货、可确认、未过期。真实旧快照缺少比价结论时不参与最低价。API 原始报价的 `comparable` 包含在售和时效判断。
- `src/lib/catalog/queries.ts` 在搜索和分页前检查异常低价。同组至少 6 个来源时，每家只取一次最低报价，低于下中位数 20% 的暂缓比价。普号例外：至少三家不同来源的最低价落在相差不超过 25% 的低价区间时，放行该区间起点及以上的低价，仍拦截其下的孤立超低价。订阅、短信、邮箱不适用此例外。此为运行时复核信号，不更改库存、金额或商品分类。样本不足不能靠该检查发现异常。每次发布仍需抽查新最低。

## 回放与上线

1. 在项目根执行 `pnpm assert:classify`、`pnpm test:catalog`。先在副本运行 `node scripts/reclassify-catalog-snapshot.mjs --snapshot <副本路径> --preserve-urls --apply`，再用 `node scripts/test-catalog-comparison.mjs --snapshot <副本路径>` 检查各组最低、长保最低和 API 一致性。
2. 暂停写快照的进程，备份同一批次的 public.json 和 latest.json。执行 `node scripts/reclassify-catalog-snapshot.mjs --preserve-urls` 预览，确认迁移方向后追加 `--apply`。逐文件原子替换，不是跨文件事务。默认不带保留链接选项时，原有 Kami 链接修复仍会执行。
3. 再运行一次预览，确认 changed、decisionsChanged、urlsChanged 均为 0。对两个文件分别运行上面的检查脚本。脚本以生成时间为基准回放，并未使历史报价重新生效。线上必须运行最新构建和采集 worker 才能得到新报价。
4. 回滚时停止写入，恢复同一版本的代码和两份备份，再重启服务。不要把包含店铺信息的快照提交到 Git。

固定用例覆盖业务边界，但不能证明商家真实交付。发现问题先固化反例，再修规则、全量回放并比较错误入榜和有效报价损失，不能只看分类命中率。
