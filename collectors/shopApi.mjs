import {itemFee} from "./native-fees.mjs";
/**
 * ShopApi collector (链动 / 云猫 / QXVX). Lean Phase-1 port of verified POST shapes.
 * Failure of one shop must not mark other shops' offers out of stock.
 *
 * 链动域名 failover（以 Shop/info code===1 为准）:
 *   https://wzyp.cn → https://www.ldxp.cn → https://pay.ldxp.cn
 * 禁止把 CSV「对接码」当 shopToken。
 */
import { classifyCatalogTitle } from "./classify.mjs";
import { withdrawalState } from "./coverage.mjs";
import { linkedClock } from "./collection-scheduler.mjs";
import { sanitizeShopDisplayName } from "./sanitize-shop-name.mjs";

const DEFAULT_PAGE_SIZE = 100;
const DEFAULT_MAX_PAGES = 10;
const DEFAULT_PAGE_DELAY_MS = Number(process.env.COLLECTOR_PAGE_DELAY_MS || 800);
const DEFAULT_SHOP_DELAY_MS = Number(process.env.COLLECTOR_SHOP_DELAY_MS || 0);

/** 链动主流域名顺序（调研：wzyp 约 268 家；pay.ldxp 常报店铺链接不存在） */
export const LIANDONG_BASE_FAILOVER = [
  "https://wzyp.cn",
  "https://www.ldxp.cn",
  "https://pay.ldxp.cn",
];

const BROWSER_UA =
  process.env.COLLECTOR_UA ||
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36";

