import {itemFee} from "./native-fees.mjs";
/**
 * 独角数卡采集器。
 * GET {base}/api/v1/public/products
 */
import { classifyCatalogTitle } from "./classify.mjs";
import {
  cleanText,
  compact,
  fetchJson,
  localized,
  numberOrNull,
  statusFromStock,
} from "./util.mjs";

/**
 * @param {{ id: string, baseUrl: string, name?: string }} source
 * @param {{ fetchImpl?: typeof fetch }} [options]
 */
export async function collectDujiao(source, options = {}) {
  const base = String(source.baseUrl || "").replace(/\/$/, "");
  if (!base) {
    return { ok: false, sourceId: source.id, error: "missing baseUrl", offers: [] };
  }
  const capturedAt = new Date().toISOString();

  try {
    const payload = await fetchJson(`${base}/api/v1/public/products`, {
      fetchImpl: options.fetchImpl,
    });
    if (!Array.isArray(payload?.data)) throw new Error("Incomplete product list");
    const products = payload.data;
    /** @type {any[]} */
    const offers = [];

    for (const product of products) {
      const productTitle = localized(product.title) || cleanText(product.slug);
      const skus = Array.isArray(product.skus) && product.skus.length ? product.skus : [null];

      skus.forEach((sku, index) => {
        // 已对照公开 products 响应：不少站把真正套餐名放在 spec_values 中。
        const skuTitle = [sku?.title, sku?.name, sku?.label, sku?.spec, sku?.spec_values]
          .map(localized).find(Boolean) || "";
        const title = cleanText(
          skuTitle && skuTitle !== productTitle
            ? `${productTitle} / ${skuTitle}`
            : skus.length > 1 && sku
              ? `${productTitle} / 规格${index + 1}`
              : productTitle,
        );
        const price = numberOrNull(sku?.price_amount ?? product.price_amount);
        if (!title || price === null) return;

        const inventory = sku ?? product;
        const manual = (sku?.fulfillment_type ?? product.fulfillment_type) === "manual";
        const count = numberOrNull(manual ? inventory.manual_stock_available ?? inventory.auto_stock_available
          : inventory.auto_stock_available ?? inventory.manual_stock_available);
        // A product-wide quantity is not the remaining quantity of each SKU.
        const stockCount = Number.isSafeInteger(count) && count >= 0 ? count : null;
        const isSoldOut = /^(true|1)$/i.test(String(sku?.is_sold_out ?? product.is_sold_out));
        const stockStatus = String(inventory.stock_status || "").toLowerCase();
        const status =
          isSoldOut || /暂停下单|暂停购买|暂不出售|暂停销售|停止出售|暂勿下单/.test(title) || stockStatus === "out_of_stock" || stockCount === 0 ? "out_of_stock"
            : stockStatus === "low_stock" ? "low_stock" : statusFromStock(stockCount);
        const categoryName = localized(product.category?.name);
        const { productSlug, warranty, classified } = classifyCatalogTitle(title, { price, url: `${base}/products/${encodeURIComponent(String(product.slug || product.id))}`, category: categoryName });

        offers.push({
          id: `${source.id}-${product.id ?? product.slug}-${index}`,
          productSlug,
          sourceId: source.id,
          sourceTitle: title,
          price,
          listedPrice: price,
          ...itemFee(product),...itemFee(sku),
          status,
          stockCount: status === "out_of_stock" ? 0 : stockCount,
          ...(stockCount == null && !["in_stock", "low_stock", "out_of_stock"].includes(stockStatus) && !isSoldOut
            ? { lifecycle: "pending", lifecycleReason: "unknown_stock" } : {}),
          url: `${base}/products/${encodeURIComponent(String(product.slug || product.id))}`,
          tags: compact([
            categoryName,
            product.fulfillment_type === "auto" ? "自动发货" : null,
            product.fulfillment_type === "manual" ? "人工处理" : null,
            "dujiao",
          ]),
          capturedAt,
          warranty,
          classified,
        });
      });
    }

    return { ok: true, sourceId: source.id, error: null, offers };
  } catch (error) {
    return {
      ok: false,
      sourceId: source.id,
      error: error instanceof Error ? error.message : String(error),
      offers: [],
    };
  }
}
