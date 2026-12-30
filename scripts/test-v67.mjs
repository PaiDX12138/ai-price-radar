import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {classifyCatalogTitle as classify} from "../collectors/classify.mjs";
import {openMarket,writer} from "../collectors/catalog-db.mjs";
import {openShopsDb,insertShop,claimDueShops,closeShopsDb} from "../collectors/shops-db.mjs";
import {verifyRotation} from "../collectors/governance65.mjs";
import {deliveryConflict} from "../collectors/delivery-intent.mjs";
import {watchQueue,promoteChecks,deferCheck} from "../collectors/fee-watch.mjs";
import {linkedSlots,linkedQueue,startAfter,prioritizeCheck} from "../collectors/collection-scheduler.mjs";
import {probeFee} from "../collectors/fee-probe.mjs";
import {nativePrice} from "../collectors/native-fees.mjs";
import {seedOachong,oachongOffers} from "../collectors/oachong.mjs";
const now=Date.now(),at=new Date(now).toISOString();
for(const [slug,title,target] of [
  ["gmail-account","Gmail 临时子邮箱","email-account"],
  ["sms-google","谷歌包月接码"],
  ["chatgpt-team","Team 管理员主号","chatgpt-unspecified"],
  ["claude-team-account","Claude 团队整组","claude-unspecified"],
  ["kiro-pro","Kiro企业号 账号密码","kiro-other-account"],
  ["cursor-pro-account","Cursor 仅提供插件","cursor-service"],
  ["grok-super","Grok 只发接口","grok-mirror"],
  ["gemini-month-account","Gemini 家庭组车位","gemini-family"],
  ["chatgpt-go-account","Go 成品号6个月","chatgpt-unspecified"],
  ["chatgpt-go-account","Go 成品号 质保3个月"],
  ["chatgpt-team","Team 母号封号保换 单席位"],
  ["sms-openai","不支持长期接码 单次"],
])assert.equal(deliveryConflict(slug,title)?.[0],target,title);

const sms=classify("美国实卡codex 20-30天接马 plus 长效接马 最多能绑定三个号",{price:6.85});
assert.equal(sms.productSlug,"sms-openai");
assert.notEqual(sms.comparison.status,"eligible");
const product={"@type":"Product",name:"ChatGPT Plus 代充 1个月",offers:{"@type":"Offer",
  priceCurrency:"CNY",seller:{name:"欧安AI充值"},price:"139",availability:"https://schema.org/InStock",
  url:"https://oachong.com/order/"}};
const html='充到你自己的账号 Plus ¥139/月全包 <a href="/order/?plan=plus"></a>'+
  '<script type="application/ld+json">'+JSON.stringify(product)+'</script>';
const [plan]=oachongOffers(html,"store",at);
assert.equal(plan.price,139);
assert.equal(plan.itemBuyerBps,0);
assert.equal(plan.productSlug,"chatgpt-plus-flex-recharge");
assert.throws(()=>oachongOffers(html.replace("plan=plus","plan=x"),"store",at));
assert.equal(oachongOffers(html.replace("InStock","OutOfStock"),"store",at)[0].status,"out_of_stock");

const title="Plus（upi渠道）CPA格式 已接马！ 没有质保！！！";
const sample={sourceId:"test",id:"test-one",price:14.96,listedPrice:14.96,
  url:"https://wzyp.cn/item/one",sourceTitle:title,status:"in_stock",stockCount:7,capturedAt:at,
  ...classify(title,{price:14.96}),feeStatus:"unknown"};
