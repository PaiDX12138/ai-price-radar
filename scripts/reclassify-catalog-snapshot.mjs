#!/usr/bin/env node
/** Reclassify existing snapshots offline; preserve all stock/price/lifecycle timestamps. */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { classificationStats, classificationVersion, reclassifyOffers } from "../collectors/persist.mjs";
import { normalizeKamiOfferUrl } from "../collectors/kami-links.mjs";
import { seedProducts } from "../collectors/classify.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const apply = args.includes("--apply");
const preserveUrls = args.includes("--preserve-urls");
const index = args.indexOf("--snapshot");
if (index >= 0 && (!args[index + 1] || args[index + 1].startsWith("--"))) {
  throw new Error("--snapshot requires a JSON path");
}
const paths = index >= 0 ? [resolve(args[index + 1])] : ["public", "latest"].map((name) => join(root, "data", "catalog", `${name}.json`));
const products = seedProducts();
const version = classificationVersion();
// Scope by either old or new platform, so Claude -> multi-model transit is included.
const platformIndex = args.indexOf("--platform");
const platform = platformIndex >= 0 ? args[platformIndex + 1] : null;
// Literal title scope lets a repair leave unrelated pre-existing classifications alone.
const titleIndex = args.indexOf("--title-contains");
const titleContains = titleIndex >= 0 ? args[titleIndex + 1]?.trim() : null;
if (titleIndex >= 0 && (!titleContains || titleContains.startsWith("--"))) {
  throw new Error("--title-contains requires a non-empty literal title fragment");
}
const productPlatforms = new Map(products.map((product) => [product.slug, product.platform]));
if (platformIndex >= 0 && (!platform || !products.some((product) => product.platform === platform))) {
  throw new Error("--platform requires a known catalog platform (e.g. claude)");
}
const results = [];
for (const path of paths) {
  if (!existsSync(path)) throw new Error(`Snapshot missing: ${path}`);
  const originalText = readFileSync(path, "utf8");
  const snapshot = JSON.parse(originalText);
  if (!Array.isArray(snapshot.offers) || !Array.isArray(snapshot.sources) || !Array.isArray(snapshot.products)) {
    throw new Error(`Invalid catalog snapshot: ${path}`);
  }
  const moves = {};
  let changed = 0, decisionsChanged = 0;
  let urlsChanged = 0;
  const oldPlatforms = new Map(snapshot.products.map((product) => [product.slug, product.platform]));
  const sourceKinds = new Map(snapshot.sources.map((source) => [source.id, source.collectorKind]));
  const inputOffers = snapshot.offers.map((offer) => {
    const url = normalizeKamiOfferUrl(offer, offer.collectorKind || sourceKinds.get(offer.sourceId));
    return url === offer.url ? offer : { ...offer, url };
  });
  const offers = reclassifyOffers(inputOffers).map((offer, i) => {
    const old = snapshot.offers[i];
    if (preserveUrls) offer.url = old.url;
    if (titleContains && !String(old.sourceTitle || "").includes(titleContains)) return old;
    if (platform && (oldPlatforms.get(old.productSlug) || productPlatforms.get(old.productSlug)) !== platform &&
      productPlatforms.get(offer.productSlug) !== platform) return old;
    if (old.productSlug !== offer.productSlug || old.warranty !== offer.warranty || old.url !== offer.url) changed++;
    if (JSON.stringify(old.comparison) !== JSON.stringify(offer.comparison)) decisionsChanged++;
    if (old.url !== offer.url) urlsChanged++;
    if (old.productSlug !== offer.productSlug) {
      const key = `${old.productSlug} -> ${offer.productSlug}`;
      moves[key] = (moves[key] || 0) + 1;
    }
    const publicOffer = { ...offer };
    delete publicOffer.classified;
    return publicOffer;
  });
  const full = !titleContains && !platform;
  if (offers.length !== snapshot.offers.length || offers.some((o, i) =>
    o.id !== snapshot.offers[i].id || (full && o.comparison?.slug !== o.productSlug))) {
    throw Error("Inconsistent classification output; snapshot not written: " + path);
  }
  if (apply && (changed || decisionsChanged || (full && snapshot.classificationVersion !== version))) {
    if (readFileSync(path, "utf8") !== originalText) {
      throw new Error(`Snapshot changed during classification; retry instead of overwriting newer offers: ${path}`);
    }
    const stamp = `${Date.now()}-${process.pid}`;
    const temp = `${path}.${stamp}.tmp`;
    writeFileSync(temp, `${JSON.stringify({
      ...snapshot,
      // This is a classification refresh, NOT a new shop-price confirmation.
      reclassifiedAt: new Date().toISOString(),
      classificationVersion: full ? version : undefined,
      products,
      offers,
      stats: { ...snapshot.stats, ...classificationStats(offers), productSeeds: products.length },
    }, null, 2)}\n`);
    renameSync(temp, path);
  }
  results.push({ path, offers: offers.length, changed, decisionsChanged, urlsChanged, ...classificationStats(offers), moves });
}
console.log(JSON.stringify({ mode: apply ? "apply" : "dry-run", ...(platform ? { platform } : {}), ...(titleContains ? { titleContains } : {}), results }, null, 2));
