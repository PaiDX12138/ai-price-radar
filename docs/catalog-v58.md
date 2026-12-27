# V5.8：SQLite 重分类、价格与采集

从 8c6cf20 的 main 工作树部署。不要预先 git pull：先 fetch，从目标提交
git show 取出 scripts/deploy-catalog-v58.sh，在服务器以提交完整 SHA 作第一参数执行。
脚本用于本项目的 PM2 双目录部署。构建及回归期间有维护窗口，并非热更新。
SQLite 文件仍叫 market-v57.sqlite；V5.8 重新生成 cards 投影，不能只换 JS。
旧版运行时不要直接使用新库，反之亦然。严禁从冻结的 latest.json 重建。

脚本核对 PM2 目录、共用库、磁盘、依赖和 Git 状态，暂停采集，通过 SQLite backup
备份，逐行重建到新文件，按 2000 条提交，检查主键、数量、来源、原观测时间、库存、
写入摘要及数据库完整性，执行 127 类分片/SQLite 对比，验收后再恢复增量更新。
快进前异常尝试恢复 Web 和原库；快进后不自动覆盖已采数据。备份目录含私有数据，
不要上传。进程被 SIGKILL 或服务器断电不能靠退出陷阱恢复，需要核对 PM2 及备份。
成功后重新核验用 bash scripts/check-catalog-v58.sh。只分享 report.json。

## 报价口径

- 反代、网页等限制不是商品身份。明确的 Plus 受限成品可进入全部最低，带限制标识；
  普通成品不含受限项，明确完整周期和个人独享才进月度独享。长保要求至少 15 天。
- 不将中转额度、代充、工具或凭证文件仅因出现 Plus 字样视为普通成品。
  单件、单次、月度、年度等比较单位独立判断；套餐数量不清不擅自折算。
- 标价保留在 listedPrice。可选的 data/catalog/buyer-fees.json 是服务器私有 JSON 对象，
  键为本站 sourceId，值为核实过由买家承担的费率（整数基点，0～2000，0 明确免除）。
  例：{"example-shop":280} 表示 2.8%。重建时读入数据库，不热加载。不要提交真实标识。
  已经包含价差的商品不重复加价。
- 无人工费率时，部署时可用 --reference 读取一小时以内的公开快照。只有商品 URL、
  标题、标价和差额按分核对一致时才对该 SKU 标明预估含费（16688 2.8%、wzyp 3% 两种候选）；
  不外推到其他商品。该估算随本次投影保存，标价、标题或 URL 变化即不再匹配；
  不等于支付页核实，不会自动刷新费率。参考不可达时按核实费率或原标价发布。

## 调度与验收

保留 15 分钟提醒和 60 分钟最低价期限；候选按当前真实观测时间提权，限制异常低价、
过期及失败来源抢占。队列压力大时回收一个备用槽给较老店铺，不修改主机请求间隔和
Retry-After。3～5 分钟为目标，非跨站可用性保证。对照报告里的 priceLeaders15m：
samples 是同一 SKU 相邻观测，within5m 是当前快照，不能用店铺回访代替商品时效。
lanes15mSample.liandong 的 successPerMinute 含复访，distinctPublishingShops 才是非空去重数。

本地复现：node scripts/test-v58.mjs；pnpm test:catalog；pnpm exec tsc --noEmit。
仅对测试副本运行 node scripts/market-v58.mjs old.sqlite new.sqlite audit.json public.json；
输出文件必须不存在。再运行 node scripts/test-market-v57.mjs new.sqlite 100，
生产构建后运行 node scripts/test-web-v57.mjs new.sqlite（只用于隔离测试机）。
