import { readTrends } from "@/lib/catalog/trend-history";
import { guarded } from "@/lib/public-api/gateway";
import { listProducts } from "@/lib/catalog/queries";
import { boardSections } from "@/lib/catalog/board-sections";

export async function GET(request: Request) {
  return guarded(request, "catalog-trend", 60, async () => {
    const params = new URL(request.url).searchParams;
    const slug = params.get("slug");
    if (!slug || slug.length > 160) return new Response(null, {status:404});
    const products = listProducts();
    const units = new Map(products.map(p => [p.slug,p.priceUnit]));
    if (!units.has(slug)) return new Response(null, {status:404});
    const headers = {"Cache-Control":"private, max-age=30"};
    if (params.get("mini")==="1") return Response.json(readTrends([slug],true), {headers});

    // Only fetch history for the server-defined shelf, never for the entire catalog.
    const sections = boardSections(products,"all").map(section => ({
      ...section, items:section.items.map(item => ({...item, priceUnit:units.get(item.slug)})),
    }));
    const group = sections.find(section => section.items.some(item => item.slug===slug));
    if (!group) return new Response(null, {status:404});
    const history = readTrends(group.items.map(item => item.slug));
    return Response.json({...history,sections,groupId:group.id}, {headers});
  });
}
