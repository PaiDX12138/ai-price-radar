import { partialMonth, productMembership, specialistGroups } from "./catalog-membership.mjs";
import { normalizeAliases, normalizeSubject, resolveSubject, identityRisk } from "./listing-identity.mjs";

// Standard groups are explicit: adding a seed without a price policy is an error.
// One product has exactly one comparison unit. Heterogeneous listings stay searchable.
export const ACCOUNT_VARIANTS = new Map([
  ["cursor-plus", "cursor-plus-account"],
  ["cursor-pro", "cursor-pro-account"],
  ["cursor-pro-plus", "cursor-pro-plus-account"],
  ["cursor-ultra", "cursor-ultra-account"],
  ["grok-plus", "grok-plus-account"],
  ["grok-premium", "grok-premium-account"],
  ["grok-super", "grok-super-account"],
  ["grok-ultra", "grok-ultra-account"],
  ["gemini-ultra-5x", "gemini-ultra-5x-account"],
  ["gemini-ultra-20x", "gemini-ultra-20x-account"],
  ["chatgpt-go", "chatgpt-go-account"],
  ["chatgpt-pro-5x", "chatgpt-pro-5x-account"],
  ["chatgpt-pro-20x", "chatgpt-pro-20x-account"],
  ["chatgpt-pro-500", "chatgpt-pro-500-account"],
  ["claude-pro-month", "claude-pro-account"],
  ["claude-max-5x", "claude-max-5x-account"],
  ["claude-max-20x", "claude-max-20x-account"],
]);

const groups = {
  "月度自号充值": [
    "chatgpt-plus-recharge", ...ACCOUNT_VARIANTS.keys(),
    "kiro-pro", "kiro-pro-plus", "kiro-pro-max", "kiro-power",
    "gemini-recharge", "gemini-plus",
    "x-twitter-premium", "x-twitter-premium-plus", "perplexity-account",
  ],
  "年度自号充值": ["duolingo-super", "telegram-premium"],
  "试用成品": ["chatgpt-plus"],
  "月度独享成品": ["gemini-plus-account"],
  "月度成品号": ["gemini-month-account", ...ACCOUNT_VARIANTS.values()],
  "年度独享成品": ["gemini-year"],
  "月度单席位": ["chatgpt-team", "claude-team-premium", "claude-team-standard"],
  "单个普号": ["chatgpt-free-account", "claude-account", "cursor-free-account", "kiro-free-account", "grok-account", "gemini-free-account"],
  "单个邮箱": ["outlook-account", "gmail-account", "icloud-email", "education-email"],
  "单次短信": ["sms-openai", "sms-paypal", "sms-google", "sms-claude", "sms-meta", "sms-instagram", "sms-cursor"],
  ...Object.fromEntries([1000, 2000, 5000, 10000].map(n => [n+"积分成品", ["kiro-credits-"+n]])),
  "250点直充": ["chatgpt-quota-recharge"],
  "10亿额度成品": ["muse-ai-account"],
  "单个账号": ["apple-id-account", "telegram-account"],
  // No common denomination, tier, service or vendor: do not compare unrelated units.
  "仅展示": [
    ...specialistGroups.map(p => p.slug),
    "chatgpt-plus-shared", "chatgpt-plus-flex-recharge",
    "chatgpt-codex-service", "chatgpt-mirror", "kiro-mirror", "claude-mirror", "gemini-mirror",
    "cursor-service", "kiro-service", "claude-service", "gemini-service", "grok-service",
    "claude-kyc", "sms-kyc", "sms-generic", "kiro-quota-recharge", "gemini-ultra", "gemini-pro", "email-account",
    "suno-account", "dreamina-account",
    "virtual-card", "gift-card", "other-product",
  ],
};
export const priceUnits = new Map(Object.entries(groups).flatMap(([unit, slugs]) => slugs.map(slug => [slug, unit])));

const compact = title => String(title ?? "").normalize("NFKC").toLowerCase()
  .replace(/[\s\u200b-\u200d\ufeff]/g, "").replace(/[【】()[\]，,。|/；;！!]/g, " ");
