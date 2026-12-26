// Normalize the subject before deciding which service/tier is being sold.
// Do not use shop name, observed price or the reference site's minimum as evidence.
// Shared by the tier recognizer and the independent price evidence pass.
// Do not convert bare G, GP, AI, Plus or a payment channel to a brand.
export function normalizeAliases(text) {
  return String(text ?? "").normalize("NFKC").toLowerCase()
    .replace(/[\u200b-\u200d\ufeff\ufe0f]/g, "")
    .replace(/g[рp][тt]|g1p1t|g[!·._-]+p[!·._-]*t|鸡皮踢|[🐓🐔]pt|\bgtp\b/gu,"gpt")
    .replace(/(?:鸡皮|🐔皮|🐓皮)(?=\s*(?:plus|普拉斯|成品|普号|pro))/g,"gpt")
    .replace(/\boai(?=[^a-z]|plus|pro|$)/g,"openai")
    .replace(/普拉斯|普鲁斯|\bpu(?:lu|l)s\b/g,"plus")
    .replace(/\bcoedx\b/g,"codex").replace(/cluade|克老德|克劳德/g,"claude")
    .replace(/\bgemin\b/g,"gemini").replace(/\b(?:g0rk|gokr|gr0k)\b|哥rok|g\s+ok(?=\s*(?:ultra|super|premium|plus))/g,"grok")
    .replace(/\bperplextiy\b/g,"perplexity").replace(/纸飞几/g,"纸飞机")
    .replace(/接\s*(?:马码?|🐴|🐎|ma(?![a-z])|吗)/g,"接码");
}

export function normalizeSubject(text) {
  return text.replace(/g[._· -]*[r2][._· -]*[0o][._· -]*k|狗r[0o]k|gork|格洛克|xai(?=plus|super|premium|ultra|lite|[^a-z]|$)|gro\*|gro(?=[· -]*x[· -]*cursor|plus|premium|heavy|super|ultra|lite|普号|free)/g, "grok")
    .replace(/g[._· -]*p[._· -]*t/g, "gpt")
    .replace(/克劳德|克老德/g, "claude").replace(/接(?:🐴|🐎|马|ma(?![a-z]))/g, "接码");
}

const smsBrands = [
  ["sms-google", /google|谷歌|gmail|gemini|youtube/],
  ["sms-openai", /openai|gpt|codex/],
  ["sms-paypal", /paypal|贝宝/],
  ["sms-claude", /claude|anthropic/],
  ["sms-cursor", /cursor/],
  ["sms-meta", /meta|muse|facebook/],
  ["sms-instagram", /instagram|threads/],
  ["sms-generic", /telegram|推特|twitter|微软|microsoft|(?<![a-z])tg(?![a-z])/],
];

const mailCode = /接码邮箱|邮箱接码|邮箱验证码|临时邮箱|接信邮箱|单邮箱|接码邮件|邮箱.{0,8}(?:次码|次验证码)|邮箱.{0,5}接码|验证码.{0,6}邮箱/;
const verification = /接码|短信验证|短效验证|实卡验证|一次性全球验证|手机验证|sms验证/;
const gemini = /gemini|googleai|反重力|antigravity/;
const grok = /grok|马斯克|supergro(?![a-z])/;
const gpt = /gpt|g[.· -]*t[.· -]*p|openai|codex|gplus|gpplus/;
const xMembership = /twitter|推特|(?<![a-z0-9])x(?:premium|会员|蓝v)/;
const kiroSizes = { "kiro-pro":1000, "kiro-pro-plus":2000, "kiro-pro-max":5000, "kiro-power":10000 };
const creditAmount = /(\d+)(?:积分|额度|credits|分账号)/g;

function smsProduct(candidate, t) {
  if (mailCode.test(t)) return "email-account";
  if (/gmail邮箱|谷歌邮箱|google个人邮箱/.test(t) && /人机号|申诉|原始手机|2fa/.test(t)) return "gmail-account";
  const targets = smsBrands.filter(([,r]) => r.test(t));
  if (targets.length > 1) return "sms-generic";
  return targets[0]?.[0] ?? candidate;
}

