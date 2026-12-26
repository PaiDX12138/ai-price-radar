#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import ts from "typescript";
import { collectKami } from "../collectors/kami.mjs";
import { kamiCommodityUrl, normalizeKamiOfferUrl } from "../collectors/kami-links.mjs";
import { auditedClassification } from "../collectors/classification-evidence.mjs";
import { classifyCatalogTitle, classifyTitle, seedProducts } from "../collectors/classify.mjs";
import { reclassifyOffer, reclassifyOffersInFreshProcess } from "../collectors/persist.mjs";

const office = "Microsoft Office 365 plus 成品账号-12 个月";
const source = { id: "kami-fixture", baseUrl: "https://shop.example.com", collectorKind: "kami", name: "回归店", host: "shop.example.com", platform: "kami" };
for (const category of ["Microsoft", "GPT Plus", ["Plus成品号", "自动发货"]]) {
  assert.equal(classifyTitle(office, { category }).productSlug, null, "Office cannot be made into GPT by title Plus or category");
  assert.equal(classifyCatalogTitle(office, { category }).productSlug, "other-product");
}
assert.equal(classifyTitle("微软邮箱 plus 成品账号", { category: "Plus" }).productSlug, "outlook-account");
assert.equal(classifyTitle("微软邮箱 GPT Plus 成品号 已接码").productSlug, "chatgpt-plus");
assert.equal(seedProducts().length, 127);
assert.equal(kamiCommodityUrl(source.baseUrl, { id: 489 }), source.baseUrl + "/item/489");
assert.equal(kamiCommodityUrl(source.baseUrl + "/?cid=2", { id: 489 }), source.baseUrl + "/item/489");
assert.equal(kamiCommodityUrl(source.baseUrl, { id: 7, url: "/buy/7" }), source.baseUrl + "/buy/7");
assert.equal(kamiCommodityUrl(source.baseUrl, { id: 7, link: "/products/test" }), source.baseUrl + "/products/test");
assert.equal(kamiCommodityUrl(source.baseUrl, { id: 7, url: "javascript:alert(1)" }), source.baseUrl + "/item/7");
assert.equal(kamiCommodityUrl(source.baseUrl, { id: 7, url: "/" }), source.baseUrl + "/item/7");
for (const id of [undefined, null, "", 0, -1, "undefined", "1/2"]) assert.equal(kamiCommodityUrl(source.baseUrl, { id }), null);
for (const collectorKind of ["shopApi", "shop16688", "dujiao", "publicProductsApi", undefined]) {
  assert.equal(normalizeKamiOfferUrl({ url: source.baseUrl + "/?cid=489", collectorKind }), source.baseUrl + "/?cid=489");
}
for (const url of [source.baseUrl + "/buy/7", source.baseUrl + "/products/7", source.baseUrl + "/item/7", "invalid"]) {
  assert.equal(normalizeKamiOfferUrl({ url, collectorKind: "kami" }), url);
}
assert.equal(normalizeKamiOfferUrl({ url: source.baseUrl + "/?cid=489&lang=en#spec", collectorKind: "kami" }), source.baseUrl + "/item/489?lang=en#spec");
const evidenceTitle = "韩国17＋19＋已通过成人认证账号";
for (const url of ["https://ai666.id/?cid=539", "https://ai666.id/item/539"]) assert.equal(auditedClassification(evidenceTitle, url), "apple-id-account", "link repair must not break detail-backed classification");
assert.equal(auditedClassification(evidenceTitle, "https://another.example/item/539"), null);

const response = data => new Response(JSON.stringify(data));
const collected = await collectKami(source, { pageDelayMs: 0, fetchImpl: async () => response({ code: 200, data: [
  { id: 489, name: office, price: 14, stock: "一般", status: 1, category: { name: "Microsoft" } },
  { id: 490, name: "微软邮箱 plus 成品账号", price: 2, stock: 8 },
  { id: 491, name: "ChatGPT Plus 成品号 微软邮箱", price: 20, stock: 9 },
] }) });
assert.equal(collected.ok, true); assert.equal(collected.offers.length, 3);
assert.deepEqual(collected.offers.map(o => o.productSlug), ["other-product", "outlook-account", "chatgpt-plus"]);
assert.deepEqual(collected.offers.map(o => o.url), [489, 490, 491].map(id => source.baseUrl + "/item/" + id));
assert.equal(collected.offers[0].stockLabel, "一般");

