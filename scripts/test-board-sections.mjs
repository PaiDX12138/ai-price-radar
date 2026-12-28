// node --experimental-strip-types scripts/test-board-sections.mjs
import assert from "node:assert/strict";
import { seedProducts } from "../collectors/classify.mjs";
import { boardOverview, boardSections, sectionPages } from "../src/lib/catalog/board-sections.ts";
import { CATALOG_PAGE_SIZE, hrefForCatalog } from "../src/lib/catalog/pagination.ts";

const products = seedProducts();
const platforms = [...new Set(products.map(p => p.platform))];
const overview = boardOverview(boardSections(products, "all"), new Set(["chatgpt-pro-limited"]));
assert.deepEqual(overview.map(s => s.platform).sort(), [...platforms].sort());
assert.equal(overview.reduce((sum, s) => sum + s.total, 0), products.length);
assert.ok(overview.every(s => s.items.length === 4));
assert.equal(overview[0].items[0].slug, "chatgpt-pro-limited");
const slugs = rows => rows.map(row => row.slug).sort();

for (const platform of ["all", ...platforms]) {
  const rows = products.filter(p => platform === "all" || p.platform === platform);
  const sections = boardSections(products, platform);
  assert.ok(sections.every(s => s.items.length && !s.id.endsWith("-more-products")), platform);
  assert.equal(new Set(sections.map(s => s.id)).size, sections.length);
  const pages = sectionPages(sections, rows, new Set(), CATALOG_PAGE_SIZE);
  const flatten = groups => groups.flatMap(s => s.items);
  assert.ok(pages.every(page => flatten(page).length <= CATALOG_PAGE_SIZE));
  assert.deepEqual(slugs(flatten(pages.flat())), slugs(rows));
  assert.equal(pages.flat().length, sections.length);
  for (const s of sections) {
    const last = s.items.at(-1).slug;
    const pinned = sectionPages(sections, rows, new Set([last]), CATALOG_PAGE_SIZE);
    assert.equal(pinned[0][0].items[0].slug, last);
    assert.deepEqual(slugs(flatten(pinned.flat())), slugs(rows));
    const narrowed = sectionPages(sections, rows.filter(p => p.slug === last), new Set(), CATALOG_PAGE_SIZE);
    assert.deepEqual(narrowed.flat().map(s => s.id), [s.id]);
  }
}
const extra = { platform: "chatgpt", slug: "new-sku", name: "New SKU" };
const chat = boardSections([...products, extra], "chatgpt");
assert.equal(chat.at(-1).items[0].slug, extra.slug);
assert.equal(chat.find(s => s.id === "chatgpt-plus").items.length, 4);
const href = hrefForCatalog("/channels", {
  platform: "chatgpt", section: "chatgpt-pro", product: "chatgpt-pro-5x", page: 2, q: "Pro", exclude: ["a","b"],
});
const params = new URL(href, "http://localhost").searchParams;
assert.equal(params.get("section"), "chatgpt-pro");
assert.equal(params.get("product"), "chatgpt-pro-5x");
assert.deepEqual(params.getAll("exclude"), ["a","b"]);
console.log("BOARD_OK", { platforms: platforms.length, sections: boardSections(products, "all").length, products: products.length });