const dir=mkdtempSync(join(tmpdir(),"radar67-")),m=openMarket(":memory:",true);
try{
  const db=openShopsDb(join(dir,"shops.sqlite")),sink=writer(m);
  assert.equal(seedOachong(db),"registered");
  assert.equal(seedOachong(db),"existing");
  const url=id=>"https://wzyp.cn/shop/"+id;
  for(const id of ["test","former","current"]){
    insertShop(db,{id,name:"同名店",collectorKind:"shopApi",platform:"liandong",baseUrl:"https://wzyp.cn",
      shopUrl:url(id),shopToken:id,status:"active",enabled:true});
    sink.source({id,name:"同名店"});
  }
  sink.write(sample);
  const queue=watchQueue(m,now);
  assert.equal(queue.get("test"),sample.id);
  assert.equal(m.prepare("SELECT standard FROM cards").pluck().get(),0);
  db.prepare("UPDATE shops SET next_collect_at=?,last_collect_at=?,lease_owner='owned' WHERE id='test'")
    .run(new Date(now+600000).toISOString(),new Date(now-180001).toISOString());
  assert.equal(promoteChecks(db,queue,now),0);
  db.prepare("UPDATE shops SET lease_until=? WHERE id='test'").run(new Date(now+60000).toISOString());
  assert.equal(watchQueue(m,now,db).size,0);
  db.prepare("UPDATE shops SET lease_until=NULL WHERE id='test'").run();
  assert.equal(watchQueue(m,now,db).get("test"),sample.id);
  db.prepare("UPDATE shops SET lease_owner=NULL WHERE id='test'").run();
  assert.equal(promoteChecks(db,queue,now),1);
  assert.equal(claimDueShops(db,{nowIso:at,limit:1,owner:"fixture",lane:"liandong",
    checks:queue,hot:new Map(),phase:1})[0].id,"test");
  deferCheck(m,"test",sample.id,now);
  sink.write(sample,1);
  assert.equal(watchQueue(m,now+1).size,0);
  assert.equal(watchQueue(m,now+900000).size,1);
  const result={resolvedBase:"https://wzyp.cn",shopInfo:{feePayer:1},offers:[sample]};
  const fee=await probeFee({id:"test",collectorKind:"shopApi",shopToken:"fixture"},result,{},{
    check:sample.id,now,transport:async u=>Response.json({code:1,data:u.endsWith("/getUserChannel")?
      [3,4].map((rate,i)=>({id:i+1,status:1,custom_status:1,rate})):
      {original_amount:14.96,fee_payer:1,fee:.45,total_amount:15.41,coupon_price:0}})});
  const paid=nativePrice(sample,{},fee,now);
  assert.equal(paid.price,15.41);
  assert.equal(nativePrice({...sample,id:"test-two"},{},fee,now).feeStatus,"unknown");
  sink.write(paid,1);
  assert.equal(m.prepare("SELECT standard FROM cards").pluck().get(),1);
  assert.equal(watchQueue(m,now+900000).size,0);

  for(const id of ["former","current"])for(let i=0;i<3;i++)
    sink.write({...paid,sourceId:id,id:id+"-item"+i,url:"https://wzyp.cn/item/item"+i});
  const from=url("former"),to=url("current");
  const probe=async link=>link===from?{ok:false,error:"店铺链接不存在"}:{ok:true,name:"同名店"};
  db.prepare("UPDATE shops SET last_collect_ok=0,last_error='店铺链接不存在' WHERE id='former'").run();
  assert.equal(await verifyRotation(db,m,from,to,async()=>({ok:false,error:"timeout"})),"not_retired");
  assert.equal(await verifyRotation(db,m,from,to,probe),"confirmed");
  assert.equal(db.prepare("SELECT enabled FROM shops WHERE id='former'").pluck().get(),0);
}finally{m.close();closeShopsDb();rmSync(dir,{recursive:true,force:true})}
console.log("V67_PASS independent verification, lease, checkout, semantics, retail, rotation");
if(process.argv.includes("--pressure")){
  const epoch=Date.UTC(2026,11,1);
  for(const size of [738,1500]){
    const jobs=[],hot=new Map(),visited=new Map(),intervals=[];
    const shops=Array.from({length:size},(_,id)=>{
      if(id<61)hot.set(id,id<4?180000:id<39?240000:300000);
      return {id,last_collect_ok:1,last_collect_at:new Date(epoch-7200000-id).toISOString(),due:0};
    });
    let requests=0,attempts=0,completed=0,t=0,clock=0;
    while(t<3600000){
      while(jobs.length<linkedSlots(1000,false)){
        const eligible=shops.filter(s=>s.due<=t);
        const phase=attempts%8;
        const order=linkedQueue(eligible,hot,phase,epoch+t);
        const checks=new Map(Array.from({length:48},(_,i)=>[61+(i+attempts)%(size-61),true]));
        prioritizeCheck(order,{hot,checks,phase,lane:"liandong"},new Date(epoch+t).toISOString());
        const s=order[0];
        if(!s)break;
        s.due=Infinity;
        jobs.push({s,at:t,remaining:2+Number(attempts%5<2)+2*Number(phase===1&&checks.has(s.id))});
        attempts++;
      }
      jobs.sort((a,b)=>a.at-b.at);
      const j=jobs.shift();
      if(!j){t+=500;continue}
      t=j.at;
      if(t>=3600000)break;
      if(j.remaining){
        const start=Math.max(t,clock);
        if(start>=3600000)break;
        clock=start+1000;requests++;
        j.at=start+(requests%40===0?3300:400);
        j.remaining--;
        jobs.push(j);
      }else{
        completed++;
        const s=j.s;
        if(s.id<39 && visited.has(s.id))intervals.push(t-visited.get(s.id));
        visited.set(s.id,t);
        s.last_collect_at=new Date(epoch+t).toISOString();
        s.due=t+(startAfter(hot.get(s.id))??1800000);
      }
    }
    const p95=intervals.sort((a,b)=>a-b)[Math.ceil(intervals.length*.95)-1];
    console.log("SIM_1H",{size,requests,completed,unique:visited.size,leaderSamples:intervals.length,p95Seconds:p95/1000,maxSeconds:intervals.at(-1)/1000});
    assert.ok(intervals.length>400 && p95<=300000 && visited.size>400);
  }
}
