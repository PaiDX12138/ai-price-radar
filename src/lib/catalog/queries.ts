import { priceFloors, type Vote, canSetPrice, hasStock, isStandardOffer, exclusionTest, isOfferLive, isOfferVisible, OFFER_REMINDER_MS, OFFER_PRICE_MAX_AGE_MS, OFFER_VISIBLE_MS, isOfferStale, cheapest, comparePrice } from "@/lib/catalog/format";
import { demoOffers, demoProducts, demoSources, platformTabs } from "@/data/demo/catalog";
import { loadPersistedCatalogEntry } from "@/lib/catalog/store";
import type {
  Offer,
  OfferWithSource,
  PlatformTabId,
  Product,
  ProductSummary,
  Source,
} from "@/lib/catalog/types";

type SourcePlatformId = Source["platform"];

const SOURCE_PLATFORM_LABEL: Record<SourcePlatformId, string> = {
  liandong: "联动小铺",
  yunmao: "云猫发卡",
  qxvx: "QXVX",
  shop16688: "16688",
  kami: "Kami",
  dujiao: "独角数卡",
  public: "Public / HTML",
  getgpt: "GetGPT",
  ikunlove: "iKunLove",
  xiaoheiwan: "小黑丸",
};

const SOURCE_PLATFORM_ORDER: SourcePlatformId[] = [
  "liandong",
  "yunmao",
  "qxvx",
  "shop16688",
  "kami",
  "dujiao",
  "getgpt",
  "ikunlove",
  "xiaoheiwan",
  "public",
];

function resolveSourcePlatformId(platform: string | undefined, host?: string): SourcePlatformId {
  if (platform && platform in SOURCE_PLATFORM_LABEL) return platform as SourcePlatformId;
  const h = (host ?? "").replace(/^www\./i, "");
  if (/(^|\.)(ldxp|wzyp)\.cn$/i.test(h)) return "liandong";
  if (/(^|\.)catfk\.com$/i.test(h)) return "yunmao";
  if (/(^|\.)qxvx\.cn$/i.test(h)) return "qxvx";
  if (/(^|\.)16688\.com\.cn$/i.test(h)) return "shop16688";
  if (/xiaoheiwan/i.test(h)) return "xiaoheiwan";
  if (/getgpt/i.test(h)) return "getgpt";
  if (/ikunlove/i.test(h)) return "ikunlove";
  return "public";
}

type Market = NonNullable<NonNullable<ReturnType<typeof loadPersistedCatalogEntry>>["market"]>;
type CatalogBundle = {
  market?: Market;
  sources: Source[];
  products: Product[];
  offers: Offer[];
  isDemo: boolean;
  generatedAt: string | null;
  mode: string | null;
  degraded: boolean;
};


/** Align with 参考站 productType; legacy「周边辅助」→「辅助服务」. */
function normalizeDeliveryType(value: string | undefined): string {
  const t = value?.trim() ?? "";
  if (t === "周边服务" || t === "周边辅助") return "辅助服务";
  return t;
}

function normalizeProduct<T extends { deliveryType: string; name?: string }>(product: T): T {
  const deliveryType = normalizeDeliveryType(product.deliveryType) || product.deliveryType;
  let name = product.name;
  if (name?.includes("周边辅助")) name = name.replaceAll("周边辅助", "周边与自助服务");
  if (name?.includes("周边服务")) name = name.replaceAll("周边服务", "周边与自助服务");
  if (deliveryType === product.deliveryType && name === product.name) return product;
  return { ...product, deliveryType, ...(name !== undefined ? { name } : {}) };
}

/**
 * One vote per source, calculated before search, exclusion or pagination.
 * A deep outlier is held for review, never reassigned to a different product.
 * Only touch the query projection; not the source snapshot or stock.
 */
function holdPriceOutliers(bundle: CatalogBundle) {
  const sources = new Map(bundle.sources.map(s => [s.id, s]));
  const samples = new Map<string, Map<string, number>>();
  const candidates: Offer[] = [];
  for (const o of bundle.offers) {
    // Use the wider history only as an anomaly baseline, never as a live price.
    const source = sources.get(o.sourceId);
    if (!source || source.collectStatus === "failed" || o.lifecycle === "pending" ||
        Date.parse(o.lastSeenAt || o.capturedAt) > Date.now() ||
        !isStandardOffer(o, o.productSlug) || !hasStock(o)) continue;
    candidates.push(o);
    const shops = samples.get(o.productSlug) ?? new Map<string, number>();
    shops.set(o.sourceId, Math.min(shops.get(o.sourceId) ?? Infinity, o.price));
    samples.set(o.productSlug, shops);
  }
  const floors = priceFloors(samples,candidates);
  for (const o of candidates) excludeOutlier(o, floors.get(o.productSlug)??0);
}

function excludeOutlier(o: Offer, floor: number){
  if(o.comparison && o.price<floor) o.comparison={...o.comparison,status:"excluded",reasons:["异常低于同组店铺中位价，待复核"]};
}
/** 旧 slug 兼容（Grok 改名 / Kiro 拆档） */
const LEGACY_OFFER_SLUG: Record<string, string> = {
  "super-grok": "grok-premium",
  "super-grok-heavy": "grok-ultra",
  "kiro-account": "kiro-free-account",
  "kiro-pro-account": "kiro-pro",
  "sms-verification": "sms-generic",
  "openai-phone-verification": "sms-openai",
  "paypal-phone-verification": "sms-paypal",
  "google-phone-verification": "sms-google",
  "phone-verification": "sms-generic",
  "identity-verification": "sms-kyc",
  "other-unclassified": "other-product",
};

