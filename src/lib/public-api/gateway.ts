import { errors, type Tier } from "./contract";
import { ApiError } from "./schema";
import { reserve } from "./limit";

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "If-None-Match, Content-Type",
  "Access-Control-Expose-Headers": "ETag, Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset",
};
const names: Record<number, string> = {
  400: "INVALID_PARAMS",
  404: "NOT_FOUND",
  405: "METHOD_NOT_ALLOWED",
  414: "URI_TOO_LONG",
  429: "RATE_LIMITED",
  500: "INTERNAL_ERROR",
  503: "DATA_UNAVAILABLE",
};
export function problem(status: number, message?: string, retry?: number) {
  return Response.json(
    {
      code: status,
      message: message || errors[status],
      error: names[status],
      data: null,
      ...(retry ? { retryAfter: retry } : {}),
    },
    {
      status,
      headers: {
        ...cors,
        "Cache-Control": "no-store",
        ...(retry ? { "Retry-After": String(retry) } : {}),
        ...(status === 405 ? { Allow: "GET, HEAD, OPTIONS" } : {}),
      },
    },
  );
}
export async function guarded(request: Request, key: string, tier: Tier, work: () => Response | Promise<Response>) {
  const start = performance.now();
  const permit = await reserve(request.headers, tier).catch(() => null);
  if (!permit) return problem(503, "限流服务暂不可用", 5);
  let response: Response;
  try {
    response = permit.retry ? problem(429, undefined, permit.retry) : await work();
    if (!permit.retry && performance.now() - start > 5000) response = problem(503);
  } catch (e) {
    if (e instanceof ApiError) response = problem(e.status, e.message);
    else {
      console.error("[public-api] failed", key, e instanceof Error ? e.name : "unknown");
      response = problem(500);
    }
  } finally {
    try {
      await permit.release?.();
    } catch {
      /* Leases expire automatically. */
    }
  }
  // An intermediary must not replay per-client quota headers to other visitors.
  if (response.headers.get("Cache-Control")?.includes("public")) return response;
  response.headers.set("X-RateLimit-Limit", String(tier));
  response.headers.set("X-RateLimit-Remaining", String(permit.remaining));
  response.headers.set("X-RateLimit-Reset", String(permit.reset));
  if (process.env.RADAR_API_LOG === "1")
    console.info("[public-api]", key, response.status, Math.round(performance.now() - start) + "ms");
  return response;
}
