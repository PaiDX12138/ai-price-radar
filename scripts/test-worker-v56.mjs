import assert from "node:assert/strict";
import {nominations,reconcile} from "./reconcile-shops-v56.mjs";
import {deadlineQueue,linkedClock,startAfter,orderDue} from "../collectors/collection-scheduler.mjs";
import {classificationChanges} from "../collectors/shopapi-plan.mjs";
import {classifyTitle,seedProducts} from "../collectors/classify.mjs";
import {openShopsDb,insertShop,closeShopsDb,completeShopCollect} from "../collectors/shops-db.mjs";

const samples=[
  ["美区实卡 Codex 单次短效验证｜API 可对接-自动绑定 Plus 账号","sms-openai"],
  ["GPlus套餐天卡",null],
  ["Chat GPT套餐升级额度（1张卡密对应1U额度码，亲先查询升级所需额度后进行购买）","chatgpt-codex-service"],
  ["自动化开通 GP替付费订阅（Team/Plus）工具链的源码 + 说明文档","chatgpt-codex-service"],
  ["Plus充值教程 附成品号","chatgpt-codex-service"],
  ["PLUS Codex 过✋️机验证 CDK 1次卡 不懂别买","sms-openai"],
  ["G|PT Plus升级pro服务","chatgpt-codex-service"],
  ["Codex支持普通/plus-1刀余额","chatgpt-codex-service"],
  ["Plus 试用资格｜AT号带试用资格｜看清再下单","chatgpt-qualification"],
  ["GPT-Plus 激活码「CK 渠道」","chatgpt-plus-flex-recharge"],
  ["ChatGPT Plus 激活码｜Google Play 渠道｜1 个月会员","chatgpt-plus-flex-recharge"],
  ["ChatGPT Plus 成品号 已接码 2FA 赠送注册教程","chatgpt-plus"],
  ["Pix UPI PLUS 成品号 提供账密 2FA 邮箱API","chatgpt-plus"],
  ["Claude 接收验证码｜美国实卡CDK自助兑换","sms-claude"],
  ["Claude Pro 成品号/代充","claude-unspecified"],
  ["API网站50余额(支持模型Codex Claude)","multi-model-mirror"],
  ["Claude Pro 已开通月卡成品号 已过手机验证 2fa","claude-pro-account"],
  ["AI全系邮箱验证 50次卡｜OpenAI/Claude/Cursor通用","email-code"],
  ["Muse Ai 邀请码，另有10亿成品账号","muse-ai-invite"],
  ["Grok Ultra 月卡成品号","grok-ultra-account"],
  ["Gemini Pro 直充/成品号","gemini-unspecified"],
  ["Kiro Pro 1000额度成品号","kiro-credits-1000"],
  ["Apple ID 代注册服务",null],["Gmail 代注册",null],
  ["Telegram Premium 注册教程",null],
  ["ChatGPT Plus 订单补款",null],
];
const slugs=new Set(seedProducts().map(s=>s.slug));
assert.equal(classifyTitle("PIX PLUS 精品老号 已稳定10天 账密2fa 质保一小时").comparison.term,null);
assert.equal(classifyTitle("ChatGPT Plus 个人独享成品号 已稳定30天 账密2fa").comparison.monthlyExclusive,undefined);
assert.equal(classifyTitle("Claude Pro 月卡成品号 号龄60天").comparison.term,30);
for(const {slug,name} of seedProducts()){
  for(const suffix of [" 订单补款"," 仅售教程 不含成品号"]){
    const c=classifyTitle(name+suffix,{price:1});
    assert.ok(!c.productSlug || c.productSlug.endsWith("-service"),slug+suffix);
    assert.equal(c.comparison.status,"excluded",slug+suffix);
  }
}
for(const title of [
  "PIX PLUS 12.14号精品老号 已稳定10天| 没有手机号绑定 | 账密2fa|质保一小时",
  "iC 精品 -Pix / Upi 原生家宽- 纯手搓PLUS成品号（质保一小时内首登，混合随机--已绑📱和没绑📱，提供账---密---2fa）",
  "【已接马】 Plus成品号/ic邮箱-upi/gp/pix渠道【质保1小时库存老号部分有使用记录】",
  "【Upi渠道】 Plus独享成品纯手工 |Codex已接|质保首登| 发货：账密+2FA+邮箱码获取",
]){
  const c=classifyTitle(title,{price:29.69});
  assert.equal(c.productSlug,"chatgpt-plus");
  assert.equal(c.comparison.status,"eligible");
}
for(const [title,expected] of samples){
  const result=classifyTitle(title);
  assert.equal(result.productSlug,expected,title);
  assert.equal(result.comparison.slug,expected??"other-product");
  assert.ok(slugs.has(result.comparison.slug));
}
const prior=Array.from({length:5000},(_,id)=>({sourceId:"big",id:"sku"+id,price:3,
  sourceTitle:"demo",productSlug:"other-product",comparison:{version:5,slug:"other-product"}}));