function normalizeOfferSlug(slug: string): string {
  return LEGACY_OFFER_SLUG[slug] || slug;
}

// Reuse normalized rows across requests, but never extend the 24h visibility window.
let cached: { snapshot: object; bundle: CatalogBundle; expires: number } | undefined;

function resolveCatalog(): CatalogBundle {
  const entry = loadPersistedCatalogEntry();
  if (entry) {
    const now = Date.now();
    if (cached?.snapshot === entry.snapshot && cached.bundle.degraded === entry.degraded && now < cached.expires) {
      return cached.bundle;
    }
    const products = entry.snapshot.products.map(normalizeProduct);
    if (!products.some(product => product.slug === "other-product")) {
      products.push({ slug: "other-product", name: "其他商品", platform: "other", deliveryType: "其他",
        summary: "未命中其他分类的商品，保留原始标题和店铺信息供排查" });
    }
    const slugs = new Set(products.map(product => product.slug));
    let expires = Infinity;
    const bundle: CatalogBundle = {
      market:entry.market,
      sources: entry.snapshot.sources.map(({ id, name, platform, collectorKind, host, listedAt, collectStatus }) =>
        ({ id, name, platform, collectorKind, host, listedAt, collectStatus })),
      products,
      offers: entry.snapshot.offers.filter((offer) => isOfferVisible(offer, now)).map((offer) => {
        const seen = Date.parse(offer.lastSeenAt || offer.capturedAt);
        const reminder = seen + OFFER_REMINDER_MS;
        const liveUntil = seen + OFFER_PRICE_MAX_AGE_MS;
        expires = Math.min(expires, seen > now ? seen : reminder > now ? reminder
          : liveUntil > now ? liveUntil : seen + OFFER_VISIBLE_MS + 1);
        const normalized = normalizeOfferSlug(offer.productSlug);
        const unmatched = offer.productSlug === "other-unclassified" || !slugs.has(normalized);
        const productSlug = unmatched ? "other-product" : normalized;
        // Keep collector metadata out of the RSC payload and the personal drawer.
        const { id, sourceId, sourceTitle, price, listedPrice, feeStatus, buyerFee, status, stockCount, stockLabel,
          url, tags, capturedAt, collectorKind, lastSeenAt, lifecycle, lifecycleReason, warranty, comparison } = offer;
        return { id, sourceId, sourceTitle, productSlug, price, listedPrice, feeStatus, buyerFee, status, stockCount,
          stockLabel, url, tags, capturedAt, collectorKind, lastSeenAt, lifecycle, lifecycleReason, warranty, comparison };
      }),
      isDemo: false,
      generatedAt: entry.snapshot.generatedAt,
      mode: entry.snapshot.mode,
      degraded: entry.degraded,
    };
    if(entry.market) expires=now+5000;
    else holdPriceOutliers(bundle);
    cached = { snapshot: entry.snapshot, bundle, expires };
    return bundle;
  }
  return {
    sources: demoSources,
    products: demoProducts.map(normalizeProduct),
    offers: demoOffers,
    isDemo: true,
    generatedAt: null,
    mode: "demo",
    degraded: false,
  };
}

function buildIndex(catalog: CatalogBundle) {
  const sources = new Map(catalog.sources.map(s => [s.id, s]));
  if(catalog.market) return databaseIndex(catalog,sources,catalog.market);
  const bySlug = new Map<string, Offer[]>();
  const byId = new Map<string, Offer>();
  for (const offer of catalog.offers) {
    const group = bySlug.get(offer.productSlug);
    if (group) group.push(offer);
    else bySlug.set(offer.productSlug, [offer]);
    byId.set(offer.id, offer);
  }
  return { sources, bySlug, byId };
}

const indexes = new WeakMap<CatalogBundle, ReturnType<typeof buildIndex>>();
function indexOf(catalog: CatalogBundle) {
  let index = indexes.get(catalog);
  if (!index) {
    index = buildIndex(catalog);
    indexes.set(catalog, index);
  }
  return index;
}

export function catalogIndex() {
  const catalog = resolveCatalog();
  return { ...indexOf(catalog), version: `${catalog.generatedAt ?? "demo"}:${catalog.offers.length}:${+catalog.degraded}:${cached?.expires ?? 0}` };
}

// Redirect legacy public IDs without touching personal data or stale snapshots.
const mappings = new WeakMap<object, Map<string, string>>();
export function catalogAliases(index = catalogIndex()) {
  let aliases = mappings.get(index.sources);
  if (!aliases) {
    const raw = "market" in index
      ? index.market.prepare("SELECT value FROM meta WHERE key='aliases65'").pluck().get()
      : null;
    aliases = new Map<string, string>(typeof raw === "string" ? Object.entries(JSON.parse(raw) as Record<string,string>) : []);
    mappings.set(index.sources, aliases);
  }
  return aliases;
}
export function catalogTarget(id: string, kind: "favorite" | "block", aliases = catalogAliases()) {
  if (kind === "block") return aliases.get(id) ?? id;
  // Offer IDs are source-prefixed. Prefer the longest match.
  let prefix = "";
  for (const old of aliases.keys()) {
    if (old.length > prefix.length && id.startsWith(old + "-")) prefix = old;
  }
  return prefix ? aliases.get(prefix) + id.slice(prefix.length) : id;
}

/** True when reading in-repo demo catalog (no persisted snapshot). */
export function isDemoCatalog(): boolean {
  return resolveCatalog().isDemo;
}