const span = /(\d{1,4}|一个|一|两|二|三|七|十五|二十|二十五|二十八|三十|半)(个月|月|年|天|日|小时|分钟|周|h)/g;
const cn = {一:1,一个:1,两:2,二:2,三:3,七:7,十五:15,二十:20,二十五:25,二十八:28,三十:30,半:0.5};
const factor = {年:365,个月:30,月:30,周:7,天:1,日:1,小时:1/24,h:1/24,分钟:1/1440};
function days(n, unit) { return (cn[n] ?? Number(n)) * factor[unit]; }

// "质保订阅" names the object, not the duration; never infer length from "全程".
export function warrantyInfo(title) {
  const text = compact(title).replace(/不质保封号|不保封号|封号(?:不保|不质保|无质保)/g, " ");
  if (/无质保|没有质保|没质保|不质保|不保(?!证)|无售后|不售后|售后不管/.test(text)) return { kind: "none" };
  if (/首登|首次登|保上车|上车质保|仅保开通|只保开通|质保(?:激活|开通|充值成功|登录|直登|到手)/.test(text)) return { kind: "initial" };
  const lengths = [];
  // A guarantee range is only as strong as its lower bound.
  for (const m of text.matchAll(/(?:质保|保修|保障|保)(?:订阅)?(\d+)[-~至到](\d+)(个月|月|天|日|小时|周|h)/g)) {
    lengths.push(days(Math.min(+m[1], +m[2]), m[3]));
  }
  for (const m of text.matchAll(span)) {
    const left = text.slice(0,m.index);
    const right = text.slice(m.index + m[0].length);
    if (/(?:质保|保修|保障|保)(?:掉订阅|订阅|封号|账号|稳定|时长|期)?[:：]?$/.test(left) ||
      /^(?:质保|保修|售后)(?!\d)/.test(right)) lengths.push(days(m[1],m[2]));
  }
  if (!lengths.length) return { kind: "unknown" };
  const duration = Math.floor(Math.min(...lengths));
  const limited = /仅保封号|只保封号|有条件|不保订阅|订阅不保|仅保登录/.test(text) ||
    (/质保封号|封号质保/.test(text) && !/质保订阅|保订阅\d/.test(text));
  return { kind: limited ? "limited" : duration >= 15 ? "long" : "short", days: duration };
}

function termDays(text) {
  // The seller's account age is not the buyer's remaining entitlement.
  text = text.replace(/(?:已稳定|已存活|已使用|号龄|注册已满|已养号)[:：]?(?:\d+|一个|一|三十)(?:个月|天|日|月|年|周)|(?:\d+|一个|一|三十)(?:个月|天|日|月|年|周)(?:号龄|老号)/g, " ");
  // Remove warranty, dated announcements and fulfilment speed before reading entitlement.
  if (/\d+[-~～至到]\d+(?:个月|天|月|日|周|年)|\d+\.\d+个月/.test(text)) return null;
  const clean = text.replace(/(pro|codex)(100|200|500)(?=月卡)/g, "$1 ")
    .replace(/(?:质保|保障|保修|售后|保)(?:订阅|封号|账号|稳定|期)?[:：]?(?:\d+|一个|一|两|三|十五|三十|半)(?:个月|月|年|天|日|小时|分钟|周|h)/g, " ")
    .replace(/(?:\d+|一个|一|三十|十五)(?:天|日|个月|月|年|小时|h)(?:质保|保修|售后|保订阅|保封号)(?!\d)/g, " ")
    .replace(/(?:20\d\d年)?\d{1,2}月\d{1,2}[日号]/g, " ");
  const periods = new Set();
  if (/年卡|包年|年付|年费/.test(clean)) periods.add(365);
  if (/(?<![半季])月卡|包月|月付|月度|整月|月费|单月|(?<![半季本当首每次上个\d])月成品(?:号|账号|帐号)/.test(clean)) periods.add(30);
  if (/季卡|季付|季度|半年|半月|周卡|日卡|天卡|日抛|周抛|小时卡/.test(clean)) return null;
  for (const m of clean.matchAll(span)) {
    if (/小时|h|分钟/.test(m[2])) {
      if (!/^(?:有效|使用|体验|到期|租)/.test(clean.slice(m.index + m[0].length))) continue;
    }
    if (/天|日/.test(m[2]) && /^(?:有效期内下单|内到账)/.test(clean.slice(m.index+m[0].length))) continue;
    const n = days(m[1],m[2]);
    periods.add(n === 360 ? 365 : n);
  }
  return periods.size === 1 ? [...periods][0] : null;
}