function cleanText(value) {
  return String(value ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function numberOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(String(value).replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

function statusFromStock(stockCount) {
  if (stockCount === null || stockCount === undefined) return "in_stock";
  if (stockCount <= 0) return "out_of_stock";
  if (stockCount <= 5) return "low_stock";
  return "in_stock";
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Resolve lazily: worker loads .env.local after static module imports. */
let clock;
export const linkedPace = () => clock ??= linkedClock(process.env.COLLECTOR_LIANDONG_HOST_GAP_MS);
const OTHER_HOST_GAP_MS = Number(process.env.COLLECTOR_HOST_GAP_MS || 0);
/** @type {Map<string, Promise<void>>} */
const hostQueue = new Map();

/**
 * 按 host 串行限速；详情补抓等其他请求也应先 await 这里，避免叠加触发 WAF。
 * @param {string} url
 */
export function throttleHost(url) {
  const host = hostOf(url);
  if (!host) return Promise.resolve();
  const gap = /(^|\.)(wzyp\.cn|ldxp\.cn)$/i.test(host) ? linkedPace().gap : OTHER_HOST_GAP_MS;
  if (gap <= 0) return Promise.resolve();
  const prev = hostQueue.get(host) || Promise.resolve();
  const next = prev.then(() => delay(gap));
  hostQueue.set(host, next);
  return prev;
}

/** 链动 WAF：403 禁止访问页、arg1= 挑战页、频率提示。 */
export function isWafError(error) {
  const msg = String(error instanceof Error ? error.message : error || "");
  return (
    /HTTP (?:401|429|567)\b|too many requests/i.test(msg) ||
    /arg1=/i.test(msg) ||
    /\b403\b/.test(msg) ||
    /访问频率|频率过快|人机|验证码|禁止访问|forbidden/i.test(msg)
  );
}

/**
 * 商家封禁（Shop/info code≠1）。应移出比价展示，但店铺保留并继续采集。
 * @param {unknown} error
 */
export function isShopBannedError(error) {
  return /封禁/.test(String(error instanceof Error ? error.message : error || ""));
}

/**
 * Shop/info.data.custom_status：营业中=1；0（及非 1）=打样，前端弹「店铺已打样：{msg}」。
 * 打样时 goodsList 仍可能返回商品，不得当在售写入目录。
 * @param {Record<string, unknown> | null | undefined} shopInfo
 * @returns {{ open: boolean, kind: 'open' | 'dayang', reason: string | null, customStatus: number | null, customStatusMsg: string }}
 */
export function shopDisplayStateFromInfo(shopInfo) {
  const raw = shopInfo?.custom_status;
  const customStatus =
    raw === null || raw === undefined || raw === "" ? null : Number(raw);
  const customStatusMsg = cleanText(shopInfo?.custom_status_msg || "");
  if (customStatus === 1) {
    return {
      open: true,
      kind: "open",
      reason: null,
      customStatus,
      customStatusMsg,
    };
  }
  const label = customStatusMsg || "其他";
  return {
    open: false,
    kind: "dayang",
    reason: `店铺已打样：${label}`,
    customStatus: Number.isFinite(customStatus) ? customStatus : 0,
    customStatusMsg,
  };
}

function hostOf(url) {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return "";
  }
}

function isLiandongSource(source) {
  if (String(source?.platform || "").toLowerCase() === "liandong") return true;
  const host = hostOf(source?.baseUrl || "");
  return /(^|\.)(wzyp\.cn|ldxp\.cn)$/i.test(host);
}

/**
 * Build base URL candidates for a source (liandong gets failover list).
 * @param {{ platform?: string, baseUrl?: string }} source
 * @returns {string[]}
 */
export function resolveBaseCandidates(source) {
  const preferred = String(source?.baseUrl || "")
    .trim()
    .replace(/\/$/, "");
  if (!isLiandongSource(source)) {
    return preferred ? [preferred] : [];
  }
  const ordered = [];
  const seen = new Set();
  const push = (u) => {
    const base = String(u || "")
      .trim()
      .replace(/\/$/, "");
    if (!base || seen.has(base)) return;
    seen.add(base);
    ordered.push(base);
  };
  push(preferred);
  for (const b of LIANDONG_BASE_FAILOVER) push(b);
  return ordered;
}

/**
 * @param {string} url
 * @param {object} body
 * @param {{ referer?: string, origin?: string, timeoutMs?: number, fetchImpl?: typeof fetch }} [opts]
 */
export async function postJson(url, body, opts = {}) {
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  if (!fetchImpl) throw new Error("fetch is unavailable");
  await throttleHost(url);
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const controller = new AbortController();
  const timer = fetchImpl.managesTimeout && opts.timeoutMs == null ? null : setTimeout(() => controller.abort(), timeoutMs);
  const origin =
    opts.origin ||
    (() => {
      try {
        return new URL(url).origin;
      } catch {
        return undefined;
      }
    })();
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/plain, */*",
        "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
        "user-agent": BROWSER_UA,
        ...(origin ? { origin } : {}),
        ...(opts.referer ? { referer: opts.referer } : {}),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    if ([502,503,504].includes(res.status)) throw new Error("HTTP " + res.status);
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`Non-JSON response HTTP ${res.status}: ${text.slice(0, 160)}`);
    }
    if (res.status === 403) {
      const msg = cleanText(json?.msg || json?.message || "HTTP 403");
      const err = new Error(msg);
      err.code = 403;
      throw err;
    }
    if (res.status >= 400) throw new Error("HTTP " + res.status);
    return json;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Probe Shop/info across failover bases; returns first code===1.
 * @param {string} token
 * @param {string[]} bases
 * @param {{ fetchImpl?: typeof fetch, timeoutMs?: number }} [opts]
 */
export async function resolveWorkingBase(token, bases, opts = {}) {
  /** @type {{ base: string, error: string, state?: string | null }[]} */
  const failures = [];
  for (const base of bases) {
    const referer = `${base}/shop/${encodeURIComponent(token)}`;
    try {
      const infoPayload = await postJson(
        `${base}/shopApi/Shop/info`,
        { token, category_key: "" },
        { referer, origin: base, fetchImpl: opts.fetchImpl, timeoutMs: opts.timeoutMs },
      );
      if (infoPayload?.code === 1 && infoPayload.data) {
        return { ok: true, base, infoPayload, failures };
      }
      const error=cleanText(infoPayload?.msg || infoPayload?.message || `code=${infoPayload?.code}`);
      const state = [0,"0"].includes(infoPayload?.code) ? withdrawalState(error) : null;
      failures.push({base,error,...(state ? {state} : {})});
      if (isWafError(failures.at(-1).error)) break;
    } catch (error) {
      failures.push({
        base,
        error: error instanceof Error ? error.message : String(error),
      });
      // 被 WAF 拦时换域名只会多打几次，直接停
      if (isWafError(error) || /Non-JSON response|host cooling/i.test(String(error)) ||
          (opts.stopOnTimeout && /timeout|timed out|aborted/i.test(String(error)))) break;
    }
  }
  return {
    ok: false,
    base: null,
    infoPayload: null,
    failures,
    waf: failures.some((f) => isWafError(f.error)),
    error: failures.map((f) => `${hostOf(f.base) || f.base}:${f.error}`).join(" | ") || "No working base",
  };
}

/**
 * Collect one ShopApi source.
 * Pass `fetchImpl` from proxy-pool channel for 链动; omit for direct (host gap still applies).
 * @param {{ id: string, name?: string, platform?: string, baseUrl: string, shopToken: string }} source
 * @param {{ pageDelayMs?: number, maxPages?: number, pageSize?: number, fetchImpl?: typeof fetch, samplePrice?: boolean, shopDelayMs?: number }} [options]
 */
export async function collectShopApi(source, options = {}) {
  const token = String(source.shopToken || "").trim();
  const bases = resolveBaseCandidates(source);
  if (!token || !bases.length) {
    return {
      ok: false,
      sourceId: source.id,
      error: "Missing baseUrl or shopToken",
      offers: [],
      shopInfo: null,
      resolvedBase: null,
    };
  }

  const pageDelayMs = options.pageDelayMs ?? DEFAULT_PAGE_DELAY_MS;
  const shopDelayMs = options.shopDelayMs ?? DEFAULT_SHOP_DELAY_MS;
  const maxPages = options.maxPages ?? DEFAULT_MAX_PAGES;
  const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
  const fetchImpl = options.fetchImpl;

  if (shopDelayMs > 0) await delay(shopDelayMs);

  try {
    const resolved = await resolveWorkingBase(token, bases, { fetchImpl,stopOnTimeout:options.adaptive });
    if (!resolved.ok || !resolved.base || !resolved.infoPayload) {
      const error = cleanText(resolved.error || "Shop info unavailable");
      // A working fallback always wins. A failed alias or network exception
      // alone must not turn a missing shop link into a confirmed closure.
      const state = isShopBannedError(error) ? "banned" : resolved.failures.find(f=>f.state)?.state;
      return {
        ok: false,
        sourceId: source.id,
        error,
        offers: [],
        shopInfo: null,
        resolvedBase: null,
        failoverFailures: resolved.failures,
        ...(state
          ? {
              withdrawDisplay: true,
              withdrawReason: error,
              displayState: state,
            }
          : {}),
      };
    }

    const base = resolved.base;
    const shopInfo = resolved.infoPayload.data;
    const storeName = sanitizeShopDisplayName(shopInfo.nickname || source.name || source.id, source.shopToken || source.id);
    const referer = `${base}/shop/${encodeURIComponent(token)}`;
    const sourceUrl = shopInfo.link || referer;
    const display = shopDisplayStateFromInfo(shopInfo);
    // A missing/malformed status is not affirmative evidence of a closed shop.
    if (!/^\d+$/.test(String(shopInfo.custom_status ?? "").trim())) throw new Error("Unknown shop status");

    // 打样：info 仍 code===1 且 goodsList 有货，但买家端不可下单 → 清空展示、保留店铺继续采
    if (!display.open) {
      return {
        ok: true,
        sourceId: source.id,
        error: null,
        offers: [],
        resolvedBase: base,
        withdrawDisplay: true,
        withdrawReason: display.reason,
        displayState: display.kind,
        shopInfo: {
          name: storeName,
          link: sourceUrl,
          nickname: shopInfo.nickname || null,
          host: new URL(base).host,
          customStatus: display.customStatus,
          customStatusMsg: display.customStatusMsg,
          displayState: display.kind,
        },
      };
    }

    const offers = [];
    const seen = new Set();
    let collectionComplete = true;
    const prior = new Map((options.previous || []).map(o=>[o.id,o]));
    function consume(items,pageKeys,capturedAt) {
      for (const item of items) {
        const title = cleanText(item.name);
        const listedPrice = numberOrNull(item.price ?? item.real_price);
        if (!title || listedPrice === null) { collectionComplete = false; continue; }

        const goodsKey = item.goods_key ? String(item.goods_key) : "";
        const itemUrl = item.link || (goodsKey ? `${base}/item/${goodsKey}` : sourceUrl);
        const dedupeKey = goodsKey || itemUrl;
        if ((!goodsKey && !item.link) || pageKeys.has(dedupeKey)) { collectionComplete = false; continue; }
        pageKeys.add(dedupeKey);
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);

        const rawStock = item.extend?.stock_count;
        const parsed = typeof rawStock === "number" || (typeof rawStock === "string" && rawStock.trim())
          ? numberOrNull(rawStock) : null;
        const stockCount = Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
        const disabled = Number(item.status ?? 1) !== 1;
        const status = disabled ? "out_of_stock" : statusFromStock(stockCount);
        const categoryName = cleanText(item.category?.name || "");
        const old=goodsKey && prior.get(`${source.id}-${goodsKey}`);
        const reuse=old?.comparison?.version===5 && old.sourceTitle===title && (old.listedPrice??old.price)===listedPrice &&
          old.url===itemUrl && (old.tags?.[0] || "")===categoryName;
        const { productSlug, warranty, classified } = reuse ? old :
          classifyCatalogTitle(title, { price: listedPrice, url: itemUrl, category: categoryName });

        offers.push({
          id: `${source.id}-${goodsKey || offers.length}`,
          productSlug,
          sourceId: source.id,
          sourceTitle: title,
          price: listedPrice,
          listedPrice,
          ...itemFee(item),
          status,
          lifecycle: disabled ? "delisted" : stockCount == null ? "pending" : "active",
          lifecycleReason: disabled ? "explicit_listing_status" : stockCount == null ? "unknown_stock" : null,
          lastVerifiedAt: capturedAt,
          stockCount: disabled ? 0 : stockCount,
          url: itemUrl,
          tags: [categoryName, item.goods_type === "card" ? "card" : null, "shopApi"].filter(Boolean),
          capturedAt,
          warranty,
          goodsKey: goodsKey || null,
          classified,
        });
      }

    }

    const adaptive = options.adaptive && new URL(base).host === "wzyp.cn";
    const plan = options.plan?.base===base ? options.plan : null;
    // Shop/info is still mandatory on every visit: a resting store may
    // continue serving perfectly valid-looking stock. card_count is for
    // goods_type=card, unlike goods_count (may include other inventories).
    const cardCount = adaptive && /^(?:0|[1-9]\d{0,4})$/.test(String(shopInfo.card_count))
      ? Number(shopInfo.card_count) : null;
    const info = {
      feePayer:shopInfo.params?.default_fee_payer,
      name:storeName,link:sourceUrl,nickname:shopInfo.nickname || null,host:new URL(base).host,
      customStatus:display.customStatus,customStatusMsg:display.customStatusMsg,displayState:"open",
    };
    let pageReads = 0, slices = 0;
    async function list(category_id,current,size) {
      if (pageReads && pageReads%3===0 && options.yieldPage) {
        await options.yieldPage();
        slices++;
      }
      if (pageDelayMs>0) await delay(pageDelayMs);
      pageReads++;
      const observedAt=new Date().toISOString();
      const payload=await postJson(`${base}/shopApi/Shop/goodsList`,
        {token,keywords:"",category_id,goods_type:"card",current,pageSize:size},
        {referer:sourceUrl,origin:base,fetchImpl});
      if (payload?.code!==1 && isWafError(payload?.msg || payload?.message)) throw Error("禁止访问");
      return {payload,observedAt};
    }
    function reset(){
      offers.length=0; seen.clear(); collectionComplete=true;
    }
    // 500 is verified on the linked public shelf. Do not assume every store
    // honors that size. Count unique keys, reject truncation and total drift.
    // Reuse at most two verified aggregate pages within this single visit
    // when a target moved. A full read still verifies count + unique keys.
    const attempted=new Map();
    async function scanAll(expected, target, firstPage) {
      const pageKeys=new Set(), pageIndex=new Map();
      const pages=target?.pages || null;
      let total = expected;
      for(let i=0;i<(pages?.length ?? 20);i++) {
        const page=pages ? pages[i] : i+1;
        const response=page===1 && firstPage ? firstPage :
          (!pages && attempted.get(page)?.payload?.data?.total===total ? attempted.get(page) : await list(0,page,500));
        const {payload,observedAt}=response;
        const items=payload?.data?.list;
        const count=numberOrNull(payload?.data?.total);
        if (payload?.code!==1 || !Array.isArray(items) || !items.length || items.length>500 ||
            !Number.isSafeInteger(count) || count<=0 || (total!=null && total!==count)) return null;
        total=count;
        if(pages && page>1 && attempted.size<2)attempted.set(page,response);
        const offset=offers.length;
        consume(items,pageKeys,observedAt);
        if (!collectionComplete || offers.length-offset!==items.length || offers.length>total) return null;
        for (let j=offset;j<offers.length;j++) {
          if (!offers[j].goodsKey) return null;
          pageIndex.set(offers[j].id,page);
        }
        if (!pages && offers.length===total) break;
      }
      if (pages ? ![...target.targets].every(id=>pageIndex.has(id)) : offers.length!==total) return null;
      return {
        ok:true,sourceId:source.id,offers,resolvedBase:base,shopInfo:info,displayState:"open",
        collectionComplete:!pages, refreshMode:pages?"targeted":"aggregate",pageReads,slices,
        pageIndex:pages ? undefined : pageIndex,
      };
    }
    let reusableFirst;
    if (adaptive && plan?.pages && (cardCount==null || cardCount===(plan.infoCount ?? plan.total))) {
      // Some merchants have private goods. Compare each count to its own
      // baseline: the info count may exceed the verified public shelf total.
      if (plan.pages[0]===1) reusableFirst=await list(0,1,500);
      const patch=await scanAll(plan.total,plan,reusableFirst);
      if (patch) {
        if (cardCount===patch.offers.length && plan.pages.length===1 && plan.pages[0]===1) {
          // A one-page hot shop is a complete inventory when the info and
          // goods counts agree. Don't carry over removed products forever.
          return {...patch,collectionComplete:true,refreshMode:"aggregate",countSource:"info",
            pageIndex:new Map(patch.offers.map(o=>[o.id,1]))};
        }
        return patch;
      }
      reset(); // moved goods or inconsistent pages: a fresh, complete pass
    }

    // Two independent counts + unique keys + complete pagination. Never
    // mark a missing item from a targeted read or an unconfirmed empty page.
    const direct = !plan?.skip && cardCount>0 && cardCount<=10000;
    // The merchant's count can include hidden goods. Reuse the first
    // aggregate response when checking the public category count instead
    // of falling all the way back to potentially dozens of category pages.
    const firstPage=direct ? reusableFirst ?? await list(0,1,500) : null;
    const publicCount=numberOrNull(firstPage?.payload?.data?.total);
    // Shops with a stable private/public count difference: replace the
    // redundant category lookup with a complete, independently counted read.
    if(direct && plan?.countsHint?.info===cardCount && plan.countsHint.total===publicCount &&
        publicCount>0 && publicCount<cardCount && plan.countsHint.until>Date.now()){
      const full=await scanAll(publicCount,null,firstPage);
      if(full)return {...full,countSource:"verified-count",infoCount:cardCount};
      reset();
    }
    if (direct && publicCount===cardCount) {
      const full=await scanAll(cardCount,null,firstPage);
      if (full) return {...full, countSource:"info"};
      reset();
    }

    if (pageDelayMs>0) await delay(pageDelayMs);
    const categoriesPayload = await postJson(
      `${base}/shopApi/Shop/categoryList`,
      { token, goods_type: "card", category_key: "" },
      { referer: sourceUrl, origin: base, fetchImpl },
    );
    if (categoriesPayload?.code !== 1 || !Array.isArray(categoriesPayload.data)) throw new Error("Category list incomplete");
    const categories = Array.isArray(categoriesPayload?.data) ? categoriesPayload.data : [];
    const selected = categories.filter((c) => Number(c.goods_count || 0) > 0 && Number(c.id) !== 0);
    const categoryIds = selected.length
      ? selected.map((c) => Number(c.id))
      : categories.some((c) => Number(c.id) === 0)
        ? [0]
        : [0];

    /** @type {any[]} */

    // Linked shops expose category 0 as the paginated all-products view.
    // Accept the fast path only if it accounts for every advertised good.
    const advertised = Math.max(Number(categories.find(c=>Number(c.id)===0)?.goods_count)||0,
      selected.reduce((sum,c)=>sum+Number(c.goods_count),0));
    let aggregateMismatch = direct;
    if ((!direct || publicCount!==cardCount && publicCount===advertised) &&
        adaptive && advertised>0 && advertised<=10000 && !plan?.skip) {
      const full=await scanAll(advertised,null,firstPage);
      if (full) return {...full,countSource:"categories",infoCount:cardCount};
      reset();
      aggregateMismatch=true;
    }
    const aggregate = !adaptive && selected.length > 1 && advertised <= pageSize*maxPages &&
      /(^|\.)(wzyp\.cn|ldxp\.cn)$/i.test(hostOf(base));
    for (const categoryId of aggregate ? [0,...categoryIds] : categoryIds) {
      let ended = false;
      let received = 0;
      let expected = numberOrNull(categories.find(c => Number(c.id) === categoryId)?.goods_count) ?? 0;
      const pageKeys = new Set();
      for (let page = 1; page <= maxPages; page += 1) {
        const {payload:listPayload,observedAt} = await list(categoryId,page,pageSize);
        if (listPayload?.code !== 1 || !Array.isArray(listPayload?.data?.list)) {
          collectionComplete = false;
          break;
        }
        const items = listPayload.data.list;
        expected = Math.max(expected, numberOrNull(listPayload.data.total) ?? 0);
        received += items.length;
        if (!items.length) { ended = true; break; }

        consume(items,pageKeys,observedAt);
        if (items.length < pageSize || (expected > 0 && received >= expected && Number(listPayload.data.total) === expected)) { ended = true; break; }
      }
      if (!ended || received < expected) collectionComplete = false;
      if (aggregate && categoryId === 0) {
        if (collectionComplete && seen.size === advertised && offers.every(o=>o.goodsKey)) break;
        // Some shops expose an incomplete "all" shelf. Do not mix pages from
        // the two scans or treat missing rows from this shortcut as delisted.
        seen.clear();
        offers.length = 0;
        collectionComplete = true;
      }
    }

    if (seen.size < advertised || (cardCount>0 && !seen.size)) collectionComplete = false;
    if (!seen.size && !advertised && cardCount!==0 && !categories.length) collectionComplete=false;
    return {
      ok: true,
      collectionComplete,aggregateMismatch,pageReads,slices,refreshMode:"categories",
      sourceId: source.id,
      error: null,
      offers,
      resolvedBase: base,
      withdrawDisplay: false,
      displayState: "open",
      shopInfo:info,
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    const banned = isShopBannedError(msg);
    return {
      ok: false,
      sourceId: source.id,
      error: msg,
      offers: [],
      shopInfo: null,
      resolvedBase: null,
      ...(banned
        ? {
            withdrawDisplay: true,
            withdrawReason: msg,
            displayState: "banned",
          }
        : {}),
    };
  }
}