export function getCatalogMeta(): {
  isDemo: boolean;
  generatedAt: string | null;
  mode: string | null;
  degraded: boolean;
} {
  const catalog = resolveCatalog();
  return {
    isDemo: catalog.isDemo,
    generatedAt: catalog.generatedAt,
    mode: catalog.mode,
    degraded: catalog.degraded,
  };
}

export function getPlatformTabs() {
  return platformTabs;
}

export function parsePlatformTab(value: string | undefined): PlatformTabId {
  const allowed = new Set(platformTabs.map((tab) => tab.id));
  if (value && allowed.has(value as PlatformTabId)) return value as PlatformTabId;
  return "all";
}

export function listProducts(): Product[] {
  return resolveCatalog().products;
}

export function getProduct(slug: string): Product | undefined {
  return resolveCatalog().products.find((product) => product.slug === slug);
}

function sortProductSummaries(
  summaries: ProductSummary[],
  platform: PlatformTabId,
): ProductSummary[] {
  const bySlugOrder = (order: readonly string[]) => {
    const rank = new Map<string, number>(order.map((slug, i) => [slug, i]));
    return summaries.sort((a, b) => {
      const ra = rank.get(a.slug) ?? 1000;
      const rb = rank.get(b.slug) ?? 1000;
      if (ra !== rb) return ra - rb;
      return a.name.localeCompare(b.name, "zh-CN");
    });
  };

  if (platform === "claude") return bySlugOrder(CLAUDE_PRODUCT_ORDER);
  if (platform === "cursor") return bySlugOrder(CURSOR_PRODUCT_ORDER);
  if (platform === "kiro") return bySlugOrder(KIRO_PRODUCT_ORDER);
  if (platform === "grok") return bySlugOrder(GROK_PRODUCT_ORDER);
  if (platform === "gemini") return bySlugOrder(GEMINI_PRODUCT_ORDER);
  if (platform === "email") return bySlugOrder(EMAIL_PRODUCT_ORDER);
  if (platform === "sms") return bySlugOrder(SMS_PRODUCT_ORDER);
  if (platform === "other") return bySlugOrder(OTHER_PRODUCT_ORDER);

  return summaries.sort((a, b) => {
    if (a.lowestPrice === null && b.lowestPrice === null) return a.name.localeCompare(b.name);
    if (a.lowestPrice === null) return 1;
    if (b.lowestPrice === null) return -1;
    return a.lowestPrice - b.lowestPrice;
  });
}

export function listProductSummaries(platform: PlatformTabId = "all"): ProductSummary[] {
  const catalog = resolveCatalog();
  const products =
    platform === "all"
      ? catalog.products
      : catalog.products.filter((product) => product.platform === platform);

  const summaries = products.map((product) => summarizeProduct(product, catalog));
  return sortProductSummaries(summaries, platform);
}

/** ChatGPT 类型顺序 */
const CHATGPT_DELIVERY_TYPE_ORDER = [
  "成品账号",
  "订阅/会员",
  "额度充值",
  "辅助服务",
  "中转服务",
] as const;

/** Claude：成品账号 → 接码/验证 → 订阅/会员 → 中转服务 → 辅助服务 */
const CLAUDE_DELIVERY_TYPE_ORDER = [
  "成品账号",
  "接码/验证",
  "订阅/会员",
  "中转服务",
  "辅助服务",
] as const;

/** Cursor：成品账号 → 订阅/会员 → 辅助服务 */
const CURSOR_DELIVERY_TYPE_ORDER = ["成品账号", "订阅/会员", "辅助服务"] as const;

/** Kiro：成品账号 → 订阅/会员 → 额度充值 → 中转服务 → 辅助服务 */
const KIRO_DELIVERY_TYPE_ORDER = [
  "成品账号",
  "订阅/会员",
  "额度充值",
  "中转服务",
  "辅助服务",
] as const;

/** Grok：成品账号 → 订阅/会员 → 辅助服务（对齐 Cursor） */
const GROK_DELIVERY_TYPE_ORDER = ["成品账号", "订阅/会员", "辅助服务"] as const;

/** Gemini：成品账号 → 充值/开通 → 订阅/会员 → 中转 → 辅助 */
const GEMINI_DELIVERY_TYPE_ORDER = [
  "成品账号",
  "充值/开通",
  "订阅/会员",
  "中转服务",
  "辅助服务",
] as const;

/** Gemini 渠道固定顺序：年卡 → 充值 → Ultra → 兜底 → 中转 → 辅助 */
const GEMINI_PRODUCT_ORDER = [
  "gemini-year",
  "gemini-recharge",
  "gemini-free-account",
  "gemini-plus",
  "gemini-plus-account",
  "gemini-month-account",
  "gemini-ultra-5x",
  "gemini-ultra-5x-account",
  "gemini-ultra-20x",
  "gemini-ultra-20x-account",
  "gemini-ultra",
  "gemini-pro",
  "gemini-mirror",
  "gemini-service",
  "gemini-links",
  "gemini-family",
  "gemini-flow",
  "gemini-other-account",
  "gemini-unspecified",
] as const;

/** 邮箱：对照参考站 — Gmail → Outlook → iCloud → 教育 → 其他 */
const EMAIL_PRODUCT_ORDER = [
  "gmail-account",
  "outlook-account",
  "icloud-email",
  "education-email",
  "email-account",
  "email-code",
] as const;

/** 邮箱板块类型（目前统一 邮箱/账号） */
const EMAIL_DELIVERY_TYPE_ORDER = ["邮箱/账号"] as const;

