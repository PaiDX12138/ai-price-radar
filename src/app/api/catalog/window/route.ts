import {guarded} from "@/lib/public-api/gateway";
import {getProduct} from "@/lib/catalog/queries";
import {getViewerPreferences} from "@/lib/catalog/viewer";
import {offerWindow} from "@/lib/catalog/offer-window";
import {z} from "zod";

const text=z.string().max(160);
const filter=z.object({slug:text,page:z.number().int().positive().max(1000000),type:text,shopPlatform:text,
  warrantyOnly:z.boolean(),kycOnly:z.boolean(),hideSelfBuilt:z.boolean(),minPrice:text,maxPrice:text,
  q:z.string().max(512),exclude:z.array(z.string().max(40)).max(20),order:z.enum(["favorite","block"]).nullable()});

export async function POST(req:Request){
  return guarded(req,"catalog-window",60,async()=>{
    if(!req.headers.get("content-type")?.startsWith("application/json")||Number(req.headers.get("content-length"))>16384)
      return new Response(null,{status:400});
    const f=filter.safeParse(await req.json().catch(()=>null));
    if(!f.success)return new Response(null,{status:400});
    const p=getProduct(f.data.slug);
    if(!p)return new Response(null,{status:404});
    const viewer=await getViewerPreferences(`product:${p.slug}`);
    const result=offerWindow(p,viewer,f.data);
    if(!result)return new Response(null,{status:503});
    return Response.json(result,{headers:{"Cache-Control":"private, no-store"}});
  });
}