const serviceSlug = {chatgpt:"chatgpt-codex-service", claude:"claude-service", cursor:"cursor-service",
  gemini:"gemini-service", kiro:"kiro-service", grok:"grok-service"};
const foreignPlus = /京东|百度网盘|网盘会员|腾讯视频|爱奇艺|优酷|芒果tv|playstation|psplus|nintendo|disney|notion|网易云|夸克|美团|淘宝|wps|office365/;
const sellerAccount = /提供账号|发账号|送账号|给账号|已开通账号|独立账号|账号交付|(?<!半)成品(?:号|账号|帐号)?|专供账号|独享(?:号|账号|帐号)|账密|帐密|带邮箱|速刷号|临期号|网页独享|可换绑|修改密码|可改密|账[号户][\- ]?密码|交付账[号户]|到手改密/;
const self = /(?:充|开通|代开|升级)(?:入|至|进|到|给)?(?:您|你|本人|自己|自有|个人|原)(?:的)?(?:账|帐)?号|自备(?:账|帐)?号|自号(?:充|开通)/;
const charge = /代[充冲开]|直[充冲]|卡[充冲]|官[充冲]|[充冲]值|代付|续费代开|登录开通|原号续费/;
const shared = /拼车|合租|共享|共用|家庭组|家庭车|多人|[一二三四五六七八九十两\d]+人(?:车|团|拼|用|位)|车位|分租/;
const service = /优惠码(?:有效性)?(?:检测|查询)|检测(?:服务|工具|次数)|仅(?:售|卖)?(?:教程|工具|链接|脚本)|提链(?:工具|服务)|代提链接|代过认证|代绑卡|激活链接|提取支付链接|扫码\d+次/;
const discount = /半价|优惠号|折扣号|试用|体验|学生(?:优惠|认证|权益)|首月优惠|新客|新用户|免费领取|(?<!\d)0元购|(?<!\d)0刀/;
const negative = /(?:非|不是|并非|不走|不支持|无)(?:官方|官网|官充|正价|正规|真实付费)/;
const qualifier = /资格账?号|须有资格|需有资格|仅续费|续费专用|需新号|限定账号|指定账号|须账号为free|半成品|未激活|未开通|仅限|限新|新用户专|需要绑卡|需绑卡|自备卡|自行绑卡|优惠码|兑换资格|待激活|有条件|仅限新号/;
const risky = /退款流|押金|补差|定金|订金|尾款|短租|出租|租赁|临期|速刷|日抛|限时号|随机天|盲盒|测试商品|不要拍|别拍|勿拍|联系卖家改价|改价链接|购买须知|教学|攻略|检测服务|号池|仅反代|反代专用|中转站|镜像站|api(?:key|额度|余额|卡密)|代退款|返现后|预售|(?<!无需)(?:预订|预定|预购)|没货登记|到货通知|缺货登记/;
const multiple = /席位[×x*][2-9]|(?:[二三四五六七八九十两]|[2-9]\d*)人份|(?:[2-9]|\d{2,})(?:个号|个账号|个邮箱|个帐号|个账户|个席位|席位|个装|件套|份装|枚卡密|次接码|个一组|个一起|个起|封邮件|个打包)|批量起售|起拍|起购|起售|搭售|套餐任选|多规格|多档可选|全家桶/;