const offers=prior.map(o=>({...o,comparison:undefined,stockCount:1}));
offers[70].price=88;
const reusable=new Set();
assert.equal(classificationChanges({offers:prior},offers,new Set(["big"]),reusable).size,1);
assert.equal(reusable.size,4999);
assert.ok(!reusable.has(offers[70]));
assert.equal(offers[71].stockCount,1);

const fixed=linkedClock("1800"),clock=linkedClock();
for(let i=0;i<96;i++)for(const gate of [fixed,clock])gate.observe({ok:true},100);
assert.equal(clock.gap,1000);
assert.equal(fixed.gap,1800);
clock.observe({httpStatus:429},200);
for(let i=0;i<96;i++)clock.observe({ok:true},300);
assert.equal(clock.gap,3000);
const db=openShopsDb(":memory:");
try {
  insertShop(db,{id:"missing",platform:"liandong",collectorKind:"shopApi",failCount:1});
  const at=new Date().toISOString();
  const next=completeShopCollect(db,"missing",{at,ok:false,error:"店铺链接不存在"});
  assert.ok(Date.parse(next.nextCollectAt)-Date.parse(at)>=21600000);
  assert.equal(db.prepare("select enabled from shops").get().enabled,1);
  const url="https://www.16688.com.cn/goods/test";
  const feed={products:[{source_id:"16688-s12345",source_name:"demo",title:"demo",url},
    {source_id:"16688-s12346",source_name:"demo",title:"demo",url:"https://untrusted.invalid/"}]};
  const entries=nominations([],feed);
  assert.equal(entries.length,1);
  const collect=async()=>({ok:true,meta:{shopNo:"S12345"},offers:[{price:2,sourceTitle:"demo",url}]});
  const run=async(extra={})=>(await reconcile(db,entries,{collect,...extra})).stats;
  assert.equal((await run()).verified,1);
  assert.equal((await run({apply:true,collect:async()=>({...await collect(),meta:{shopNo:"S98765"}})})).canonical_review,1);
  assert.equal((await run({apply:true,collect:async()=>({...await collect(),offers:[{url,price:2,sourceTitle:"wrong"}]})})).unconfirmed,1);
  assert.equal((await run({apply:true})).inserted,1);
  assert.equal((await run({apply:true})).existing,1);
  db.prepare("UPDATE shops SET enabled=0 WHERE id=?").run(entries[0].id);
  assert.equal((await run({apply:true})).disabled,1);
}finally{closeShopsDb()}

// Identical synthetic inventory, page mix and 90-minute window. No actual
// host calls. Distinguish price leaders, backups, cold and never-served.
function simulate(n,v56,configured){
  const zero=Date.UTC(2026,0,1),hot=new Map(),visits=new Map(),stats=[[],[],[]];
  const linked=Array.from({length:n},(_,i)=>{
    if(i<47)hot.set(i,i<3?180000:i<25?240000:300000);
    return {id:i,last_collect_at:new Date(zero-12000000-i*10).toISOString(),due:0,last_collect_ok:1};
  });
  const gate=linkedClock(configured);
  let phase=0,t=0,attempts=0;
  while(t<5400000){
    const due=linked.filter(s=>s.due<=t).sort((a,b)=>a.due-b.due);
    const jobs=(v56?deadlineQueue:orderDue)(due,hot,phase,zero+t,gate.gap>=1400).slice(0,4);
    if(!jobs.length){t+=1000;continue}
    for(const o of jobs){
      const i=o.id,goal=hot.get(i),at=visits.get(i);
      // 269 requests per 100 shops; explicit cost for slow responses.
      const requests=2+Number(attempts%100<55)+2*Number(attempts%100<7);
      t+=requests*(v56?gate.gap:1500)+(attempts%20===0?2000:0);
      attempts++;
      gate.observe({ok:true,durationMs:4000},t);
      if(at!=null)stats[i<25?0:i<47?1:2].push(t-at);
      visits.set(i,t);
      o.due=t+(goal?(v56?startAfter(goal,gate.gap>=1400):goal):1800000);
      o.last_collect_at=new Date(zero+t).toISOString();
    }
    phase=(phase+jobs.length)%8;t+=100;
  }
  const p95=a=>Math.ceil(a.sort((x,y)=>x-y)[Math.ceil(a.length*.95)-1]/1000);
  return {n,attempts,unique:visits.size,leaderP95:p95(stats[0]),backupP95:p95(stats[1]),
    leadersWithin5:stats[0].filter(x=>x<=300000).length,totalLeaderGaps:stats[0].length};
}
for(const n of [675,1100]){
  const old=simulate(n,false),next=simulate(n,true),fixed=simulate(n,true,1500);
  console.log("SIMULATION",JSON.stringify({old,next,fixed}));
  assert.ok(next.attempts>old.attempts && next.unique>old.unique);
  assert.ok(next.leaderP95<=300);
  assert.ok(fixed.unique>=old.unique && fixed.leaderP95<=300);
}
console.log("PASS V5.6 delivery/partial reclassification/expiry/scheduling");
