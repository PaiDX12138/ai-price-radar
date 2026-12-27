import assert from "node:assert/strict";
import {classifyCatalogTitle as classify,seedProducts} from "../collectors/classify.mjs";
import {openMarket,writer,meta,hotMarket,withBuyerFee,publisher,inventory} from "../collectors/catalog-db.mjs";
import {classificationVersion} from "../collectors/persist.mjs";
import {inferQuote,referencePrices} from "./market-v58.mjs";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {deadlineQueue} from "../collectors/collection-scheduler.mjs";
const now=Date.now(),nominees=new Map();
const lane=Array.from({length:738},(_,i)=>{
  if(i<25)nominees.set(i,180000);
  else if(i<60)nominees.set(i,300000);
  return {id:i,last_collect_ok:1,last_collect_at:new Date(now-(i<25?190000:i<60?295000:2200000+i)).toISOString()};
});
const wave=deadlineQueue(lane,nominees,0,now).slice(0,8);
assert.ok(wave.filter(o=>o.id>=60).length>=3);
assert.ok(wave.some(o=>o.id>=25&&o.id<60));
assert.ok(wave.some(o=>o.id===737));
const restricted=["反代专用 G Plus Codex","【自营】Plus 已接马 仅反代 自助复活 质保一小时",
  "G Plus 已接马 反代专用 质保首登","ChatGPT Plus 成品号 仅限网页"];
for(const title of restricted){
  const o=classify(title,{price:20});
  assert.equal(o.productSlug,"chatgpt-plus",title);
  assert.equal(o.comparison.status,"eligible",title);
  assert.ok(o.comparison.restricted && !o.comparison.monthlyExclusive);
}
const negatives=[
  "G Plus 反代专用 API额度包","ChatGPT Plus 反代专用 工具链源码","ChatGPT Plus 已接马 仅反代 仅提供JSON",
  "Plus Team 标准席位 仅反代 已接码","仅反代 G Plus 代绑服务","G Plus 反代专用 接码平台",
  "GPT Plus 成品号 仅反代 定金专拍","Claude Pro 月卡成品号 仅反代",
  "Cursor Pro 成品号 仅反代 月卡","Gemini Pro 成品号 1个月 仅网页","Grok Plus 独享成品号 月卡 仅网页",
  "Kiro Pro 1000额度成品号 补差价","Telegram 账号 5个打包","微软邮箱 Outlook 2个打包",
  "无限出claude 普号50个 （人工交付）不质保封号","【100个】全新 Hotmail长效邮箱","100个 G Free（已接马）","ICLOUD邮箱--750个","Gmail 邮箱 20个起购","OpenAI 单次短信接码 10次起拍","Claude Pro 月卡直充 体验券",
  "Gemini Ultra 5X 月卡代充 按天计费","Cursor Pro 月卡代充 预订金","Apple ID 2个打包",
];
for(const title of negatives)assert.notEqual(classify(title,{price:1}).comparison.status,"eligible",title);
const time=Date.now(),at=new Date(time).toISOString();
const plan={stores:{fixed:300,free:0},quotes:{}};
const item={url:"https://www.16688.com.cn/goods/example",sourceTitle:restricted[0],price:20,listedPrice:20,sourceId:"a",id:"i"};
const quote={url:item.url,title:item.sourceTitle,price:20.56,currency:"CNY"};
const feed={products:[{lowest_offer:quote}],generated_at:at};
inferQuote(item,referencePrices(feed,time),plan);
assert.equal(withBuyerFee(item,plan).price,20.56);
assert.equal(withBuyerFee({...item,sourceId:"free"},plan).price,20);
assert.equal(withBuyerFee({...item,listedPrice:22,price:22},plan).price,22);
assert.equal(withBuyerFee({...item,sourceId:"fixed",listedPrice:22,price:22},plan).price,22.66);
assert.equal(withBuyerFee(withBuyerFee(item,plan),plan).price,20.56);
assert.equal(referencePrices(feed,time+3600001).size,0);
assert.equal(referencePrices({...feed,stale:true},time).size,0);
const root=mkdtempSync(join(tmpdir(),"v58-test-"));
const db=openMarket(join(root,"test.sqlite"),true);
try{
  const sink=writer(db);
  meta(db,"header",{products:seedProducts(),generatedAt:at,classificationVersion:classificationVersion()});
  meta(db,"buyerFees",plan);
  const row=(sid,title,price,age=0)=>({...item,id:sid,sourceId:sid,sourceTitle:title,listedPrice:price,price,
    ...classify(title,{price}),status:"in_stock",stockCount:3,capturedAt:new Date(time-age).toISOString()});
  const rows=[row("cheap",restricted[0],0.01),row("a",restricted[0],20),row("ordinary","ChatGPT Plus 成品号",25),
    row("monthly","G Plus 一个月独享成品号",32,280000),
    row("expired",restricted[0],18,3600001),row("late","G Plus 已接马 反代专用 质保首登",23),
    row("backup","ChatGPT Plus 成品号",29),row("second","ChatGPT Plus 成品号",26)];
  for(const o of rows){sink.source({id:o.id,platform:"liandong"});sink.write(o)}
  const publish=publisher(db);
  publish([{sourceId:"a",sourceMeta:{id:"a",platform:"liandong"},offers:[rows[1]],targeted:true}],new Map(),{},[],at);
  assert.equal(inventory(db,"a")[0].price,20.56);
  const {hot,oldest}=hotMarket(db,time);
  assert.equal(hot.get("a"),180000);
  assert.equal(hot.get("ordinary"),180000);
  assert.equal(oldest.get("monthly"),time-280000);
  assert.ok(!hot.has("cheap"));
  assert.ok(!oldest.has("expired"));
}finally{db.close();rmSync(root,{recursive:true,force:true})}
console.log("V58_PASS",restricted.length+negatives.length,"delivery cases; fees, expiry, anomaly, ordinary and monthly leaders");