export function analyzeListing(title, category) {
  const raw = normalizeSubject(compact(normalizeAliases(title)));
  const shelf = normalizeSubject(compact(normalizeAliases(Array.isArray(category) ? category.join(" ") : category)));
  const t = raw.replace(/(?:非|不含|不是|不提供|并非|不支持|拒绝)(?:成品号?|共享|拼车|合租|半价|试用|体验|日抛|临期|短租|速刷|资格号|镜像站|中转站|家庭组|api|号池|代充)/g," ")
    .replace(/(?:自带|赠送|附带|附送|含|送|附)教程/g," ").replace(/(?:无需|不用|免)绑卡/g," ");
  const account = sellerAccount.test(t.replace(/(?:不|无须|无需)提供账号/g," ")) || (/(?<!无)kiro/.test(t) && /积分账号|额度号/.test(t)) ||
    /plus.{0,5}老号/.test(t) && /桌面已绑|已绑手机|可改密|账密|2fa/.test(t) ||
    (/带邮箱接码链接/.test(t) && /成品/.test(shelf) && /gpt|openai/.test(t) && /plus/.test(t)) ||
    /(?:账号|帳號|帐号|邮箱)[. ·—-]{0,8}密码|[账帐][-— ·]{1,6}密|(?:发货|提供|交付)(?:邮箱|账号).{0,6}2fa/.test(t);
  const own = self.test(t);
  const seat = /席位|车位|子号|邀请上车|拉入团队|团队邀请|自动拉/.test(t);
  const share = shared.test(t) || /多人使用|团购|共租|车队|同享|人均|合用|合购|拼单|拼团|人共享/.test(t);
  const recharge = own || charge.test(t) || /原号开通|自号开通/.test(t);
  const off = discount.test(t);
  const neg = negative.test(t);
  const official = !neg && /正价|官方(?:订阅卡充|直充|充值|代充|卡充|渠道|正规)|官网(?:直充|充值|代充|渠道)|正规(?:充值|代充|卡付)|真实付费|官充|菲区卡充/.test(t.replace(/([直卡代官])冲/g,"$1充"));
  return {raw, t, shelf, account, own, seat, share, recharge, off, neg, official, service: service.test(t),
    term:termDays(t), warranty:warrantyInfo(title)};
}

// Resolve delivery *after* the legacy tier recognizers; don't let a brand match win by itself.
export function refineProduct(candidate, f) {
  const { t, account, shelf } = f;
  // Guard explicit service-only listings before applying account or tier rules.
  if (/^(?:chatgpt|claude|grok|kiro|cursor|gemini)-/.test(candidate ?? "") &&
      /^(?:仅售|只卖|仅提供|只提供)(?:教程|脚本|源码|工具|安装包|代绑服务)/.test(t.trim())) {
    return serviceSlug[candidate.split("-")[0]] ?? null;
  }
  if (/^kiropro\+(?:账号|帐号|成品)/.test(t) && !f.own) return "kiro-other-account";
  if (/plus/.test(t) && !foreignPlus.test(t) && !/gemini|grok|claude|cursor|kiro|源码|教程|脚本|工具链|卡密对应/.test(t)) {
    if (!account && /(?:codex)?(?:json|josn)格式|仅反代|反代专用/.test(t)) return "chatgpt-mirror";
    if (!account && /原号.{0,8}(?:自助|自动)?秒充/.test(t) && trialBrand(t,shelf)) return "chatgpt-plus-flex-recharge";
    if (!candidate && /gplus/.test(t) && /卡充月卡/.test(t) && /codex/.test(t) && !/团队|team|pro\d/.test(t)) return "chatgpt-plus-flex-recharge";
    if (/(?:json|josn)卡密/.test(t) && !account) return "chatgpt-mirror";
    if (!(candidate === "chatgpt-plus-recharge" && f.official) && /卡密/.test(t) && /菲律宾|[充冲]自己|[充冲]本人/.test(t) && !account) return "chatgpt-plus-flex-recharge";
  }
  // A code sold separately is not the same thing as an already verified account.
  if (!account && /(?:codex|openai|gpt)/.test(t) && /接码.{0,12}(?:配套|服务|单次|自动|次码)|接码.{0,24}配套使用|(?:单独|单次|短效)接码/.test(t)
      && !/已接码|未接码.{0,4}成品|邮箱接码|代充|充值/.test(t)) return "sms-openai";
  if (/plus/.test(t) && /^(?:gmail-account|email-account|icloud-email|outlook-account|email-code|sms-openai|other-product)$/.test(candidate ?? "other-product")
      && !/半成品|接码服务|不提供账号|注册专用|仅邮箱|仅接码|仅售|用于注册|工具|教程|源码|资格|代充|充值|团队|team|非plus|支持注册|普号|白号|free|拼车|镜像|反代|pro\d|gemini|grok|claude|cursor|kiro/.test(t)
      && (account || /(?:自带|附带|带)邮箱接码链接/.test(t) && /成品/.test(shelf))
      && trialBrand(t,shelf)) return plusDelivery("chatgpt-plus",f);
  const subject = resolveSubject(candidate, f);
  return productMembership(refineDelivery(subject, f), f, ACCOUNT_VARIANTS);
}

