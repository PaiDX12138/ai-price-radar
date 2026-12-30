import {feeCooldown} from "./collection-scheduler.mjs";
import {channelRate,directQuote,linkedQuote,hour} from "./native-fees.mjs";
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
  const missingDefault=!is166&&state===null&&origin==="https://wzyp.cn"&&!!source.shopToken;
  // A price change invalidates a winning SKU's total immediately. Do
  // not spend the next interval ranking a stale quote or ignoring the SKU.
  const repriced=same && !prev.error && prev.quotes?.length && result.offers.some(o=>(!is166||opts.targets?.has(o.id)) &&
    prev.quotes?.some(q=>q.id===o.id && q.base!==(o.listedPrice??o.price)));
  const needsCheck=opts.check&&!prev.error&&(!prev.bps||prev.estimate)&&
    (missingDefault||is166||state===1)&&!prev.quotes?.some(q=>q.id===opts.check&&q.until>now);
  if(same && !needsCheck && !(missingDefault && prev.error==="payer:invalid") && !repriced && now<prev.next && (!prev.until || now<prev.until))return;
  const base={host,payer:state};
  const success=data=>({...base,...data,at:now,until:now+24*hour,next:now+6*hour});
  let stage="payer",selectedId;
  const failed=(error="invalid")=>({...((same&&prev.until>now)?prev:base),
    ...(selectedId?{failedItem:selectedId,retryItemAt:now+30*60000}:{}),
    error:stage+":"+error,next:now+(selectedId?5:15)*60000});
  if(!is166 && state===0)return success({bps:0});
  const fallback=missingDefault;
  // A warm, unranked shop need not spend another pair of catalog slots
  // every five minutes. Price changes and nominated SKUs bypass this budget.
  if(opts.budgeted && fallback && same && !prev.error && prev.quotes?.length &&
     !repriced && !opts.targets?.size && !opts.check && prev.at>now-15*60000 &&
     prev.quotes.some(q=>q.until>now))return;
  if(!is166 && ((!fallback&&state!==1)||!source.shopToken))return failed();
  const request=async(url,init)=>{
    if(new URL(url).origin!==origin || opts.gates?.remaining(host)>0)throw Error("paused");
    const transport=opts.transport??(is166?transport16688():fetch);
    opts.onRequest?.();
    const r=await transport(url,{...init,redirect:"error"});
    const cooldown=feeCooldown(host,r);
    if(cooldown){
      opts.gates?.pause(host,cooldown,"fee_http_"+r.status);
      opts.onGate?.(r.status,cooldown);
      await r.body?.cancel();throw Error("paused");
    }
    return r;
  };
  const options={fetchImpl:request,timeoutMs:5000};
  try{
    if(!is166){
      const quotes=same?(prev.quotes??[]).filter(q=>q.until>now):[];
      let item;
      if(fallback || (opts.check && origin==="https://wzyp.cn")){
        // Spend at most one price request per visit. Keep the last confirmed
        // checkout while rotating through other low, in-stock candidates.
        const rank=o=>o.id===opts.check?-1:opts.targets?.has(o.id)?0:o.productSlug==="chatgpt-plus"?1:2;
        const candidates=result.offers.filter(o=>o.price>0 && o.stockCount!==0 &&
          ["in_stock","low_stock"].includes(o.status) && o.url?.startsWith(origin+"/item/") &&
          !quotes.some(q=>q.id===o.id&&q.base===(o.listedPrice??o.price)&&q.until>now+15*60000))
          .sort((a,b)=>rank(a)-rank(b)||a.price-b.price);
        item=candidates.find(o=>!(o.id===prev.failedItem&&prev.retryItemAt>now));
        if(!item)return same&&prev.until>now?{...prev,next:now+5*60000}:failed();
        selectedId=item.id;
      }
      stage="channels";
      const res=await linked(origin+"/shopApi/Shop/getUserChannel",{token:source.shopToken},
        {...options,referer:origin+"/shop/"+encodeURIComponent(source.shopToken)});
      if(res.code!==1)return failed();
      if(fallback || (item && channelRate(res.data)===null)){
        const first=Array.isArray(res.data)?res.data.find(x=>+x?.status===1&&+x.custom_status===1):null;
        const goods_key=item.url.slice((origin+"/item/").length);
        if(!/^[\w-]{1,100}$/.test(goods_key)||item.id!==source.id+"-"+goods_key||
           !first||+first.status!==1||+first.custom_status!==1||!(Number(first.id)>0))return failed();
        stage="quote";
        const response=await linked(origin+"/shopApi/Shop/getGoodsPrice",
          {goods_key,quantity:1,coupon_code:"",channel_id:first.id},{...options,referer:item.url});
        const q=response.code===1?linkedQuote(item.listedPrice??item.price,response.data):null;
        if(!q)return failed();
        const rate=channelRate([first]);
        if(q.payer && rate!=null && Math.round(q.base*rate/100)===Math.round((q.total-q.base)*100))q.bps=rate;
        const keep=quotes.filter(x=>x.id!==item.id).sort((a,b)=>
          Number(!!opts.targets?.has(b.id))-Number(!!opts.targets?.has(a.id)));
        return {...success({bps:null}),next:now+5*60000,
          quotes:[{id:item.id,...q,until:now+hour},...keep].slice(0,32)};
      }
      const bps=channelRate(res.data);
      // Explicit ambiguity invalidates the old rate; a timeout does not.
      return bps===null?{...base,error:"channels:ambiguous",next:now+hour}:success({bps});
    }
    stage="item";
    const shop_no=result.meta?.shopNo;
    // Cache exact default-channel totals by SKU and base price. Rotate
    // through unquoted candidates on subsequent visits, never fan out N calls.
    const quotes=same?(prev.quotes??[]).filter(q=>q.until>now):[];
    const failedId=prev.error && prev.retryItemAt>now?prev.failedItem:null;
    const priority=o=>o.id===opts.check?-1:opts.targets?.has(o.id)?0:o.productSlug==="chatgpt-plus"?1:2;
    const choices=result.offers.filter(o=>o.price>0 && ["in_stock","low_stock"].includes(o.status)
      && o.url?.startsWith(origin+"/goods/")).sort((a,b)=>priority(a)-priority(b)||a.price-b.price);
    const offered=o=>!quotes.some(q=>q.id===o.id&&q.base===(o.listedPrice??o.price)&&q.until-now>hour);
    const eligible=o=>offered(o) && (priority(o)<=0 || o.comparison?.status==="eligible");
    const item=choices.find(o=>eligible(o)&&o.id!==failedId)
      ??choices.find(eligible)??choices.find(offered);
    if(!item && choices.length && quotes.length)return {...prev,error:undefined,next:now+15*60000};
    if(!item || !shop_no)return failed();
    selectedId=item.id;
    const goods_no=item.url.slice((origin+"/goods/").length);
    if(!/^[\w-]{1,100}$/.test(goods_no))return failed();
    const body={shop_no,goods_no};
    const call=path=>origin+"/shopApi/payment/"+path;
    options.referer=item.url;
    stage="list";
    const channels=await shop16688(call("list"),body,options);
    const channel_id=channels.data?.list?.[0]?.id;
    if(+channels.code!==1||!(Number(channel_id)>0))return failed();
    stage="quote";
    const r=await shop16688(call("quotePrice"),{...body,quantity:1,channel_id,coupon_code:""},options);
    const q=+r.code===1?directQuote(item.listedPrice??item.price,r.data):null;
    if(!q)return failed();
    const actual=Number(r.data.fee_payer);
    const stable=q.base>=1 && Math.abs(q.base*q.bps/10000-Number(r.data.fee))<0.00011;
    const bps=stable&&q.bps>0?q.bps:null;
    // A different SKU may carry a fixed charge. Don't drop valid direct
    // quotes, and stop extrapolating when the per-item observations disagree.
    const retained=quotes.filter(x=>x.id!==item.id).sort((a,b)=>
      Number(!!opts.targets?.has(b.id))-Number(!!opts.targets?.has(a.id)));
    const conflict=state!==null&&state!==actual||retained.some(x=>x.payer!=null&&x.payer!==actual);
    const consistent=!conflict && retained.every(x=>x.bps===bps);
    return {...success({estimate:true,bps:consistent?bps:null}),conflict,
      quotes:[{id:item.id,...q,payer:actual,until:now+6*hour},...retained].slice(0,32),
      next:now+4*60000};
  }catch(e){
    const http=String(e.message).match(/HTTP (\d{3})/);
    const code=e.cause?.code||e.code;
    return failed(e.message==="Unexpected 16688 endpoint"?"endpoint":
      e.message==="paused"?"cooldown":http?"http"+http[1]:
      e.name==="AbortError"?"timeout":/^[A-Z_0-9]{1,45}$/.test(String(code))?code:"transport");
  }
}