/** 接码：对照参考站 — OpenAI → PayPal → Google → 通用 → KYC */
const SMS_PRODUCT_ORDER = [
  "sms-openai",
  "sms-paypal",
  "sms-google",
  "sms-claude",
  "sms-cursor",
  "sms-meta",
  "sms-instagram",
  "sms-generic",
  "sms-kyc",
] as const;

/** 接码板块类型（统一 接码/验证） */
const SMS_DELIVERY_TYPE_ORDER = ["接码/验证"] as const;

/** 其他：对照参考站（无 Cursor/Kiro/Windsurf/X） */
const OTHER_PRODUCT_ORDER = [
  "perplexity-account",
  "suno-account",
  "muse-ai-account",
  "dreamina-account",
  "duolingo-super",
  "apple-id-account",
  "telegram-account",
  "telegram-premium",
  "virtual-card",
  "gift-card",
  "muse-ai-invite",
  "dreamina-credits",
  "telegram-stars",
  "multi-model-mirror",
  "other-product",
] as const;

const OTHER_DELIVERY_TYPE_ORDER = [
  "工具账号",
  "订阅/会员",
  "虚拟卡",
  "礼品卡",
  "其他",
] as const;

/** Claude 渠道固定顺序：普号 → KYC → 订阅档 → 中转 → 辅助 */
const CLAUDE_PRODUCT_ORDER = [
  "claude-account",
  "claude-kyc",
  "claude-pro-month",
  "claude-max-5x",
  "claude-max-20x",
  "claude-pro-account",
  "claude-max-5x-account",
  "claude-max-20x-account",
  "claude-team-premium",
  "claude-team-standard",
  "claude-mirror",
  "claude-service",
  "claude-remote",
  "claude-shared",
  "claude-unspecified",
] as const;

/** Cursor 渠道固定顺序：普号 → Plus → Pro → Pro+ → Ultra → 辅助 */
const CURSOR_PRODUCT_ORDER = [
  "cursor-free-account",
  "cursor-plus",
  "cursor-plus-account",
  "cursor-pro",
  "cursor-pro-account",
  "cursor-pro-plus",
  "cursor-pro-plus-account",
  "cursor-ultra",
  "cursor-ultra-account",
  "cursor-service",
  "cursor-credits",
  "cursor-unspecified",
] as const;

/** Kiro 渠道固定顺序：Free → Pro → Pro+ → Pro Max → Power → 额度 → 中转 → 辅助 */
const KIRO_PRODUCT_ORDER = [
  "kiro-free-account",
  "kiro-credits-1000",
  "kiro-credits-2000",
  "kiro-credits-5000",
  "kiro-credits-10000",
  "kiro-pro",
  "kiro-pro-plus",
  "kiro-pro-max",
  "kiro-power",
  "kiro-quota-recharge",
  "kiro-mirror",
  "kiro-service",
  "kiro-other-account",
  "kiro-student",
] as const;

/** Grok 渠道固定顺序：Grok 档位全部在前，X 订阅档排在后面 */
const GROK_PRODUCT_ORDER = [
  "grok-account",
  "grok-plus",
  "grok-plus-account",
  "grok-premium",
  "grok-premium-account",
  "grok-super",
  "grok-super-account",
  "grok-ultra",
  "grok-ultra-account",
  "grok-service",
  "x-twitter-premium",
  "x-twitter-premium-plus",
  "grok-bundle",
  "grok-mirror",
  "grok-shared",
  "grok-unspecified",
] as const;

