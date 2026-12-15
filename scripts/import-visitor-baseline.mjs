#!/usr/bin/env node
import { createReadStream, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { createGunzip } from "node:zlib";
import { pathToFileURL } from "node:url";
import ipaddr from "ipaddr.js";
import { openAudience, browserAgent } from "../src/lib/visitors/store.mjs";

const pages = /^\/(?:channels|submit|official(?:\/[^/]+)?|products\/[^/]+|api-transit(?:\/[^/]+)?|docs(?:\/(?:disclaimer|api))?)?\/?$/;
const combined = /^(\S+) \S+ \S+ \[([^\]]+)\] "GET (\/[^ ]*) HTTP\/[\d.]+" (?:200|304) \S+ "[^"]*" "([^"]+)"/;
export function parsePage(line, cutoff) {
  const match = combined.exec(line);
  if (!match || !browserAgent(match[4])) return null;
  const [, ip, date, url] = match;
  if (!pages.test(url.split("?")[0]) || /[?&]_rsc=/.test(url)) return null;
  const at = Date.parse(date.replace(/^(\d+)\/(\w+)\/(\d+):/, "$1 $2 $3 "));
  if (!Number.isFinite(at) || at > cutoff || !ipaddr.isValid(ip) || ipaddr.process(ip).range() === "loopback") return null;
  return { ip, at };
}

export async function importLogs(store, files) {
  const cutoff = Date.now();
  const keys = [];
  let added = 0;
  let pages = 0;
  for (const file of files) {
    const input = createReadStream(file);
    const stream = file.endsWith(".gz") ? input.pipe(createGunzip()) : input;
    if (input !== stream) input.on("error", error => stream.destroy(error));
    const lines = createInterface({ input: stream, crlfDelay: Infinity });
    for await (const line of lines) {
      const row = parsePage(line, cutoff);
      if (!row) continue;
      const key = store.key(row.ip, row.at);
      if (!key) continue;
      pages++;
      keys.push(key);
      if (keys.length >= 1000) {
        added += store.importKeys(keys);
        keys.length = 0;
      }
    }
  }
  if (keys.length) added += store.importKeys(keys);
  return { files: files.length, pages, added, total: store.total() };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const files = process.argv.slice(2);
  if (!files.length) {
    const dir = "/www/wwwlogs";
    for (const name of readdirSync(dir)) {
      if (/^radar\.ftuashcahs\.xyz\.log(?:[.-][\d.-]+)?(?:\.gz)?$/.test(name)) files.push(join(dir, name));
    }
  }
  if (!files.length) throw new Error("未找到本站 Nginx 访问日志，请指定日志文件路径。");
  const store = openAudience();
  try {
    const result = await importLogs(store, files);
    console.log(JSON.stringify(result));
    if (!result.pages) console.warn("没有匹配的历史页面访问，请检查 combined 日志格式、日期及文件。");
  } finally { store.close(); }
}
