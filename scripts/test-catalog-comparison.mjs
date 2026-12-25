#!/usr/bin/env node
// Run with no flags for fixtures. --snapshot <file> also replays all live minima at generatedAt.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve, relative, isAbsolute } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { seedProducts, classifyTitle, isLongWarrantyTitle } from "../collectors/classify.mjs";
import { priceUnits } from "../collectors/catalog-policy.mjs";
import { reclassifyOffersInFreshProcess, classificationVersion } from "../collectors/persist.mjs";

const products = seedProducts();
assert.deepEqual(new Set(products.map(p => p.slug)), new Set(priceUnits.keys()));
assert.equal(products.length, priceUnits.size);
const good = [
  ["ChatGPT Plus 官方直充 月卡 质保 30 天", "chatgpt-plus-recharge"],
  ["ChatGPT Plus 非半价 正价代充 1个月", "chatgpt-plus-recharge"],
  ["GPT Plus 独享成品号 月卡", "chatgpt-plus"],
  ["ChatGPT Pro 20x 月卡 官方直充", "chatgpt-pro-20x"],
  ["GPT Pro 5x 独享成品号 1个月", "chatgpt-pro-5x-account"],
  ["Claude Pro 官方充值 1个月", "claude-pro-month"],
  ["Claude Max 20x 独享成品号 1个月", "claude-max-20x-account"],
  ["Gemini Pro 自号直充 1个月", "gemini-recharge"],
  ["Grok Super 月卡 官方直充", "grok-super"],
  ["Cursor Pro 月卡 官方直充", "cursor-pro"],
  ["Kiro Pro 月卡 官方直充", "kiro-pro"],
  ["Gmail 谷歌邮箱 新号", "gmail-account"],
  ["Google 单次接码", "sms-google"],
  ["Telegram Premium 年卡 代充", "telegram-premium"],
];
const bad = [
  "ChatGPT Plus 非官方渠道 代充 月卡", "GPT Plus 官方直充 半价代充 1个月",
  "GPT Plus 正价直充 成品号 可换绑自己号 1个月", "京东Plus会员月卡",
  "ChatGPT Plus / Pro 5x / Pro 20x / Plus 半价试用", "ChatGPT Plus 官方充值 质保30天",
  "ChatGPT Plus 官网直充 月卡 需要绑卡", "GPT Plus 官网直充 月卡 仅限半价优惠号",
  "ChatGPT Plus 官方充值 月卡 3人拼车", "ChatGPT Plus 官方充值 月卡 只租一天 押金",
  "ChatGPT Team 优惠码有效性检测 1次", "Codex Pro 200二人拼车 1周",
  "GPT Pro 5X 成品-普号 资格号", "Codex 2500点官方直充", "Claude Pro-三人车",
  "Claude Pro 订阅充值月卡 体验号", "Claude Pro 官方充值月卡 7天短租",
  "Gemini Pro 3个月激活链接 需要绑卡", "Gemini Ultra 家庭组 会员充值月卡",
  "Cursor Pro 月卡代充 仅售教程", "Kiro Pro 代充月卡 拼车", "Grok Super 月卡 代充 补差价",
  "Gmail邮箱 临时转发", "Google 长期接码", "Telegram Premium 代充一个月",
  "企业长效谷歌邮箱多域名混合后缀生产 可以收件不可发件", "Gmail注册专用 API 邮箱", "Claude Pro 代充 月卡 需有资格账号", "Grok Super 月卡 代充 押金",
  "GPT Plus 充值 自备账号 月卡 教程", "GPT Team 月卡 席位x5", "Muse AI 邀请码10亿token免费拿",
  "随机品牌神秘月卡", "礼品卡", "GPT Plus 官方直充 月卡 仅限新用户",
];
for (const [title, slug] of good) {
  const result = classifyTitle(title);
  assert.equal(result.productSlug, slug, title);
  assert.equal(result.comparison.status, "eligible", title + ": " + result.comparison.reasons);
}
assert.equal(new Set(good.map(([, slug]) => products.find(p => p.slug === slug).platform)).size, 9);
for (const title of bad) assert.equal(classifyTitle(title).comparison.status, "excluded", title);
for (const t of ["质保订阅3天", "全程质保1天 质保24小时", "质保订阅", "只保封号30天",
  "保订阅7天", "包首登 质保30天", "无质保30天", "质保14天", "质保30天 质保1小时"]) {
  assert.equal(isLongWarrantyTitle(t), false, t);
}
for (const t of ["质保 30 天", "质保订阅15天", "三十天质保", "质保一个月"]) assert.equal(isLongWarrantyTitle(t), true, t);
// Cross-platform regressions from the December catalog. Check both decisions:
// a plausible product page is not sufficient evidence to publish a minimum.
const regressions = [
  ["狗rok Plus 8$ 官方订阅卡充 质保30天订阅", "grok-plus", false],
  ["Gro。k Plus 卡充CDK 一个月", "grok-plus", true],
  ["【官方充值】GP。T Plus 菲区 卡充CDK 一个月（质保订阅）", "chatgpt-plus-recharge", true],
  ["ChatGPT Pro100 10x会员一个月官方充值【支持Codex】", null, false],
  ["Codex 100美金 学生认证", "chatgpt-codex-service", false],
  ["美区实卡 Codex 单次短效验证 自动绑定 Plus 账号", "sms-openai", true],
  ["美国家宽注册 Gmail 账号 可作5x team子号", "gmail-account", false],
  ["CapCut Pro Team 账号 一个月", null, false],
  ["ChatGPT Team 5x 月卡 席位", "chatgpt-team", false],
  ["ChatGPT Plus 官方充值 1-3个月", "chatgpt-plus-recharge", false],
  ["ChatGPT Plus 官方充值 30天保订阅", "chatgpt-plus-recharge", false],
  ["Claude Pro 代充 需过KYC 月卡", "claude-pro-month", false],
  ["MiniMax H3 - 100次", null, false],
  ["Claude卡充 Pro/5X/20X 代充", "claude-service", false],
  ["Claude 一次性全球验证", "sms-claude", true],
  ["Claude/Google/TG英菲实卡接马 CDK 1次", "sms-generic", false],
  ["GitHub注册专用 Gmail邮箱｜1次验证码 CDK自助兑换", "email-account", false],
  ["Google/Gmail/YouTube短信接马 单次接马", "sms-google", true],
  ["Paypal接马 3次内必成功 单次接马", "sms-paypal", false],
  ["mail邮箱（不是gmail不是gmail）", "email-account", false],
  ["iCloud邮箱子号 发货形式为邮箱--取码url", "icloud-email", false],
  ["Gemini Plus 1个月充值 官方卡充", "gemini-plus", true],
  ["Gemini Plus 1个月独享成品号", "gemini-plus-account", true],
  ["Gemini 反重力资格普号 适合订阅Pro", "gemini-free-account", false],
  ["Gemini Ultra 5X 20X 月卡代充", "gemini-ultra", false],
  ["Gemini Ultra 5X 月卡代充", "gemini-ultra-5x", true],
  ["Gemini Ultra 20X 月卡代充", "gemini-ultra-20x", true],
  ["Gemini Ultra 5x 一个月订阅成品号 交付格式 rt 没有账密 专供台子", "gemini-ultra-5x-account", false],
  ["Gemini Pro 成品号 1个月", "gemini-month-account", true],
  ["Gr0k·X·Cursor 三合一 Plus 订阅 正价月卡代充", "grok-plus", false],
  ["狗rok Ultra(狗rok·X·Cursor 三合一订阅) 月卡 自动充值", "grok-ultra", false],
  ["xAI Plus 月卡独享成品号 不支持Bot/Cursor/Build", "grok-plus-account", true],
  ["CursorPro插件（月）全模型", "cursor-service", false],
  ["Cursor ultra月卡成品号 质保订阅28天", "cursor-ultra-account", true],
  ["Kiro Pro 1000额度成品号", "kiro-credits-1000", true],
  ["Kiro Pro+ 2000积分账号 随机超额", "kiro-credits-2000", false],
  ["Muse AI 邀请码 免费领10亿Token", "muse-ai-account", false],
  ["租号下载小火箭 一次性链接 苹果商店美区免费应用都可下", null, false],
];
for (const [title, slug, eligible] of regressions) {
  const result = classifyTitle(title);
  assert.equal(result.productSlug, slug, title);
  assert.equal(result.comparison.status === "eligible", eligible, title + ": " + result.comparison.reasons);
}
assert.equal(isLongWarrantyTitle("质保7-30天"), false);
const now = new Date().toISOString();
const source = { id: "fixture", name: "fixture", platform: "liandong", host: "shop.example.com" };
const rows = [...good.map(([title]) => title), ...bad].map((sourceTitle,i) => ({
  id: "fixture-" + i, sourceTitle, sourceId: source.id, price: i < good.length ? 100 + i : 0.01,
  url: "https://shop.example.com/" + i, status: "in_stock", capturedAt: now, tags: [], stockCount: 1,
}));
const { offers } = reclassifyOffersInFreshProcess(rows);
for (const [i,o] of offers.entries()) assert.equal(o.comparison.status, i < good.length ? "eligible" : "excluded");
for (const [i, change] of [
  {price:0}, {price:-1}, {stockCount:0}, {status:"out_of_stock"}, {lifecycle:"pending"},
  {lifecycle:"delisted"}, {sourceId:"failed"}, {comparison:undefined}, {comparison:{...offers[0].comparison,version:1}}, {comparison:offers[2].comparison},
  {capturedAt:"2000-01-01T00:00:00Z"}, {warranty:false},
].entries()) offers.push({...offers[0], id:"reject-"+i, price:0.02, ...change});