const at = "2026-11-08T01:32:00.000Z";
const make = (id, sourceTitle, productSlug, collectorKind) => ({
  id: source.id + "-" + id, sourceId: source.id, sourceTitle, productSlug, collectorKind,
  price: 14, stockCount: 8, status: "in_stock", lifecycle: "active", warranty: false,
  url: source.baseUrl + "/?cid=" + id, tags: ["Microsoft"], capturedAt: at, lastSeenAt: at, lastVerifiedAt: at,
});
const offers = [make(489, office, "chatgpt-plus", "kami"),
  make(490, "ChatGPT Plus 成品号", "chatgpt-plus", "kami"),
  make(491, "ChatGPT Plus 成品号", "chatgpt-plus", undefined)];
assert.equal(reclassifyOffer(offers[1]).url, source.baseUrl + "/item/490");
assert.equal(reclassifyOffersInFreshProcess(offers.slice(0, 2)).offers[0].productSlug, "other-product");

const root = resolve(tmpdir()), dir = mkdtempSync(join(root, "radar-kami-links-"));
try {
  mkdirSync(join(dir, "data/catalog"), { recursive: true });
  const snapshot = join(dir, "data/catalog/public.json");
  const original = { generatedAt: at, isDemo: false, mode: "live", offers, products: seedProducts(), sources: [source] };
  writeFileSync(snapshot, JSON.stringify(original));
  const cli = fileURLToPath(new URL("./reclassify-catalog-snapshot.mjs", import.meta.url));
  const run = (apply) => {
    const r = spawnSync(process.execPath, [cli, "--snapshot", snapshot, ...(apply ? ["--apply"] : [])], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout).results[0];
  };
  const before = readFileSync(snapshot, "utf8");
  assert.equal(run(false).urlsChanged, 3); assert.equal(readFileSync(snapshot, "utf8"), before);
  const result = run(true);
  assert.equal(result.changed, 3); assert.equal(result.urlsChanged, 3, "URL-only repairs must be written too");
  const repaired = JSON.parse(readFileSync(snapshot, "utf8"));
  assert.equal(repaired.offers[0].productSlug, "other-product"); assert.equal(repaired.generatedAt, at);
  for (let i = 0; i < offers.length; i++) {
    const { productSlug: beforeSlug, url: beforeUrl, ...b } = offers[i];
    const { productSlug: afterSlug, url: afterUrl, comparison, ...a } = repaired.offers[i];
    assert.equal(comparison.slug, afterSlug);
    assert.ok(beforeSlug && afterSlug); assert.ok(beforeUrl !== afterUrl);
    assert.equal(afterUrl, source.baseUrl + "/item/" + (489 + i));
    assert.deepEqual(a, JSON.parse(JSON.stringify(b)), "stock, price, timestamps and lifecycle stay unchanged");
  }
  assert.equal(run(true).changed, 0);

  for (const [name, path] of [["store", "../src/lib/catalog/store.ts"], ["format", "../src/lib/catalog/format.ts"],
    ["queries", "../src/lib/catalog/queries.ts"], ["demo", "../src/data/demo/catalog.ts"]]) {
    const text = readFileSync(new URL(path, import.meta.url), "utf8").replace('"better-sqlite3"',JSON.stringify(import.meta.resolve("better-sqlite3"))).replaceAll("@/data/demo/catalog", "./demo.mjs")
      .replace(/@\/lib\/catalog\/([^"\n]+)/g, "./$1.mjs");
    writeFileSync(join(dir, name + ".mjs"), ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText);
  }
  const cwd = process.cwd(), now = Date.now;
  process.chdir(dir); Date.now = () => Date.parse(at) + 60000;
  try {
    const queries = await import(pathToFileURL(join(dir, "queries.mjs")).href);
    assert.equal(queries.getOffersForProduct("chatgpt-plus").length, 2, "Office no longer contributes to Plus offers");
    assert.equal(queries.getOffersForProduct("other-product")[0].url, source.baseUrl + "/item/489");
    assert.equal(queries.listProductSummaries("other").find(p => p.slug === "other-product").lowestSourceUrl, null, "miscellaneous links cannot set a minimum");
  } finally { Date.now = now; process.chdir(cwd); }
  console.log("PASS Kami: Office/Outlook/GPT disambiguation; official detail route; custom routes and non-Kami untouched; old URL-only repair, source-kind fallback, evidence aliases, stock/time preservation, fresh worker and real UI queries");
} finally {
  const inside = relative(root, resolve(dir));
  if (inside && !isAbsolute(inside) && !inside.startsWith("..") && basename(dir).startsWith("radar-kami-links-")) rmSync(dir, { recursive: true, force: true });
}
