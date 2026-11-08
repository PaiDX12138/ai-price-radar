import evidence from "./classification-evidence-data.cjs";
import { normalizeKamiOfferUrl } from "./kami-links.mjs";

function canonicalUrl(value) {
  try {
    const url = new URL(value);
    if (!/^https?:$/.test(url.protocol)) return null;
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:aff|ref|utm_.+)$/i.test(key)) url.searchParams.delete(key);
    }
    return url.href;
  } catch { return null; }
}

const rules = new Map(evidence.entries.flatMap((entry) => [...new Set([
  entry.url, normalizeKamiOfferUrl({ url: entry.url, collectorKind: "kami" }),
])].map((url) => [
  `${canonicalUrl(url)}\n${entry.sourceTitle.trim()}`, entry.productSlug,
])));

/** Detail-backed, URL-scoped exceptions. Never infer from a shop name or price. */
export function auditedClassification(title, url) {
  const key = canonicalUrl(url);
  return key ? rules.get(`${key}\n${String(title || "").trim()}`) || null : null;
}
