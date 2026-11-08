/** Pure shared URL helpers; safe to use in collectors, offline repair and readers. */
export function normalizeKamiOfferUrl(offer, collectorKind = offer?.collectorKind) {
  const original = offer?.url;
  if (collectorKind !== "kami" || typeof original !== "string") return original;
  try {
    const url = new URL(original);
    const id = url.searchParams.get("cid");
    // Only repair the legacy homepage query we generated. Preserve real custom
    // /buy, /products, /item and other platforms' query-based detail routes.
    if (!/^https?:$/.test(url.protocol) || url.pathname !== "/" || !/^[1-9]\d*$/.test(id || "")) return original;
    url.pathname = `/item/${id}`;
    url.searchParams.delete("cid");
    return url.href;
  } catch { return original; }
}

/** Kami's own commodity cards link to /item/{id}; never generate a homepage URL. */
export function kamiCommodityUrl(base, item) {
  for (const raw of [item.url, item.link, item.purchase_url, item.purchaseUrl]) {
    if (typeof raw !== "string" || !raw.trim()) continue;
    try {
      const url = new URL(raw, base);
      if (/^https?:$/.test(url.protocol) && url.pathname !== "/") return url.href;
      if (/^https?:$/.test(url.protocol) && /^[1-9]\d*$/.test(url.searchParams.get("cid") || "")) {
        return normalizeKamiOfferUrl({ url: url.href, collectorKind: "kami" });
      }
    } catch { /* Invalid/unusable links fall back to the official commodity route. */ }
  }
  const id = String(item.id ?? "");
  if (!/^[1-9]\d*$/.test(id)) return null;
  try {
    const url = new URL(base);
    if (!/^https?:$/.test(url.protocol)) return null;
    return new URL(`/item/${id}`, url).href;
  } catch { return null; }
}
