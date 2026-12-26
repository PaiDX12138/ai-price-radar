/** Only complete successful lists can establish absence; never delete historical evidence. */
export function reconcileOffers(previous, incoming, { complete = false, at = new Date().toISOString() } = {}) {
  const key = (offer) => offer.id || offer.url;
  const next = new Map(incoming.map((offer) => [key(offer), { ...offer, lifecycle: offer.lifecycle || "active" }]));
  for (const old of previous) {
    const current = next.get(key(old));
    if (current) {
      // Late batches cannot revert a more recent observation.
      if (Date.parse(current.capturedAt) < Date.parse(old.capturedAt)) next.set(key(old), old);
      continue;
    }
    if (!complete || old.lifecycle === "delisted") {
      next.set(key(old), old.lifecycle === "delisted" || old.lifecycle === "pending" ? old :
        { ...old, lifecycle:"pending", lifecycleReason:"partial_list_unconfirmed" });
      continue;
    }
    const since = old.missingSince || at;
    const misses = (old.completeMisses || 0) + 1;
    const confirmed = misses >= 2 && Date.parse(at) - Date.parse(since) >= 30 * 60_000;
    next.set(key(old), {
      ...old,
      lifecycle: confirmed ? "delisted" : "pending",
      lifecycleReason: confirmed ? "repeated_complete_absence" : "missing_from_complete_list",
      missingSince: since, completeMisses: misses,
      ...(confirmed ? { delistedAt: at } : {}),
    });
  }
  return [...next.values()];
}

/** Bounded public-detail checks for missing ShopApi goods; network failures are not delisting. */
export async function verifyMissingShopApiOffers(previous, result, { fetchImpl = fetch, limit = 3, remainingMs = () => Infinity } = {}) {
  if (!result.ok || result.collectionComplete !== true || !result.resolvedBase || result.withdrawDisplay) return;
  const seen = new Set(result.offers.map((offer) => offer.id));
  const base = new URL(result.resolvedBase);
  const candidates = previous.filter((offer) => !seen.has(offer.id) && offer.lifecycle !== "delisted")
    .sort((a, b) => String(a.lastVerifiedAt || "").localeCompare(String(b.lastVerifiedAt || ""))).slice(0, limit);
  for (const old of candidates) {
    // A supplementary check must never consume the entire list's time budget.
    if (remainingMs() < 12000) break;
    let url;
    try { url = new URL(old.url); } catch { continue; }
    const goodsKey = url.pathname.match(/^\/item\/([a-zA-Z0-9_-]+)$/)?.[1];
    if (url.origin !== base.origin || !goodsKey) continue;
    const at = new Date().toISOString();
    let lifecycle = "pending", reason = "detail_unconfirmed";
    try {
      const response = await fetchImpl(new URL("/shopApi/Shop/goodsInfo", base), {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
        headers: { "Content-Type": "application/json", Origin: base.origin, Referer: old.url },
        body: JSON.stringify({ goods_key: goodsKey }),
      });
      if (response.ok) {
        const body = await response.json();
        if (body.code === 0 && /商品(?:未上架|已下架|不存在|已删除)/.test(String(body.msg || ""))) {
          lifecycle = "delisted"; reason = "explicit_item_removed";
        } else if (body.code === 1 && body.data?.goods_key === goodsKey) {
          reason = "detail_present_list_missing";
        }
      } else reason = "detail_http_error";
    } catch { reason = "detail_request_failed"; }
    // Never renew the quote or convert a failed request into a confirmed
    // absence. A valid detail contradicting the list resets the absence streak.
    const row = { ...old, lastSeenAt: old.lastSeenAt || old.capturedAt, lifecycle,
      lifecycleReason: reason, lastVerifiedAt: at, ...(lifecycle === "delisted" ? { delistedAt: at } : {}) };
    if (reason==="detail_present_list_missing") {
      delete row.missingSince;
      delete row.completeMisses;
    }
    result.offers.push(row);
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}
