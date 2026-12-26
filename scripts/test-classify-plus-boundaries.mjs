#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { classifyTitle, seedProducts } from "../collectors/classify.mjs";
import { reclassifyOffers, reclassifyOffersInFreshProcess } from "../collectors/persist.mjs";

const mirrorCategory = "镜像站（国内使用G5.6，不用翻墙）";
const mailExtra = "Pix / Upi PLUS成品号 提供账----密----2FA----邮箱API";
const delivered = classifyTitle(mailExtra,{price:20.56});
assert.equal(delivered.productSlug,"chatgpt-plus");
assert.equal(delivered.comparison.status,"eligible");
assert.ok(!delivered.comparison.monthlyExclusive);
for(const title of [mailExtra+"接口",mailExtra+"额度",mailExtra+"，API",mailExtra+"，反代专用",
  "GPT Plus 成品号 仅提供邮箱API","GPT Plus 邮箱API","OpenAI Plus 1月半价资格（需自备卡）"]){
  const r=classifyTitle(title,{price:20.56});
  assert.ok(r.productSlug!=="chatgpt-plus"||r.comparison?.status!=="eligible",title);
}
const cases = [
  ["GPlus套餐半年卡（招代理）", { category: "官网G-PLUS" }, null],
  ["Codex Team | plus额度 | 已接马", {}, "chatgpt-team"],
  ["OpenAI 正价Team订阅成品号（Plus平替版）", {}, "chatgpt-team"],
  ["ChatGPT Plus 官方充值 半价优惠号专用", {}, "chatgpt-plus-flex-recharge"],
  ["ChatGPT Plus独享成品号 非共享 非拼车", {}, "chatgpt-plus"],
  // Information and tools name the subscription they operate on, not a delivered subscription.
  ["GP Plus账号如何修改2FA！（买号的必看） 别拍！直接看就行！", {}, "chatgpt-codex-service"],
  ["GP Plus账号如何修改2FA！（买号的必看） 别拍！直接看就行！", { category: "Plus成品账号" }, "chatgpt-codex-service"],
  ["GPT Plus账号如何修改密码 使用指南 勿拍", {}, "chatgpt-codex-service"],
  ["GPT Plus成品号 附赠如何修改2FA教程", {}, "chatgpt-plus"],
  ["GPT Plus成品号 质保首登 看教程不会用的别拍", {}, "chatgpt-plus"],
  ["☁云朵AI 高质量谷歌号、gmail、codex、Plus、美区 i/D等各类货源批发拿货交流群！有意者加！", {}, null],
  ["☁云朵AI 高质量谷歌号、gmail、codex、Plus、美区 i/D等各类货源批发拿货交流群！有意者加！", { category: "Plus账号" }, null],
  ["GPT Plus成品号 账密2fa 批发拿货交流群 欢迎加入", {}, "chatgpt-plus"],
  ["GPT plus codex成品号 租一天plus号【押金50 还号退押金】 （一天使用权限只能用网页plus）", {}, "chatgpt-codex-service"],
  ["【保24H】GPT Plus codex独享成品plus - gmail邮箱（租1天押金40 到期还号退押金）", {}, "chatgpt-codex-service"],
  ["【保48H】GPT Plus codex独享成品plus - gamil邮箱（租2天押金30 到期还号退押金）", { category: "Chat GPT成品号" }, "chatgpt-codex-service"],
  ["GPT Plus账号租用 押金50元 到期收回", {}, "chatgpt-codex-service"],
  ["GPT Plus成品号 独享 非租号 无需押金 不用还号", {}, "chatgpt-plus"],
  ["GPT Plus 日抛成品号 质保首登", {}, "chatgpt-plus"],
  ["G·P·T Plus会员提取支付链接--GCash(菲律宾)提链助手--含10个CDK", {}, "chatgpt-codex-service"],
  ["G-Plus会员提取支付链接--PIX(巴西)提链助手--含10个CDK", { category: "OpenAI PLUS 提链" }, "chatgpt-codex-service"],
  ["GPT Plus 支付链接提取工具 需要自备账号", {}, "chatgpt-codex-service"],
  ["GPT Plus成品号 附赠提链助手10个CDK", {}, "chatgpt-plus"],
  ["GPT Plus 官方代充 附赠提链助手", {}, "chatgpt-plus-recharge"],
  ["Codex周额度重置 （额度重置） 加V：FFC12581 享plus会员 pro会员底价", {}, "chatgpt-codex-service"],
  ["Plus成品号 带两张重置卡 已接码", {}, "chatgpt-plus"],
  ["G plus 0元优惠开通服务", {}, "chatgpt-codex-service"],
  ["GPT Plus 0元试用 成品号", {}, "chatgpt-plus"],
  ["韩国kakaopay 扫码cdk5次卡（kakao）", { category: "Plus成品" }, "chatgpt-codex-service"],
  ["G codex12到24小时team相当于plus额度比plus多", {}, "chatgpt-team"],
  ["ChatGPT Plus 账号 不是Team", {}, "chatgpt-plus"],
  ["api G plus月订阅", {}, "chatgpt-mirror"],
  ["ChatGPT Plus 成品号 仅反代 非API", {}, "chatgpt-mirror"],
  ["【美区】G1rok Plus 一个月", {}, "grok-unspecified"],
  ["fengqingyun.top/chat plus 一个月1000额度", { url: "https://catfk.com/item/xarcpm" }, "chatgpt-mirror"],
  ["自助订阅半价plus 一卡一绑 到期可续费", { url: "https://wzyp.cn/item/mor2s1" }, "chatgpt-plus-recharge"],
  ["🌟Codex Plus CDK【菲区卡冲~保订阅】（可自助兑换-支持续费）", {}, "chatgpt-plus-recharge"],
  ["Codex Plus月卡CDK～菲区卡冲～【质保订阅】（自助兑换-支持续费）-最稳渠道", {}, "chatgpt-plus-recharge"],
  ["【卡冲菲区 | 质保订阅】Plus 可自助兑换-支持续费 cdk【周末特惠】", {}, "chatgpt-plus-recharge"],
  ["【plus官方直冲】（质保一个月订阅）带官方发票账单 充值个人账号-可开票-可自助升级高等级套餐", {}, "chatgpt-plus-recharge"],
  ["plus直充 官充带账单 保订阅 30天", {}, "chatgpt-plus-recharge"],
  ["plus直充 官方 菲区 一卡一充 保订阅 30天", {}, "chatgpt-plus-recharge"],
  ["GPT Plus 成品号 菲区官方卡冲 带账单 可改密码", {}, "chatgpt-plus"],
  ["Gplus拼车四人车（质保掉订阅封号30天官充）", {}, "chatgpt-plus-shared"],
  ["GPT Plus 非官方直充 自助充值", {}, "chatgpt-codex-service"],
  ["Codex plus 一号一码，超高质量美国实卡", {}, "sms-openai"],
  ["Codex plus 一号一码，超高质量美国实卡", { category: "Plus账号" }, "sms-openai"],
  ["Codex Plus 一号一码 美国实卡 成品号 账密2FA", {}, "chatgpt-plus"],
  ["Codex Plus VISA 虚拟信用卡 一号一码", {}, "virtual-card"],
  ["upi plus 扫码1次", {}, "chatgpt-codex-service"],
  ["upi plus 扫码5次", {}, "chatgpt-codex-service"],
  ["upi plus 扫码10次", {}, "chatgpt-codex-service"],
  ["upi plus 扫码1次", { category: "Plus成品号" }, "chatgpt-codex-service"],
  ["ChatGPT Plus 成品号 扫码登录", {}, "chatgpt-plus"],
  ["UPI Plus 独享成品号 首登 质保订阅", {}, "chatgpt-plus"],
  ["GPlus套餐天卡", { url: "https://wzyp.cn/item/jgf8sl" }, "chatgpt-mirror"],
  ["GPlus套餐周卡", { url: "https://wzyp.cn/item/xuevzo" }, "chatgpt-mirror"],
  ["GPlus套餐月卡", { url: "https://wzyp.cn/item/hg0guq" }, "chatgpt-mirror"],
  ["Gplus套餐季卡", { url: "https://wzyp.cn/item/2xfaaq" }, "chatgpt-mirror"],
  ["Gplus套餐半年卡", { url: "https://wzyp.cn/item/wcom5j" }, "chatgpt-mirror"],
  ["Gplus套餐年卡", { url: "https://wzyp.cn/item/vuz0pv" }, "chatgpt-mirror"],
  ["GPlus套餐天卡", { url: "https://wzyp.cn/item/jgf8sl?aff=test&utm_source=test" }, "chatgpt-mirror"],
  ["GPlus套餐天卡", { category: mirrorCategory }, "chatgpt-mirror"],
  ["GPlus套餐周卡", { category: mirrorCategory }, "chatgpt-mirror"],
  ["GPlus套餐月卡", { category: [mirrorCategory, "card", "shopApi"] }, "chatgpt-mirror"],
  ["GPT Plus 天卡", { category: "网页中转" }, "chatgpt-mirror"],
  ["GPlus套餐天卡", {}, null], // A short title alone cannot establish mirror delivery.
  ["GPlus套餐天卡", { url: "https://another.example/item/jgf8sl" }, null],
  ["GPlus套餐天卡 新套餐", { url: "https://wzyp.cn/item/jgf8sl" }, null],
  ["GPlus套餐天卡", { category: "非镜像站" }, null],
  ["GPlus套餐天卡", { category: "不是网页镜像" }, null],
  ["GPlus套餐天卡", { category: "不支持网页中转" }, null],
  ["GPlus套餐天卡", { category: "Claude镜像站" }, null],
  ["GPT Plus 成品号 账密2FA", { category: mirrorCategory }, "chatgpt-plus"],
  ["GPT Plus 独享账号 已接码", { category: mirrorCategory }, "chatgpt-plus"],
  ["ChatGPT Plus 官方直充 质保30天", { category: mirrorCategory }, "chatgpt-plus-recharge"],
  ["GPT Plus 正价代充 自备账号", { category: mirrorCategory }, "chatgpt-plus-recharge"],
  ["GPT Plus 半成品 Free号", { category: mirrorCategory }, "chatgpt-qualification"],
  ["GPT Plus VISA 0刀虚拟卡", { category: mirrorCategory }, "virtual-card"],
  ["Plus 美国实卡 专用接码", { category: mirrorCategory }, "sms-openai"],
  ["GPT Plus 正规充值定金", { category: mirrorCategory }, null],
];
for (const [title, context, expected] of cases) assert.equal(classifyTitle(title, context).productSlug, expected, JSON.stringify({ title, context }));
assert.equal(seedProducts().length, 127);

