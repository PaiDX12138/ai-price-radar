import {channelRate,directQuote,hour} from "./native-fees.mjs";
import {postJson as linked} from "./shopApi.mjs";
import {postJson as shop16688} from "./shop16688.mjs";
import {transport16688} from "./network-16688.mjs";

// One scoped public quote per shop, not a per-SKU checkout loop. Do not create
// orders. A failed fee observation must not become a failed inventory read.
export async function probeFee(source,result,prev={},opts={}){
  const is166=source.collectorKind==="shop16688";
  if(!is166 && source.collectorKind!=="shopApi")return;
  const origin=is166?"https://www.16688.com.cn":result.resolvedBase;
  if(!["https://wzyp.cn","https://catfk.com","https://www.16688.com.cn"].includes(origin) ||
    is166!==(origin==="https://www.16688.com.cn"))return;
  const host=new URL(origin).hostname,now=opts.now??Date.now();
  const payer=is166?result.meta?.feePayer:result.shopInfo?.feePayer;
  const state=[0,1,"0","1"].includes(payer)?Number(payer):null;
  const same=prev.host===host && prev.payer===state;
  if(same && now<prev.next && (!prev.until || now<prev.until))return;
  const base={host,payer:state};
  const success=data=>({...base,...data,at:now,until:now+24*hour,next:now+6*hour});
  const failed=()=>({...(same&&prev.until>now?prev:base),next:now+15*60000});
  if(!is166 && state===0)return success({bps:0});
  if(!is166 && (state!==1||!source.shopToken))return failed();
  const request=async(url,init)=>{
    if(new URL(url).origin!==origin || opts.gates?.remaining(host)>0)throw Error("paused");
    const transport=opts.transport??(is166?transport16688():fetch);
    opts.onRequest?.();
    const r=await transport(url,{...init,redirect:"error"});
    const retry=r.headers.get("retry-after");
    if([429,567].includes(r.status)||(r.status>=400&&retry)){
      const ms=Number.isFinite(Number(retry))?Number(retry)*1000:Date.parse(retry)-now;
      opts.gates?.pause(host,Math.max(Math.min(ms||0,7*24*hour),30*60000),"fee_restricted");
      await r.body?.cancel();throw Error("paused");
    }
    return r;
  };
  const options={fetchImpl:request,timeoutMs:5000};
  try{
    if(!is166){
      const res=await linked(origin+"/shopApi/Shop/getUserChannel",{token:source.shopToken},
        {...options,referer:origin+"/shop/"+encodeURIComponent(source.shopToken)});
      if(res.code!==1)return failed();
      const bps=channelRate(res.data);
      // Explicit ambiguity invalidates the old rate; a timeout does not.
      return bps===null?{...base,next:now+hour}:success({bps});
    }
    const shop_no=result.meta?.shopNo;
    // Cache exact default-channel totals by SKU and base price. Rotate
    // through unquoted candidates on subsequent visits, never fan out N calls.
    const quotes=same?(prev.quotes??[]).filter(q=>q.until>now):[];
    const priority=o=>opts.targets?.has(o.id)?0:o.productSlug==="chatgpt-plus"?1:2;
    const choices=result.offers.filter(o=>o.price>0 && ["in_stock","low_stock"].includes(o.status)
      && o.url?.startsWith(origin+"/goods/")).sort((a,b)=>priority(a)-priority(b)||a.price-b.price);
    const offered=o=>!quotes.some(q=>q.id===o.id&&q.base===(o.listedPrice??o.price)&&q.until-now>hour);
    const item=choices.find(o=>offered(o) && (priority(o)===0 || o.comparison?.status==="eligible"))
      ??choices.find(offered);
    if(!item && choices.length && quotes.length)return {...prev,next:now+15*60000};
    if(!item || !shop_no)return failed();
    const goods_no=item.url.slice((origin+"/goods/").length);
    if(!/^[\w-]{1,100}$/.test(goods_no))return failed();
    const body={shop_no,goods_no};
    const call=path=>origin+"/shopApi/payment/"+path;
    options.referer=item.url;
    const channels=await shop16688(call("list"),body,options);
    const channel_id=channels.data?.list?.[0]?.id;
    if(+channels.code!==1||!(Number(channel_id)>0))return failed();
    const r=await shop16688(call("quotePrice"),{...body,quantity:1,channel_id,coupon_code:""},options);
    const q=+r.code===1?directQuote(item.listedPrice??item.price,r.data):null;
    if(!q || (state!==null && state!==Number(r.data.fee_payer)))return failed();
    const stable=q.base>=1 && Math.abs(q.base*q.bps/10000-Number(r.data.fee))<0.00011;
    const bps=stable&&q.bps>0?q.bps:null;
    // A different SKU may carry a fixed charge. Don't drop valid direct
    // quotes, and stop extrapolating when the per-item observations disagree.
    const retained=quotes.filter(x=>x.id!==item.id);
    const consistent=retained.every(x=>x.bps===bps);
    return {...success({estimate:true,bps:consistent?bps:null}),payer:Number(r.data.fee_payer),
      quotes:[{id:item.id,...q,until:now+6*hour},...retained].slice(0,32),
      next:now+4*60000};
  }catch{return failed()}
}
