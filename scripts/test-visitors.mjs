import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { openAudience, usageDay } from "../src/lib/visitors/store.mjs";
import { importLogs } from "./import-visitor-baseline.mjs";

const dir = mkdtempSync(join(tmpdir(), "radar-visitors-"));
const path = join(dir, "visitors.sqlite");
const ua = "Mozilla/5.0 Chrome/123.0 Safari/537.36";
const ip = "192.0.2.1";
const midnight = Date.parse("2025-12-10T16:00:00Z");
const row = (url, address = ip, agent = ua, status = 200, date = "10/Dec/2025:13:00:01 +0800") =>
  `${address} - - [${date}] "GET ${url} HTTP/2.0" ${status} 45 "-" "${agent}"`;

let store = openAudience(path);
try {
  assert.equal(usageDay(midnight - 1), "2025-12-10");
  assert.equal(usageDay(midnight), "2025-12-11");
  assert.equal(store.visit(null), null);
  assert.equal(store.visit("not-an-ip"), null);
  assert.equal(store.total(), 0);
  const files = [join(dir, "a.log"), join(dir, "b.log.gz")];
  writeFileSync(files[0], [
    row("/?q=one"), row("/channels", ip, ua, 304), row("/products/abc", ip, "Mozilla/5.0 Firefox/134"),
    row("/", "192.0.2.10", ua + " Googlebot"), row("/", "127.0.0.1"),
    row("/channels?_rsc=123"), row("/api/catalog"), row("/_next/static/style.css"),
    row("/docs/api/llms.txt"), row("/official", ip, ua, 404),
    row("/", ip, ua, 200, "11/Dec/2099:00:00:00 +0800"),
  ].join("\n"));
  writeFileSync(files[1], gzipSync([
    row("/"), row("/api-transit/abc", "2001:db8::2"),
    row("/", ip, ua, 200, "10/Dec/2025:16:00:00 +0000"),
  ].join("\n")));
  assert.deepEqual(await importLogs(store, files), { files: 2, pages: 6, added: 3, total: 3 });
  assert.equal(store.daily("2025-12-10"), 2);
  assert.equal(store.daily("2025-12-11"), 1);
  assert.equal(store.visit("::ffff:" + ip, midnight - 1), 3);
  assert.equal(store.visit(ip, midnight), 3);
  assert.equal(store.visit("2001:0db8:0:0:0:0:0:2", midnight - 1), 3);
  assert.equal(store.visit("2001:db8::3", midnight - 1), 4);
  assert.equal(store.visit("2001:db8::3", midnight), 5);
  assert.equal(store.visit("2001:db8::3", midnight + 1), 5);
  assert.equal((await importLogs(store, files)).added, 0);
  store.close();
  store = openAudience(path);
  const duplicate = store.key(ip, midnight);
  assert.equal(store.importKeys([duplicate, duplicate]), 0);
  assert.equal(store.total(), 5);
  assert.equal(store.daily("2025-12-10") + store.daily("2025-12-11"), store.total());
  assert.equal(store.daily("2025-12-12"), 0);
  console.log("Daily IP usage checks passed");
} finally {
  store.close();
  rmSync(dir, { recursive: true, force: true });
}