const peers = Array.from({length: 6}, (_,i)=>({...source, id:"peer-"+i}));
for (const [i, shop] of peers.entries()) {
  offers.push({...offers[0], id:shop.id, sourceId:shop.id, price:i ? 110+i : 0.01});
}
const free = classifyTitle("ChatGPT Free 普号 账密");
assert.equal(free.comparison.status,"eligible");
for (const [i, shop] of peers.entries()) {
  offers.push({...offers[0], ...free, id:"free-"+i, sourceId:shop.id, price:i < 3 ? 0.02 : 2});
}
offers.push({...offers[0], ...free, id:"free-high", sourceId:"fixture", price:2});
offers.push({...offers[0], ...free, id:"free-outlier", sourceId:"peer-5", price:0.001});
peers.push({...source,id:"peer-6"}, {...source,id:"peer-7"});
for (const shop of peers.slice(6)) offers.push({...offers[0], ...free, id:shop.id, sourceId:shop.id, price:2});
const at = process.argv.indexOf("--snapshot");
const snapshot = at < 0 ? { generatedAt: now, mode: "live", sources: [source, ...peers, {...source,id:"failed",collectStatus:"failed"}],
  products, offers } : JSON.parse(readFileSync(process.argv[at+1], "utf8"));
if (at >= 0) {
  assert.equal(snapshot.classificationVersion, classificationVersion());
  assert.deepEqual(snapshot.products, products);
  for (const o of snapshot.offers) {
    assert.equal(o.comparison.version, 2);
    assert.equal(o.comparison.slug, o.productSlug);
    assert.equal(o.comparison.unit, priceUnits.get(o.productSlug));
    assert.equal(o.warranty, o.comparison.warranty.kind === "long");
    assert.equal(o.comparison.status === "eligible", !o.comparison.reasons.length);
  }
}