/** Distinct deliveryType values for the active platform tab. */
export function listDeliveryTypes(platform: PlatformTabId = "all"): string[] {
  const catalog = resolveCatalog();
  const products =
    platform === "all"
      ? catalog.products
      : catalog.products.filter((product) => product.platform === platform);
  const set = new Set<string>();
  for (const product of products) {
    const t = normalizeDeliveryType(product.deliveryType?.trim()) || product.deliveryType?.trim();
    if (t) set.add(t);
  }
  if (platform === "chatgpt") {
    const ordered = CHATGPT_DELIVERY_TYPE_ORDER.filter((t) => set.has(t));
    const rest = [...set].filter(
      (t) => !CHATGPT_DELIVERY_TYPE_ORDER.includes(t as (typeof CHATGPT_DELIVERY_TYPE_ORDER)[number]),
    );
    return [...ordered, ...rest.sort((a, b) => a.localeCompare(b, "zh-CN"))];
  }
  if (platform === "claude") {
    const ordered = CLAUDE_DELIVERY_TYPE_ORDER.filter((t) => set.has(t));
    const rest = [...set].filter(
      (t) => !CLAUDE_DELIVERY_TYPE_ORDER.includes(t as (typeof CLAUDE_DELIVERY_TYPE_ORDER)[number]),
    );
    return [...ordered, ...rest.sort((a, b) => a.localeCompare(b, "zh-CN"))];
  }
  if (platform === "cursor") {
    const ordered = CURSOR_DELIVERY_TYPE_ORDER.filter((t) => set.has(t));
    const rest = [...set].filter(
      (t) => !CURSOR_DELIVERY_TYPE_ORDER.includes(t as (typeof CURSOR_DELIVERY_TYPE_ORDER)[number]),
    );
    return [...ordered, ...rest.sort((a, b) => a.localeCompare(b, "zh-CN"))];
  }
  if (platform === "kiro") {
    const ordered = KIRO_DELIVERY_TYPE_ORDER.filter((t) => set.has(t));
    const rest = [...set].filter(
      (t) => !KIRO_DELIVERY_TYPE_ORDER.includes(t as (typeof KIRO_DELIVERY_TYPE_ORDER)[number]),
    );
    return [...ordered, ...rest.sort((a, b) => a.localeCompare(b, "zh-CN"))];
  }
  if (platform === "grok") {
    const ordered = GROK_DELIVERY_TYPE_ORDER.filter((t) => set.has(t));
    const rest = [...set].filter(
      (t) => !GROK_DELIVERY_TYPE_ORDER.includes(t as (typeof GROK_DELIVERY_TYPE_ORDER)[number]),
    );
    return [...ordered, ...rest.sort((a, b) => a.localeCompare(b, "zh-CN"))];
  }
  if (platform === "gemini") {
    const ordered = GEMINI_DELIVERY_TYPE_ORDER.filter((t) => set.has(t));
    const rest = [...set].filter(
      (t) => !GEMINI_DELIVERY_TYPE_ORDER.includes(t as (typeof GEMINI_DELIVERY_TYPE_ORDER)[number]),
    );
    return [...ordered, ...rest.sort((a, b) => a.localeCompare(b, "zh-CN"))];
  }
  if (platform === "email") {
    const ordered = EMAIL_DELIVERY_TYPE_ORDER.filter((t) => set.has(t));
    const rest = [...set].filter(
      (t) => !EMAIL_DELIVERY_TYPE_ORDER.includes(t as (typeof EMAIL_DELIVERY_TYPE_ORDER)[number]),
    );
    return [...ordered, ...rest.sort((a, b) => a.localeCompare(b, "zh-CN"))];
  }
  if (platform === "sms") {
    const ordered = SMS_DELIVERY_TYPE_ORDER.filter((t) => set.has(t));
    const rest = [...set].filter(
      (t) => !SMS_DELIVERY_TYPE_ORDER.includes(t as (typeof SMS_DELIVERY_TYPE_ORDER)[number]),
    );
    return [...ordered, ...rest.sort((a, b) => a.localeCompare(b, "zh-CN"))];
  }
  if (platform === "other") {
    const ordered = OTHER_DELIVERY_TYPE_ORDER.filter((t) => set.has(t));
    const rest = [...set].filter(
      (t) => !OTHER_DELIVERY_TYPE_ORDER.includes(t as (typeof OTHER_DELIVERY_TYPE_ORDER)[number]),
    );
    return [...ordered, ...rest.sort((a, b) => a.localeCompare(b, "zh-CN"))];
  }
  return [...set].sort((a, b) => a.localeCompare(b, "zh-CN"));
}

// Snapshot rows are immutable; release their search strings with the old snapshot.
const offerText = new WeakMap<Offer, string>();
function searchText(offer: Offer, source?: Source): string {
  let text = offerText.get(offer);
  if (text === undefined) {
    text = [offer.sourceTitle, ...(offer.tags ?? []), source?.name, source?.host].join("\n").toLowerCase();
    offerText.set(offer, text);
  }
  return text;
}

function productText(product: Product): string {
  return [product.name, product.summary ?? "", product.slug, product.deliveryType]
    .join("\n")
    .toLowerCase();
}

/**
 * platform → type → q; caller paginates.
 * `q` 同时匹配：商品名/筛选类型名，以及报价标题（如「菲区」），命中报价时卡片价=匹配报价最低价。
 */
export function filterProductSummaries(
  platform: PlatformTabId,
  opts: { type?: string; q?: string; blocked?: Set<string>; exclude?: string[]; slugs?: ReadonlySet<string> } = {},
): ProductSummary[] {
  const type = opts.type?.trim();
  const needle = opts.q?.trim().toLowerCase();

  // 无关键词：沿用全量摘要
  if (!needle && !opts.blocked?.size && !opts.exclude?.length) {
    // Apply category constraints before the SQLite walk. In particular, a
    // section-only selection needs neither titles/tags nor a per-row predicate.
    const catalog = resolveCatalog();
    const products = catalog.products.filter(p =>
      (platform === "all" || p.platform === platform) && (!type || p.deliveryType === type) &&
      (!opts.slugs || opts.slugs.has(p.slug)));
    return sortProductSummaries(products.map(p => summarizeProduct(p, catalog)), platform);
  }

  const catalog = resolveCatalog();
  const baseProducts =
    platform === "all"
      ? catalog.products
      : catalog.products.filter((product) => product.platform === platform);

  /** @type {ProductSummary[]} */
  const out: ProductSummary[] = [];
  const { bySlug, sources } = indexOf(catalog);
  const excluded = exclusionTest(opts.exclude);

  for (const product of baseProducts) {
    if (opts.slugs && !opts.slugs.has(product.slug)) continue;
    if (type && product.deliveryType !== type) continue;

    const meta = productText(product);
    if (excluded(meta)) continue;
    const metaHit = !needle || meta.includes(needle);
    if(catalog.market){
      // Scan only the selected category's narrow projection, even for
      // inverse search. Price floors always use the full market first.
      let removed=false;
      const summarize=(match:boolean)=>marketSummary(product,catalog,catalog.market!,sources,(r)=>{
        if(opts.blocked?.has(r.sid))return false;
        if(!needle&&!opts.exclude?.length)return true;
        const s=sources.get(r.sid);
        const text=[r.title,...JSON.parse(r.tags),s?.name,s?.host].join("\n").toLowerCase();
        if(excluded(text)){removed=true;return false}
        return !match||!needle||text.includes(needle);
      });
      let result=summarize(true);
      if(!result.channelCount&&!metaHit)continue;
      if(!result.channelCount&&needle)result=summarize(false);
      if(result.channelCount||!removed)out.push(result);
      continue;
    }
    const productOffers: Offer[] = [];
    const matchedOffers: Offer[] = [];
    let removed = false;
    for (const offer of bySlug.get(product.slug) ?? []) {
      if (opts.blocked?.has(offer.sourceId)) continue;
      const text = needle || opts.exclude?.length ? searchText(offer, sources.get(offer.sourceId)) : "";
      if (excluded(text)) {
        removed = true;
        continue;
      }
      productOffers.push(offer);
      if (needle && text.includes(needle)) matchedOffers.push(offer);
    }
    if (removed && !productOffers.length) continue;

    if (!metaHit && matchedOffers.length === 0) continue;

    // 有报价标题命中 → 用匹配子集重算最低价 / 渠道数；仅类型名命中则保留全量价
    out.push(summarizeProduct(product, catalog, matchedOffers.length ? matchedOffers : productOffers));
  }

  // 保持与 listProductSummaries 相同的平台排序（按 slug 名即可近似；再走一遍排序函数）
  return sortProductSummaries(out, platform);
}

