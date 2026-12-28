/**
 * 16688 平台采集器（已探针）。
 * POST {base}/shopApi/shop/detail  { shop_no }
 * POST {base}/shopApi/goods/list   { shop_no }
 * 详情深链：{base}/goods/{goods_no}
 */
import { classifyCatalogTitle } from "./classify.mjs";
import { withdrawalState } from "./coverage.mjs";
import { networkError, transport16688 } from "./network-16688.mjs";
import { sanitizeShopDisplayName } from "./sanitize-shop-name.mjs";
import { BROWSER_UA, cleanText, compact, delay, numberOrNull } from "./util.mjs";

const DEFAULT_BASE = "https://www.16688.com.cn";
const DEFAULT_SHOP_DELAY_MS = Number(process.env.COLLECTOR_SHOP_DELAY_MS || 0);

/**
 * 16688 库存语义（已探针）：
 * - stock_available_quantity ≥ 0：真实件数
 * - stock_available_quantity === -1：平台「有货未计件」（代充/现做常见），不是缺货
 * - stock_available_status：high / low / in / out …
 */
function statusFrom16688(item) {
  const raw = String(item?.stock_available_status || "").toLowerCase().trim();
  const qtyRaw = numberOrNull(item?.stock_available_quantity);
  // -1 = 未披露数量，不当成 0 库存
  const qty = qtyRaw !== null && qtyRaw < 0 ? null : qtyRaw;

  if (qty === 0 || raw === "out" || raw === "sold_out" || raw === "empty") {
    return { status: "out_of_stock", stockCount: 0 };
  }
  if (raw === "low" || raw === "soon" || raw === "limited") {
    return { status: "low_stock", stockCount: qty };
  }
  if (raw === "high" || raw === "in" || raw === "available" || raw === "ok") {
    if (qty !== null && qty <= 0) return { status: "out_of_stock", stockCount: 0 };
    if (qty !== null && qty <= 5) return { status: "low_stock", stockCount: qty };
    return { status: "in_stock", stockCount: qty };
  }
  if (qty !== null) {
    if (qty <= 0) return { status: "out_of_stock", stockCount: 0 };
    if (qty <= 5) return { status: "low_stock", stockCount: qty };
    return { status: "in_stock", stockCount: qty };
  }
  // -1 是明确的未计件标识；缺字段不等于还有库存。
  return { status: "in_stock", stockCount: null, unknown: qtyRaw !== -1 };
}

/**
 * @param {string} url
 * @param {object} body
 * @param {{ fetchImpl?: typeof fetch, timeoutMs?: number, referer?: string }} [opts]
 */
export async function postJson(url, body, opts = {}) {
  const fetchImpl = opts.fetchImpl || transport16688();
  if (!fetchImpl) throw new Error("fetch is unavailable");
  const timeoutMs = opts.timeoutMs ?? Number(process.env.COLLECTOR_TIMEOUT_MS || 20000);
  const ctrl = new AbortController();
  const timer = fetchImpl.managesTimeout && opts.timeoutMs == null ? null : setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      signal: ctrl.signal,
      headers: {
        accept: "application/json, text/plain, */*",
        "content-type": "application/json",
        "user-agent": BROWSER_UA,
        origin: new URL(url).origin,
        referer: opts.referer || new URL(url).origin + "/",
      },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`16688 non-json HTTP ${res.status}`);
    }
    if (!res.ok) throw new Error(`16688 HTTP ${res.status}`);
    return json;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * @param {{ id: string, baseUrl?: string, shopNo?: string, shopToken?: string, name?: string }} source
 * @param {{ fetchImpl?: typeof fetch, shopDelayMs?: number, probeOnly?: boolean, timeoutMs?: number }} [options]
 */
