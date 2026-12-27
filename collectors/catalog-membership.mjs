// Listing membership is evaluated before comparisonFor(). A stock filter or
// an excluded comparison must never be used to hide a wrong product assignment.
// These groups are intentionally heterogeneous: no synthetic "from" price.
export const specialistGroups = [
  ["github-account","GitHub 成品账号","other","成品账号"],
  ["x-twitter-account","X / Twitter 成品账号","other","成品账号"],
  ["bulk-accounts","批量账号 / 邮箱组合装","other","成品账号"],
  ["verification-pack","多次验证套餐","sms","短信接码"],
  ["chatgpt-qualification", "ChatGPT 优惠资格 / 半成品", "chatgpt", "成品账号"],
  ["chatgpt-pro-shared", "ChatGPT Pro 拼车 / 共享", "chatgpt", "订阅/会员"],
  ["chatgpt-pro-limited", "ChatGPT Pro 短时 / 受限交付", "chatgpt", "订阅/会员"],
  ["claude-remote", "Claude 远程环境 / 租赁", "claude", "辅助服务"],
  ["claude-shared", "Claude 拼车 / 共享", "claude", "订阅/会员"],
  ["cursor-credits", "Cursor 积分 / 限额套餐", "cursor", "订阅/会员"],
  ["kiro-student", "Kiro 学生订阅", "kiro", "订阅/会员"],
  ["kiro-other-account", "Kiro 其他额度 / 非标准成品", "kiro", "成品账号"],
  ["gemini-family", "Gemini 家庭组 / 共享席位", "gemini", "辅助服务"],
  ["gemini-links", "Gemini 兑换 / 激活链接", "gemini", "辅助服务"],
  ["gemini-other-account", "Gemini Pro 其他期限 / 期限未明成品", "gemini", "成品账号"],
  ["gemini-flow", "Gemini / Flow 积分号", "gemini", "成品账号"],
  ["grok-shared", "Grok 拼车 / 共享", "grok", "订阅/会员"],
  ["grok-bundle", "Grok / X / Cursor 联合套餐", "grok", "订阅/会员"],
  ["grok-mirror", "Grok 镜像 / 中转", "grok", "辅助服务"],
  ["email-code", "邮箱收码 / 临时验证", "email", "邮箱/账号"],
  ["muse-ai-invite", "Muse AI 邀请 / 邀请码", "other", "工具账号"],
  ["dreamina-credits", "即梦 / Seedance 算力额度", "other", "工具账号"],
  ...Object.entries({chatgpt:"ChatGPT", claude:"Claude", cursor:"Cursor", gemini:"Gemini", grok:"Grok"})
    .map(([key, name]) => [key+"-unspecified", name+" 订阅（交付未明 / 混合）", key, "订阅/会员"]),
  ["multi-model-mirror", "多平台镜像 / 混合中转", "other", "其他"],
  ["telegram-stars", "Telegram Stars 星星充值", "other", "订阅/会员"],
].map(([slug, name, platform, deliveryType]) => ({slug, name, platform, deliveryType,
  summary: name + "；交付条件或规格不同，独立展示，不参与其他档位的最低价。"}));

const mailbox = /^(?:gmail-account|outlook-account|icloud-email|education-email|email-account)$/;