function refineDelivery(candidate, f) {
  const platform = candidate?.split("-")[0];
  if (/^(?:gmail-account|outlook-account|icloud-email)$/.test(candidate) && /(?:注册|后缀|邮箱).{0,10}(?:gfree|gptfree)|gfree账号/.test(f.t)) return "chatgpt-free-account";
  if (/^(?:gmail-account|outlook-account|icloud-email)$/.test(candidate) && /github.*(?:新注册账号|成品号|账号出售)/.test(f.t)) return null;
  if (candidate === "gemini-pro" && /visa卡|信用卡|虚拟卡/.test(f.t) && /仅用于|绑卡专用/.test(f.t)) return "virtual-card";
  if (platform === "chatgpt" && foreignPlus.test(f.t) && !/chatgpt|openai|codex/.test(f.t)) return null;
  if (platform === "chatgpt" && /普号.*资格号|资格号.*普号/.test(f.t) && !/续费|代充/.test(f.t)) return "chatgpt-free-account";
  if (f.service && !f.account && serviceSlug[platform] && !/mirror|quota|kyc/.test(candidate)) return serviceSlug[platform];
  if (candidate === "chatgpt-plus" || candidate === "chatgpt-plus-recharge") return plusDelivery(candidate, f);
  if (ACCOUNT_VARIANTS.has(candidate) && f.account && /成品号.*账号代充/.test(f.t)) return null;
  if (ACCOUNT_VARIANTS.has(candidate) && f.account && !f.own) return ACCOUNT_VARIANTS.get(candidate);
  return candidate;
}

// Route the item being sold, not a product mentioned as a prerequisite or
// comparison. This decides list membership, independently of price eligibility.
function plusDelivery(candidate, f) {
  const {t, raw, account, share, recharge, own, neg, off} = f;
  if (!account && !recharge && /免费资格|试用资格号|仅售资格|仅资格|优惠资格号/.test(t)) return "chatgpt-qualification";
  if (/visa充值卡|mastercard充值卡/.test(t)) return "virtual-card";
  if (/源码|源代码|工具链|脚本出售|代提链接|每张卡密对应/.test(t)) return "chatgpt-codex-service";
  if (/单次短效验证|实卡验证|短信接码服务/.test(t) && !account) return "sms-openai";
  // Generic GPlus package names do not establish either an account or a
  // mirror. Confirmed mirror URLs / shop categories were handled upstream.
  if (/g[._· -]*plus套餐(?:天|日|周|月|季|半年|年)卡/.test(t) && !account && !own) return null;
  const subject = t.replace(/(?:不是|并非|非|不含|不支持|区别于|不同于|可升级)(?:team|团队版)/g, "");
  if (/team/.test(subject)) {
    if (/plus(?:平替|同款额度|额度)|额度.{0,5}plus|team(?:空间|号|席位|订阅|子号|独享)|team\d+x/.test(subject)) return "chatgpt-team";
    if (/team[ +、或-]+plus|plus[ +、或-]+team/.test(subject)) return null;
  }
  if (/(?:仅|只)(?:限|能|供|可|支持|用于)?反代|反代专用|仅rt|仅发(?:送)?(?:rt|json)|仅提供sub2|无账密|不带[账帐]密/.test(t)) return "chatgpt-mirror";
  if (share) return "chatgpt-plus-shared";
  if (account && !own) return "chatgpt-plus";
  if (candidate === "chatgpt-plus-recharge" && !neg && !off) return candidate;
  if (recharge || /半价(?:开通|卡付)|自助订阅|续费专用/.test(t)) return "chatgpt-plus-flex-recharge";
  // A seller's Plus shelf alone cannot turn an unrelated card or vague
  // channel description into a subscription.
  if (!/p[.· _-]*l[.· _-]*u[.· _-]*s|普拉斯|普鲁斯/.test(raw)) return null;
  return "chatgpt-plus";
}

