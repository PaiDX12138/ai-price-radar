import "server-only";
import { createHash } from "node:crypto";
import { catalogIndex, listProducts, getCatalogMeta } from "@/lib/catalog/queries";
import { loadOfficialSnapshot } from "@/lib/official/snapshot";
import { loadTransitSnapshot } from "@/lib/transit/snapshot";
import { loadEmailPlatformsSnapshot } from "@/lib/email-platforms/snapshot";
import { loadSmsPlatformsSnapshot } from "@/lib/sms-platforms/snapshot";
import { catalogData, catalogPage, offerRows } from "./catalog";
import { officialData, platformData } from "./official";
import { transitData } from "./transit";
import { ApiError, rows, type Params } from "./schema";
import type { Endpoint } from "./contract";
import type { Offer } from "@/lib/catalog/types";

const readers = {
  catalog: () => {
    const meta = getCatalogMeta();
    return meta.isDemo || meta.mode === "fixture" ? null : { ...meta, identity: catalogIndex().byId };
  },
  official: loadOfficialSnapshot,
  transit: loadTransitSnapshot,
  email: loadEmailPlatformsSnapshot,
  sms: loadSmsPlatformsSnapshot,
};
type Module = keyof typeof readers;
const modules = Object.keys(readers) as Module[];
const hours = { catalog: 2, official: 48, transit: 24, email: 48, sms: 48 };
const generations = new WeakMap<object, number>();
let sequence = 0;
function info(module: Module) {
  const snap = readers[module](),
    generatedAt = snap?.generatedAt ?? null;
  const identity = snap && "identity" in snap ? snap.identity : snap;
  if (identity && !generations.has(identity)) generations.set(identity, ++sequence);
  const stale =
    !generatedAt ||
    !(Date.parse(generatedAt) >= Date.now() - hours[module] * 3600000) ||
    Boolean(snap && "degraded" in snap && snap.degraded);
  return { module, generatedAt, stale, available: !!snap, revision: identity ? generations.get(identity) : 0 };
}
function overview() {
  const catalog = readers.catalog();
  return {
    shopCount: catalog ? catalogIndex().sources.size : null,
    productCount: catalog ? listProducts().length : null,
    offerCount: catalog ? catalogIndex().byId.size : null,
    planCount: readers.official()?.summaries.length ?? null,
    stationCount: readers.transit()?.stations.length ?? null,
  };
}
type Cached = { body: string; tag: string; expires: number };
const cache = new Map<string, Cached>();
let cacheBytes = 0;
function remember(key: string, entry: Cached) {
  // Cap memory even for high-cardinality search terms, not just the entry count.
  const size = entry.body.length * 2;
  if (size > 512000) return;
  while (cache.size && (cache.size >= 256 || cacheBytes + size > 8388608)) {
    const [k, v] = cache.entries().next().value!;
    cache.delete(k);
    cacheBytes -= v.body.length * 2;
  }
  cache.set(key, entry);
  cacheBytes += size;
}
export function execute(e: Endpoint, p: Params) {
  const { key, section } = e;
  const main: Module =
    section === 2
      ? "official"
      : section === 3
        ? "transit"
        : key === "email"
          ? "email"
          : key === "sms"
            ? "sms"
            : "catalog";
  const aggregate = key === "overview" || key === "status";
  const deps = aggregate
    ? modules.filter((m) => !p.module || p.module === m).map(info)
    : [info(main), ...(section === 4 || key === "product" ? [info("official")] : [])];
  if (!aggregate && !deps[0].available) throw new ApiError(503);
  const cacheKey = JSON.stringify([
    key,
    deps.map((d) => [d.revision, d.stale]),
    Object.entries(p).sort(([a], [b]) => a.localeCompare(b)),
  ]);
  const now = Date.now(),
    hit = cache.get(cacheKey);
  if (hit && hit.expires > now) return hit;
  if (hit) {
    cache.delete(cacheKey);
    cacheBytes -= hit.body.length * 2;
  }
  const window=section===1?catalogPage(key,p):null;
  const raw = window?.items ?? (
    key === "status"
      ? deps
      : key === "overview"
        ? overview()
        : section === 2
          ? officialData(key, p)
          : section === 3
            ? transitData(key, p)
            : section === 4
              ? platformData(key, p)
              : catalogData(key, p));
  const schema = rows.get(key)!;
  let data: unknown, pagination;
  if (Array.isArray(raw)) {
    const page = Number(p.page ?? 1),
      limit = Number(p.limit ?? 20),
      total = window?.total ?? raw.length,
      totalPages = Math.ceil(total / limit);
    const part = window?.items ?? raw.slice((page - 1) * limit, page * limit);
    const items = ["shopOffers", "productOffers", "search"].includes(key) ? offerRows(part as Offer[]) : part;
    data = items.map((item) => schema.parse(item));
    pagination = { page, limit, total, totalPages, hasNext: page < totalPages };
  } else data = schema.parse(raw);
  const meta = {
    generatedAt: aggregate
      ? (deps
          .map((v) => v.generatedAt)
          .filter(Boolean)
          .sort()
          .at(-1) ?? null)
      : deps[0].generatedAt,
    stale: deps.some((v) => v.stale),
    version: "v1",
  };
  const body = JSON.stringify({ code: 200, message: "success", data, pagination, meta });
  const ttl = p.q ? 30 : section === 2 ? 1800 : section === 3 ? 300 : 60;
  const result = {
    body,
    tag: '"' + createHash("sha256").update(body).digest("base64url") + '"',
    expires: now + ttl * 1000,
  };
  remember(cacheKey, result);
  return result;
}
