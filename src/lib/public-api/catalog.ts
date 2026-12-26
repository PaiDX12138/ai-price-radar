import {
  catalogIndex,
  filterProductSummaries,
  getPlatformTabs,
  getProduct,
  listIntegratedSourcePlatforms,
  listProducts,
  parsePlatformTab,
  summarizeProduct,
} from "@/lib/catalog/queries";
import type { Offer, ProductSummary, Source } from "@/lib/catalog/types";
import { canSetPrice, isOfferLive, isOfferStale, comparePrice } from "@/lib/catalog/format";
import { getOfficialLowestQuoteBySlug } from "@/lib/official/queries";
import { contains, found, numberOrder, publicUrl, type Params } from "./schema";

type Index = ReturnType<typeof catalogIndex>;
const shopIndex = new WeakMap<Index["byId"], Map<string, Offer[]>>();
function byShop(index: Index) {
  let groups = shopIndex.get(index.byId);
  if (!groups) {
    groups = new Map();
    for (const o of index.byId.values()) {
      const rows = groups.get(o.sourceId) ?? [];
      rows.push(o);
      groups.set(o.sourceId, rows);
    }
    shopIndex.set(index.byId, groups);
  }
  return groups;
}
function shop(s: Source, offers: Offer[]) {
  return {
    shopId: s.id,
    shopName: s.name,
    shopPlatform: s.platform,
    host: s.host,
    url: publicUrl("https://" + s.host),
    listedAt: s.listedAt ?? null,
    productCount: new Set(offers.map((o) => o.productSlug)).size,
    offerCount: offers.length,
    updatedAt: offers.reduce<string | null>((t, o) => (!t || o.capturedAt > t ? o.capturedAt : t), null),
  };
}
function summary(p: ProductSummary, offers: Offer[]) {
  return {
    slug: p.slug,
    name: p.name,
    type: p.deliveryType,
    platform: p.platform,
    lowestPrice: p.lowestPrice,
    monthlyExclusiveLowestPrice: p.monthlyExclusiveLowestPrice ?? null,
    warrantyLowestPrice: p.warrantyLowestPrice,
    nonWarrantyLowestPrice: p.nonWarrantyLowestPrice,
    currency: "CNY",
    shopCount: new Set(offers.map((o) => o.sourceId)).size,
    offerCount: p.channelCount,
    inStockCount: p.inStockCount,
    outStockCount: p.outStockCount,
    updatedAt: p.updatedAt,
  };
}
const desc = (a?: string | null, b?: string | null) => (b ?? "").localeCompare(a ?? "");
export function catalogData(key: string, p: Params) {
  const idx = catalogIndex(),
    products = listProducts(),
    sources = [...idx.sources.values()];
  const productOf = new Map(products.map((v) => [v.slug, v]));
  const platform = parsePlatformTab(p.platform);
  const stock = (o: Offer) =>
    !isOfferLive(o) || idx.sources.get(o.sourceId)?.collectStatus === "failed" ? "unconfirmed" : o.status;
  const offer = (o: Offer) => offerRows([o])[0];
  switch (key) {
    case "platforms":
      return getPlatformTabs()
        .filter((t) => t.id !== "all")
        .map((t) => ({
          platform: t.id,
          name: t.label,
          productCount: products.filter((x) => x.platform === t.id).length,
        }));
    case "categories": {
      const counts = new Map<string, { platform: string; type: string; productCount: number }>();
      for (const v of products) {
        if (p.platform && v.platform !== p.platform) continue;
        const k = v.platform + ":" + v.deliveryType;
        const row = counts.get(k) ?? { platform: v.platform, type: v.deliveryType, productCount: 0 };
        row.productCount++;
        counts.set(k, row);
      }
      return [...counts.values()];
    }
    case "shopPlatforms":
      return listIntegratedSourcePlatforms().map((t) => ({
        shopPlatform: t.id,
        name: t.label,
        shopCount: sources.filter((x) => x.platform === t.id).length,
      }));
    case "shops":
    case "latest":
    case "shop": {
      const groups = byShop(idx);
      const toShop = (s: Source) => shop(s, groups.get(s.id) ?? []);
      if (key === "shop") return toShop(found(idx.sources.get(p.shopId)));
      return sources
        .filter(
          (s) =>
            (key !== "latest" || s.listedAt) &&
            (!p.platform || s.platform === p.platform) &&
            contains(s.name + " " + s.host, p.q),
        )
        .map(toShop)
        .sort((a, b) => (p.sort === "offers_desc" ? b.offerCount - a.offerCount : desc(a.listedAt, b.listedAt)));
    }
    case "products": {
      const rows = filterProductSummaries(platform, { type: p.type, q: p.q }).map((v) => {
        const offers = idx.bySlug.get(v.slug) ?? [];
        if (!p.q || offers.length === v.channelCount) return summary(v, offers);
        const matches = offers.filter((o) => {
          const s = idx.sources.get(o.sourceId);
          return contains([o.sourceTitle, ...(o.tags ?? []), s?.name, s?.host].join("\n"), p.q);
        });
        return summary(v, matches);
      });
      if (p.sort)
        rows.sort((a, b) =>
          p.sort === "offers_desc"
            ? b.offerCount - a.offerCount
            : p.sort === "updated_desc"
              ? desc(a.updatedAt, b.updatedAt)
              : numberOrder(a.lowestPrice, b.lowestPrice, p.sort),
        );
      return rows;
    }
    case "product": {
      const v = found(getProduct(p.slug)),
        ref = getOfficialLowestQuoteBySlug(p.slug);
      return {
        ...summary(summarizeProduct(v), idx.bySlug.get(v.slug) ?? []),
        summary: v.summary ?? null,
        officialPlanId: ref?.planId ?? null,
        officialCny: ref?.row.cnyPrice ?? null,
        officialStatus: ref?.row.status ?? null,
      };
    }
    case "offer":
      return offer(found(idx.byId.get(p.offerId)));
  }
  if (p.shopId) found(idx.sources.get(p.shopId));
  if (p.slug) found(productOf.get(p.slug));
  const all = p.shopId
    ? (byShop(idx).get(p.shopId) ?? [])
    : p.slug
      ? (idx.bySlug.get(p.slug) ?? [])
      : [...idx.byId.values()];
  const filtered = all.filter((o) => {
    const s = idx.sources.get(o.sourceId),
      v = productOf.get(o.productSlug);
    if (!s || (p.platform && p.platform !== v?.platform) || (p.shopPlatform && p.shopPlatform !== s.platform))
      return false;
    if (p.warranty && String(o.warranty) !== p.warranty) return false;
    if (p.stock && stock(o) !== p.stock) return false;
    if (key === "stats" || key === "lowest") {
      if (!canSetPrice(o, p.slug, s))
        return false;
    }
    if (o.price < Number(p.minPrice) || o.price > Number(p.maxPrice)) return false;
    return !p.q || contains([v?.name, o.sourceTitle, s.name].join(" "), p.q);
  });
  if (key === "stats") {
    const prices = filtered.map((o) => o.price).sort((a, b) => a - b),
      count = prices.length;
    const round = (n: number) => Math.round(n * 100) / 100;
    return {
      slug: p.slug,
      currency: "CNY",
      count,
      min: prices[0] ?? null,
      max: prices.at(-1) ?? null,
      average: count ? round(prices.reduce((a, b) => a + b, 0) / count) : null,
      median: count ? round((prices[Math.floor((count - 1) / 2)] + prices[Math.floor(count / 2)]) / 2) : null,
    };
  }
  const rank = (o: Offer) => stock(o) === "unconfirmed" ? 3 : o.status === "out_of_stock" ? 2
    : canSetPrice(o, o.productSlug, idx.sources.get(o.sourceId)) ? 0 : 1;
  filtered.sort((a, b) =>
    p.sort === "stock_desc"
      ? numberOrder(a.stockCount, b.stockCount, "price_desc")
      : p.sort === "updated_desc"
        ? desc(a.capturedAt, b.capturedAt)
        : !p.sort ? rank(a) - rank(b) || comparePrice(a,b) : numberOrder(a.price, b.price, p.sort),
  );
  if (key === "lowest") return offer(found(filtered[0]));
  // Only hydrate public links and tags for the requested page.
  return filtered;
}
export function offerRows(rows: Offer[]) {
  const { sources } = catalogIndex();
  return rows.map((o) => {
    const s = found(sources.get(o.sourceId));
    return {
      offerId: o.id,
      slug: o.productSlug,
      shopId: s.id,
      shopName: s.name,
      shopPlatform: s.platform,
      title: o.sourceTitle,
      price: o.price,
      listedPrice: o.listedPrice ?? null,
      currency: "CNY",
      stock: !isOfferLive(o) || s.collectStatus === "failed" ? "unconfirmed" : o.status,
      stockCount: o.stockCount ?? null,
      stockLabel: o.stockLabel ?? null,
      warranty: o.warranty,
      comparable: canSetPrice(o, o.productSlug, s),
      tags: o.tags ?? [],
      url: publicUrl(o.url),
      stale: isOfferStale({ ...o, source: s }),
      updatedAt: o.lastSeenAt ?? o.capturedAt,
    };
  });
}