function trialBrand(t, shelf) {
  if (foreignPlus.test(t) || /(?:grok|gemini|claude|googleai|cursor|kiro|perplexity|supergro|groplus|xai|telegram|psn|appleone|icloud\+|youtube)/.test(t)) return false;
  if (/chatgpt|gpt|openai|codex|(?:^|[^a-z])g(?:p|家|[.· -]*tp)?[·._ -]*plus/.test(t)) return true;
  if (/grok|gemini|claude|cursor|kiro|googleai|supergro/.test(shelf)) return false;
  // Numeric shelves on 16688 convey no brand. Require the complete
  // account + bound desktop + web delivery signature, not "Plus" alone.
  const bound = /plus.{0,5}老号/.test(t) && /桌面已绑/.test(t) && /网页/.test(t) &&
    /可反代/.test(t) && !/仅反代|仅网页|工具|教程|脚本|解决方法|仅发|中转/.test(t);
  return bound || /gpt|codex|openai|g[.· -]*plus/.test(shelf) ||
    /(?:已|未|没|需|要)接码|未接phone|已过手机验证|未绑手机|未做验证|(?:已绑|没绑)📱/.test(t) ||
    /(?:ic|icloud)邮箱/.test(t) && /2fa/.test(t) && /独享/.test(t) && /成品/.test(t) ||
    /pix(?!el)|upi|ideal/.test(t) && /首登|2fa|老号|成品号/.test(t);
}

function trialReasons(f, audited) {
  const {shelf, account, recharge, share, own, seat} = f;
  // A mail access add-on is not the API product. Require independent
  // account delivery evidence; never erase a second, standalone API signal.
  const t = account && /成品(?:号|账号|帐号)|[账帐][-— ·]{0,6}密|账号密码/.test(f.t) &&
    !/(?:仅|只|单独)(?:发|提供|含|给|交付|带)?邮箱/.test(f.t)
    ? f.t.replace(/邮箱\s*api(?=\s*(?:$|丨|质保|保\d))/g,"邮箱")
    : f.t;
  const reasons = [];
  // A short guarantee and an unspecified term are both valid in this unit.
  // Never infer a month or exclusive access from those signals.
  if (!/plus/.test(t) || (!audited && !trialBrand(t,shelf)) || foreignPlus.test(t)) reasons.push("试用平台证据不足");
  if (/剩余\d+[-~至到]\d+天|体验版.{0,4}\d+分钟|自助激活|含号与激活方式|需自行激活|自行开通|(?:小时|分钟)(?:号|卡|租)|自动续费代开/.test(t)) reasons.push("非即用成品");
  if (!account || recharge || share || own || seat || /(?:非|不含|没有|不带|无)(?:plus|成品|账密)|(?:仅|只)(?:限|能|供|支持|可)?(?:网页|web|rt|json|凭证|反代)|网页(?:专用|号)|纯网页|仅发|只发|接码服务|配套使用|cpa格式|反代专用|邮箱令牌|中转|镜像|代注册|买教程|招代理|拼车|半成品|(?:临期|剩余?|仅剩)\d*天|仅链接|仅资格|资格号|未开通|待激活|需绑卡|优惠码|兑换码|套餐升级|(?:^|[^a-z])pro(?:[^a-z]|$)|team|business|(?:^|[^a-z])go(?:[^a-z]|$)|[充冲]值|卡密|cdk|激活链接|(?:^|[^a-z])api(?:[^a-z]|$)/.test(t))
    reasons.push("非完整试用成品或交付受限");
  return reasons;
}

