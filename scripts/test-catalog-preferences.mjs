// Run the actual catalog and SQLite code against a temporary, local-only snapshot.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import ts from "typescript";

const root = process.cwd();
if (process.argv[2] !== "--fixture") {
  const dir = mkdtempSync(join(root, ".tmp-preferences-"));
  try {
    execFileSync(process.execPath, [fileURLToPath(import.meta.url), "--fixture"], { cwd: dir, stdio: "inherit" });
  } finally {
    // The child exiting releases SQLite file handles on Windows.
    rmSync(dir, { recursive: true, force: true });
  }
} else {
  const dir = root;
  const require = createRequire(join(dir, "test.cjs"));
  for (const name of ["format", "store", "queries", "preferences-db", "preferences", "demo", "exclusions"]) {
    const path = name === "demo" ? "src/data/demo/catalog.ts" : `src/lib/catalog/${name}.ts`;
    const source = readFileSync(join("..", path), "utf8").replaceAll("@/lib/catalog/", "./")
      .replaceAll("@/data/demo/catalog", "./demo");
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
    });
    writeFileSync(join(dir, name + ".js"), outputText);
  }
  const { setMark, readPreferences, visitorId } = require("./preferences-db");
  const { orderOffers } = require("./preferences");
  const { getOffersForProduct, filterProductSummaries } = require("./queries");
  mkdirSync("data/catalog", { recursive: true });
  const now = new Date().toISOString();
  const snapshot = {
    generatedAt: now, sources: ["a", "b", "c"].map(id => ({ id, name: id })),
    products: [{ slug: "test", name: "Test", platform: "chatgpt", deliveryType: "其他" }],
    offers: ["a1", "a2", "b1", "c1"].map((id, i) => ({
      id, sourceId: id[0], productSlug: "test", sourceTitle: id, price: i + 1,
      url:"https://fixture.invalid/item/"+id,
      comparison:{version:5,slug:"test",status:"eligible",unit:"fixture",reasons:[],warranty:{kind:"unknown"}},
      status: "in_stock", stockCount: 7, capturedAt: now, warranty: false, tags: [],
    })),
  };
  const publish = () => writeFileSync("data/catalog/public.json", JSON.stringify(snapshot));
  publish();
  const a = visitorId("1".repeat(64)), b = visitorId("2".repeat(64));
  const view = "product:test";
  assert.equal(setMark(a, "favorite", "wrong", true), false);
  for (const visitor of [a, a, b]) setMark(visitor, "favorite", "c1", true);
  for (const visitor of [b, b]) setMark(visitor, "block", "a", true);
  setMark(b, "favorite", "b1", true);
  const state = readPreferences(a, view);
  assert.deepEqual(state.favoriteCounts, { c1: 2, b1: 1 });
  assert.deepEqual(state.blockCounts, { a: 1 });
  assert.deepEqual(state.favorites, ["c1"]);
  assert.equal(readPreferences(a, view, state.revision), null);
  const offers = getOffersForProduct("test");
  const ids = (prefs, order) => orderOffers(offers, prefs, order).map(o => o.id);
  assert.deepEqual(ids(state, "favorite"), ["c1", "b1", "a1", "a2"]);
  assert.deepEqual(ids(state, "block"), ["c1", "a1", "a2", "b1"]);
  assert.deepEqual(ids(readPreferences(b, view), null), ["b1", "c1"]);
  assert.equal(filterProductSummaries("chatgpt", { blocked: new Set(["a"]) })[0].lowestPrice, 3);
  const { parseExclusions } = require("./exclusions");
  const exclude = parseExclusions([" A1 ", "a1", "", "B1"]);
  assert.deepEqual(exclude, ["A1", "B1"]);
  const [remaining] = filterProductSummaries("chatgpt", { exclude });
  assert.equal(remaining.lowestPrice, 2);
  assert.equal(remaining.channelCount, 2);
  assert.equal(filterProductSummaries("chatgpt", { q: "a1", exclude }).length, 0);
  assert.equal(filterProductSummaries("chatgpt", { exclude: ["test"] }).length, 0);
  assert.equal(filterProductSummaries("chatgpt", { exclude: ["a", "b", "c"] }).length, 0);
  assert.equal(readPreferences(b, "drawer").savedShops[0].source.name, "a");
  assert.equal(readPreferences(a, "drawer").savedOffers[0].offer.stockCount, 7);
  setMark(b, "block", "a", false);
  assert.deepEqual(readPreferences(a, view, state.revision).blockCounts, {});
  snapshot.offers.pop();
  snapshot.generatedAt = new Date(Date.now() + 1000).toISOString();
  publish();
  require(join(dir, "store.js")).resetCatalogMemoryCache();
  assert.equal(readPreferences(a, "drawer").savedOffers[0].offer, undefined);
  assert.equal(setMark(a, "favorite", "c1", false), true);
  assert.deepEqual(readPreferences(a, view).favorites, []);
  console.log("PASS anonymous uniqueness, counts, per-shop blocking, sorting, summary, drawer and unavailable offers");
}
