// Public catalog evidence: the storefront advertises schema.org products
// AND visible plan links. Never follow order links or send account details.
import {insertShop} from "./shops-db.mjs";
import {classifyCatalogTitle} from "./classify.mjs";
const base="https://oachong.com",name="欧安AI充值";
export function seedOachong(db){
  const prior=db.prepare("SELECT id,enabled,collector_kind FROM shops WHERE id=? OR rtrim(base_url,'/')=? OR rtrim(shop_url,'/')=?").all("public-oachong",base,base);
  if(prior.length){
    const r=prior[0];
    if(prior.length!==1 || !r.enabled || r.collector_kind!=="oachong")return "manual_review";
    return "existing";
  }
  insertShop(db,{id:"public-oachong",name,collectorKind:"oachong",platform:"public",baseUrl:base,shopUrl:base+"/",enabled:true,status:"active"});
  return "registered";
}
export function oachongOffers(html,id,at){
  const offers=[],seen=new Set();
  const text=html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,"");
  const own=text.includes("充到你自己的账号");
  for(const m of html.matchAll(/<script\s+type=["']application\/ld\+json["']\s*>([\s\S]*?)<\/script>/gi)){
    for(const p of [JSON.parse(m[1])].flat()){
      if(p?.["@type"]!=="Product")continue;
      const q=p.offers;
      const plan=/^ChatGPT (Plus|Pro (?:100|200|500)) 代充 1个月$/.exec(p.name);
      const pack=/^Codex 点数 (250|500|1000|2500) 点充值$/.exec(p.name);
      if(!plan&&!pack)continue;
      const key=pack?"codex"+pack[1]:plan[1].toLowerCase().replace(" ","");
      const url=base+"/order/?plan="+key;
      if(seen.has(key)||q?.["@type"]!=="Offer"||q.priceCurrency!=="CNY"||q.seller?.name!==name||
        ![base+"/order/",url].includes(q.url)||!text.includes('href="/order/?plan='+key+'"')||
        !/^\d+(?:\.\d{1,2})?$/.test(String(q.price))||!(Number(q.price)>0)||
        !["https://schema.org/InStock","https://schema.org/OutOfStock"].includes(q.availability))
        throw Error("Unverified retail plan");
      seen.add(key);
      const price=Number(q.price);
      const inclusive=key==="plus"&&own&&text.includes("Plus ¥"+q.price+"/月全包");
      const title=p.name+(plan&&own?" · 充到自己的账号":"")+(inclusive?" · 月费全包":"");
      const c=classifyCatalogTitle(title,{url,price});
      offers.push({id:id+"-"+key,sourceId:id,sourceTitle:title,url,price,listedPrice:price,
        status:q.availability.endsWith("/InStock")?"in_stock":"out_of_stock",stockCount:null,
        capturedAt:at,tags:[name],...c,...(inclusive?{itemBuyerBps:0}:{})});
    }
  }
  if(!offers.length)throw Error("Empty retail catalog");
  return offers;
}
export async function collectOachong(source,{fetchImpl=fetch}={}){
  const sourceId=source.id;
  try{
    if(new URL(source.baseUrl).origin!==base)throw Error("Invalid retail source");
    const r=await fetchImpl(base+"/",{redirect:"error",signal:AbortSignal.timeout(10000)});
    if(!r.ok||!r.headers.get("content-type")?.includes("text/html"))throw Error("HTTP "+r.status);
    let length=0;
    const chunks=[];
    for await(const part of r.body){
      if((length+=part.length)>524288)throw Error("Oversize retail response");
      chunks.push(part);
    }
    const offers=oachongOffers(Buffer.concat(chunks).toString("utf8"),sourceId,new Date().toISOString());
    return {ok:true,sourceId,offers,collectionComplete:offers.length===8,meta:{shopName:name}};
  }catch(e){return {ok:false,sourceId,error:e.message,offers:[]}}
}
