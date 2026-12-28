import { reconcileOffers } from "./offer-lifecycle.mjs";
import { normalizeKamiOfferUrl } from "./kami-links.mjs";
/**
 * Persist catalog snapshot + crawl runs under data/ (gitignored).
 * Worker: data/catalog/public.json for display, latest.json for reconciliation.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { classifyTitle, LEGACY_PRODUCT_SLUG_MAP, seedProducts } from "./classify.mjs";
const CATALOG_SLUGS = new Set(seedProducts().map(product => product.slug));

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const RECLASSIFY_SCRIPT = join(root, "scripts", "reclassify-offers-once.mjs");
export const DATA_DIR = join(root, "data");
export const CATALOG_PATH = join(DATA_DIR, "catalog", "latest.json");
export const PUBLIC_SNAPSHOT_PATH = join(DATA_DIR, "catalog", "public.json");
export const CRAWL_RUNS_PATH = join(DATA_DIR, "crawl_runs.jsonl");
export const RAW_DIR = join(DATA_DIR, "raw");

/**
 * 写目录前按当前 classify 规则重标 productSlug。
 * 避免 worker/collect 合并旧 raw 时沿用过期档位（如 Kiro 仍挂 Claude/GPT）。
 * @param {any} offer
 * @param {{ classifyTitle: Function, LEGACY_PRODUCT_SLUG_MAP: Record<string, string> }} [classify]
 */
export function reclassifyOffer(offer, classify) {
  if (!offer || typeof offer !== "object") return offer;
  const title = offer.sourceTitle || "";
  const classifyFn = classify?.classifyTitle || classifyTitle;
  const legacyMap = classify?.LEGACY_PRODUCT_SLUG_MAP || LEGACY_PRODUCT_SLUG_MAP;
  const url = normalizeKamiOfferUrl(offer);
  const { productSlug, warranty, comparison } = classifyFn(title, { price: offer.price, url, category: offer.tags });
  const candidate = productSlug ? legacyMap[productSlug] || productSlug : null;
  const resolved = CATALOG_SLUGS.has(candidate) ? candidate : null;
  // Preserve the source counters for audit. A suspended SKU can still
  // return positive inventory; don't infer that it has been delisted.
  const paused=/(?:暂停下单|暂停购买|暂不出售|暂停销售|停止出售|暂勿下单)/.test(title) &&
    !/解除暂停|恢复下单|已恢复销售/.test(title);
  return {
    ...offer,
    ...(paused?{pausedInventory:offer.pausedInventory??{status:offer.status,stockCount:offer.stockCount,stockLabel:offer.stockLabel},
      status:"out_of_stock",stockCount:0,stockLabel:"暂停下单"}:{}),
    ...(url !== offer.url ? { url } : {}),
    productSlug: resolved || "other-product",
    warranty: warranty ?? offer.warranty,
    comparison,
    classified: Boolean(resolved),
  };
}

/** @param {any[]} offers */
export function reclassifyOffers(offers, classify) {
  if (!Array.isArray(offers)) return [];
  return offers.map((o) => reclassifyOffer(o, classify));
}

/**
 * 子进程加载磁盘上最新 classify.mjs（彻底避开长驻进程 ESM 缓存）。
 * Node 的 `import(url?t=)` 热更新不可靠，旧 worker 会继续用内存里的旧 seed。
 * @param {any[]} offers
 * @returns {{ products: any[], offers: any[] }}
 */
export function reclassifyOffersInFreshProcess(offers) {
  ensureParent(join(DATA_DIR, "catalog", ".keep"));
  const stamp = `${process.pid}-${Date.now()}`;
  const inPath = join(DATA_DIR, `reclassify-in-${stamp}.json`);
  const outPath = join(DATA_DIR, `reclassify-out-${stamp}.json`);
  try {
    writeFileSync(inPath, `${JSON.stringify(Array.isArray(offers) ? offers : [])}\n`, "utf8");
    const stdout = execFileSync(process.execPath, [RECLASSIFY_SCRIPT, inPath, outPath], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      env: process.env,
    });
    const summary = String(stdout || "").trim();
    if (summary) {
      try {
        const meta = JSON.parse(summary.split("\n").filter(Boolean).pop());
        console.log(
          `[persist] fresh-classify seeds=${meta.productSeeds} offers=${meta.offersIn}->${meta.offersOut}`,
        );
      } catch {
        /* ignore non-json banner */
      }
    }
    const parsed = JSON.parse(readFileSync(outPath, "utf8"));
    if (!parsed || !Array.isArray(parsed.products) || !Array.isArray(parsed.offers)) {
      throw new Error("reclassify-offers-once returned invalid payload");
    }
    return { products: parsed.products, offers: parsed.offers };
  } finally {
    for (const p of [inPath, outPath]) {
      try {
        if (existsSync(p)) unlinkSync(p);
      } catch {
        /* ignore */
      }
    }
  }
}