export function getOffersForProduct(slug: string): OfferWithSource[] {
  const catalog = resolveCatalog();
  const { bySlug, sources } = indexOf(catalog);
  return (bySlug.get(slug) ?? [])
    .map((offer) => {
      const source = sources.get(offer.sourceId);
      if (!source) return null;
      return { ...offer, source };
    })
    .filter((offer): offer is OfferWithSource => Boolean(offer))
    .sort((a, b) => {
      const rank = (offer: OfferWithSource) => offer.source.collectStatus === "failed" || offer.lifecycle === "pending"
        ? 2 : offer.status === "out_of_stock" ? 1 : 0;
      const byStock = rank(a) - rank(b);
      if (byStock !== 0) return byStock;
      const byEligibility = Number(canSetPrice(b, slug, b.source, catalog.isDemo)) -
        Number(canSetPrice(a, slug, a.source, catalog.isDemo));
      return byEligibility || comparePrice(a,b);
    });
}

/**
 * 全站已接入卡网平台（来自 catalog.sources），供各 AI 板块商品详情筛选共用。
 * ChatGPT / Claude / Gemini … 同一套选项，不因当前商品只有云猫报价就藏掉链动。
 */
export function listIntegratedSourcePlatforms(): Array<{
  id: SourcePlatformId;
  label: string;
}> {
  const catalog = resolveCatalog();
  const present = new Set<SourcePlatformId>();
  for (const source of catalog.sources) {
    present.add(resolveSourcePlatformId(source.platform, source.host));
  }
  const ordered = SOURCE_PLATFORM_ORDER.filter((id) => present.has(id));
  const rest = [...present]
    .filter((id) => !SOURCE_PLATFORM_ORDER.includes(id))
    .sort((a, b) => SOURCE_PLATFORM_LABEL[a].localeCompare(SOURCE_PLATFORM_LABEL[b], "zh-CN"));
  return [...ordered, ...rest].map((id) => ({ id, label: SOURCE_PLATFORM_LABEL[id] }));
}

function quoteRange() {
  let low=Infinity,high=0,last=0;
  const shops=new Set<string>();
  return {
    add(id:string,price:number,seen:number) {
      if (!Number.isFinite(price)||price<=0||!Number.isFinite(seen))return;
      shops.add(id);
      low=Math.min(low,price);
      high=Math.max(high,price);
      last=Math.max(last,seen);
    },
    summary() {
      return shops.size ? {low,high,shops:shops.size,seen:new Date(last).toISOString()} : undefined;
    },
  };
}

/**
 * @param offersOverride 若传入（如搜索命中的报价子集），用该子集算最低价与渠道数
 */
export function summarizeProduct(
  product: Product,
  catalog: CatalogBundle = resolveCatalog(),
  offersOverride?: Offer[],
): ProductSummary {
  const { bySlug, sources } = indexOf(catalog);
  if(catalog.market && !offersOverride)return marketSummary(product,catalog,catalog.market,sources);
  const offers = offersOverride ?? bySlug.get(product.slug) ?? [];
  const unconfirmed = (offer: Offer) => !catalog.isDemo && (!isOfferLive(offer) || sources.get(offer.sourceId)?.collectStatus === "failed");
  const confirmed = offers.filter((offer) => !unconfirmed(offer));
  const inStock = confirmed.filter(hasStock);
  const outStock = confirmed.filter((offer) => offer.status === "out_of_stock");
  const priced = inStock.filter(o => canSetPrice(o, product.slug, sources.get(o.sourceId), catalog.isDemo));
  const warrantyPriced = priced.filter((offer) => offer.warranty);
  const nonWarrantyPriced = priced.filter((offer) => !offer.warranty);

  const needsUpdate = (o: Offer | null) => !catalog.isDemo && !!o && isOfferStale(o);
  const lowest = cheapest(priced);
  const warrantyLowest = cheapest(warrantyPriced);
  const nonWarrantyLowest = cheapest(nonWarrantyPriced);
  const updatedAt = offers.reduce<string | null>((last, o) => !last || o.capturedAt > last ? o.capturedAt : last, null);
  const lowestSource = lowest ? sources.get(lowest.sourceId) : null;
  const range=quoteRange();
  if(!lowest)for(const o of inStock){
    if(!sources.has(o.sourceId)||o.comparison?.reasons?.includes("异常低于同组店铺中位价，待复核"))continue;
    range.add(o.sourceId,o.price,Date.parse(o.lastSeenAt||o.capturedAt));
  }
  const availability = (warranty: boolean): ProductSummary["warrantyAvailability"] => {
    const group = offers.filter(o => o.warranty === warranty && isStandardOffer(o, product.slug, catalog.isDemo));
    if (priced.some((offer) => offer.warranty === warranty)) return "in_stock";
    if (group.some(unconfirmed)) return "unconfirmed";
    if (group.some((offer) => offer.status === "out_of_stock")) return "out_of_stock";
    return group.length ? "unconfirmed" : "unavailable";
  };

  return {
    ...product,
    referenceRange:range.summary(),
    lowestPrice: lowest?.price ?? null,
    lowestUpdatedAt: lowest?.lastSeenAt || lowest?.capturedAt || null,
    lowestNeedsUpdate: needsUpdate(lowest),
    nonWarrantyNeedsUpdate: needsUpdate(nonWarrantyLowest),
    warrantyNeedsUpdate: needsUpdate(warrantyLowest),
    monthlyExclusiveLowestPrice: cheapest(priced.filter(o=>o.comparison?.monthlyExclusive))?.price ?? null,
    nonWarrantyLowestPrice: nonWarrantyLowest?.price ?? null,
    warrantyLowestPrice: warrantyLowest?.price ?? null,
    nonWarrantyAvailability: availability(false),
    warrantyAvailability: availability(true),
    inStockCount: inStock.length,
    outStockCount: outStock.length,
    channelCount: offers.length,
    lowestSourceName: lowestSource?.name ?? null,
    lowestSourceTitle: lowest?.sourceTitle ?? null,
    lowestSourceUrl: lowest?.url ?? null,
    lowestSourcePlatform: lowestSource?.platform ?? null,
    lowestSourceHost: lowestSource?.host ?? null,
    updatedAt,
  };
}

