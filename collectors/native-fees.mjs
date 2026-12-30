// Only first-party observations. No quote from a competing catalog is a fee.
export const hour=3600000;
const numeric=v=>typeof v==="number" ? Number.isFinite(v) ? v : null :
  typeof v==="string" && /^\d+(?:\.\d+)?$/.test(v.trim()) ? Number(v) : null;
const cents=n=>Math.round((n+Number.EPSILON)*100);
const rateOK=v=>Number.isInteger(v)&&v>=0&&v<=2000;
export function channelRate(rows){
  if(!Array.isArray(rows))return null;
  const rates=new Set();
  for(const row of rows){
    if(+row?.status!==1||+row.custom_status!==1)continue;
    const n=numeric(row.rate);
    if(n==null||!rateOK(Math.round(n*100))||Math.abs(Math.round(n*100)-n*100)>1e-6)return null;
    rates.add(Math.round(n*100));
  }
  // A different fee by payment method isn't a universal shop rate.
  return rates.size===1?[...rates][0]:null;
}
// Public single-unit calculator, not order creation. A missing shop default
// does not imply either free checkout or a buyer surcharge.
export function linkedQuote(price,q){
  if(!Number.isFinite(price)||price<=0||numeric(q?.original_amount)!==price||
     numeric(q?.coupon_price)!==0)return null;
  const total=numeric(q.total_amount),fee=numeric(q.fee),payer=numeric(q.fee_payer);
  if(total==null||fee==null||fee<0||![0,1].includes(payer)||total<price||
     total>price*1.2+.005||cents(total)!==cents(price+(payer?fee:0)))return null;
  const bps=payer?Math.round(fee*10000/price):0;
  return rateOK(bps)?{base:price,total:cents(total)/100,bps,payer}:null;
}

export function directQuote(price,q){
  if(!q || !(price>0) || numeric(q.quantity)!==1 || numeric(q.unit_price)!==price ||
    numeric(q.goods_amount)!==price || numeric(q.goods_total_amount)!==price ||
    numeric(q.coupon_discount)!==0 || numeric(q.promotion_discount)!==0)return null;
  const total=numeric(q.total_amount),fee=numeric(q.fee),payer=numeric(q.fee_payer);
  if(total==null||fee==null||![0,1].includes(payer)||total<price||total>price*1.2+0.005||
    cents(total)!==cents(price+(payer?fee:0)))return null;
  return {base:price,total:cents(total)/100,bps:payer?Math.round(fee*10000/price):0};
}

// Only explicit buyer fields, never a merchant commission or a generic "rate".
export function itemFee(row){
  const bps=numeric(row?.buyer_fee_bps);
  return rateOK(bps)?{itemBuyerBps:bps}:{};
}
export function nativePrice(input,manual,policy,now=Date.now()){
  const o={...input};
  const price=o.buyerFee?o.listedPrice:o.price;
  if(o.buyerFee && !Number.isFinite(price))throw Error("Missing original listed price");
  o.price=price;
  delete o.buyerFee;
  delete o.feePayer;
  o.feeStatus="unknown";
  if(!Number.isFinite(price)||price<=0)return o;
  const p=policy?.until>now?policy:null;
  const exact=p?.quotes?.find(q=>q.id===o.id && q.base===price && q.until>now);
  const override=Object.hasOwn(manual,o.sourceId)?manual[o.sourceId]:null;
  // A verified checkout for this SKU outranks defaults; a seller-paid
  // commission is never a surcharge, even with a cached manual rate.
  const seller=p?.payer===0&&!p.conflict;
  const bps=exact?.bps??(seller?0:override??o.itemBuyerBps??p?.bps);
  if(!rateOK(bps)||!Number.isSafeInteger(cents(price)*2000))return o;
  const direct=!!exact;
  const payer=exact?.payer??(!p?.conflict?p?.payer:null);
  if(payer===0||payer===1)o.feePayer=payer;
  const base=cents(price);
  const total=direct?cents(exact.total):base+Math.floor((base*bps+5000)/10000);
  const estimated=!direct && !seller && override==null && o.itemBuyerBps==null && !!p?.estimate;
  o.feeStatus=estimated?"estimated":bps?"charged":"free";
  if(total>base){
    o.listedPrice=price;
    o.price=total/100;
    o.buyerFee={bps,amount:(total-base)/100,estimated};
  }
  return o;
}
