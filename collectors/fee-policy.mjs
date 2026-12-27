import {createHash} from "node:crypto";
import {existsSync,readFileSync} from "node:fs";
const day=86400000;
export const digest=(url,title)=>createHash("sha256").update(JSON.stringify([url,title])).digest("hex");
export function storeRates(file){
  if(!file||!existsSync(file))return {};
  const rates=JSON.parse(readFileSync(file,"utf8"));
  if(!rates||Array.isArray(rates)||typeof rates!=="object"||
    Object.values(rates).some(n=>!Number.isInteger(n)||n<0||n>2000))throw Error("Invalid buyer-fees.json");
  return rates;
}
// No shop credentials or product URLs are stored in the fallback evidence.
export function observations(feed,now=Date.now()){
  const at=Date.parse(feed?.generated_at);
  if(!Number.isFinite(at)||at>now+60000||at<=now-3600000||feed.stale||!Array.isArray(feed.products))throw Error("Stale PriceAI feed");
  const refs={};
  for(const p of feed.products){
    for(const o of [p.lowest_offer,...(p.top_offers??[])]){
      if(!o?.title||typeof o.title!=="string"||o.currency!=="CNY"||!Number.isFinite(o.price)||o.price<=0||
        !/^https:\/\/(?:www\.16688\.com\.cn|wzyp\.cn)\//.test(o.url)||o.status==="out_of_stock")continue;
      const key=digest(o.url,o.title);
      refs[key]=Object.hasOwn(refs,key)&&refs[key]!==o.price?null:o.price;
    }
  }
  if(!Object.values(refs).some(Boolean)||Object.keys(refs).length>3000)throw Error("Invalid PriceAI offers");
  return {at,refs};
}
export function pricePolicy(stores,previous,snapshot,now=Date.now()){
  // The reference only publishes top offers. A SKU falling off its first
  // page isn't evidence of a fee change. Expire each observation separately.
  const rows=new Map();
  for(const source of [previous?.evidence,snapshot]){
    for(const [key,value] of Object.entries(source?.refs??{})){
      const at=source.times?.[key]??source.at;
      if(at>now-2*day && at<=now+60000 && at>=(rows.get(key)?.at??0))
        rows.set(key,{key,value,at});
    }
  }
  const evidence={refs:{},times:{}};
  for(const {key,value,at} of [...rows.values()].sort((a,b)=>b.at-a.at).slice(0,4096)){
    evidence.at??=at;
    evidence.refs[key]=value;
    evidence.times[key]=at;
  }
  return {stores,quotes:{},evidence};
}
export function basePrice(o){
  if(!o.buyerFee || !Number.isFinite(o.listedPrice))return o;
  const copy={...o,price:o.listedPrice};delete copy.buyerFee;return copy;
}
export function applyFee(input,policy){
  if(!policy)return input;
  const o=basePrice(input),listed=o.listedPrice??o.price;
  if(!Number.isFinite(listed)||listed<=0||listed!==o.price)return o;
  const cents=Math.round(listed*100);
  if(Math.abs(listed*100-cents)>0.000001||!Number.isSafeInteger(cents*2000))return o;
  const verified=Object.hasOwn(policy.stores,o.sourceId);
  let bps=policy.stores[o.sourceId];
  if(!verified){
    if(!policy.evidence){
      const key=createHash("sha256").update(JSON.stringify([o.url,o.sourceTitle,listed])).digest("hex");
      bps=policy.quotes?.[key];
    }else{
      if(!policy.evidence.refs||listed<1)return o;
      bps=o.url?.startsWith("https://www.16688.com.cn/")?280:o.url?.startsWith("https://wzyp.cn/")?300:0;
      if(!bps||policy.evidence.refs[digest(o.url,o.sourceTitle)]!==(cents+Math.round(cents*bps/10000))/100)return o;
    }
  }
  if(!Number.isInteger(bps)||bps<=0||bps>2000)return o;
  const fee=Math.floor((cents*bps+5000)/10000);
  if(!fee)return o;
  return {...o,listedPrice:listed,price:(cents+fee)/100,buyerFee:{bps,amount:fee/100,estimated:!verified}};
}