type Card = {rid:number;sid:string;seen:number;captured:string;standard:number;stocked:number;
  price:number;warranty:number;monthly:number;pending:number;status:string;title:string;url:string};
const marketMemo = new WeakMap<CatalogBundle,Map<string,{floor:number;summary?:ProductSummary;until:number}>>();
function marketInfo(catalog:CatalogBundle,db:Market,slug:string,now:number) {
  let entries=marketMemo.get(catalog);
  if(!entries)marketMemo.set(catalog,entries=new Map());
  const cached=entries.get(slug);
  if(cached&&cached.until>now)return cached;
  const shops=new Map<string,number>(),votes:Vote[]=[];
  let until=Infinity;
  const plus=slug==="chatgpt-plus";
  const columns=plus ? "c.sid,c.price,c.seen,c.title" : "c.sid,min(c.price) price,min(c.seen) seen";
  const rows=db.prepare(`SELECT ${columns}
    FROM cards c JOIN sources s USING(sid) WHERE c.slug=? AND c.hidden=0 AND c.pending=0
    AND c.standard=1 AND c.stocked=1 AND s.failed=0 AND c.seen>=? ${plus?"ORDER BY c.rid":"AND c.seen<=? GROUP BY c.sid"}`);
  if(!plus){
    const future=db.prepare("SELECT min(seen) FROM cards WHERE slug=? AND hidden=0 AND seen>?").pluck().get(slug,now);
    if(typeof future==="number")until=future;
  }
  for(const r of rows.iterate(slug,now-OFFER_VISIBLE_MS,...(plus?[]:[now])) as Iterable<Card>){
    if(r.seen>now){until=Math.min(until,r.seen);continue}
    until=Math.min(until,r.seen+OFFER_VISIBLE_MS+1);
    shops.set(r.sid,Math.min(shops.get(r.sid)??Infinity,r.price));
    if(slug==="chatgpt-plus")votes.push({productSlug:slug,sourceId:r.sid,sourceTitle:r.title,price:r.price});
  }
  const floor=priceFloors(new Map([[slug,shops]]),votes).get(slug)??0;
  const info:{floor:number;summary?:ProductSummary;until:number}={floor,until};
  entries.set(slug,info);
  return info;
}

