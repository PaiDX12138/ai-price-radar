#!/usr/bin/env node
// Run --apply on Aliyun VPC only, with the worker paused. No price writer here.
import { existsSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnvLocal } from "./load-env-local.mjs";
import { closeShopsDb, requireShopsDb, collectFailBackoffMs } from "../collectors/shops-db.mjs";
import { marker16688, vpcFetch16688 } from "../collectors/network-16688.mjs";
import { collectShop16688 } from "../collectors/shop16688.mjs";
import { probeShopUrl } from "../collectors/probe-shop-url.mjs";

export async function check16688(fetchImpl = vpcFetch16688) {
  const opts = {fetchImpl,timeoutMs:15000,shopDelayMs:0};
  const alias = await probeShopUrl("https://www.16688.com.cn/shop/SS11",opts);
  if (!alias.ok || alias.shopNo !== "S226314")
    throw Error("SS11 not verified: "+(alias.error || "unexpected canonical shop number"));
  const result = await collectShop16688({id:alias.id,shopNo:alias.shopNo},opts);
  if (!result.ok || result.collectionComplete !== true || !result.offers.length ||
      !result.offers.some(o=>o.lifecycle !== "pending")) {
    throw Error("No complete 16688 inventory: "+(result.error || "missing valid goods"));
  }
  return {shop:alias.shopNo,offers:result.offers.length};
}

export function recover16688(db, at = Date.now()) {
  const now = new Date(at).toISOString();
  return db.transaction(() => {
    const rows = db.prepare(`SELECT id,shop_no,last_collect_at,fail_count,next_collect_at FROM shops
      WHERE enabled=1 AND platform='shop16688' AND collector_kind='shop16688'
        AND status IN ('probe_failed','active') AND last_collect_ok=0
        AND last_error='fetch failed' AND fail_count>0
        AND COALESCE(cooldown_until,'')<=? AND COALESCE(lease_until,'')<?
      ORDER BY CASE shop_no WHEN 'S226314' THEN 0 WHEN 'S921993' THEN 1 ELSE 2 END,
        next_collect_at,id`).all(now,now);
    const mark = db.prepare("UPDATE shops SET next_collect_at=? WHERE id=?");
    let scheduled=0, alreadyDue=0, protectedDelay=0;
    for (const row of rows) {
      const previous = Date.parse(row.last_collect_at);
      const due = Date.parse(row.next_collect_at);
      if (!Number.isFinite(due) || due <= at) { alreadyDue++; continue; }
      // Never shorten a server-supplied Retry-After longer than the old backoff.
      if (!Number.isFinite(previous) || due > previous+collectFailBackoffMs(row.fail_count)+1000) {
        protectedDelay++;
        continue;
      }
      const next = at+scheduled*3000;
      if (next>=due) continue;
      scheduled+=mark.run(new Date(next).toISOString(),row.id).changes;
    }
    return {matched:rows.length,scheduled,alreadyDue,protectedDelay};
  }).immediate();
}

async function main() {
  loadEnvLocal();
  const mode=process.argv[2];
  if (!["--check","--apply"].includes(mode)) throw Error("Use --check or --apply");
  if (readFileSync("/etc/hosts","utf8").split("\n").some(line =>
      line.split("#")[0].toLowerCase().trim().split(/\s+/).slice(1).includes("www.16688.com.cn")))
    throw Error("Explicit /etc/hosts override present; check with the server administrator");
  console.log("VPC_PROBE_OK",await check16688());
  if (mode !== "--apply") return;
  const db=requireShopsDb();
  const marker=marker16688();
  const created=!existsSync(marker);
  try {
    if (created) writeFileSync(marker,"enabled\n",{flag:"wx",mode:0o600});
    const stats=recover16688(db);
    console.log("VPC_16688_ENABLED",JSON.stringify(stats));
  } catch(error) {
    if (created && existsSync(marker)) unlinkSync(marker);
    throw error;
  } finally { closeShopsDb(); }
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url))
  main().catch(error=>{console.error(error.message);process.exitCode=1;});