// Load the real TypeScript query, format and public API modules against an isolated snapshot.
const root = resolve(tmpdir()), dir = mkdtempSync(join(root, "radar-compare-"));
const cwd = process.cwd(), clock = Date.now;
try {
  mkdirSync(join(dir, "data/catalog"), { recursive: true });
  writeFileSync(join(dir,"data/catalog/public.json"), JSON.stringify(snapshot));
  for (const [name,file] of Object.entries({ store:"lib/catalog/store", format:"lib/catalog/format",
    queries:"lib/catalog/queries", demo:"data/demo/catalog", schema:"lib/public-api/schema",
    contract:"lib/public-api/contract", api:"lib/public-api/catalog" })) {
    const code = readFileSync(new URL("../src/" + file + ".ts",import.meta.url),"utf8")
      .replaceAll("@/data/demo/catalog","./demo.mjs").replace(/@\/lib\/catalog\/([^"\n]+)/g,"./$1.mjs")
      .replace('"./schema"','"./schema.mjs"').replace('"./contract"','"./contract.mjs"')
      .replace('"zod"',JSON.stringify(import.meta.resolve("zod")))
      .replace('import { getOfficialLowestQuoteBySlug } from "@/lib/official/queries";','const getOfficialLowestQuoteBySlug = () => null;');
    writeFileSync(join(dir, name+".mjs"),ts.transpileModule(code,{
      compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}
    }).outputText);
  }
  process.chdir(dir);
  Date.now = () => Date.parse(snapshot.generatedAt);
  const load = name => import(pathToFileURL(join(dir,name+".mjs")).href);
  const ui = await load("queries"), {catalogData} = await load("api"), {canSetPrice} = await load("format");
  const summaries = ui.listProductSummaries("all");
  assert.equal(summaries.length, products.length);
  const report = [];
  let priced = 0, counted = 0;
  for (const p of summaries) {
    const slug = p.slug;
    const details = ui.getOffersForProduct(slug);
    if (slug === "chatgpt-plus") {
      for (const row of details) {
        assert.doesNotMatch(row.sourceTitle, /单次短效验证|工具链的?源码|套餐升级额度|卡密对应\s*1U额度|GPlus套餐(?:天|周|月|季|半年|年)卡(?:[（(]招代理[）)])?\s*$/i,
          "非订阅商品仍出现在 Plus 详情列表: " + row.id);
      }
    }
    const live = details.filter(o=>canSetPrice(o,slug,o.source));
    counted += live.length;
    report.push({slug, unit:priceUnits.get(slug), eligible:live.length, min:p.lowestPrice, long:p.warrantyLowestPrice,
      title:live[0]?.sourceTitle, longTitle:live.find(o=>o.warranty)?.sourceTitle});
    const stats = catalogData("stats",{slug});
    assert.equal(stats.count, live.length, slug);
    assert.equal(stats.min, p.lowestPrice, slug);
    assert.equal(p.lowestPrice, live[0]?.price ?? null, slug);
    assert.equal(p.warrantyLowestPrice, live.find(o=>o.warranty)?.price ?? null,slug);
    assert.equal(p.nonWarrantyLowestPrice, live.find(o=>!o.warranty)?.price ?? null,slug);
    if (live.length) {
      priced++;
      assert.equal(details[0].id, live[0].id, slug);
      assert.equal(catalogData("lowest",{slug}).price, p.lowestPrice, slug);
      if (at >= 0) console.log(slug, live.length, p.lowestPrice, p.warrantyLowestPrice, live[0].sourceTitle.slice(0,75));
    } else {
      assert.throws(()=>catalogData("lowest",{slug}), e=>e.status === 404);
    }
  }
  if (at < 0) {
    const slug="chatgpt-plus-recharge";
    const subset = ui.filterProductSummaries("chatgpt",{q:"需要绑卡"}).find(p=>p.slug===slug);
    assert.equal(subset.lowestPrice,null);
    assert.equal(catalogData("stats",{slug}).count,7);
    assert.equal(catalogData("offer",{offerId:"peer-0"}).comparable,false);
    assert.equal(ui.filterProductSummaries("chatgpt",{blocked:new Set(["fixture", ...peers.slice(1).map(s=>s.id)])}).find(p=>p.slug===slug).lowestPrice,null);
    assert.equal(catalogData("lowest",{slug}).price,100);
    assert.equal(catalogData("lowest",{slug,warranty:"false"}).price,101);
    assert.equal(catalogData("lowest",{slug:free.productSlug}).price,0.02);
    assert.equal(catalogData("offer",{offerId:"free-outlier"}).comparable,false);
    assert.equal(counted, good.length+6+peers.length);
  }
  const reportArg = process.argv.indexOf("--report");
  if (reportArg >= 0) writeFileSync(resolve(cwd, process.argv[reportArg+1]), JSON.stringify(report,null,2), {flag:"wx"});
  console.log("PASS groups="+summaries.length, "priced="+priced, "eligibleLive="+counted, "rows="+snapshot.offers.length);
} finally {
  process.chdir(cwd); Date.now = clock;
  const child = relative(root,resolve(dir));
  if (!isAbsolute(child) && /^radar-compare-[\w-]+$/.test(child)) rmSync(dir,{recursive:true,force:true});
}