function grokProduct(candidate, t) {
  // "SuperGrok" is a product name; "Grok Super" may be a legacy 30 USD plan.
  // The legacy tier recognizer handles the latter's explicit dollar/month cues.
  const head = t.split(/不?支持|包含|同步|赠送|额度是|可用|对标/)[0];
  if (/plus.*premium.*(?:super|ultra)|premium.*super.*ultra/.test(head)) return "grok-service";
  if (/ultra|heavy/.test(head)) return "grok-ultra";
  if (/supergrok?plus|15x|100(?:美金|美刀|刀)/.test(head)) return "grok-super";
  if (/plus|lite/.test(head)) return "grok-plus";
  if (/premium/.test(head)) return "grok-premium";
  if (/grok.{0,18}super/.test(head) && candidate !== "grok-premium") return "grok-super";
  return candidate;
}

export function resolveSubject(candidate, f) {
  const {t, account, own, recharge, term} = f;
  if (/gfree.{0,8}gmail邮箱|free家宽gmail.{0,35}可用5xteam/.test(t)) return "chatgpt-free-account";
  if (/不是@?gmail|非@?gmail|并非谷歌邮箱/.test(t)) return "email-account";
  if (/gmail/.test(t) && /可作.{0,8}team子号/.test(t)) return "gmail-account";
  if (/^gmail-account$/.test(candidate) && /edu|教育邮箱|大学邮箱/.test(t)) return "education-email";
  if (/^apple-id-account$/.test(candidate) && /租号|下载小火箭|一次性链接/.test(t)) return null;
  if (candidate === "perplexity-account" && /绿色软件|破解版|安卓安装包/.test(t)) return null;
  if (candidate === "chatgpt-pro-500" && /500\d+(?:积分|额度)/.test(t) && !gpt.test(t)) return null;
  if (/minimax|capcut/.test(t) && !/claude|gpt/.test(t)) return null;

  const phone = t.replace(/(?:未|已|没|无需|免|可|支持|自带|赠送?|附赠)接码/g, "");
  if (/赠送?接码/.test(t) && /plus/.test(t) && /卡充|代充/.test(t)) return "chatgpt-plus-recharge";
  if (/^sms-(?!kyc)/.test(candidate)) return smsProduct(candidate, t);
  if (verification.test(phone) && /实卡|一次性全球验证|claude|anthropic|自助接码/.test(phone) &&
    !/普号|成品|账密|密码|注册好|邮箱大师|2fa|json|首登|不保|补款|复接码|接码链接|渠道/.test(t) &&
    /实卡|一次性全球验证|接码|短信验证/.test(phone) && !/席位|团队|车位/.test(t)) {
    return smsProduct("sms-generic", t);
  }
  if (candidate === "sms-kyc" && /普号/.test(t)) return /claud/.test(t) ? "claude-account" : null;
  if (/^claude-account$/.test(candidate) && /codex.*claudemax/.test(t)) return null;
  if (/^(?:gift-card|virtual-card|.*-mirror|.*-kyc)$/.test(candidate)) return candidate;

  if (/^chatgpt-/.test(candidate) || gpt.test(t)) {
    if (/5xteam|team5x/.test(t) && !/claude|长链|提取|工具|教程|可作|可用/.test(t)) return "chatgpt-team";
    if (/学生认证|100(?:美金|刀)认证|优惠码|工具链.{0,4}源码/.test(t) && !account) return "chatgpt-codex-service";
    if (/套餐升级额度|卡密(?:对应|抵扣|兑换)\d+(?:\.\d+)?u额度/.test(t)) return "chatgpt-codex-service";
    if (/招代理.*中转/.test(t)) return "chatgpt-mirror";
  }
  if (/claude/.test(t)) {
    if (/中转/.test(t) && /openai|费率|站内充值/.test(t)) return "claude-mirror";
    if (/kyc服务|订阅kyc/.test(t)) return "claude-kyc";
    if (/环境ip检测|pro.{0,6}5x.{0,6}20x/.test(t)) return "claude-service";
    if (/team(?:pre|高级)席位/.test(t)) return "claude-team-premium";
  }
  if (/supergro(?:k)?heavy额度|gro-image-video|imagine-image/.test(t) && /^grok-/.test(candidate)) return "grok-service";
  if (/cursor/.test(t) && /插件|破解工具/.test(t)) return "cursor-service";
  if (/grok/.test(t) && !/muse|gpt|codex|claude|gemini/.test(t) &&
    /^(?:cursor-(?:plus|pro|ultra)|chatgpt-(?:plus|pro)|grok-(?:premium|plus|super|ultra)|x-twitter-|other-product)/.test(candidate || "other-product")) {
    if (/grok旧版super/.test(t)) return "grok-premium";
    if (/生图额度/.test(t)) return "grok-service";
    return grokProduct(candidate, t);
  }
  if (gemini.test(t) || /谷歌|google/.test(t)) {
    if (/双人共享.*ip|日本ip.*可用gemini/.test(t)) return null;
    if (/扫码服务|三弹扫码|反重力扫码|代扫码|过扫码验证|扫码代验证|反重力 *[二2]验cdk/.test(t)) return "gemini-service";
    if (gemini.test(t) && /资格普号|反重力free号|反重力普号|gemini(?:普号|free号)|普号.{0,16}适合订阅/.test(t)) return "gemini-free-account";
    if (/^gemini-(?:year|recharge|ultra|pro)$/.test(candidate)) {
      if (/家庭组|家庭车|邀请链接/.test(t)) return "gemini-service";
      if (/ultra/.test(t)) {
        const five = /(?<!\d)5[x倍]/.test(t), twenty = /(?<!\d)20[x倍]/.test(t);
        if (five === twenty) return "gemini-ultra";
        return five ? "gemini-ultra-5x" : "gemini-ultra-20x";
      }
      if (/plus/.test(t) && !/gpt|pro/.test(t)) return account && !own ? "gemini-plus-account" : "gemini-plus";
      if (candidate === "gemini-year" && term === 30 && account && /pro/.test(t)) return "gemini-month-account";
    }
  }
  if (candidate === "kiro-power" && /管饱.*每天/.test(t)) return "kiro-mirror";
  if (kiroSizes[candidate] && !recharge && /积分账号|额度成品|积分成品|成品号|账号密码|额度号/.test(t)) {
    const sizes = [...t.replace(/1万积分/g,"10000积分").matchAll(creditAmount)];
    if (sizes.length === 1 && Number(sizes[0][1]) === kiroSizes[candidate]) return "kiro-credits-" + kiroSizes[candidate];
  }
  return candidate;
}

