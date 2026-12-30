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

// V6.5: infer the purchased unit from the main offer, not the list of
// compatible products. null means leave the existing SKU classifier in charge.
export function explicitUnit(title, slug) {
  const raw=String(title??"").normalize("NFKC").toLowerCase()
    .split(/另有|另售|另购|更多商品请|其他套餐请|顺带推荐/)[0]
    .replace(/接(?:🐎|🐴|馬|马|ma)/gu,"接码")
    .replace(/帳|帐/g,"账");
  const t=raw.replace(/[\p{P}\p{S}\s\u200b-\u200f\ufeff]/gu,"");
  const google=/google|gmail|谷歌|gemini|反重力|antigravity/.test(t);
  const own=/代[充冲]|直[充冲]|自号|自备账号|自己的?账号|续费|原号开通/.test(t);
  const account=/交付账密|发货账密|账号密码|账号密钥|账密2fa|已开通会员|已完成验证|已过(?:扫码|验证|二验)|已接码|自带接码|已绑手机|附赠|免费赠送/.test(t);
  const note=/不含扫码|不提供扫码|无需扫码|不保扫码|不支持扫码|无法扫码|不含接码|不支持接码|无接码|不提供接码|非接码|无需接码|不能接码|不包过|风险提示|售后须知/.test(t);
  const main=t.slice(0,38);
  // Mailbox rental in minutes/hours is not a phone number or permanent account.
  if(/邮箱|gmail|outlook|hotmail|icloud/.test(t) && /邮箱api|邮箱取件|临时邮箱|邮箱收码|邮箱接码/.test(t) &&
    /临时|短效|分钟|小时|按次|单次/.test(t) && !/手机|短信|永久|成品号|账号密码|账密|质保\d+小时|带邮箱|小时质保|取件链接|账号登录/.test(t))
    return "email-code";
  if(!note&&!account){
    const service=/全能扫码处理|全能过验证|谷歌(?:全系)?扫码(?:解锁|处理|自助过)|极速秒(?:过|解)谷歌验证|扫码(?:二验|三验|登录弹窗)?(?:代过|处理服务|自助代过)|登录弹窗处理|风控人机自助代过/.test(main);
    if(google&&service&&!/教程|源码|成品号已|包月会员|已通过|非扫码/.test(t))return "gemini-service";
    const phone=/收不到码|接码.{0,6}换号|换\d+号|接码手机号|短信收码|短信接码|单次接码|接码服务|号码使用|接码次数|收验证码|验证码稳收/.test(t);
    const perNumber=/免费换|换号|不来码|无码秒退|稳收|按次|单次|一次性|接码专用|短信收码|手机号接码/.test(t);
    if(phone && perNumber && !/不换号|不支持换号|取件|邮箱api|附带|带接码|注册好的|送接码/.test(t) &&
        (!/成品号|账号登录|独享账号/.test(t)||/收验证码|专治收不到|稳收/.test(main))){
      const targets=[
        [/谷歌|gmail|gemini|google|反重力|youtube/,"sms-google"],
        [/openai|gpt|codex/,"sms-openai"],[/claude|克劳德/,"sms-claude"],
        [/cursor/,"sms-cursor"],[/paypal/,"sms-paypal"],[/instagram/,"sms-instagram"],[/facebook|脸书|whatsapp/,"sms-meta"]
      ].filter(([re])=>re.test(t));
      if(targets.length===1)return targets[0][1];
    }
  }
  // Google accounts without a paid plan are not AI subscriptions. Preserve
  // uncertainty for bundles, access challenges and mail/phone rentals.
  if(!slug||slug==="other-product"){
    if(/^(?:\d+年以上老|20\d\d年(?:美区)?|2024)谷歌号/.test(main)&&/普号|随机地区|2fa|谷歌号us|包gcp/.test(t)&&
      !/代过|接码|企业|教育|批发|扫码|解封|代注册|成品包|会员|pro|ultra|gemini|反重力/.test(t))return "gmail-account";
    if(/^(?:美区|高质量|美国|g)*(?:openai|gpt)codex/.test(main)&&/短效接码/.test(t)&&!/成品|账号|已接码|不支持接码/.test(t))return "sms-openai";
    if(/^grkheavy代充/.test(t)&&/新版ultra/.test(t)&&!/共享|不含|教程/.test(t))return "grok-ultra";
    if(/^已购shadowrocket美区成品号/.test(t)&&!/共享|租用/.test(t))return "apple-id-account";
  }
  if(slug==="gemini-unspecified"&&/^geminipro12个月激活到自己账号/.test(t)&&!/链接|成品|家庭|共享/.test(t))return "gemini-recharge";
  if(slug==="gemini-unspecified"&&/^geminiultra20x独享1个月admin/.test(t)&&!own&&!/家庭|共享|拼车/.test(t))return "gemini-ultra-20x-account";
  if(/^cursor-/.test(slug)&&/supergk/.test(main)&&/cursorsuper/.test(t)&&!/不含|不支持|另购/.test(t))return "grok-bundle";
  if(slug==="cursor-unspecified"&&/^cursorproauto账号/.test(t)&&!own&&!/非会员|共享|插件|试用/.test(t))return "cursor-pro-account";
  if(slug==="claude-account"&&/^claude(?:各类)?业务咨询/.test(t)&&!account)return "claude-service";
  if(slug==="gemini-unspecified"&&/学生认证权益/.test(t)&&/极速通过|通过率|代过/.test(t)&&!account&&!/成品|已认证/.test(t.replace(/不是成品号?|非成品号?/g,"")))return "gemini-service";
  if(/^kiro-credits-/.test(slug)&&/月初|每月重置/.test(t)&&/积分账号/.test(t)&&!own)return "kiro-other-account";
  if(/^cursorpro成品账号/.test(t)&&/不含插件计费/.test(t)&&!own&&!/普通号|未开通|试用|共享/.test(t))return "cursor-pro-account";
  if(/cursor/.test(main)&&/插件计费|插件日卡|不换号插件|插件周卡/.test(t)&&!/成品账号|买断账号/.test(t))return "cursor-service";
  if(/cursorhub|anycursor/.test(main)&&/充值余额|余额充值|兑换码|额度包|插件计费|原生界面/.test(t)&&!/支持cursorhub|另赠/.test(t))
    return "cursor-service";
  if(/^cursor\d+刀/.test(t)&&/账号密码登录/.test(t)&&/小时速刷/.test(t))return "cursor-credits";
  if(/^kiro-(?:pro|power|quota-recharge)/.test(slug)&&/kiro/.test(t)&&!own&&
     /月卡账号|会员号|企业版账号|成品账户|专属账号|会员账号|账号密码登录/.test(t)&&
     !/非会员号|不含账号|不是成品|学生/.test(t))return "kiro-other-account";
  if(slug==="x-twitter-premium" && /claude5xmax|claudemax5x/.test(main)&&!/(?:twitter|推特|蓝v|20x)/.test(t))
    return /成品|账号密码/.test(t)&&!own?"claude-max-5x-account":own?"claude-max-5x":"claude-unspecified";
  if(slug==="chatgpt-team"&&/只能导入反代|仅发json|只发json|仅反代|反代专用|只能反代/.test(t)&&
    !/非仅|非反代|不仅|不限反代|不支持反代|网页可用|独享席位|可登录/.test(t))return "chatgpt-mirror";
  if(slug==="gemini-pro"&&/^生图专用/.test(t)&&/模型/.test(t)&&!/会员|账号|订阅/.test(t))return "gemini-service";
  if(slug==="gemini-pro"&&/普号/.test(t)&&/无法售后|触发二维码/.test(t)&&!/会员|订阅|已开通/.test(t))return "gemini-free-account";
  if(slug==="chatgpt-plus-recharge"&&/菲区|菲律宾/.test(t)&&/半价|折扣|仅限新号|新号专享/.test(t)&&!/非半价|不是半价|无需资格/.test(t))
    return "chatgpt-plus-flex-recharge";
  // Do not interpret an accessory, a how-to or a fee as a subscription.
  const brand=slug?.split("-")[0];
  if(services[brand] && !account && !/附带|附赠|赠送|送教程|含教程|非教程|非工具|含会员|不单卖|无需补/.test(t) &&
    /(?:纯|仅售|单卖|只卖|只售)(?:操作|安装|配置|续费|开通)?(?:教程|说明书|攻略|脚本|源码|工具链)|^(?:claude|grok|kiro|cursor|chatgpt|gemini)(?:pro|plus|max|ultra)?(?:开通|使用|充值)?教程(?:下载|专拍|$)/.test(t))
    return services[brand];
  if(/^grok-(plus|super|premium|ultra)(-account)?$/.test(slug)&&/拼车位|共享席位|多人合租|多人共享/.test(t)&&!/非共享|不共享|拒绝共享|非拼车/.test(t))return "grok-shared";
  if(/^github(?:账号|账户|成品号)/.test(t)&&/注册专用|可注册|用于注册/.test(t)&&!/代注册|copilot/.test(t))return "github-account";
  return null;
}