// Reproduce the successive screenshot cases without touching real data.
const at = "2026-11-07T10:29:37.558Z";
const offers = [
  { sourceTitle: "Codex plus 一号一码，超高质量美国实卡", price: 4, stockCount: 7,
    url: "https://www.16688.com.cn/goods/G74897726", tags: ["C933645", "自动发货", "16688"] },
  { sourceTitle: "upi plus 扫码1次", price: 4.5, stockCount: 8,
    url: "https://catfk.com/item/ze2j8u", tags: ["upi plus 扫码", "card", "shopApi"] },
  { sourceTitle: "GPlus套餐天卡", price: 4.8, stockCount: 7,
    url: "https://wzyp.cn/item/jgf8sl", tags: [mirrorCategory, "card", "shopApi"] },
  { sourceTitle: "GP Plus账号如何修改2FA！（买号的必看） 别拍！直接看就行！", price: 0, stockCount: 5,
    url: "https://wzyp.cn/item/wytxl4", tags: ["店长主推", "card", "shopApi"] },
  { sourceTitle: "☁云朵AI 高质量谷歌号、gmail、codex、Plus、美区 i/D等各类货源批发拿货交流群！有意者加！", price: 0.01, stockCount: 7,
    url: "https://wzyp.cn/item/85yq6r", tags: ["店长主推", "card", "shopApi"] },
  { sourceTitle: "GPT plus codex成品号 租一天plus号【押金50 还号退押金】 （一天使用权限只能用网页plus）", price: 10, stockCount: 1197,
    url: "https://catfk.com/item/9zcs7s", tags: ["Chat GPT成品号", "card", "shopApi"] },
  { sourceTitle: "G·P·T Plus会员提取支付链接--GCash(菲律宾)提链助手--含10个CDK", price: 10, stockCount: 3,
    url: "https://wzyp.cn/item/6h9l2k", tags: ["OpenAI PLUS 提链", "card", "shopApi"] },
  { sourceTitle: "美区实卡 Codex 单次短效验证｜API 可对接·自动绑定 Plus 账号", price: 4.15, stockCount: 1,
    url: "https://fixture.example/item/0", tags: ["接马"] },
  { sourceTitle: "GPlus套餐天卡（招代理）", price: 6.32, stockCount: 1,
    url: "https://fixture.example/item/1", tags: ["官网G-PLUS"] },
  { sourceTitle: "Chat GPT套餐升级额度（1张卡密对应1U额度吗，亲先查询升级所需额度后进行购买）", price: 6.8, stockCount: 1,
    url: "https://fixture.example/item/2", tags: ["ChatGPT套餐升级"] },
  { sourceTitle: "自动化开通 GP替付费订阅（Team/Plus）工具链的源码 + 说明文档", price: 10, stockCount: 1,
    url: "https://fixture.example/item/3", tags: ["教程/教程"] },
  { sourceTitle: "自动化开通 GP替付费订阅（Team/Plus）工具链的源码 + 说明文档", price: 11, stockCount: 1,
    url: "https://fixture.example/item/4", tags: ["全部商品"] },
  { sourceTitle: "自动化开通 GP替付费订阅（Team/Plus）工具链的源码 + 说明文档", price: 12.5, stockCount: 1,
    url: "https://fixture.example/item/5", tags: ["Codex Team"] },
].map((offer, i) => ({ id: "plus-boundary-" + i, sourceId: "fixture-source", productSlug: "chatgpt-plus",
  status: "in_stock", lifecycle: "active", capturedAt: at, lastSeenAt: at, lastVerifiedAt: at,
  warranty: false, listedPrice: offer.price, ...offer }));