// An assigned category alone is insufficient evidence for setting its price.
export function identityRisk(slug, f, unit, audited) {
  const {t, raw} = f;
  if (/三合一|二合一|组合包|打包版|捆绑|任选|混售|全家桶|组合套餐|多选一|[2-9]\d*件起|[1-9]\d+件起|批量起售|非独享|非完整|随机时长/.test(t)) return "组合或批量商品";
  if (/需自拍|自行.{0,5}人脸认证|需自行申诉|专供台子|租号|下载小火箭|验证码邮箱|接码邮箱|临时邮箱|单邮箱|快餐|接信专用|非本人|生图专用|残号|残血|仅供测试|试用链接|插件|源码|扫码服务|招代理|条件号|速用|按分钟|交付(?:json|josn)|(?:api|json)交付|预付款/.test(t)) return "非完整商品或附加服务";
  if (unit === "单次短信" && (mailCode.test(t) || /(?:[2-9]|\d\d+|[二两三四五六七八九十])次|二接|赠送?接码|可续码|可重复|多平台/.test(t))) return "非单次手机短信";
  if (unit === "单个邮箱" && /子邮|子号|短效|取码|无密码|仅.{0,8}收信|(?<!非)分裂|人机号|需.*申诉|要求绑|要绑定手机|项目费号|wfgmail|验证码|不是gmail|非谷歌|可作.{0,8}team|接码|已注册/.test(t)) return "非标准邮箱";
  if (unit === "单个普号" && /赠送?接码|验证码|接码服务|代注册|半成品|仅链接|试用专用/.test(t)) return "非完整账号";
  if (slug.startsWith("kiro-credits-") && !/kiro/.test(t)) return "缺少 Kiro 证据";
  if (slug.startsWith("kiro-credits-") && /(?:\d|万)[-~至到]|每月|年卡|超额|学生|共享|剩余|随机/.test(t)) return "额度不固定或附条件";
  if (!/月度|年度/.test(unit)) return;
  if (/无账密|没有账密|仅rt|只发rt|rt首登|预订制|需过kyc|需先认证|首充专用|限首充|协议开通|必须新号|必须绑卡|需自备卡|半个月|特殊渠道|优惠开通|折优惠|限时体验|仅可续费|月抛车|多档|不是代充|非充值|非卡充/.test(raw)) return "开通受限或非标准渠道";
  if (/(?:代充|直充|充值).{0,2}成品|成品.{0,2}(?:代充|直充|充值)/.test(t)) return "充值与成品混售";
  if (/^(?:chatgpt|claude)-/.test(slug) && /(?<!\d)5x.{0,8}20x|20x.{0,8}5x|100(?:刀|美金)?[ 、+-]+200(?:刀|美金)?/.test(t)) return "多档混售";
  if (/^gemini-/.test(slug) && /plus.*pro|pro.*plus|pro.*ultra|ultra.*pro|5x.*20x|20x.*5x|家庭|资格/.test(t)) return "非单一 Gemini 订阅";
  if (slug.startsWith("grok-") && /plus.{0,8}premium|premium.{0,8}plus|premium.{0,8}super|super.{0,8}ultra/.test(t.replace(/supergrok/g,"grok"))) return "多档 Grok 订阅";
  if (slug.startsWith("x-twitter-") && (!xMembership.test(t) || grok.test(t) || gpt.test(t))) return "非独立 X 会员";
  if (slug === "chatgpt-team" && /[2-9]\d*x|母号|包车|多人|整车|企业版|高级席位/.test(t)) return "非标准单席位";
  const brand = slug.split("-")[0];
  const expected = {chatgpt:gpt, claude:/claude|anthropic/, grok, gemini, kiro:/kiro/, cursor:/cursor/,
    telegram:/telegram|飞机|tg/, duolingo:/duolingo|多邻国/, perplexity:/perplexity/}[brand];
  // A shelf may disambiguate a concrete plan but must never supply a tier,
  // term, delivery, or override an explicit competing brand.
  const tiers = {chatgpt:/pro(?:100|200|500|5x|20x)|(?:100|200|500)美金|go(?:月|卡|代充)|plus.{0,12}(?:充自己|自号充值)/,
    claude:/max(?:5|20)x|pro月卡/, grok:/premium|super|ultra/, gemini:/ultra(?:5|20)x/,
    cursor:/pro(?:plus|\+)|ultra/,kiro:/pro(?:max|plus|\+)|power/};
  const competitors = [gpt, grok, gemini, /claude|anthropic/, /kiro/, /cursor/, /perplexity/, /duolingo|多邻国/, /telegram/];
  const supported = expected && expected.test(f.shelf ?? "") && tiers[brand]?.test(t) &&
    !competitors.some(re=>re.test(t)) && competitors.filter(re=>re.test(f.shelf)).length===1;
  if (!audited && expected && !expected.test(t) && !supported && !(slug === "chatgpt-team" && /team1x|team普通|team标准/.test(t))) return "平台证据不足";
  if (slug.startsWith("chatgpt-pro-") && /team|business|席位/.test(t)) return "非个人 Pro";
  if (slug === "gemini-recharge" && !/pro/.test(t)) return "未明确 Gemini Pro";
  if (slug.startsWith("cursor-") && /三合一|grok|xai|gro·x/.test(t)) return "非独立 Cursor";
  if (slug === "cursor-pro" && !/pro/.test(t)) return "未明确 Cursor Pro";
}