export function comparisonFor(slug, f, audited = false) {
  const unit = priceUnits.get(slug) ?? "仅展示";
  const { t, account, own, seat, share, recharge, off, neg, official, service, term, warranty } = f;
  const reasons = [];
  const risk = identityRisk(slug, f, unit, audited);
  if (risk) reasons.push(risk);
  const delivery = service ? "service" : seat ? "seat" : account ? "account" : recharge ? "recharge"
    : unit === "单次短信" ? "sms" : /单个/.test(unit) ? "account" : "unknown";
  const access = share ? "shared" : /独享|独用|个人专用/.test(t) || own ? "personal" : "unknown";
  const payment = off ? "discount" : neg ? "unofficial" : official ? "claimed-official" : "unknown";
  if (/账号.*充值|充值.*账号/.test(t) && account && recharge) reasons.push("账号与充值混合");
  if (unit === "仅展示") reasons.push("无统一比价单位");
  if ((account && own) || (off && official) || (neg && /正价|官方直充/.test(t))) reasons.push("交付或付款声明冲突");
  const trial = unit === "试用成品";
  if (trial) reasons.push(...trialReasons(f, audited));
  if (/暂停下单|暂停购买|停止出售|暂不出售|缺货(?:问|请|联系|登记)|无货(?:勿|请|预)|暂时无货|仅供展示|到货再发|库存占位|下单后排队|预留款/.test(t)) reasons.push("非现货");
  if (risky.test(trial ? t.replace(/日抛/g,"") : t) || multiple.test(t) || service || /教程|脚本|安装包|非会员|非订阅/.test(t)) reasons.push("非标准交付或组合商品");
  if (qualifier.test(t) || (!trial && (off || neg || /非代充|非直充|非自号|不可充值|不支持充值/.test(f.raw))) || /不含会员/.test(f.raw)) reasons.push("购买条件或特殊渠道");
  if (/限时使用|使用时长|只保登录|反代专用|仅供|仅支持|需另付|不含订阅|转售|售后补拍|订单补款/.test(t)) reasons.push("使用受限");
  if (share && unit !== "月度单席位") reasons.push("共享或拼车");
  if (/^月度/.test(unit) && (term !== 30 || partialMonth.test(t)) || /^年度/.test(unit) && term !== 365) reasons.push("订阅期限不符或不明");
  if (slug === "perplexity-account" && (!/pro/.test(t) || /max|教育|学生/.test(t))) reasons.push("仅比较 Pro 月充");
  if (unit.endsWith("自号充值") && (delivery !== "recharge" || account || seat)) reasons.push("未确认自号充值");
  if (slug === "chatgpt-plus-recharge" && !official) reasons.push("未明确正价渠道");
  if (unit === "月度成品号" && (delivery !== "account" || !/成品|独享号|独享账号/.test(t) || /仅发货|仅发|只发|凭证|直充.{0,3}成品|成品.{0,3}(?:代充|直充)|代充.{0,3}成品/.test(t))) reasons.push("未确认完整成品号");
  if (unit.endsWith("独享成品") && (delivery !== "account" || access !== "personal")) reasons.push("未确认独享成品");
  if (unit === "月度单席位" && (!seat || /母号|整车|多席|拼车|共享|合租|家庭/.test(t))) reasons.push("非单席位");
  if (unit === "单个普号" && /注册教程|注册服务|注册工具|收购|资格|仅邮箱|仅密码|只提供邮箱/.test(t)) reasons.push("非完整普号");
  if (unit === "单个普号" && (!/普号|白号|free|普通账号|普通号/.test(t) || recharge)) reasons.push("未明确普号");
  if ((unit === "单个邮箱" || slug === "email-account") && /gfree|free账号|free号|gpt|codex|claude|gemini|企业|多域名|混合域名|不可发|只能收|仅收件|仅可收|非@?gmail|二手|注册过|回收号|已注册|非独享/.test(t)) reasons.push("非普通独立邮箱");
  if (unit === "10亿额度成品" && (!account || !/(?<!\d)10亿(?:token|额度|(?= |$))/.test(t) || !/muse/.test(t) || /邀请码|邀请链接|领取|免费拿/.test(t))) reasons.push("非指定额度成品");
  if (slug === "gmail-account" && /edu|教育|校友|学校|workspace/.test(t)) reasons.push("非个人邮箱");
  if (unit === "单个邮箱" && (!/邮箱|mail|outlook|hotmail|icloud|谷歌号/.test(t) || /临时|转发|别名|隐私|接[码马]|接信|租用|秒邮|分钟邮|取件|自定义域|转寄|api|github|专用|free|带注册|自助平台|自动注册/.test(t))) reasons.push("非标准邮箱");
  if (unit === "单个账号" && (!/账号|帐号|成品号|直登|苹果id|appleid|idicloud密保号|icloud密保号|飞机号|telegram号/.test(t) || /已购|会员|协议号|接码|租用|资料包|仅邮箱|验证码|空号|无密码|未激活/.test(t))) reasons.push("非标准账号");
  if (unit === "单次短信" && (!/一次码|一次性|单次|(?<!\d)1次|一次接|一号一码/.test(t) || /长效|长期|重复|多次|包月|租|成品/.test(t))) reasons.push("未明确单次短信");
  if (unit === "250点直充" && (!/(?<!\d)250(?:点|额度|积分)/.test(t) || !recharge || account || /加赠|赠送|额外/.test(t))) reasons.push("额度或交付不符");
  if (/月度|年度/.test(unit)) {
    if (/混售|任选|三选一|二选一|多选一|通用卡|兑换链接|未开通|天体验|时租|日租|周租|月租|折扣价|优惠券|须补款|仅链接|仅资格|订阅资格|\d+小时有效|限时\d+小时|\d+h有效/.test(t)) reasons.push("混售或非完整周期");
    if (/plus.{0,10}pro|pro.{0,10}plus/.test(t) && /^chatgpt-/.test(slug)) reasons.push("多个套餐");
    if (/^gemini-/.test(slug) && /激活链接|家庭组|学生|绑卡|邀请链接|资格|领取|需认证|链接开通/.test(t)) reasons.push("仅链接或附条件开通");
    const subject = t.replace(/不支持(?:grok)?bot[、 ]+cursor(?:[、 ]+build)?/g, " ");
    const brands = [/chatgpt|gpt|codex|openai/, /claude|克劳德/, /cursor/, /kiro/, /gemini|googleai/, /grok/];
    if (brands.filter(r=>r.test(subject)).length > 1 || foreignPlus.test(t)) reasons.push("多品牌冲突");
  }
  const evidence = [sellerAccount, self, charge, shared, service, discount, negative, qualifier, risky, multiple]
    .map(rule => t.match(rule)?.[0]).filter(Boolean);
  return { version: 5, slug, unit, delivery, access, payment, term, warranty, audited, evidence,
    ...(trial && !reasons.length && term === 30 && access === "personal" && !off && !neg && /月卡|月付|包月|月费|(?:1|一)个?月|(?:30|三十)天/.test(t) &&
      !partialMonth.test(t) && !/概率|临期|首月优惠|可能|不保整月|周抛|剩余|日抛/.test(t) ? {monthlyExclusive:true} : {}),
    status: reasons.length ? "excluded" : "eligible", reasons };
}