// Last word on membership, including audited aliases. Only override when the
// advertised deliverable contradicts the proposed category. Never infer a
// replacement paid tier from a denied brand or optional feature.
const deniedBrand = /(?:并非|不是|非|不含|不包含|不提供|不带|无)(chatgpt|gpt|openai|claude|anthropic|cursor|gemini|grok|kiro)(?!官方|官网|正规|原生|直充|代充|渠道|共享|拼车|成品|团队|学生|账号|帐号|邮箱|注册|封号|使用|专用|api|pro|plus|max|ultra|team)/g;
const brands = {gpt:"chatgpt",openai:"chatgpt",anthropic:"claude"};
export function enforceDelivery(slug, raw) {
  const platform = slug?.split("-")[0];
  const t = raw.replace(/\s+/g,"");
  if (/^(?:chatgpt|claude|cursor|grok|gemini|kiro)-/.test(slug)) {
    for (const [,brand] of t.matchAll(deniedBrand)) {
      if ((brands[brand] ?? brand) === platform) return null;
    }
    if (/云托管席位|云机房|云电脑租赁|macmini云|云主机租用|云服务器租赁/.test(t) &&
        /托管|自备(?:静态)?(?:ip|代理)|租用|云电脑|云服务器/.test(t)) {
      if (/codex|chatgpt/.test(t)) return "chatgpt-codex-service";
      if (/claude/.test(t)) return "claude-remote";
      return null;
    }
    if (/(?:grok|grk)(?:ultra|premium|plus|super|heavy)/.test(t) &&
        /(?:附带|含|包含|赠送|包括|内含).{0,22}cursor/.test(t) &&
        !/(?:不含|不包含|不支持|不赠送).{0,15}cursor/.test(t)) return "grok-bundle";
    if (/^gemini-ultra-.*-account$/.test(slug) && partialMonth.test(t)) return "gemini-unspecified";
  }
  if (mailbox.test(slug) || slug==="gemini-free-account") {
    const guide = t.replace(/(?:附送|附带|自带|赠送|附赠|送)(?:改区|注册|使用|登录)?(?:教程|方法|指南)/g,"")
      .replace(/(?:自行|自己|需自己|自助)解决扫码/g,"");
    if (/(?:注册|改区|转区|二次验证|解封|解锁|登录|登陆|找回|换绑)(?:解决)?(?:方法|教程|教学|攻略|指南)|解决方法|问题解决(?:方案)?|扫(?:描二?维?)?码(?:问题)?(?:解决|处理|代过)|解决(?:谷歌|gmail|登录|登陆)*扫码|登录问题处理|代过扫码/.test(guide) &&
        !/(?:附送|附带|赠送|自带).{0,8}扫码/.test(guide)) return null;
    if (/(?:gmail|谷歌邮箱|谷歌号)/.test(t) && /(?:不包|不提供|不含|不支持)(?:反重力|antigravity|gemini)|(?:用于|适合|可用于|制造|注册)(?:反重力|antigravity|gemini)(?:普号|白号|专用|优选)/.test(t) &&
        !/已过反重力|已开通|已验证|gemini(?:pro|plus|ultra)|已绑反重力/.test(t)) return "gmail-account";
  }
  return slug;
}

export const partialMonth = /(?:不满|不足|不到|少于|小于)(?:整月|一个月|一月|1个月|1月|30天|三十天)|(?:仅剩|剩余|剩下)(?:[1-9]|[12]\d)天/;
const freeAccount = /g(?:pt|pp)?[._-]*free|(?:未接码|已接码|接手机码|未绑手机|带rt|at号|生图|可冲plus|codex|2fa|一号一住宅|普通号|普号)/;
const mailDelivery = /邮箱接码|接码邮箱|邮箱.{0,7}(?:次码|次验证码)|验证码.{0,6}邮箱|邮箱.{0,5}验证码|临时邮箱|邮箱短效|单邮箱|邮箱.{0,6}接码登录|gmail.{0,12}专用接码/;
const phoneDelivery = /手机(?:号)?(?:短效)?验证|手机短信|实卡接码|短信接码/;
const loginOnly = /仅(?:发|交付|支持)?(?:rt|json|反代)|无账密|没有账密|不带[帐账]密|只(?:发|能|供)(?:rt|json|反代)|反代专用|(?:json|api|josn)交付|交付(?:json|josn)|纯反代/;
const attachedAccount = /会员(?:账)?号|(?:试用|订阅)账号|\d+天号|首登|长效微软邮箱|现成账号|直登号|账号直登|自带邮箱|母号|(?:邮箱|账号)[-+ ]*密码|带sso|成品|(?:已|未)接码.{0,8}2fa|速刷號/;
const foreign = /githubcopilot|copilotmax|leonardo|(?:^| )minimax|capcut|剪映专业版/;
const service = /防封助手|防封方法|防封咨询|环境检测|环境配置器|自己看不用买|实操指南|无需购买.{0,5}教程|教程.{0,8}勿拍|教程.{0,6}无需下单/;
const grokBundle = /grok[ +]cursor(?:super|ultra|premium|plus)|三合一|全家桶|联合订阅|(?:premium|super|ultra)\+cursor(?:premium|super|ultra)|grok[ ·+]*x[ ·+]*cursor/;
const geminiLink = /(?:订阅|优惠|领取|激活|兑换|开通|专属|月|年)链接|链接(?:开通|兑换|自激活)/;
const geminiAccount = /成品|首登|带rt|老号|2fa|直登|母号|已开通|账号密码|自带邮箱/;
const invite = /邀请码|自助邀请|邀请(?:助力|[·-]?\d+次面值|一次|\d+次|卡密|服务|链接)|代邀请|邀请名额/;
const skuConflict = /(?:100|5x)[ /、+_-]+(?:200|20x)[ /、+_-]+(?:500|50x)|pro[ /、+_-]+5x[ /、+_-]+20x/;

