# 卡网分类和最低价

商品归组和标准价资格分别判断。未确认的报价仍可搜索；没有可比报价时目录返回空价，最低价 API 返回 404，统计返回 count=0、min=null。不要使用报价列表第一条作为最低价。规则只作用于卡网目录，不改变官网、独立短信/邮箱平台或中转站的独立计费表。

## 规则与数据

- `collectors/classify.mjs` 解析原始标题、SKU 和来源上下文。URL 与标题共同命中的人工证据可指定分类，不绕过比价条件。ChatGPT Pro 三档、Claude Pro / Max 三档分别区分代充和成品账号。原链接保留在代充分组。
- `collectors/catalog-policy.mjs` 保存各 slug 的统一单位、交付、独享/共享、付款声明、期限、质保和排除原因。新分类必须声明单位，并补正反例。月度指月卡、一个月或 30 天，年度指年卡、12 个月或一年。充值、独享成品、席位不能串价；优惠资格、附条件、协议不明、工具等不得进入标准订阅价。混合币种、面额或交付不一致的目录默认仅展示。仅展示不等于缺货。
- 每条报价的 `comparison` 记录规则结构版本、单位、命中片段、语义字段、是否有人工归类依据和排除原因。快照级 `classificationVersion` 随分类相关文件变化，worker 在版本变化时执行全量重标。统计中 `offersClassified` 不含“其他商品”，`offersComparable` 是通过规格检查的条数，不代表有效有货数。
- 质保期限和订阅期限分开。仅首登、只保开通、短保、期限未知都不算长期。长期要求明确至少 15 天；有多个时长时从严。保留兼容字段 `warranty`（是否长保），`nonWarrantyLowestPrice` 意为未确认长保组最低，不等于卖家声明无质保。
- `src/lib/catalog/format.ts` 的 `canSetPrice` 是统一入口：规格合格、匹配当前 slug、正数价格、有货、可确认、未过期。真实旧快照缺少比价结论时不参与最低价。API 原始报价的 `comparable` 包含在售和时效判断。
- `src/lib/catalog/queries.ts` 在搜索和分页前检查异常低价。同组至少 6 个来源时，每家只取一次最低报价，低于下中位数 20% 的暂缓比价。此为运行时复核信号，不更改库存、金额或商品分类。样本不足不能靠该检查发现异常。每次发布仍需抽查新最低。

## 回放与上线

1. 在项目根执行 `pnpm assert:classify`、`pnpm test:catalog`。先在副本运行 `node scripts/reclassify-catalog-snapshot.mjs --snapshot <副本路径> --preserve-urls --apply`，再用 `node scripts/test-catalog-comparison.mjs --snapshot <副本路径>` 检查各组最低、长保最低和 API 一致性。
2. 暂停写快照的进程，备份同一批次的 public.json 和 latest.json。执行 `node scripts/reclassify-catalog-snapshot.mjs --preserve-urls` 预览，确认迁移方向后追加 `--apply`。逐文件原子替换，不是跨文件事务。默认不带保留链接选项时，原有 Kami 链接修复仍会执行。
3. 再运行一次预览，确认 changed、decisionsChanged、urlsChanged 均为 0。对两个文件分别运行上面的检查脚本。脚本以生成时间为基准回放，并未使历史报价重新生效。线上必须运行最新构建和采集 worker 才能得到新报价。
4. 回滚时停止写入，恢复同一版本的代码和两份备份，再重启服务。不要把包含店铺信息的快照提交到 Git。

固定用例覆盖业务边界，但不能证明商家真实交付。发现问题先固化反例，再修规则、全量回放并比较错误入榜和有效报价损失，不能只看分类命中率。
