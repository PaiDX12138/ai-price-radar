import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";

// Read-only integration check against a running local Next instance, paced below the public thresholds.
const base = process.env.TEST_API_ORIGIN ?? "http://localhost:3000";
const spec = await (await fetch(base + "/docs/api/openapi.json")).json();
assert.equal(spec.openapi, "3.1.0");
assert.equal(Object.keys(spec.paths).length, 32);
const ids = {};
const strict = process.env.TEST_API_FIXTURE === "1";
const request = (path) => {
  if (strict) assert.equal(new URL(base).hostname, "127.0.0.1");
  return fetch(base + "/api/v1/" + path, { headers: strict ? { "X-Radar-Client-IP": "192.0.2.101" } : {} });
};
for (const [path, { get }] of Object.entries(spec.paths)) {
  let href = path;
  const query = new URLSearchParams();
  for (const p of get.parameters ?? []) {
    if (!p.required) continue;
    const value = ids[p.name] ?? p.schema.example;
    if (p.in === "path") href = href.replace("{" + p.name + "}", encodeURIComponent(value));
    else query.set(p.name, value);
  }
  const res = await request(href.slice(1) + "?" + query);
  const body = await res.json();
  console.log(res.status, path, body.pagination?.total ?? body.message);
  if (
    !strict &&
    res.status === 404 &&
    [
      "offer",
      "lowest",
      "performance",
      "shop",
      "shopOffers",
      "plan",
      "regions",
      "cheapest",
      "groups",
      "station",
      "transitPrices",
    ].includes(get.operationId)
  ) {
    await wait(650);
    continue;
  }
  assert.equal(res.status, 200, path + " " + body.message);
  assert.ok(res.headers.has("X-RateLimit-Remaining"));
  assert.ok(
    !/"(config_json|raw_meta_json|collectorKind|collectError|raw_offer_json|path)":/.test(
      JSON.stringify(body.data),
    ),
  );
  if (get.operationId === "shops") ids.shopId = body.data[0]?.shopId;
  if (get.operationId === "shopOffers") ids.offerId = body.data[0]?.offerId;
  if (get.operationId === "products")
    ids.slug = body.data.find((x) => x.lowestPrice != null)?.slug ?? "chatgpt-plus";
  if (get.operationId === "productOffers") ids.offerId = body.data[0]?.offerId ?? ids.offerId;
  if (get.operationId === "plans") ids.planId = body.data[0]?.planId;
  if (get.operationId === "stations") ids.id = body.data[0]?.stationId;
  if (body.pagination) assert.ok(body.data.length <= 20);
  if (strict) {
    if (get.operationId === "stats")
      assert.deepEqual(body.data, {
        slug: "chatgpt-plus",
        currency: "CNY",
        count: 4,
        min: 10,
        max: 40,
        average: 25,
        median: 25,
      });
    if (get.operationId === "lowest") assert.equal(body.data.price, 10);
    if (get.operationId === "productOffers") assert.equal(body.pagination.total, 7);
  }
  await wait(650);
}
for (const [path, status] of [
  ["products?limit=51", 400],
  ["shops?page=1&page=2", 400],
  ["offers/search", 400],
  ["products?unknown=x", 400],
  ["missing", 404],
]) {
  const res = await request(path);
  assert.equal(res.status, status, path);
  await wait(650);
}
console.log("32 routes and validation checks passed");
