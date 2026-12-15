import { NextRequest, NextResponse } from "next/server";
import { browserAgent, openAudience } from "@/lib/visitors/store.mjs";

const headers = { "Cache-Control": "private, no-store" };
let store: ReturnType<typeof openAudience> | undefined;
let warned = false;

function clientIp(req: NextRequest) {
  if (process.env.RADAR_API_TRUST_PROXY === "1") {
    return req.headers.get("x-radar-client-ip")?.trim();
  }
  // Without a proxy the dev server is a local preview, not a production counter.
  if (process.env.NODE_ENV === "development" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(req.nextUrl.hostname)) return "127.0.0.1";
  return null;
}

export function POST(req: NextRequest) {
  const site = req.headers.get("sec-fetch-site");
  const action = req.headers.get("x-radar-visit");
  if ((site && site !== "same-origin") || !["1","read"].includes(action ?? "") ||
      !browserAgent(req.headers.get("user-agent") ?? "")) {
    return new NextResponse(null, { status: 204, headers });
  }
  try {
    const db = store ??= openAudience();
    // Polling an idle home tab must not invent a visit at midnight.
    const total = action === "read" ? db.total() : db.visit(clientIp(req));
    if (total === null && !warned) {
      warned = true;
      console.warn("[visitors] 缺少可信客户端 IP，暂停计数。请检查 RADAR_API_TRUST_PROXY 和 X-Radar-Client-IP。");
    }
    return NextResponse.json({ total: total ?? db.total() }, { headers });
  } catch (error) {
    console.warn("[visitors] 统计暂不可用", (error as NodeJS.ErrnoException)?.code);
    return new NextResponse(null, { status: 503, headers });
  }
}
