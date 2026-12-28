// Public PriceAI page rows are partial observations, never a replacement
// for a snapshot timestamp, and never a source of local prices or rates.
import {setTimeout as wait} from "node:timers/promises";
const origin="https://priceai.dev";
const boards=["chatgpt-plus-recharge","claude-pro-month","gemini-plus","grok-super",
  "kiro-account","cursor-account","gmail-account","openai-phone-verification",
  "perplexity-account","chatgpt-pro-20x-account","claude-max-20x-account","gemini-ultra-5x"];
const entities={"&quot;":'"',"&amp;":"&","&#x27;":"'","&#39;":"'","&lt;":"<","&gt;":">"};
const decode=s=>s?.replace(/&(?:quot|amp|#x27|#39|lt|gt);/g,v=>entities[v]).trim();
function href(td){
  const link=decode(td.match(/\bhref="([^"]{1,1024})"/)?.[1]);
  if(!link || !URL.canParse(link))return;
  const u=new URL(link);
  if(u.protocol==="https:"&&!u.username&&!u.password&&!u.port)return u;
}
export function publicRows(html){
  const rows=[];
  for(const segment of html.split("<tr").slice(1,26)){
    const cells=segment.split("</tr>",1)[0].split("<td").slice(1).map(v=>v.split("</td>",1)[0]);
    if(cells.length<7 || !cells[0].includes(">有货<"))continue;
    const title=decode(cells[2].match(/\btitle="([^"]{1,512})"/)?.[1]);
    const price=Number(cells[3].match(/[¥￥]\s*([\d,]+(?:\.\d{1,2})?)(?=<|\s)/)?.[1]?.replaceAll(",",""));
    const shop=href(cells[1]),item=href(cells[6]);
    if(!title || !(price>0) || !item || item.origin!==shop?.origin)continue;
    const key=shop.pathname.match(/^\/shop\/([a-zA-Z0-9_-]{3,64})\/?$/)?.[1];
    const known=shop.hostname==="www.16688.com.cn"?"16688-":shop.hostname==="wzyp.cn"?"liandong-":null;
    const source_id=key&&known?known+key:undefined;
    rows.push({price,currency:"CNY",title,url:item.href,source_id});
  }
  return rows;
}
export async function pageSample(cursor=0,request=fetch){
  const products=[];
  const slugs=["chatgpt-plus",boards[cursor%boards.length],boards[(cursor+1)%boards.length]];
  for(const slug of slugs){
    if(products.length && request===fetch)await wait(1000);
    const response=await request(origin+"/products/"+slug,{redirect:"error",signal:AbortSignal.timeout(10000)});
    if(!response.ok || !response.headers.get("content-type")?.includes("text/html") ||
      Number(response.headers.get("age"))>3600){
      await response.body?.cancel();
      if(!products.length)throw Error("No fresh public page");
      break;
    }
    let size=0;
    const chunks=[];
    for await(const b of response.body){
      if((size+=b.length)>2*1024*1024)throw Error("Oversized reference page");
      chunks.push(b);
    }
    const rows=publicRows(Buffer.concat(chunks).toString("utf8"));
    if(rows.length)products.push({slug,top_offers:rows});
  }
  if(!products.length)throw Error("No reference rows");
  return {feed:{products},next:(cursor+2)%boards.length};
}