const expected = ["sms-openai", "chatgpt-codex-service", "chatgpt-mirror", "chatgpt-codex-service",
  "other-product", "chatgpt-codex-service", "chatgpt-codex-service",
  "sms-openai", "other-product", "chatgpt-codex-service",
  "chatgpt-codex-service", "chatgpt-codex-service", "chatgpt-codex-service"];
const assertMoved = (changed) => {
  assert.deepEqual(changed.map(o => o.productSlug), expected);
  assert.equal(changed.some(o => o.productSlug === "chatgpt-plus"), false, "foreign items must leave the list, not just lose pricing eligibility");
  for (let i = 0; i < offers.length; i++) {
    const { productSlug: beforeSlug, classified: beforeMarker, ...before } = offers[i];
    const { productSlug: afterSlug, classified: afterMarker, comparison, ...after } = changed[i];
    assert.equal(comparison.slug, afterSlug);
    assert.ok(beforeSlug && afterSlug); assert.equal(beforeMarker, undefined);
    assert.ok(afterMarker === undefined || afterMarker === (afterSlug !== "other-product"));
    assert.deepEqual(after, before, "classification cannot change price, stock, identity, lifecycle or observation times");
  }
};
assertMoved(reclassifyOffers(offers));
assertMoved(reclassifyOffersInFreshProcess(offers).offers);

