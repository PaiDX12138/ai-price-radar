import { connection } from "next/server";
import { cors, guarded, problem } from "@/lib/public-api/gateway";
import { matchRoute, readParams } from "@/lib/public-api/schema";
import { execute } from "@/lib/public-api/service";

export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  await connection();
  const { path } = await ctx.params;
  const endpoint = matchRoute(path)?.endpoint;
  return guarded(req, endpoint?.key ?? "unknown", endpoint?.tier ?? 60, () => {
    if (req.url.length > 2048) return problem(414);
    if (!endpoint) return problem(404);
    const params = readParams(endpoint, path, new URL(req.url).searchParams);
    const { body, tag } = execute(endpoint, params);
    const headers = {
      ...cors,
      ETag: tag,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-cache",
      "X-Content-Type-Options": "nosniff",
    };
    return req.headers.get("if-none-match") === tag
      ? new Response(null, { status: 304, headers })
      : new Response(body, { headers });
  });
}
export function OPTIONS() {
  return new Response(null, { status: 204, headers: { ...cors, "Access-Control-Max-Age": "3600" } });
}
function reject() {
  return problem(405);
}
export { reject as POST, reject as PUT, reject as DELETE, reject as PATCH };