export async function collectShop16688(source, options = {}) {
  const base = String(source.baseUrl || DEFAULT_BASE).replace(/\/$/, "")
    .replace(/^https?:\/\/(?:www\.)?16688\.com\.cn$/i,DEFAULT_BASE);
  const publicUrl = String(source.shopUrl || source.sourceUrl || "");
  const fromPath = publicUrl.match(/^https:\/\/(?:www\.)?16688\.com\.cn\/shop\/([a-z0-9_-]+)(?:[/?#]|$)/i);
  const shopNo = String(source.shopNo || fromPath?.[1] || source.shopToken || "").trim();
  if (!/^[a-z0-9_-]{1,64}$/i.test(shopNo)) {
    return { ok: false, sourceId: source.id, error: "missing shopNo", offers: [] };
  }

  const capturedAt = new Date().toISOString();
  const referer = `${base}/shop/${encodeURIComponent(shopNo)}`;

  try {
    if (options.shopDelayMs || DEFAULT_SHOP_DELAY_MS) {
      await delay(options.shopDelayMs ?? DEFAULT_SHOP_DELAY_MS);
    }

    const shopPayload = await postJson(
      `${base}/shopApi/shop/detail`,
      { shop_no: shopNo },
      { fetchImpl: options.fetchImpl, referer, timeoutMs: options.timeoutMs },
    );
    if (Number(shopPayload?.code) !== 1) {
      const error = cleanText(shopPayload?.msg || "shop detail failed");
      const banned = /封禁/.test(error);
      const state = banned ? "banned" : withdrawalState(error);
      return {
        ok: false,
        sourceId: source.id,
        error,
        offers: [],
        ...(state
          ? {
              withdrawDisplay: true,
              withdrawReason: error,
              displayState: state,
            }
          : {}),
      };
    }

    const shopName = sanitizeShopDisplayName(
      cleanText(shopPayload?.data?.name || source.name || shopNo),
    );

    // A public vanity URL (SS11) can point at a numeric shop (S226314).
    const canonical = String(shopPayload.data?.shop_no || shopNo).trim();
    if (!/^[a-z0-9_-]{1,64}$/i.test(canonical) || !shopPayload.data?.name) throw Error("Incomplete shop detail");
    if (options.probeOnly) return { ok:true, sourceId:source.id, offers:[],
      meta:{ shopName, shopNo:canonical, baseUrl:base } };
    const goodsPayload = await postJson(
      `${base}/shopApi/goods/list`,
      { shop_no: canonical },
      { fetchImpl: options.fetchImpl, referer, timeoutMs: options.timeoutMs },
    );
    if (Number(goodsPayload?.code) !== 1) {
      const message = cleanText(goodsPayload?.msg || "goods list failed");
      const state = withdrawalState(message);
      return {
        ok: false,
        sourceId: source.id,
        error: message,
        ...(state ? {withdrawDisplay:true,withdrawReason:message,displayState:state} : {}),
        offers: [],
        meta: { shopName },
      };
    }

    if (!Array.isArray(goodsPayload?.data?.list)) throw new Error("Incomplete goods list");
    const list = goodsPayload.data.list;
    /** @type {any[]} */
    const offers = [];

    for (const item of list) {
      const title = cleanText(item?.name);
      const price = numberOrNull(item?.price);
      const goodsNo = cleanText(item?.goods_no);
      if (!title || price === null || price <= 0 || !goodsNo) continue;

      const { status, stockCount, unknown } = statusFrom16688(item);
      const { productSlug, warranty, comparison } = classifyCatalogTitle(title, { price, url: `${base}/goods/${goodsNo}` });
      // 已探针：1=自动发货；2/3=人工发货（代充/现做常见，qty 多为 -1）
      const dm = Number(item?.delivery_method);
      const delivery = dm === 1 ? "自动发货" : dm === 2 || dm === 3 ? "人工发货" : null;
      // 无计件库存的人工发货：卡片直接展示「人工发货」，不写「有货」
      const stockLabel =
        stockCount === null && delivery === "人工发货" ? "人工发货" : null;

      offers.push({
        id: `${source.id}-${goodsNo}`,
        productSlug,comparison,
        sourceId: source.id,
        sourceTitle: title,
        price,
        listedPrice: price,
        status,
        ...(unknown ? { lifecycle: "pending", lifecycleReason: "unknown_stock" } : {}),
        stockCount,
        ...(stockLabel ? { stockLabel } : {}),
        url: `${base}/goods/${encodeURIComponent(goodsNo)}`,
        tags: compact([
          cleanText(item?.goods_category_no),
          delivery,
          warranty ? "质保" : null,
          "16688",
        ]),
        capturedAt,
        collectorKind: "shop16688",
        warranty: Boolean(warranty),
        meta: {
          shopNo,
          goodsNo,
          shopName,
          deliveryMethod: Number.isFinite(dm) ? dm : null,
        },
      });
    }

    return {
      ok: true,
      collectionComplete: offers.length === list.length && (numberOrNull(goodsPayload.data.total) ?? list.length) === list.length,
      sourceId: source.id,
      offers,
      meta: {
        shopName,
        feePayer:shopPayload.data.params?.fee_payer,
        shopNo:canonical,
        baseUrl: base,
        offerCount: offers.length,
      },
    };
  } catch (err) {
    return {
      ok: false,
      sourceId: source.id,
      error: networkError(err),
      offers: [],
    };
  }
}
