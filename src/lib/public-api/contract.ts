export const sections = ["公共基础", "卡网行情", "官网定价", "中转站点", "平台价格"] as const;
export type Tier = 60 | 30 | 15 | 10;
export type Field = { description: string; example: string | number | boolean | string[]; nullable: boolean };
export type Fields = Record<string, Field>;
const f = (description: string, example: Field["example"], nullable = false): Field => ({
  description,
  example,
  nullable,
});
const updatedAt = f("最近更新时间（ISO 8601）", "2026-10-15T09:30:00Z", true);
const shopId = f("店铺唯一标识", "16688-mengze");
const platform = f("AI 平台标识", "chatgpt");
const slug = f("标准商品标识", "chatgpt-plus");
const offerCount = f("可见报价条数", 28);
const shopCount = f("去重店铺数", 15);
const productCount = f("标准商品数量", 8);
const currency = f("标价币种", "CNY");
const stationId = f("中转站标识", "packyapi");
const stationName = f("站点名称", "PackyAPI");
const model = f("模型名称", "gpt-5.4");
const family = f("模型系列", "GPT");
const modality = f("模型类型", "text");
const group = f("分组标识", "default");
const groupName = f("分组名称", "默认分组");
const planId = f("订阅套餐 ID", "chatgpt__go-monthly");
const period = f("订阅周期", "monthly");
const cnyPrice = f("折合人民币价格", 55.2, true);
const fxDate = f("汇率日期", "2026-10-15", true);
const country = f("国家或地区代码", "US");
const type = f("交付类型", "成品账号");
const shopPlatform = f("卡网系统标识", "shop16688");
const shopName = f("店铺名称", "示例店铺");
const price = f("售价（人民币）", 69.9, true);
const stock = f("库存状态，待核实时为 unconfirmed", "in_stock");
const shop = {
  shopId,
  shopName,
  shopPlatform,
  host: f("公开域名", "shop.example.com"),
  url: f("站点域名入口，不一定是独立店铺首页", "https://shop.example.com/", true),
  listedAt: f("首次收录时间", "2026-09-12T00:00:00Z", true),
  productCount,
  offerCount,
  updatedAt,
};
const product = {
  slug,
  name: f("标准商品名称", "ChatGPT Plus"),
  platform,
  type,
  lowestPrice: f("同规格有效报价最低价", 69.9, true),
  monthlyExclusiveLowestPrice: f("Plus 试用成品中明确月度独享的最低价，其他分类为空", 79.9, true),
  warrantyLowestPrice: f("明确质保至少15天的同规格最低价", 89, true),
  nonWarrantyLowestPrice: f("未确认长期质保的同规格最低价", 69.9, true),
  currency,
  shopCount,
  offerCount,
  inStockCount: f("确认有货的报价数", 22),
  outStockCount: f("确认缺货的报价数", 6),
  updatedAt,
};
const offer = {
  offerId: f("报价唯一标识", "shop-001-item-01"),
  slug,
  shopId,
  shopName,
  shopPlatform,
  title: f("店铺商品标题", "Plus 月付"),
  price,
  listedPrice: f("店铺原价", 99, true),
  feeStatus: f("手续费状态：charged / free / estimated / unknown，后两者不参与最低价", "charged", true),
  currency,
  stock,
  stockCount: f("库存件数，未知时为空", 32, true),
  stockLabel: f("库存说明", "充足", true),
  comparable: f('当前可参与标准最低价', true),
  warranty: f("是否明确质保至少15天", false),
  tags: f("商品标签", ["月付"]),
  url: f("公开购买链接", "https://shop.example.com/p/1", true),
  stale: f("满 15 分钟或采集失败时提醒；满 60 分钟退出比价，实际资格见 comparable", false),
  updatedAt,
};
const plan = {
  planId,
  name: f("套餐名称", "ChatGPT Go"),
  platform,
  app: f("应用标识", "chatgpt"),
  family: f("产品系列", "go"),
  period,
  regionCount: f("覆盖地区数", 56),
  quoteCount: f("地区渠道报价数", 83),
  lowestCountry: country,
  lowestCny: f("最低人民币参考价", 36.9, true),
  lowestStatus: f("最低价来源状态", "available"),
  usCny: f("美区人民币参考价", 55.2, true),
  savePct: f("相对美区节省百分比", 33.15, true),
  updatedAt,
};
const region = {
  planId,
  country,
  countryName: f("国家或地区名称", "美国"),
  channel: f("报价渠道", "web_direct"),
  currency: f("本地币种", "USD"),
  originalPrice: f("原始标价", 8, true),
  price: f("网站展示口径价格", 8, true),
  cnyPrice,
  taxMode: f("原标价税费口径，未知为空", "exclusive", true),
  taxPercent: f("税率百分比", 0, true),
  fxRate: f("单位原币兑人民币", 6.9, true),
  fxDate,
  status: f("available 实采 / stale 历史 / estimated 估算", "available"),
  updatedAt,
};
const station = {
  stationId,
  stationName,
  url: f("站点首页", "https://api.example.com/", true),
  modelCount: f("模型数", 89),
  groupCount: f("分组数", 8),
  serviceState: f("服务状态", "active"),
  updatedAt,
};
const currencyKind = f("现金、额度或基础价口径", "usd_credit", true);
const transitPrice = {
  stationId,
  stationName,
  group,
  groupName,
  model,
  standardModel: f("标准模型名", "gpt-5.4", true),
  family,
  modality,
  inputPrice: f("输入价格", 1.5, true),
  outputPrice: f("输出价格", 6, true),
  cacheReadPrice: f("缓存读价", 0.15, true),
  cacheWritePrice: f("缓存写价", 1.8, true),
  fixedPrice: f("固定价格", 0.1, true),
  currency: f("计价货币", "USD"),
  currencyKind,
  priceUnit: f("计费单位", "M Token"),
  discountRatio: f("折扣比例", 0.8, true),
  updatedAt,
};
const pricing = {
  type: f("业务标识", "chatgpt"),
  label: f("业务类型", "ChatGPT"),
  platform: f("平台标识", "example"),
  platformName: f("平台名称", "示例平台"),
  price: f("原币价格", 0.05, true),
  currency: f("原币币种", "USD"),
  cnyPrice,
  unit: f("计价单位", "per_activation"),
  status: f("库存或支持状态", "in_stock"),
  fxDate,
  updatedAt,
};

