import {
  catalogIndex, catalogAliases, catalogTarget,
  marketFloor,
  filterProductSummaries,
  getPlatformTabs,
  getProduct,
  listIntegratedSourcePlatforms,
  listProducts,
  parsePlatformTab,
  summarizeProduct,
} from "@/lib/catalog/queries";
import type { Offer, ProductSummary, Source } from "@/lib/catalog/types";
import { canSetPrice, isOfferLive, isOfferStale, comparePrice, OFFER_VISIBLE_MS, OFFER_PRICE_MAX_AGE_MS } from "@/lib/catalog/format";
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
    lowestUpdatedAt: p.lowestUpdatedAt ?? null,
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
function resolveIds(p: Params, idx: Index) {
  if (!p.shopId && !p.offerId) return p;
  const aliases = catalogAliases(idx);
  return { ...p, shopId: p.shopId && catalogTarget(p.shopId, "block", aliases),
    offerId: p.offerId && catalogTarget(p.offerId, "favorite", aliases) };
}
export function catalogData(key: string, p: Params) {
  const idx = catalogIndex(),
    products = listProducts(),
    sources = [...idx.sources.values()];
  p = resolveIds(p, idx);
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
      const groups = "market" in idx ? null : byShop(idx);
      const counts=new Map<string,{sid:string;offerCount:number;productCount:number;updatedAt:string}>();
      if("market" in idx){
        const q=idx.market.prepare("SELECT sid,count(*) offerCount,count(distinct slug) productCount,max(captured) updatedAt FROM cards WHERE hidden=0 AND seen>=? GROUP BY sid");
        for(const r of q.iterate(Date.now()-OFFER_VISIBLE_MS) as Iterable<{sid:string;offerCount:number;productCount:number;updatedAt:string}>)counts.set(r.sid,r);
      }
      const toShop = (s: Source) => {
        const row=shop(s,groups?.get(s.id)??[]),n=counts.get(s.id);
        return n?{...row,offerCount:n.offerCount,productCount:n.productCount,updatedAt:n.updatedAt}:row;
      };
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
      const counts=new Map<string,number>();
      if("market" in idx&&!p.q){
        const q=idx.market.prepare("SELECT slug,count(distinct sid) n FROM cards WHERE hidden=0 AND seen>=? GROUP BY slug");
        for(const row of q.iterate(Date.now()-OFFER_VISIBLE_MS) as Iterable<{slug:string;n:number}>)counts.set(row.slug,row.n);
      }
      const rows = filterProductSummaries(platform, { type: p.type, q: p.q }).map((v) => {
        if("market" in idx&&!p.q)return {...summary(v,[]),shopCount:counts.get(v.slug)??0};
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
    ? ("byShop" in idx?idx.byShop(p.shopId):byShop(idx).get(p.shopId) ?? [])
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
      ...(o.feeStatus ? {feeStatus:o.feeStatus} : {}),
      ...(o.buyerFee ? {buyerFee:o.buyerFee} : {}),
      ...(o.comparison?.restricted ? {restricted:o.comparison.restricted} : {}),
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

// SQLite performs the global search, ordering and pagination. Do not retain
// a second all-shop index or hydrate every match to return a single API page.
export function catalogPage(key:string,p:Params){
  if(!["search","productOffers","shopOffers"].includes(key))return null;
  const idx=catalogIndex();
  p = resolveIds(p, idx);
  if(!("market" in idx))return null;
  const db=idx.market;
  const products=listProducts();
  if(p.shopId)found(idx.sources.get(p.shopId));
  if(p.slug)found(products.find(x=>x.slug===p.slug));
  return db.transaction(()=>{
    const now=Date.now(),args:(string|number)[]=[now-OFFER_VISIBLE_MS];
    const where=["c.hidden=0","c.seen>=?"];
    function add(expr:string,val:string|number){where.push(expr);args.push(val)}
    if(p.slug)add("c.slug=?",p.slug);
    if(p.shopId)add("c.sid=?",p.shopId);
    if(p.warranty)add("c.warranty=?",Number(p.warranty==="true"));
    if(p.minPrice)add("c.price>=?",Number(p.minPrice));
    if(p.maxPrice)add("c.price<=?",Number(p.maxPrice));
    if(p.platform)add("c.slug IN (SELECT value FROM json_each(?))",JSON.stringify(products.filter(x=>x.platform===p.platform).map(x=>x.slug)));
    if(p.shopPlatform)add("c.sid IN (SELECT value FROM json_each(?))",JSON.stringify([...idx.sources.values()].filter(s=>s.platform===p.shopPlatform).map(s=>s.id)));
    if(p.q){
      const names=new Map(products.map(x=>[x.slug,x.name]));
      db.function("market_matches",(slug:string,title:string,sid:string,term:string)=>
        +contains([names.get(slug),title,idx.sources.get(sid)?.name].join(" "),term));
      add("market_matches(c.slug,c.title,c.sid,?)",p.q);
    }
    const live="(s.failed=0 AND c.pending=0 AND c.seen>"+(now-OFFER_PRICE_MAX_AGE_MS)+" AND c.seen<="+now+")";
    if(p.stock)add("CASE WHEN "+live+" THEN c.status ELSE 'unconfirmed' END=?",p.stock);
    const base=" FROM cards c JOIN sources s USING(sid) WHERE "+where.join(" AND ");
    const total=db.prepare("SELECT count(*)"+base).pluck().get(...args) as number;
    let order=p.sort==="stock_desc"?"(SELECT json_extract(body,'$.stockCount') FROM raw WHERE rid=c.rid) DESC":
      p.sort==="updated_desc"?"c.captured DESC":p.sort==="price_desc"?"c.price DESC":"c.price";
    if(!p.sort){
      const floors=Object.fromEntries(products.filter(x=>!p.slug||x.slug===p.slug).map(x=>[x.slug,marketFloor(x.slug,now)]));
      args.push(JSON.stringify(floors));
      order="CASE WHEN NOT "+live+" THEN 3 WHEN c.status='out_of_stock' THEN 2 WHEN c.standard AND c.stocked AND c.price>=json_extract(?,'$.'||c.slug) THEN 0 ELSE 1 END,c.price,c.seen DESC";
    }
    const limit=Number(p.limit??20),offset=(Number(p.page??1)-1)*limit;
    const rows=db.prepare("SELECT c.rid"+base+" ORDER BY "+order+",c.rid LIMIT ? OFFSET ?").pluck().all(...args,limit,offset) as number[];
    return {total,items:rows.map(rid=>idx.readRow(rid,now))};
  })();
}