function ensureParent(filePath) {
  mkdirSync(dirname(filePath), { recursive: true });
}

/**
 * Invalidate incremental classification when any classification input changes.
 */
export function classificationVersion() {
  const hash = createHash("sha256");
  for (const file of ["collectors/classify.mjs", "collectors/catalog-policy.mjs", "collectors/listing-identity.mjs", "collectors/catalog-membership.mjs", "collectors/classification-evidence.mjs",
    "collectors/classification-evidence-data.cjs", "config/catalog-classification-evidence.json","collectors/delivery-intent.mjs",
    "collectors/kami-links.mjs", "collectors/persist.mjs", "scripts/reclassify-offers-once.mjs"]) {
    hash.update(readFileSync(join(root, file)));
  }
  return hash.digest("hex");
}

export function classificationStats(offers) {
  const classified = offers.filter(o => o.productSlug !== "other-product").length;
  return { offersClassified: classified, offersOther: offers.length - classified,
    offersComparable: offers.filter(o => o.comparison?.status === "eligible").length };
}

const loadedRules = classificationVersion();
const yieldIO = () => new Promise(resolve=>setImmediate(resolve));
export async function writeCatalogSnapshot(snapshot, { previous, changedIds, onPublished, reusable } = {}) {
  if (!snapshot || typeof snapshot.generatedAt !== "string" || !snapshot.generatedAt) {
    throw new Error("writeCatalogSnapshot requires snapshot.generatedAt");
  }
  const rows = Array.isArray(snapshot.offers) ? snapshot.offers : [];
  const worker = snapshot.mode === "worker" && changedIds instanceof Set;
  const version = classificationVersion();
  const incremental = worker && previous?.classificationVersion === version;
  let products,offers;
  if (incremental && loadedRules===version && reusable) {
    // Same disk rules and same resident classifier. A single new SKU in
    // a 5000-row shelf must not start another Node process for the shelf.
    products=previous.products;
    offers=rows;
    let n=0;
    for(let i=0;i<rows.length;i++){
      const o=rows[i];
      if(!changedIds.has(o.sourceId)||reusable.has(o))continue;
      const fresh=reclassifyOffer(o);
      delete fresh.goodsKey;
      delete fresh.classified;
      offers[i]=fresh;
      if(++n%64===0)await yieldIO();
    }
    snapshot.stats={...snapshot.stats,classifiedThisWave:n,reusedThisWave:reusable.size};
  }else{
    const changed = incremental ? rows.filter(o => changedIds.has(o.sourceId)) : rows;
    const fresh = incremental && !changed.length
      ? { products: previous.products, offers: [] }
      : reclassifyOffersInFreshProcess(changed);
    products=fresh.products;
    offers=incremental ? rows.filter(o => !changedIds.has(o.sourceId)).concat(fresh.offers) : fresh.offers;
  }

  const sourcesSuccess = snapshot?.stats?.sourcesSuccess;
  const offersLen = offers.length;
  const empty = sourcesSuccess === 0 || offersLen === 0;
  const existing = existsSync(PUBLIC_SNAPSHOT_PATH) || existsSync(CATALOG_PATH);
  // Failure-only batches still publish health metadata with unchanged last-good rows.
  if (empty && existing && !(worker && previous && (offersLen || (!rows.length && changedIds.size)))) {
    console.warn(
      `[persist] skip catalog overwrite: sourcesSuccess=${sourcesSuccess} offers=${offersLen} (keeping existing public/latest)`,
    );
    return existsSync(PUBLIC_SNAPSHOT_PATH) ? PUBLIC_SNAPSHOT_PATH : CATALOG_PATH;
  }

  const normalized = {
    ...snapshot,
    classificationVersion: version,
    products,
    offers,
    stats: {
      ...(snapshot.stats && typeof snapshot.stats === "object" ? snapshot.stats : {}),
      ...classificationStats(offers),
      productSeeds: products.length,
    },
  };

  let publicView = normalized;
  if (worker) {
    const cutoff = Date.parse(snapshot.generatedAt) - 86400000;
    const visible = offers.filter(o => o.lifecycle !== "delisted" && Date.parse(o.lastSeenAt || o.capturedAt) >= cutoff);
    publicView = {
      ...normalized, publicView: true, offers: visible,
      stats: { ...normalized.stats, ...classificationStats(visible), offersArchived: offers.length - visible.length },
    };
  }
  // Readers must see a complete previous or next snapshot, never a partial JSON file.
  for (const path of [CATALOG_PATH, PUBLIC_SNAPSHOT_PATH]) {
    ensureParent(path);
    const tmp = `${path}.${process.pid}.tmp`;
    try {
      // Serialize one view at a time; the full history can exceed 90k rows.
      const data = path === PUBLIC_SNAPSHOT_PATH ? publicView : normalized;
      // Avoid a full JSON string + UTF-8 copy for each view on small workers.
      const { offers: rows, ...meta } = data;
      const fd = openSync(tmp, "w", 0o600);
      try {
        writeFileSync(fd, JSON.stringify(meta).slice(0,-1) + ',"offers":[');
        for (let i=0; i<rows.length; i+=256) {
          writeFileSync(fd, (i ? "," : "") + JSON.stringify(rows.slice(i,i+256)).slice(1,-1));
          if (worker && reusable && i%2048===0) await yieldIO();
        }
        writeFileSync(fd, "]}\n");
      } finally { closeSync(fd); }
      renameSync(tmp, path);
    } finally {
      if (existsSync(tmp)) unlinkSync(tmp);
    }
  }
  onPublished?.(normalized, publicView);
  return PUBLIC_SNAPSHOT_PATH;
}