export type Param = {
  description: string;
  example: string;
  options?: string[];
  required?: boolean;
  min?: number;
  max?: number;
  integer?: boolean;
};
const p = (description: string, example = "", options?: string[], required = false): Param => ({
  description,
  example,
  options,
  required,
});
const id = (description: string, example: string) => p(description, example, undefined, true);
const paging = {
  page: { description: "页码，从 1 开始", example: "1", integer: true, min: 1, max: 10000 },
  limit: { description: "每页条数，默认 20，最多 50", example: "20", integer: true, min: 1, max: 50 },
};
const ai = p("平台标识，见 /platforms", "chatgpt", [
  "chatgpt",
  "claude",
  "cursor",
  "gemini",
  "kiro",
  "grok",
  "email",
  "sms",
  "other",
]);
const officialPlatform = p("平台或应用标识", "chatgpt", [...(ai.options ?? []).slice(0, 6), "x"]);
const system = p("卡网系统，见 /shop-platforms", "shop16688");
const q = p("关键词，最多 64 个字符", "Plus");
const warranty = p("是否明确质保至少15天", "true", ["true", "false"]);
const stockFilter = p("库存状态", "in_stock", ["in_stock", "low_stock", "out_of_stock", "unconfirmed"]);
const sort = (...options: string[]) => p("排序方式", options[0], options);
const byPrice = sort("price_asc", "price_desc");
const offerParams = {
  q,
  stock: stockFilter,
  warranty,
  sort: sort("price_asc", "price_desc", "stock_desc", "updated_desc"),
};
const channel = p("报价渠道", "web_direct", ["web_direct", "ios_store"]);
const billing = p("订阅周期", "monthly", ["monthly", "annual"]);
const modelFilter = p("模型名称", "gpt-5.4");
const groupFilter = p("分组标识", "default");
const media = p("模型类型", "text", ["text", "image", "video", "audio", "embedding"]);
const familyFilter = p("模型系列", "GPT");
const priceFilters = { type: p("业务类型 ID", "chatgpt"), platform: p("价格平台 ID"), sort: byPrice };
const pathParams: Record<string, Param> = {
  shopId: id("店铺 ID，来自 /shops", "16688-mengze"),
  slug: id("商品标识，来自 /products", "chatgpt-plus"),
  offerId: id("从商品报价列表复制有效 ID", "16688-mengze-G58633625"),
  planId: id("套餐 ID，来自 /official/plans", "chatgpt__go-monthly"),
  code: id("两位国家或地区代码", "US"),
  id: id("站点 ID，来自 /transit/stations", "packyapi"),
};
export type Endpoint = {
  key: string;
  section: number;
  name: string;
  path: string;
  description: string;
  tier: Tier;
  params: Record<string, Param>;
  fields: Fields;
  list: boolean;
};
function route(
  key: string,
  section: number,
  name: string,
  path: string,
  description: string,
  tier: Tier,
  fields: Fields,
  query: Record<string, Param> = {},
  list = true,
): Endpoint {
  const params = Object.fromEntries(Array.from(path.matchAll(/\{(\w+)\}/g), ([, k]) => [k, pathParams[k]]));
  return {
    key,
    section,
    name,
    path,
    description,
    tier,
    fields,
    list,
    params: { ...params, ...query, ...(list ? paging : {}) },
  };
}
export const endpoints: Endpoint[] = [
  route(
    "overview",
    0,
    "网站数据总览",
    "/overview",
    "汇总各模块公开数据。缺失模块的数量为 null，不以演示数据替代。",
    60,
    {
      shopCount: { ...shopCount, nullable: true },
      productCount: { ...productCount, nullable: true },
      offerCount: { ...offerCount, nullable: true },
      planCount: f("官网套餐数量", 41, true),
      stationCount: f("中转站数量", 8, true),
    },
    {},
    false,
  ),
  route("platforms", 0, "AI 平台列表", "/platforms", "查询可用于商品筛选的 AI 平台及其商品数量。", 60, {
    platform,
    name: f("平台名称", "ChatGPT"),
    productCount,
  }),
  route(
    "categories",
    0,
    "商品分类列表",
    "/categories",
    "按平台查看交付类型与对应的商品数量。",
    60,
    { platform, type, productCount },
    { platform: ai },
  ),
  route("shopPlatforms", 0, "卡网系统列表", "/shop-platforms", "查看已接入的卡网系统及各自收录的店铺数。", 60, {
    shopPlatform,
    name: f("卡网名称", "16688"),
    shopCount,
  }),
  route(
    "status",
    0,
    "数据更新状态",
    "/status",
    "查看各模块最近一次生成快照的时间及数据时效。",
    60,
    {
      module: f("模块标识", "catalog"),
      available: f("是否有数据快照", true),
      stale: f("数据是否过期", false),
      generatedAt: updatedAt,
    },
    { module: p("数据模块", "catalog", ["catalog", "official", "transit", "email", "sms"]) },
  ),
  route("shops", 1, "店铺列表", "/shops", "按卡网系统、名称或域名查找已收录的店铺。", 30, shop, {
    platform: system,
    q: p("名称或域名"),
    sort: sort("listed_desc", "offers_desc"),
  }),
  route(
    "shop",
    1,
    "店铺详情",
    "/shops/{shopId}",
    "获取单家店铺的公开资料、收录时间和在架商品统计。",
    60,
    shop,
    {},
    false,
  ),
  route(
    "shopOffers",
    1,
    "店铺商品列表",
    "/shops/{shopId}/offers",
    "浏览指定店铺的商品报价，支持按平台、库存与质保筛选。",
    30,
    offer,
    { platform: ai, ...offerParams },
  ),
  route(
    "products",
    1,
    "商品列表",
    "/products",
    "查询标准商品的最低在售价、质保价格和店铺数量。支持按平台、交付类型和关键词筛选。",
    30,
    product,
    {
      platform: ai,
      type: p("交付类型，见 /categories", "成品账号"),
      q,
      sort: sort("price_asc", "price_desc", "updated_desc", "offers_desc"),
    },
  ),
  route(
    "product",
    1,
    "商品详情",
    "/products/{slug}",
    "查询单个标准商品及关联官网套餐的最低参考价。",
    60,
    {
      ...product,
      summary: f("商品简介", "月付订阅", true),
      officialPlanId: f("关联套餐 ID", "chatgpt__plus-monthly", true),
      officialCny: f("官网最低参考价", 98, true),
      officialStatus: f("参考价状态", "available", true),
    },
    {},
    false,
  ),
  route(
    "productOffers",
    1,
    "商品报价列表",
    "/products/{slug}/offers",
    "列出各店铺价格、库存、质保与公开购买链接。超过 24 小时或已下架的报价不展示。",
    30,
    offer,
    { ...offerParams, shopPlatform: system },
  ),
  route(
    "offer",
    1,
    "报价详情",
    "/offers/{offerId}",
    "获取单条公开报价。失效或已下架的报价返回 404。",
    60,
    offer,
    {},
    false,
  ),
  route(
    "search",
    1,
    "全站报价搜索",
    "/offers/search",
    "在商品名、原始标题与店铺名中搜索，按人民币价格区间筛选。",
    15,
    offer,
    {
      ...offerParams,
      q: id("搜索关键词，最多 64 个字符", "Plus"),
      platform: ai,
      minPrice: { description: "最低价格", example: "1", min: 0, max: 1e9 },
      maxPrice: { description: "最高价格", example: "100", min: 0, max: 1e9 },
    },
  ),
  route(
    "lowest",
    1,
    "商品最低价",
    "/products/{slug}/lowest",
    "返回最低的已确认有货报价。没有符合条件的报价时返回 404。",
    30,
    offer,
    { warranty, shopPlatform: system },
    false,
  ),
  route(
    "stats",
    1,
    "商品价格统计",
    "/products/{slug}/stats",
    "统计已确认报价，默认只统计有货或低库存的报价。没有样本时价格为空。",
    15,
    {
      slug,
      currency,
      count: f("样本数", 18),
      min: f("最低价", 69.9, true),
      max: f("最高价", 120, true),
      average: f("平均价", 90, true),
      median: f("中位价", 89, true),
    },
    { warranty, stock: p("库存筛选", "in_stock", stockFilter.options?.slice(0, 3)) },
    false,
  ),
  route("latest", 1, "最新收录店铺", "/shops/latest", "按首次收录时间倒序排列，未记录时间的店铺不参与。", 30, shop),
  route(
    "officialProducts",
    2,
    "官网产品列表",
    "/official/products",
    "按产品系列合并月付和年付，价格为各周期最低人民币参考价。",
    30,
    {
      family: plan.family,
      name: plan.name,
      platform,
      monthlyId: f("月付套餐 ID", "chatgpt__go-monthly", true),
      annualId: f("年付套餐 ID", "chatgpt__go-annual", true),
      monthlyCny: f("月付最低价", 36.9, true),
      annualCny: f("年付总价", 350, true),
      monthlyStatus: f("月付价格状态", "available", true),
      annualStatus: f("年付价格状态", "available", true),
      updatedAt,
    },
    { platform: officialPlatform, q },
  ),
  route(
    "plans",
    2,
    "官网套餐列表",
    "/official/plans",
    "按应用与订阅周期查找套餐，获取后续地区查询所需的套餐 ID。",
    30,
    plan,
    { platform: officialPlatform, period: billing },
  ),
  route(
    "plan",
    2,
    "官网套餐详情",
    "/official/plans/{planId}",
    "查看套餐的美区基准价、最低地区、覆盖范围及相对美区的节省比例。",
    60,
    plan,
    {},
    false,
  ),
  route(
    "regions",
    2,
    "全球地区价格",
    "/official/plans/{planId}/prices",
    "按地区和渠道查看原始标价与网站折算价格。实采与历史报价优先，估算价置后。",
    30,
    region,
    { country: p("两位国家或地区代码", "US"), channel, sort: byPrice },
  ),
  route(
    "cheapest",
    2,
    "最低价格地区",
    "/official/plans/{planId}/lowest",
    "每个地区保留最低渠道价。仅没有实采及历史报价时使用估算价。",
    15,
    region,
    { channel },
  ),
  route(
    "country",
    2,
    "指定国家定价",
    "/official/countries/{code}/prices",
    "查询某一国家或地区的不同产品和订阅周期报价。",
    15,
    { ...region, name: plan.name, period, platform },
    { platform: officialPlatform, period: billing, channel },
  ),
  route(
    "rates",
    2,
    "货币汇率",
    "/official/exchange-rates",
    "查询官网快照中各原币种最近的人民币折算汇率。",
    60,
    { currency, fxRate: f("单位原币兑人民币", 6.9), fxDate },
    { currency: p("三位货币代码", "USD") },
  ),
  route(
    "stations",
    3,
    "中转站列表",
    "/transit/stations",
    "浏览已展示的中转站，支持按名称和模型检索。",
    30,
    station,
    { q: p("名称或域名"), model: modelFilter, sort: sort("models_desc", "updated_desc") },
  ),
  route(
    "station",
    3,
    "中转站详情",
    "/transit/stations/{id}",
    "查看站点介绍、文档链接和计费口径。",
    60,
    {
      ...station,
      description: f("站点简介", "模型聚合服务", true),
      docsUrl: f("文档地址", "https://api.example.com/docs", true),
      currencyKind,
      rechargeRatio: f("有公开依据的充值比例", 1, true),
    },
    {},
    false,
  ),
  route("groups", 3, "中转站分组", "/transit/stations/{id}/groups", "查询站点公开分组、倍率、渠道及协议。", 30, {
    stationId,
    group,
    groupName,
    ratio: f("模型倍率", 1, true),
    channel: f("渠道类型", "API", true),
    protocols: f("支持协议", ["openai"]),
  }),
  route(
    "transitPrices",
    3,
    "中转模型报价",
    "/transit/stations/{id}/prices",
    "按分组和模型查询输入、输出、缓存或固定调用价格。注意计费单位及额度口径。",
    30,
    transitPrice,
    { group: groupFilter, model: modelFilter, family: familyFilter, modality: media },
  ),
  route(
    "models",
    3,
    "全站模型列表",
    "/transit/models",
    "按模型名称和类型去重，统计可提供服务的站点数。",
    30,
    { model, family, modality, stationCount: f("支持站点数", 3) },
    { family: familyFilter, q: p("模型关键词", "gpt"), modality: media },
  ),
  route(
    "compare",
    3,
    "模型跨站比价",
    "/transit/compare",
    "精确匹配原始或标准模型名。同币种、计费口径、类型和单位内按输入价或固定价排序。",
    15,
    transitPrice,
    { model: id("完整模型名称", "gpt-5.4"), sort: byPrice, modality: media },
  ),
  route(
    "performance",
    3,
    "站点性能监测",
    "/transit/stations/{id}/performance",
    "默认返回站点数据。分组和模型只能指定其一，缺少对应观测时返回 404。",
    10,
    {
      stationId,
      group: f("分组标识", "default", true),
      model: f("模型名", "gpt-5.4", true),
      availability: f("可用率（%）", 99.2, true),
      ttftMs: f("最近首字延迟（ms）", 288, true),
      latencyMs: f("平均延迟（ms）", 991, true),
      throughputTps: f("平均吞吐量（Token/s）", 55, true),
      samples: f("观测样本数", 318),
      windowHours: f("统计窗口（小时）", 360),
      updatedAt,
    },
    { group: groupFilter, model: modelFilter },
    false,
  ),
  route(
    "email",
    4,
    "邮箱平台价格",
    "/pricing/email",
    "按业务类型、平台查询公开价目，按折合人民币价格排序。",
    30,
    pricing,
    priceFilters,
  ),
  route(
    "sms",
    4,
    "短信平台价格",
    "/pricing/sms",
    "按业务类型、平台查询公开价目，按折合人民币价格排序。",
    30,
    pricing,
    priceFilters,
  ),
];
export const errors: Record<number, string> = {
  400: "请求参数无效",
  404: "资源或报价不存在",
  405: "仅支持 GET",
  414: "请求地址过长",
  429: "请求过于频繁，请按 Retry-After 等待",
  500: "服务内部异常",
  503: "数据或服务暂不可用",
};
export function exampleOf(e: Endpoint) {
  const row = Object.fromEntries(Object.entries(e.fields).map(([k, v]) => [k, v.example]));
  return {
    code: 200,
    message: "success",
    data: e.list ? [row] : row,
    ...(e.list ? { pagination: { page: 1, limit: 20, total: 1, totalPages: 1, hasNext: false } } : {}),
    meta: { generatedAt: updatedAt.example, stale: false, version: "v1" },
  };
}
