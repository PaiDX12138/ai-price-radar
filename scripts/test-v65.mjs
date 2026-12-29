import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {classifyCatalogTitle as classify,seedProducts} from "../collectors/classify.mjs";
import {classificationVersion} from "../collectors/persist.mjs";
import {openMarket,meta,writer,inventory,publisher} from "../collectors/catalog-db.mjs";
import {openShopsDb,insertShop,getShop,closeShopsDb} from "../collectors/shops-db.mjs";
import {identity,reconcileRegistry,trackShop} from "../collectors/governance65.mjs";
import {upsertShopFromProbe} from "../collectors/probe-shop-url.mjs";
const cases=[
  ["专治收不到码｜谷歌验证码稳收秒到·Google/Gmail/Gemini注册登录账号短信收码接马手机号免费换号不来码秒退","sms-google"],
  ["100%独家全能过验证｜谷歌扫码二维码Antigravity反重力Gemini/Gmail/Google风控人机自助代过","gemini-service"],
  ["100%独家全能扫码处理｜谷歌扫码二维码Antigravity反重力Gemini/Gmail/Google登录弹窗全都能处理","gemini-service"],
  ["ChatGPT Plus 一个月独享成品号 已接码","chatgpt-plus"],
  ["G-team成品号json文件(只能导入反代)","chatgpt-mirror"],
  ["Claude 5X Max会员美区iOS渠道直冲","claude-max-5x"],
  ["Claude 各类业务咨询","claude-service"],
  ["【Gemini】学生认证权益【极速通过】【高通过率】不是成品号","gemini-service"],
  ["Gemini-Pro 12个月激活-到自己账号","gemini-recharge"],
  ["谷歌手机短信接码 免费换号","sms-google"],
  ["Gmail 25分钟接马谷歌个人邮箱API","email-code"],
  ["20-24谷歌号/2FA/随机地区(看教程还不会使用的和不养号的别拍)","gmail-account"],
  ["Kiro pro 月初2000积分账号（官方新规则)","kiro-other-account"],
  ["KIRO PRO月卡账号（Opus 4.7）已超频","kiro-other-account"],
  ["Grok Super 月卡 官方直充","grok-super"],
  ["【正规直冲】SuperGK30天【SuperGK + Cursor Super +G】","grok-bundle"],
  ["Cursor pro auto账号","cursor-pro-account"],
  ["Cursor pro 不换号插件计费","cursor-service"],
  ["已购shadowrocket 美区成品号(独享老号)(售后48小时）","apple-id-account"],
  ["anycursor cursor 10刀额度包","cursor-service"]
];
for(const [title,slug] of cases){
  const r=classify(title);
  assert.equal(r.productSlug,slug,title);
  assert.equal(r.comparison.slug,slug);
  if(r.comparison.unit==="仅展示")assert.equal(r.comparison.status,"excluded");
}
for(const [title,wrong] of [
  ["ChatGPT Plus 独享成品号 已接码 附带邮箱API 24小时质保","email-code"],
  ["Gmail 账号密码 不支持接码 不换号","sms-google"],
  ["Gemini Pro 成品号 已通过验证 非扫码","gemini-service"],
  ["Claude Pro 成品号 赠送教程","claude-service"],
  ["谷歌号仅提供单次接码服务 手机短信接码","gmail-account"],
  ["Cursor Pro 成品账号 不含插件计费","cursor-service"]
])assert.notEqual(classify(title).productSlug,wrong,title);
const dir=mkdtempSync(join(tmpdir(),"radar65-")),m=openMarket(":memory:",true);
try{
  const db=openShopsDb(join(dir,"shops.sqlite")),sink=writer(m),now=Date.now(),at=new Date(now).toISOString();
  meta(m,"header",{products:seedProducts(),classificationVersion:classificationVersion()});
  const alias="16688-legacy",main="16688-s98765";
  for(const id of [alias,main,"unrelated"]){
    insertShop(db,{id,name:"同一家店",collectorKind:"shop16688",platform:"shop16688",baseUrl:"https://www.16688.com.cn",shopNo:id==="unrelated"?"S33333":"S98765",enabled:true,status:"active",nextCollectAt:new Date(now+3600000).toISOString()});
    if(id==="unrelated")continue;
    sink.source({id,name:"同一家店"});
    const write=(suffix,price)=>sink.write({id:id+"-"+suffix,sourceId:id,productSlug:"other-product",sourceTitle:"sample",price,
      capturedAt:new Date(now-(id===alias?0:5000)).toISOString()});
    write("1",id===alias?55:56);
    if(id===alias)write("2",22);
  }
  const channel={collector_kind:"shopApi",platform:"test",shop_token:"fake",base_url:"https://example.invalid"};
  assert.notEqual(identity(channel),identity({...channel,platform:"different"}));
  db.prepare("UPDATE shops SET lease_until=? WHERE id=?").run(new Date(now+30000).toISOString(),alias);
  assert.equal(reconcileRegistry(db,m,now).merged,0);
  assert.equal(getShop(db,"unrelated").next_collect_at,at);
  db.prepare("UPDATE shops SET lease_until=NULL WHERE id=?").run(alias);
  assert.equal(reconcileRegistry(db,m,now).merged,1);
  assert.equal(reconcileRegistry(db,m,now).merged,0);
  assert.equal(getShop(db,alias).enabled,0);
  assert.equal(getShop(db,"unrelated").enabled,1);
  assert.equal(inventory(m,alias).length,0);
  assert.deepEqual(inventory(m,main).map(o=>o.price).sort(),[22,55]);
  assert.equal(m.prepare("SELECT count(*) FROM alias_archive65").pluck().get(),2);
  assert.equal(upsertShopFromProbe({ok:true,id:alias,collectorKind:"shop16688",shopNo:"S98765",shopUrl:"https://example.invalid/shop/S98765",baseUrl:"https://example.invalid"},{db}).id,main);
  const pub=publisher(m);
  pub([alias,"unrelated"].map(sourceId=>({sourceId,offers:[],collectionComplete:true,sourceMeta:{name:"测试"}})),new Map(),{},[]);
  assert.equal(m.prepare("SELECT count(*) FROM sources").pluck().get(),2);
  const source={id:main,collectorKind:"shop16688"};
  db.prepare("UPDATE shops SET last_collect_at=? WHERE id=?").run(at,main);
  const ok={ok:true,collectionComplete:true,offers:[],meta:{shopName:"新名称"}};
  trackShop(db,source,ok,at);
  assert.equal(getShop(db,main).name,"新名称");
  assert.equal(Date.parse(getShop(db,main).next_collect_at),now+300000);
  trackShop(db,source,{...ok,ok:false,error:"502",meta:{shopName:"临时错误"}},at);
  trackShop(db,source,{...ok,refreshMode:"targeted",meta:{shopName:"未知店铺"}},at);
  assert.equal(getShop(db,main).name,"新名称");
  assert.equal(db.prepare("SELECT empty_streak FROM shop_observation65 WHERE sid=?").pluck().get(main),1);
  console.log("V65_OK",cases.length,"routing cases + negatives, aliases, collision archive, leases, empty shelves, names");
}finally{
  m.close();closeShopsDb();rmSync(dir,{recursive:true,force:true});
}