// V6.6: the deliverable wins over a possible upgrade or a supported service.
// A missing exact unit belongs in the platform's unpriced group, never the
// monthly ladder. A short warranty is NOT a short subscription.
export function deliveryConflict(slug, title) {
  const raw=String(title).normalize("NFKC").toLowerCase();
  const t=raw.replace(/[\s\p{P}\p{S}\u200b-\u200f\ufeff]/gu,"")
    .replace(/[帳帐]/g,"账").replace(/接[马馬]/g,"接码");
  const main=t.slice(0,36);
  // Distinguish the thing delivered from the platform mentioned in a title.
  // Replacement terms, warranties and account age are not subscription terms.
  if(/^(?:gmail-account|outlook-account|icloud-email|education-email)$/.test(slug)){
    if(/隐私邮箱|临时子邮箱|转发别名|分裂子邮箱|仅收件|一次性邮箱/.test(t)&&
      !/非(?:隐私|临时|分裂)|不是(?:隐私|临时|分裂)|不支持转发|主邮箱|完整账号|独立账号|[0-9]{2,}个/.test(t))
      return ["email-account","别名或临时邮箱，不是独立邮箱"];
  }
  // A long-term branded SMS service belongs on its brand shelf. The
  // single-message comparison policy independently rejects the term.
  if(slug==="chatgpt-team" && /母号|母账号|团队所有者|管理员主号|整车|整组出售/.test(t)&&
    !/非母号|不是母号|不含母号|母号被|母号封|母号不保|母号邀请|子席位|子号|邀请进组|单席位/.test(t))
    return ["chatgpt-unspecified","管理权或整组，不等于一个席位"];
  if(/^claude-team-/.test(slug)&&/母号|整车|整组|母账号|管理员账号|多席打包/.test(t)&&
    !/非母号|单席位|不含母号|邀请进组|子席位|母号被|母号封|母号出问题|母号不保/.test(t))
    return ["claude-unspecified","不是单席位交付"];
  if(/^kiro-(?:pro|pro-plus|pro-max|power)$/.test(slug)&&
     /纯手搓|企业号|企业kiro|github登录|账号密码|附带密钥/.test(t)&&
     !/充|冲自己|代开|开通自己|原号|自号|学生/.test(t))
    return ["kiro-other-account","未交付自号充值"];
  if(/^cursor-(?:pro|ultra)/.test(slug)&&/仅插件|插件专用|仅提供插件|只提供插件|插件激活码/.test(t)&&
     !/附带插件|非插件|独享账号/.test(t))return ["cursor-service","插件不是订阅"];
  if(/^grok-(?:super|premium|plus|ultra)/.test(slug)&&/只发接口|仅发api|纯中转|仅镜像站/.test(t)&&
    !/非镜像|账号密码|可直登/.test(t))return ["grok-mirror","仅接口或镜像"];
  if(/^gemini-(?:plus-account|month-account|ultra-.*-account)$/.test(slug)&&
     /家庭组车位|邀请入组|仅子号|家庭组成员/.test(t)&&!/非家庭组|不是家庭组/.test(t))
    return ["gemini-family","家庭成员席位"];
  if(/^(?:chatgpt-go-account|gemini-plus-account|gemini-month-account)$/.test(slug)){
    const duration=raw.replace(/(?:质保|保修|售后|号龄|已稳定|已养|注册满|补换|保)\s*(?:期|订阅)?\s*[:：]?\s*\d+\s*个?月/g,"");
    if(/(?:^|[^\d])(?:[2-9]|1[0-2])\s*个月(?:会员|成品|订阅|使用|$)|(?:成品号|会员|订阅)\s*(?:[2-9]|1[0-2])\s*个月/.test(duration)&&
      !/老号|号龄|注册|月卡|一个月|1个月|30天/.test(t))
      return [slug.startsWith("gemini")?"gemini-other-account":"chatgpt-unspecified","多月商品，不是月度成品"];
  }

  if(/^chatgpt-/.test(slug) && /g[\W_]+ok/i.test(raw) && /gokplus/.test(t) &&
      /三合一|grok|xai/.test(t) && !/chatgpt|openai|codex/.test(t))
    return ["grok-bundle","三合一套餐，非 GPT Plus"];
  if(slug==="chatgpt-team"){
    if(/(?:codex|openai|chatgpt|gpt|g)(?:free|普号|白号)/.test(main) &&
       /(?:可开通?|可以开通?|可升级至?|支持升级)(?:\d+x)?team/.test(t) &&
       !/已开通|含席位|已升级|含team|赠送team/.test(t))
      return ["chatgpt-free-account","仅有升级资格，交付普通账号"];
    if(/母号|母账号|主账号|管理者账号/.test(t)&&/代充|开通|充值/.test(t)&&
      !/非母号|不是母号|子席位|单席位|车位|邀请进组/.test(t))
      return ["chatgpt-unspecified","团队母号充值，非单席位"];
    if(/json/.test(t)&&/反代|sub2|仅发json|只发json|json格式|json直发/.test(t)&&
       !/非反代|不限反代|不支持反代|拒绝反代|不发json|不含json|可直登|网页可用|可登录|账密|邮箱密码|邀请链接|可选json|附送json|附带json|赠送json/.test(t))
      return /反代|sub2|仅发json|只发json/.test(t)
        ? ["chatgpt-mirror","文件交付，非网页席位"]
        : ["chatgpt-unspecified","只有 JSON 格式说明，未确认席位"];
  }
  if(/谷歌|google|gmail|gemini|反重力/.test(t) &&
     /秒解谷歌(?:全系)?扫码|全系扫码(?:二验|处理)|(?:二验|三验)扫码处理|扫码(?:解锁|处理)服务/.test(main) &&
     !/成品号|已解锁|无需扫码|不含扫码|已通过扫码|非扫码|教程|附赠|赠送|会员账号/.test(t))
    return ["gemini-service","交付扫码辅助，非订阅"];
  if(/^sms-/.test(slug)&&!/手机接码|短信接码|手机号接码|带手机号|手机短信|sim卡|电话卡|手机收码/.test(t)){
    if(/短效临时收码邮箱|临时(?:收信|接码|收码)邮箱|邮箱与收件|收码邮箱.{0,8}(?:分钟|小时|半小时)/.test(t)&&
      !/赠送邮箱|自带邮箱|成品号|非临时/.test(t))return ["email-code","邮箱收信，非手机短信"];
    if(/^(?:g|gpt|chatgpt|openai|codex)free/.test(t)&&/邮箱.{0,5}密码.{0,4}2fa/.test(t)&&
      /未过手机验证|未接码|未绑手机/.test(t))return ["chatgpt-free-account","账密交付，未验证并不表示出售短信"];
  }
  if(/^(?:cursor|claude|grok|gemini|chatgpt)-(?:pro|plus|super|ultra|max|premium|month|go)(?:-[\w-]+)?-account$/.test(slug)){
    const term=raw.replace(/(?:质保|首保|售后|包换|补换|保修|保)\s*(?:期|订阅)?\s*[:：]?\s*\d+\s*(?:天|日|小时|h)/g,"");
    const short=/(?:^|pro|会员|仅剩|剩余|时长|有效期|期限|速刷号|订阅|体验|短租|周卡|成品号)[\s(：:]*([1-9]|1\d|2[0-7])(?:\s*[-~至]\s*(?:[1-9]|1\d|2[0-7]))?\s*天(?:会员|成品号|体验|短租|订阅|[)\s]|$)/.test(term);
    if(short && !/整月|足月|包月|月卡|一个月|1个月|30天|首登后|补齐|并非短期/.test(t))
      return [slug.split("-")[0]+"-unspecified","短期交付，非月度成品"];
  }
  return null;
}
