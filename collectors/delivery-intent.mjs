// Final, title-only arbitration. A shelf, legacy assignment or URL allowlist
// may help disambiguate a brand, never override the actual unit being sold.
const services = {
  chatgpt:"chatgpt-codex-service", claude:"claude-service", cursor:"cursor-service",
  kiro:"kiro-service", grok:"grok-service", gemini:"gemini-service",
};
const sms = {chatgpt:"sms-openai",claude:"sms-claude",cursor:"sms-cursor",gemini:"sms-google",
  gmail:"sms-google",muse:"sms-meta"};
const mirrors = {chatgpt:"chatgpt-mirror",claude:"claude-mirror",gemini:"gemini-mirror",
  grok:"grok-mirror",kiro:"kiro-mirror"};
const standalone = /成品(?:号|账号)?|(?:提供|交付|独享|现成)账[号户]|账号密码|账密|已开通|首登|2fa|直登号/;
const mixed = /(?:代充|直充|自号充值)(?:及|或者|或|和|[+、/|])成品|成品(?:号|账号)?(?:及|或者|或|和|[+、/|])(?:代充|直充|自号充值)/;
const code = /激活码|订阅兑换码|月卡兑换码|自助兑换卡|会员兑换码/;
const replacement = /(?:仅售|单卖|专拍|专用)?(?:差价补款|订单补款|补差链接|差价链接|售后补拍|退款专拍|定金链接|运费补差)|^(?:补差价|补款|差价|运费)(?:链接|专拍|$)/;
const education = /仅售教程|买教程送|售卖教程|教学视频|教程专拍|教程出售|脚本源码|工具链源码|源码出售|源码下载|一键开通脚本|注册脚本|自动注册工具|开通工具包|账号提取器|(?:注册|续费|充值|开通|代充|解封|激活|过验证|绑卡|解锁)(?:详细)?(?:教程|教学|攻略|方法|指南)/;
const phone = /(?:手机|实卡|号码|短信)(?:短效|单次|接收)?(?:验证(?:码)?|接码)|接收验证码|(?:过|自助|代过)手机验证|接码(?:次卡|卡密|服务|专用|兑换码)/;
const perUse = /(?:\d+|单|一)次(?:卡|码|验证|接码)?|cdk|卡密|自助兑换|可重复接码|按次|单次|短效/;
const verifyBrand = /gpt|codex|openai/;