/**
 * @param {object} run
 */
export function appendCrawlRun(run) {
  ensureParent(CRAWL_RUNS_PATH);
  appendFileSync(CRAWL_RUNS_PATH, `${JSON.stringify(run)}\n`, "utf8");
  return CRAWL_RUNS_PATH;
}

/**
 * @param {string} sourceId
 * @param {object} payload
 */
/**
 * Fill per-offer fields the catalog relies on (mutates in place):
 * collectorKind (from source) and lastSeenAt (last time this offer was seen in a successful fetch).
 * @param {any[]} offers
 * @param {{ collectorKind?: string|null, seenAt?: string|null }} ctx
 */
export function stampOffers(offers, ctx = {}) {
  if (!Array.isArray(offers)) return offers;
  for (const offer of offers) {
    if (!offer || typeof offer !== "object") continue;
    if (!offer.collectorKind && ctx.collectorKind) offer.collectorKind = String(ctx.collectorKind);
    if (!offer.lastSeenAt) offer.lastSeenAt = offer.capturedAt || ctx.seenAt || null;
  }
  return offers;
}

/**
 * @param {string} sourceId
 * @param {object} payload
 * @param {{ force?: boolean }} [opts] force=true：允许空/失败覆盖（打样/封禁撤展）
 */
export function writeRawSource(sourceId, payload, opts = {}) {
  stampOffers(payload?.offers, {
    collectorKind: payload?.source?.collectorKind || payload?.source?.kind || null,
    seenAt: payload?.result?.ok === true ? payload?.capturedAt || null : null,
  });
  mkdirSync(RAW_DIR, { recursive: true });
  const safe = String(sourceId || "unknown").replace(/[^\w.-]+/g, "_");
  const path = join(RAW_DIR, `${safe}.json`);
  const newOffers = Array.isArray(payload?.offers) ? payload.offers.length : 0;
  const newOk = payload?.result?.ok === true;
  const empty = !newOk || newOffers === 0;
  const force =
    opts.force === true ||
    payload?.result?.withdrawDisplay === true ||
    payload?.result?.forceWrite === true;
  if (empty && !force && existsSync(path)) {
    try {
      const prev = JSON.parse(readFileSync(path, "utf8"));
      const prevOffers = Array.isArray(prev?.offers) ? prev.offers.length : 0;
      if (prevOffers > 0) {
        console.warn(
          `[persist] skip raw overwrite: ${safe} newOffers=${newOffers} ok=${newOk} (keeping ${prevOffers} existing offers)`,
        );
        return path;
      }
    } catch {
      /* corrupt existing — allow overwrite */
    }
  }
  const tmp = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify(payload)}\n`, "utf8");
    renameSync(tmp, path);
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp);
  }
  return path;
}

export function loadCatalogSnapshot() {
  // latest keeps historical observations and removal markers; public is the display subset.
  for (const path of [CATALOG_PATH, PUBLIC_SNAPSHOT_PATH]) {
    if (!existsSync(path)) continue;
    try {
      const data = JSON.parse(readFileSync(path, "utf8"));
      if (Array.isArray(data.offers) && Array.isArray(data.sources)) return data;
    } catch { /* try the other atomic snapshot */ }
  }
  return null;
}

/**
 * Load last-good per sourceId from data/raw/*.json (ok + offers>0).
 * Skips fixture-* files.
 * @returns {Map<string, { sourceId: string, sourceMeta: object|null, offers: any[], capturedAt: string|null }>}
 */
export function loadRawLastGoodBySourceId(rawDir = RAW_DIR) {
  /** @type {Map<string, { sourceId: string, sourceMeta: object|null, offers: any[], capturedAt: string|null }>} */
  const map = new Map();
  const withdrawnAt = new Map();
  if (!existsSync(rawDir)) return map;
  for (const name of readdirSync(rawDir)) {
    if (!name.endsWith(".json")) continue;
    if (name.startsWith("fixture-")) continue;
    const filePath = join(rawDir, name);
    try {
      const payload = JSON.parse(readFileSync(filePath, "utf8"));
      const offers = Array.isArray(payload?.offers) ? payload.offers : [];
      const sourceId = String(
        payload?.source?.id || offers[0]?.sourceId || name.replace(/\.json$/, ""),
      );
      if (!sourceId) continue;
      const capturedAt = payload?.capturedAt || offers[0]?.capturedAt || null;
      if (payload?.result?.withdrawDisplay || ["dayang", "banned", "closed"].includes(payload?.result?.displayState)) {
        const blocked = withdrawnAt.get(sourceId);
        if (!withdrawnAt.has(sourceId) || !capturedAt || (blocked && capturedAt > blocked)) withdrawnAt.set(sourceId, capturedAt);
        const previous = map.get(sourceId);
        if (previous && (!capturedAt || !previous.capturedAt || previous.capturedAt <= capturedAt)) map.delete(sourceId);
        continue;
      }
      const ok = payload?.result?.ok === true;
      if (!ok || offers.length === 0) continue;
      if (withdrawnAt.has(sourceId) && (!withdrawnAt.get(sourceId) || !capturedAt || capturedAt <= withdrawnAt.get(sourceId))) continue;
      const prev = map.get(sourceId);
      if (prev && prev.capturedAt && capturedAt && prev.capturedAt > capturedAt) continue;
      const src = payload?.source || {};
      const shopInfo = payload?.result?.shopInfo || {};
      const meta = payload?.result?.meta || {};
      const platform = resolveRawPlatform(src, meta);
      const collectorKind =
        src.collectorKind ||
        src.kind ||
        (platform === "shop16688" ? "shop16688" : "shopApi");
      stampOffers(offers, { collectorKind });
      map.set(sourceId, {
        sourceId,
        sourceMeta: {
          id: sourceId,
          name:
            shopInfo.name ||
            shopInfo.nickname ||
            meta.shopName ||
            src.name ||
            sourceId,
          platform,
          collectorKind,
          host:
            shopInfo.host || src.host ||
            (src.baseUrl ? safeHost(src.baseUrl) : "") ||
            (meta.baseUrl ? safeHost(meta.baseUrl) : ""),
          ...(src.listedAt ? { listedAt: String(src.listedAt) } : {}),
        },
        offers,
        capturedAt,
      });
    } catch {
      /* skip corrupt raw */
    }
  }
  return map;
}

/**
 * Merge catalog by sourceId: batch success overlays last-good (previous catalog + raw).
 * Failed/empty shops keep previous/raw data — never wipe the whole table.
 * withdrawSourceIds：打样/封禁等主动撤展，删除该店全部报价（店仍保留、继续采集）。
 *
 * @param {{
 *   previous: object|null,
 *   rawLastGood: Map<string, { sourceId: string, sourceMeta: object|null, offers: any[], capturedAt: string|null }>,
 *   batchSuccess: Array<{ sourceId: string, sourceMeta: object, offers: any[] }>,
 *   withdrawSourceIds?: string[],
 * }} input
 * @returns {{ offers: any[], sources: any[], retainedSourceIds: string[], overlaySourceIds: string[], withdrawnSourceIds: string[] }}
 */
export function mergeCatalogBySourceId(input) {
  const previous = input?.previous || null;
  const rawLastGood = input?.rawLastGood || new Map();
  const batchSuccess = Array.isArray(input?.batchSuccess) ? input.batchSuccess : [];
  const withdrawnSourceIds = [
    ...new Set(
      (Array.isArray(input?.withdrawSourceIds) ? input.withdrawSourceIds : [])
        .map((id) => String(id || "").trim())
        .filter(Boolean),
    ),
  ];
  const withdrawSet = new Set(withdrawnSourceIds);

  /** @type {Map<string, any[]>} */
  const offersBy = new Map();
  /** @type {Map<string, any>} */
  const metaBy = new Map();
  /** @type {string[]} */
  const retainedSourceIds = [];
  /** @type {string[]} */
  const overlaySourceIds = [];

  // 1) previous catalog
  if (previous && Array.isArray(previous.offers) && previous.offers.length > 0) {
    for (const offer of previous.offers) {
      const sid = offer?.sourceId;
      if (!sid || withdrawSet.has(sid)) continue;
      if (!offersBy.has(sid)) offersBy.set(sid, []);
      offersBy.get(sid).push(offer);
    }
    if (Array.isArray(previous.sources)) {
      for (const src of previous.sources) {
        if (src?.id && !withdrawSet.has(src.id)) metaBy.set(src.id, src);
      }
    }
  }

  // 2) fill gaps from raw last-good
  for (const [sid, entry] of rawLastGood.entries()) {
    if (withdrawSet.has(sid)) continue;
    if (offersBy.has(sid) && (offersBy.get(sid) || []).length > 0) continue;
    offersBy.set(sid, entry.offers);
    if (entry.sourceMeta) metaBy.set(sid, entry.sourceMeta);
  }

  // 3) overlay this batch successes (non-empty only)
  for (const item of batchSuccess) {
    if (!item?.sourceId || withdrawSet.has(item.sourceId)) continue;
    if (!Array.isArray(item.offers)) continue;
    if (!item.offers.length && item.collectionComplete !== true) continue;
    offersBy.set(item.sourceId, reconcileOffers(offersBy.get(item.sourceId) || [], item.offers, { complete: item.collectionComplete === true }));
    if (item.sourceMeta) metaBy.set(item.sourceId, item.sourceMeta);
    overlaySourceIds.push(item.sourceId);
  }

  // 4) explicit withdraw (打样 / 封禁)
  for (const sid of withdrawSet) {
    offersBy.delete(sid);
    metaBy.delete(sid);
  }

  for (const sid of offersBy.keys()) {
    if (!overlaySourceIds.includes(sid)) retainedSourceIds.push(sid);
  }

  const offers = [];
  for (const list of offersBy.values()) {
    for (const offer of list) offers.push(input.deferClassification ? offer : reclassifyOffer(offer));
  }
  const sources = [...metaBy.entries()]
    .filter(([sid]) => offersBy.has(sid) && (offersBy.get(sid) || []).length > 0)
    .map(([, meta]) => meta);

  return { offers, sources, retainedSourceIds, overlaySourceIds, withdrawnSourceIds };
}

function safeHost(baseUrl) {
  try {
    return new URL(baseUrl).host;
  } catch {
    return String(baseUrl || "");
  }
}

/** Infer platform from raw source payload (shopApi / 16688 / kami…). */
function resolveRawPlatform(src, meta = {}) {
  const p = String(src?.platform || meta?.platform || "").toLowerCase();
  if (p) return p;
  const kind = String(src?.collectorKind || src?.kind || "").toLowerCase();
  if (kind === "shop16688") return "shop16688";
  if (kind === "kami") return "kami";
  if (kind === "dujiao") return "dujiao";
  if (kind === "getgptapi") return "getgpt";
  if (kind === "ikunloveapi") return "ikunlove";
  if (kind === "xiaoheiwan") return "xiaoheiwan";
  const id = String(src?.id || "").toLowerCase();
  if (id.startsWith("16688-") || id.startsWith("shop16688-")) return "shop16688";
  if (id.startsWith("yunmao-")) return "yunmao";
  if (id.startsWith("qxvx-")) return "qxvx";
  if (id.startsWith("liandong-")) return "liandong";
  if (id.startsWith("kami-")) return "kami";
  if (id.startsWith("dujiao-")) return "dujiao";
  const host = String(src?.baseUrl || meta?.baseUrl || "")
    .toLowerCase()
    .replace(/^https?:\/\//, "");
  if (host.includes("16688.com.cn")) return "shop16688";
  if (host.includes("catfk.com")) return "yunmao";
  if (host.includes("qxvx.cn")) return "qxvx";
  if (/(ldxp|wzyp)\.cn/.test(host)) return "liandong";
  return kind === "shopapi" ? "liandong" : "public";
}
