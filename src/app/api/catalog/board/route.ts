import { z } from "zod";
import { guarded } from "@/lib/public-api/gateway";
import { getViewerPreferences } from "@/lib/catalog/viewer";
import { parsePlatformTab } from "@/lib/catalog/queries";
import { readBoard } from "@/lib/catalog/board-data";
import { MAX_EXCLUSIONS, MAX_TERM_LENGTH } from "@/lib/catalog/exclusions";

const filter = z.object({
  platform: z.string().max(32), overview: z.boolean(),
  type: z.string().max(80).optional(), q: z.string().max(512).optional(),
  exclude: z.array(z.string().max(MAX_TERM_LENGTH)).max(MAX_EXCLUSIONS),
});

export async function POST(request: Request) {
  return guarded(request, "catalog-board", 60, async () => {
    if (!request.headers.get("content-type")?.startsWith("application/json") ||
        Number(request.headers.get("content-length")) > 16384) return new Response(null, { status: 400 });
    const body = filter.safeParse(await request.json().catch(() => null));
    if (!body.success) return new Response(null, { status: 400 });
    const platform = parsePlatformTab(body.data.platform);
    if (platform !== body.data.platform || (body.data.overview && platform !== "all")) {
      return new Response(null, { status: 400 });
    }
    const viewer = await getViewerPreferences("board");
    return Response.json(readBoard({ ...body.data, platform }, viewer), {
      headers: { "Cache-Control": "private, no-store", Vary: "Cookie" },
    });
  });
}