function geminiProduct(slug, f) {
  const {t, account, recharge, term, share} = f;
  if (/个人号|精养尖货|高权gmail/.test(t) && /claude|openai/.test(t) && /gmail/.test(t)) return "gmail-account";
  if (/学生权益帮领|学生权益.*通过率|教程|教学|专业人工协助|如何开启|推广链接|学生优惠资格认证|扫码问题|帮过.{0,15}(?:人脸|验证)|跳码验证/.test(t) && !/附赠教程|送教程/.test(f.raw)) return "gemini-service";
  if (/反重力.{0,8}(?:自助代过|代过验证)|专业扫码|无限扫码|真人代过|扫码代过|谷歌注册扫码|扫码解封|代过人脸|代过二验|代过年龄/.test(t) && !account) return "gemini-service";
  if (/死号|没办法登陆|无法直接登陆/.test(t) && !/不是死号/.test(t)) return null;
  if (slug === "gemini-free-account" || slug === "gemini-mirror") return slug;
  if (/家庭组|家庭车|入家庭|家庭成员|家庭席位|家庭邀请|家庭共享|家庭车位|team子号|车位|拼车|合租/.test(t) ||
    (share && /共享|多人|人车/.test(t))) return "gemini-family";
  if (geminiLink.test(t) && !/成品|首登|会员号|已开通/.test(t)) return "gemini-links";
  if (/flow(?:积分|点数)号|flow积分.{0,5}批发/.test(t) && !/pro|ultra/.test(t)) return "gemini-flow";
  if (/^gemini-ultra-(?:5x|20x)$/.test(slug) && /母号|会员号|首登|rt交付/.test(t) && !recharge) return slug+"-account";
  if (!/^gemini-(?:year|month-account|pro|recharge)$/.test(slug)) return slug;
  if (/激活.{0,4}到自己账号/.test(t)) return "gemini-recharge";
  if (/代充.{0,18}成品号?\+\d+元/.test(t)) return "gemini-unspecified";
  if (/直充.{0,2}成品|代充.{0,2}成品|成品号?.{0,2}代充/.test(t)) return "gemini-pro";
  if (/gemini|googleai/.test(t) && !/pro/.test(t) && /(?:5|20)x/.test(t) && /订阅|套餐|会员|代充/.test(t)) {
    if (/5x/.test(t) && /20x/.test(t)) return "gemini-ultra";
    return "gemini-ultra-" + (/20x/.test(t) ? "20x" : "5x") + (account && !f.own ? "-account" : "");
  }
  if ((recharge || /协议充|代开通|自助开通/.test(t)) && !account && !/母号|带rt/.test(t)) return "gemini-recharge";
  if (slug === "gemini-year" || slug === "gemini-month-account" || (/pro/.test(t) && geminiAccount.test(t))) {
    if (/随机时长|不足1个月|不到一个月|少于一个月|\d+[-~到至]\d+个月/.test(t)) return "gemini-other-account";
    if (term === 30) return "gemini-month-account";
    if (term === 365) return "gemini-year";
    return "gemini-other-account";
  }
  return slug;
}