// Board aggregates read only narrow, indexed fields. Do not materialize
// raw inventory, per-item comparison objects, URLs or seller metadata.
function marketSummary(p:Product,catalog:CatalogBundle,db:Market,sources:Map<string,Source>,
  include?:(row:Card & {tags:string})=>boolean):ProductSummary {
  const now=Date.now(),info=marketInfo(catalog,db,p.slug,now);
  if(!include&&info.summary)return info.summary;
  let inStockCount=0,outStockCount=0,channelCount=0,updatedAt:string|null=null;
  const winners:(Card|undefined)[]=[];
  const range=quoteRange();
  const availability:ProductSummary["warrantyAvailability"][]=["unavailable","unavailable"];
  function vote(i:number,r:Card){
    const prior=winners[i];
    if(!prior||prior.price>r.price||prior.price===r.price&&(prior.seen<r.seen||prior.seen===r.seen&&prior.rid>r.rid))winners[i]=r;
  }
  const q=db.prepare(`SELECT rid,sid,seen,captured,standard,stocked,price,warranty,monthly,pending,status${include?",title,tags":""}
    FROM cards WHERE slug=? AND hidden=0 AND seen>=?`);
  // Narrow array projection avoids allocating a dictionary for every quote.
  for(const values of q.raw().iterate(p.slug,now-OFFER_VISIBLE_MS) as Iterable<[number,string,number,string,number,number,number,number,number,number,string,string,string]>){
    const [rid,sid,seen,captured,standard,stocked,price,warranty,monthly,pending,status,title,tags]=values;
    const r={rid,sid,seen,captured,standard,stocked,price,warranty,monthly,pending,status,title,tags} as Card & {tags:string};
    if(include&&!include(r))continue;
    channelCount++;
    if(!updatedAt||r.captured>updatedAt)updatedAt=r.captured;
    const age=now-r.seen;
    const source=sources.get(r.sid);
    const confirmed=!r.pending&&age>=0&&age<OFFER_PRICE_MAX_AGE_MS&&source?.collectStatus!=="failed";
    info.until=Math.min(info.until,r.seen+(age<0?0:age<OFFER_REMINDER_MS?OFFER_REMINDER_MS:
      age<OFFER_PRICE_MAX_AGE_MS?OFFER_PRICE_MAX_AGE_MS:OFFER_VISIBLE_MS+1));
    if(confirmed&&source){
      if(r.status==="out_of_stock")outStockCount++;
      else if(r.stocked){
        inStockCount++;
        if(!r.standard&&!winners[2])range.add(r.sid,r.price,r.seen);
      }
    }
    if(!r.standard || (source && source.collectStatus!=="failed" && r.stocked && !r.pending && age>=0 && r.price<info.floor))continue;
    const w=r.warranty;
    if(confirmed&&r.stocked&&source){
      vote(w,r);vote(2,r);if(r.monthly)vote(3,r);
      availability[w]="in_stock";
    }else if(availability[w]!=="in_stock"){
      if(!confirmed)availability[w]="unconfirmed";
      else if(r.status==="out_of_stock"&&availability[w]!=="unconfirmed")availability[w]="out_of_stock";
      else if(availability[w]==="unavailable")availability[w]="unconfirmed";
    }
  }
  const [short,long,lowest,monthly]=winners;
  const needs=(r?:Card)=>!!r&&now-r.seen>=OFFER_REMINDER_MS;
  const source=lowest?sources.get(lowest.sid):null;
  const detail=lowest?db.prepare("SELECT title,url FROM cards WHERE rid=?").get(lowest.rid) as Card:null;
  const result={...p,inStockCount,outStockCount,channelCount,updatedAt,
    referenceRange:lowest ? undefined : range.summary(),
    lowestUpdatedAt:lowest ? new Date(lowest.seen).toISOString() : null,
    lowestPrice:lowest?.price??null,nonWarrantyLowestPrice:short?.price??null,warrantyLowestPrice:long?.price??null,
    monthlyExclusiveLowestPrice:monthly?.price??null,lowestNeedsUpdate:needs(lowest),nonWarrantyNeedsUpdate:needs(short),
    warrantyNeedsUpdate:needs(long),nonWarrantyAvailability:availability[0],warrantyAvailability:availability[1],
    lowestSourceName:source?.name??null,lowestSourceTitle:detail?.title??null,lowestSourceUrl:detail?.url??null,
    lowestSourcePlatform:source?.platform??null,lowestSourceHost:source?.host??null};
  if(!include)info.summary=result;
  return result;
}

function databaseIndex(catalog:CatalogBundle,sources:Map<string,Source>,db:Market){
  const base=`SELECT r.body FROM cards c JOIN raw r USING(rid) WHERE hidden=0 AND seen>=? AND `;
  const bySlug=db.prepare(base+"slug=? ORDER BY rid").pluck();
  const byId=db.prepare(base+"oid=? ORDER BY rid DESC LIMIT 1").pluck();
  const byShop=db.prepare(base+"sid=? ORDER BY rid").pluck();
  function decode(body:string,now:number){
    const {id,sourceId,productSlug,sourceTitle,price,listedPrice,feeStatus,buyerFee,status,stockCount,stockLabel,url,tags,
      capturedAt,collectorKind,lastSeenAt,lifecycle,lifecycleReason,warranty,comparison}=JSON.parse(body) as Offer;
    const o:Offer={id,sourceId,productSlug,sourceTitle,price,listedPrice,feeStatus,buyerFee,status,stockCount,stockLabel,url,tags,
      capturedAt,collectorKind,lastSeenAt,lifecycle,lifecycleReason,warranty,comparison};
    const s=sources.get(sourceId);
    if(s&&s.collectStatus!=="failed"&&lifecycle!=="pending"&&Date.parse(lastSeenAt||capturedAt)<=now&&
        isStandardOffer(o,productSlug)&&hasStock(o))excludeOutlier(o,marketInfo(catalog,db,productSlug,now).floor);
    return o;
  }
  function read(q:ReturnType<typeof bySlug.pluck>,key:string){
    const now=Date.now();
    return Array.from(q.iterate(now-OFFER_VISIBLE_MS,key) as Iterable<string>,body=>decode(body,now));
  }
  const groups={get:(slug:string)=>read(bySlug,slug)};
  const single=db.prepare("SELECT body FROM raw WHERE rid=?").pluck();
  return {sources,bySlug:groups,byShop:(sid:string)=>read(byShop,sid),market:db,
    readRow:(rid:number,now:number)=>decode(single.get(rid) as string,now),
    byId:{
      get(id:string){const now=Date.now(),row=byId.get(now-OFFER_VISIBLE_MS,id);return row?decode(row as string,now):undefined},
      get size(){return db.prepare("SELECT COUNT(*) FROM cards WHERE hidden=0 AND seen>=?").pluck().get(Date.now()-OFFER_VISIBLE_MS) as number},
      *values(){for(const p of catalog.products)yield* groups.get(p.slug)}
    }
  };
}

export function marketFloor(slug:string,now:number){
  const catalog=resolveCatalog();
  return catalog.market?marketInfo(catalog,catalog.market,slug,now).floor:0;
}