export function deliveryIntent(slug, title) {
  const raw=String(title??"").normalize("NFKC").toLowerCase()
    .replace(/[✋🖐🤚]/gu,"手").replace(/接[馬马]/g,"接码").replace(/帳|帐/g,"账")
    .replace(/[\u200b-\u200f\ufe0f\s._·—-]/g,"");
  const t=raw.split(/另有|另售|另购|其他商品请|更多商品请|其他套餐请/)[0] || raw;
  const brand=slug?.split("-")[0];
  const service=services[brand]??null;
  const account=standalone.test(t.replace(/(?:不含|不发|不提供|非|无)(?:成品(?:号|账号)?|账密|账号密码|2fa)/g,""));
  const activation=code.test(t.replace(/(?:非|不是|无需|不含|不发)(?:激活码|订阅兑换码|月卡兑换码|自助兑换卡|会员兑换码)/g,""));
  if (replacement.test(t) && !/免补|无需补/.test(t)) return null;
  // The order matters: a course including an account is not an account
  // including instructions. Apply before any platform-specific alias.
  if (/仅售(?:教程|源码|脚本)|买教程送|(?:教程|源码|教学视频)(?:附赠?|赠送?|送|含)(?:一个)?(?:成品|账[号密])|(?:教程|源码)专拍/.test(t))
    return service;
  if (/muse/.test(t) && /邀请码|代邀请服务|自助邀请/.test(t) && !account) return "muse-ai-invite";
  if (/邮箱(?:验证|接码|收码)/.test(t) && perUse.test(t) && !account) return "email-code";
  if (phone.test(t) && perUse.test(t) && !account && !/邮箱|虚拟卡|visa|mastercard|免手机验证|无需手机验证/.test(t)) {
    if (/^sms-/.test(slug)) return slug;
    if (verifyBrand.test(t)) return "sms-openai";
    if (sms[brand]) return sms[brand];
  }
  const guide=t.replace(/(?:附|含|带|提供|赠|送|配)(?:有|赠|带|送)?(?:详细|使用|图文|小白|激活|注册|登录|开通|充值|续费|绑卡)*教程/g,"");
  if (education.test(guide) && (!account || /仅售|不含账号|买教程送|源码出售/.test(t))) return service;
  if (/api(?:网站|站点|平台)?\d*(?:美元|刀)?余额|支持模型.{0,18}(?:codex|claude|gpt)/.test(t) &&
      /余额|兑换码|点数卡/.test(t) && !account) {
    const brands=[/codex|openai|gpt/,/claude|anthropic/,/gemini/,/grok/,/kiro/];
    if (brands.filter(re=>re.test(t)).length>=2) return "multi-model-mirror";
    return mirrors[brand]??slug;
  }
  if (!slug || slug==="other-product" || /^sms-/.test(slug)) return slug;
  if (/代注册服务|代申诉|代解封|代找回|代改区服务|代解锁服务|账号解封服务|账号检测服务|账号找回服务/.test(t)
      && !/非代注册|不是代注册|无需代注册|附带|赠送/.test(t) && !account) return service;
  if (/^(?:gmail|icloud|outlook|education|email|apple|telegram)-/.test(slug) &&
      /代注册|改区服务|自助解锁|解锁链接/.test(t) && !/非代注册|不是代注册|无需代注册/.test(t) && !account) return null;
  if (/^(telegram|apple|dreamina|muse|suno|duolingo|perplexity|x)-/.test(slug) &&
      /代开通教程|开通链接提取|涨粉服务|代刷粉|代过验证|买号教程|安装包|充值工具|会员教程/.test(t) && !account) return null;
  if (!service) return slug;
  if (mixed.test(t) && !/非代充|不是代充|不含代充/.test(t) &&
      !/^claude-team-|^chatgpt-team$/.test(slug)) return brand==="kiro" ? "kiro-service" : brand+"-unspecified";
  if (brand==="chatgpt") {
    if (/plus.{0,10}(?:升级|升到|升为|转成)pro(?:服务|代办|差价)|套餐升级额度|升级专拍/.test(t) &&
        !/可升级|支持升级/.test(t)) return service;
    if (/^(?:chatgpt-plus|chatgpt-free-account)$/.test(slug) &&
        /试用资格|半价资格|资格链接|仅售资格|资格专用|领取资格/.test(t) &&
        !/无资格|无需资格|不含资格|非资格|已开通|已激活|已订阅|代充|卡充|续费/.test(t) &&
        (!account || /仅售|非成品|只含|at号带|需自备卡/.test(t))) return "chatgpt-qualification";
    if (slug==="chatgpt-plus" && /余额|额度码|充值点数/.test(t) && !account) return service;
    if (slug==="chatgpt-plus" && activation && !account) return "chatgpt-plus-flex-recharge";
  }
  if (brand==="claude" && /(?:claude|克劳德)(?:pro|max|ultra)/.test(t) &&
      /代充|直充/.test(t) && /成品号?\+?\d+元/.test(t)) return "claude-unspecified";
  if (/-account$|^chatgpt-plus$|^gemini-year$|^kiro-credits-/.test(slug)) {
    if (activation && !account)
      return brand==="gemini" ? "gemini-links" : service;
    if (/仅限反代|只发json|仅发json|反代专用|中转站余额|api额度包|仅供反代|api专用/.test(t) &&
        !/非反代专用|不支持反代|不限反代/.test(t)) return mirrors[brand]??service;
    if (/代解封|代申诉|辅助注册|代改绑|升级服务|解锁服务|账号检测服务|代注册服务/.test(t) && !account) return service;
  }
  return slug;
}