const root = resolve(tmpdir()), dir = mkdtempSync(join(root, "radar-plus-boundaries-"));
try {
  const snapshot = join(dir, "snapshot.json");
  writeFileSync(snapshot, JSON.stringify({ generatedAt: at, offers, sources: [{ id: "fixture-source" }], products: seedProducts() }));
  const cli = fileURLToPath(new URL("./reclassify-catalog-snapshot.mjs", import.meta.url));
  const run = (apply) => {
    const result = spawnSync(process.execPath, [cli, "--snapshot", snapshot, ...(apply ? ["--apply"] : [])], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr); return JSON.parse(result.stdout).results[0];
  };
  const before = readFileSync(snapshot, "utf8");
  assert.equal(run(false).changed, offers.length); assert.equal(readFileSync(snapshot, "utf8"), before);
  assert.equal(run(true).changed, offers.length);
  const repaired = JSON.parse(readFileSync(snapshot, "utf8"));
  assertMoved(repaired.offers); assert.equal(repaired.generatedAt, at);
  assert.equal(run(true).changed, 0, "repeat migration must be idempotent");
  console.log(`PASS Plus delivery boundaries: ${cases.length} title/context cases; ${offers.length} actual screenshot offers, fresh worker and offline preview/apply; no price/stock/time changes; delivery rules preserved`);
} finally {
  const inside = relative(root, resolve(dir));
  if (inside && !inside.startsWith("..") && !isAbsolute(inside) && basename(dir).startsWith("radar-plus-boundaries-")) rmSync(dir, { recursive: true, force: true });
}