function resolveDelivery(slug, f, variants) {
  if (!slug || slug === "other-product") return slug;
  const {t, raw, recharge, account, share, own} = f;
  const base = slug.replace(/-account$/, "");
  const platform = slug.split("-")[0];

  // The object sold takes precedence even when a supported plan appears first.
  if (/^(chatgpt|grok|claude|gemini|cursor|kiro)$/.test(platform) && !slug.endsWith("-mirror")) {
    if (/补差(?:价|款)|差价专拍|补款专拍|仅供补款|定金专拍/.test(t) && !/无需补差|免补差|支持.{0,12}补差价升级/.test(t)) return null;
    if (/工具链的?源码|脚本源码|源码出售|仅售教程|教程专拍|环境搭建服务/.test(t) && !/附赠|赠送|自带教程/.test(t))
      return platform==="chatgpt" ? "chatgpt-codex-service" : platform+"-service";
    if (variants.has(base) && !account && !recharge && /仅反代|仅供反代|仅中转|镜像站/.test(t))
      return platform==="cursor" ? "cursor-service" : platform+"-mirror";
  }

  if (slug.endsWith("-mirror")) {
    // Exclude gifts/bonus access; the advertised upstream model isn't always
    // the product. Mixed credits have no single-brand owner.
    const main = t.split(/附赠|赠送|在期赠|额外赠/)[0];
    if ([/openai|gpt|codex/, /claude/, /gemini/, /grok/].filter(re => re.test(main)).length > 1)
      return "multi-model-mirror";
  }
  // The word "资格" says nothing about the brand. Antigravity is not GPT.
  if (/反重力|antigravity|gemini/.test(t) && !/chatgpt|openai|codex|gpt/.test(t)) {
    if (slug === "chatgpt-free-account") return "gemini-free-account";
    if (slug === "chatgpt-plus") return /凭证|带rt|账号|成品/.test(t) ? "gemini-plus-account" : "gemini-unspecified";
    if (slug === "chatgpt-mirror") return account ? geminiProduct("gemini-year", f) : "gemini-mirror";
    if (mailbox.test(slug) && !/不支持反重力|不保反重力/.test(t) &&
      /已过反重力|反重力.{0,12}(?:普号|白号|已验证|带rt|已过码)|反重力资格号/.test(t)) return "gemini-free-account";
  }
  if (slug === "chatgpt-mirror" && /claude/.test(t) && !/gpt|codex|openai|gemini/.test(t)) return "claude-mirror";
  if (platform === "gemini" && /grok|xai/.test(t) && !/gemini|google|反重力/.test(t)) {
    if (grokBundle.test(t)) return "grok-bundle";
    if (/ultra/.test(t)) return account && !own ? "grok-ultra-account" : "grok-ultra";
    return "grok-unspecified";
  }

  // An account supplied with a mailbox is not a standalone mailbox. Likewise
  // a service delivering a code to a mailbox is not a phone SMS.
  if (mailbox.test(slug)) {
    if (/实卡接码|手机短信/.test(t) && /google|gmail|谷歌/.test(t)) return "sms-google";
    if (/free/.test(t) && freeAccount.test(t) && !/grok|kiro|claude|gemini|cursor|注册专用|用于注册/.test(t)) return "chatgpt-free-account";
    if (mailDelivery.test(t) && !phoneDelivery.test(t) && !/附接码|自带接码|接码链接|2fa/.test(t)) return "email-code";
  }
  if (platform === "sms") {
    if (/whatsapp.{0,12}接码/.test(t)) return "sms-generic";
    if (/免接码gfree|g普号.*不支持接码登录|接码free号.*微软邮箱/.test(t)) return "chatgpt-free-account";
    if (/接码free号|接码free.{0,7}带rt/.test(t) && /2fa|带rt/.test(t)) return "chatgpt-free-account";
    if (/已移除手机号/.test(t) && /facebook/.test(t)) return null;
    if (/outlook|hotmail/.test(t) && /空白邮箱|网页取件/.test(t)) return "outlook-account";
    if (/icloud邮箱.*接码登录/.test(t)) return "email-code";
    if (service.test(t)) return /codex|chatg|gpt|gopay/.test(t) ? "chatgpt-codex-service" : null;
    if (/反重力|gemini/.test(t) && /扫码.{0,5}代过|扫码激活|自助代过/.test(t)) return "gemini-service";
    if (slug === "sms-kyc" && /gemini.*pro/.test(t) && /带rt|成品号/.test(t)) return "gemini-other-account";
    if (mailDelivery.test(t) && !phoneDelivery.test(t)) return "email-code";
    if (/telegram|飞机号/.test(t) && /直登|账号|协议号/.test(t) && /接码登录/.test(t)) return "telegram-account";
  }

  if (slug === "telegram-premium" && /星星|stars|星币/.test(t)) return "telegram-stars";
  if (slug === "dreamina-account" && /算力额度|算力卡|按秒计费|seedance.{0,6}额度|每秒计费/.test(t) && !account) return "dreamina-credits";
  if (slug === "muse-ai-account") {
    if (/买教程送成品号|视频教程.{0,8}赠品/.test(t)) return null;
    if (/风控号|烂号/.test(t) && /谷歌账号|gemini/.test(t)) return null;
    if (invite.test(t) && !/成品|账密|已开通/.test(t)) return "muse-ai-invite";
  }
  if (slug === "virtual-card") {
    if (/中转站|中转额度|号池余额/.test(t) && !/visa|mastercard|虚拟卡/.test(t)) return /plus|gpt|codex/.test(t) ? "chatgpt-mirror" : null;
    if (/教程/.test(t) && !/附赠|送教程|附教程/.test(raw)) return /plus|gpt|gp替/.test(t) ? "chatgpt-codex-service" : null;
  }
  if (/^(?:chatgpt|grok|claude|gemini|cursor|kiro)$/.test(platform) && foreign.test(t) && !/对标|支持copilot/.test(t)) return null;
  const bundle = t.replace(/(?:非|不含|不支持|不是|不包含)(?:最新)?(?:三合一|全家桶)/g, "");
  if (/grok|xai|gro克|[· ]x[· ]cursor|premium *\+ *cursor/.test(t) && grokBundle.test(bundle) &&
    /^(grok|cursor|chatgpt)$/.test(platform) && !/chatgpt|codex/.test(t)) return "grok-bundle";

  if (platform === "claude") {
    if (variants.has(base) && /(?:gpt|openai)[ /、+]+claude|claude[ /、+]+(?:gpt|openai)/.test(t)) return "claude-unspecified";
    if (/远程(?:发|连|美国|实体|环境)|独享mac服务|海外机房|租赁/.test(t)) return "claude-remote";
    if (service.test(t)) return "claude-service";
    if (slug === "claude-kyc" && /普号|白号|普通账号|free号/.test(t) &&
      !/代过|自备|需提供|协助|认证服务|验证服务/.test(t)) return "claude-account";
    if (slug === "claude-account" && /过门户验证|claude门户验证|门户验证代过/.test(t) && !/已过|普号|成品|白号|账号|邮箱|账密/.test(t)) return "claude-kyc";
    if (/^claude-pro-/.test(slug) && /protonma(?:il|li)/.test(t) && !/claudepro(?!ton)|pro会员/.test(t)) return "claude-account";
    if (variants.has(base) && share) return "claude-shared";
    if (variants.has(slug) && /日抛|速刷|临期|只保首登/.test(t) && !recharge) return variants.get(slug);
  }
  if (platform === "gemini") return geminiProduct(slug, f);
  if (platform === "kiro") {
    if (/kiro/.test(t) && /学生账号|学生版|学生号|kirostudent|学生认证账号/.test(t) && !/教程|仅认证/.test(t)) return "kiro-student";
    if (/kirofree|kiro普号/.test(t) && /订阅专用|固定50额度/.test(t)) return "kiro-free-account";
    if (/^kiro-(?:pro|power)/.test(slug) && /\d+[-~]\d+分|(?:积分|额度)账号/.test(t) && !recharge) return "kiro-other-account";
    if (/^kiro-credits-/.test(slug) && /每月|随机超额|年卡/.test(t)) return "kiro-other-account";
  }
  if (platform === "cursor" && variants.has(base) && /\d+(?:积分|额度)/.test(t) && !recharge) return "cursor-credits";
  if (platform === "grok") {
    if (/号池站|国内直连|网页镜像|中转站/.test(t) && !account) return "grok-mirror";
    if (variants.has(base) && share) return "grok-shared";
    if (/premium=plusx?4|premium.{0,2}plus.{0,2}4倍/.test(t)) return account ? "grok-premium-account" : "grok-premium";
  }

  if (platform === "chatgpt") {
    if (slug === "chatgpt-free-account" && /半价|资格|名额|半成品/.test(t)) {
      if (/plus/.test(t) && /半价充值卡|资格号加充值|资格专用.{0,4}直充|须半价资格|资格号代充|先买资格号|自己准备资格/.test(t) &&
        !/无代充|不代充|不是代充|非代充/.test(t)) return "chatgpt-plus-flex-recharge";
      if (/资格|半成品|半价名额/.test(t)) return "chatgpt-qualification";
    }
    if (slug === "chatgpt-team" && loginOnly.test(t) && !/可网页|支持网页|可登录网页/.test(t)) return "chatgpt-mirror";
    if (/学生认证成品号/.test(t) && /sheerid/.test(t) && !/gpt|codex|plus/.test(t)) return null;
    if (slug === "chatgpt-codex-service" && /plus/.test(t) && /自助开通|半价直充/.test(t) && !/工具|教程|源码|脚本|代提|链接|检测|扫码/.test(t)) return "chatgpt-plus-flex-recharge";
    if (slug === "chatgpt-plus-recharge" && /plus8(?:美金|刀|\$)/.test(t) && !/gpt|codex|openai/.test(t)) return null;
    if (/^chatgpt-pro-/.test(slug)) {
      if (/business.*team|teampro|business高级月会员/.test(t)) return "chatgpt-team";
      if (share) return "chatgpt-pro-shared";
      if (skuConflict.test(t)) return "chatgpt-unspecified";
      if (loginOnly.test(t) || /json满额度|速刷|短租|日抛|临期|小时抛|分钟速用/.test(t)) return "chatgpt-pro-limited";
      if (variants.has(slug) && !recharge && /号开的|已开通|剩余\d+天|首登|手搓|现号|成号/.test(t)) return variants.get(slug);
    }
    if (slug === "chatgpt-plus" && /(?:cpa|sub2?).{0,10}json文件|^gplusrt版本/.test(t) && !/网页|账密/.test(t)) return "chatgpt-mirror";
  }
  if (variants.has(slug) && !recharge && !own && attachedAccount.test(t)) return variants.get(slug);
  return slug;
}

// The legacy scorer can establish a tier from a bare "Pro 20x", but a
// recharge listing must also have an actual recharge or activation cue.
// Unspecified offers keep their original title/brand and remain searchable.
const activation = /协议充|自助充|卡付|卡密|cdk|充自己|充本人|开通|自助兑换|激活码|订阅码|充值码|续费|实充|正价卡|可充|能充|包充|帮充|可覆盖|卡冲|首冲|首充|代开|代付|直付|秒[充冲]|充入|充进|官付|官方(?:正规)?流水|一卡一付|一卡一充|兑换码|激活到/;
export function productMembership(candidate, f, variants) {
  const slug = resolveDelivery(candidate, f, variants);
  if (!slug) return null;
  if (variants.has(slug) || /^(?:gemini-(?:recharge|plus)|chatgpt-plus-recharge)$/.test(slug)) {
    if (!f.recharge && !activation.test(f.t)) return slug.split("-")[0]+"-unspecified";
  }
  return slug;
}
