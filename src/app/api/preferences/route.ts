import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { readPreferences, setMark, visitorId, VISITOR_COOKIE } from "@/lib/catalog/preferences-db";
import type { PreferenceView } from "@/lib/catalog/preferences";

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };

function viewOf(req: NextRequest): PreferenceView {
  const view = req.nextUrl.searchParams.get("view");
  if (view === "drawer") return view;
  if (view?.startsWith("product:") && view.length < 200) return `product:${view.slice(8)}`;
  return "board";
}

export async function GET(req: NextRequest) {
  const visitor = visitorId(req.cookies.get(VISITOR_COOKIE)?.value);
  const state = readPreferences(visitor, viewOf(req), req.headers.get("x-radar-revision") ?? undefined);
  return state ? NextResponse.json(state, { headers }) : new NextResponse(null, { status: 204, headers });
}

export async function PUT(req: NextRequest) {
  const site = req.headers.get("sec-fetch-site");
  if ((site && site !== "same-origin") || req.headers.get("content-type") !== "application/json") {
    return new NextResponse(null, { status: 403, headers });
  }
  const body = await req.json().catch(() => null);
  if (!body || (body.kind !== "favorite" && body.kind !== "block") ||
      typeof body.active !== "boolean" || typeof body.target !== "string" ||
      !body.target || body.target.length > 512) {
    return new NextResponse(null, { status: 400, headers });
  }
  const token = req.cookies.get(VISITOR_COOKIE)?.value;
  const visitor = visitorId(token);
  const cookieOptions = {
    httpOnly: true, sameSite: "lax" as const, secure: req.nextUrl.protocol === "https:",
    path: "/", maxAge: 365 * 24 * 60 * 60,
  };
  // Verify the browser can return its ID before counting the first action.
  if (!visitor || !token) {
    const response = new NextResponse(null, { status: 428, headers });
    response.cookies.set(VISITOR_COOKIE, randomBytes(32).toString("hex"), cookieOptions);
    return response;
  }
  if (!setMark(visitor, body.kind, body.target, body.active)) {
    return new NextResponse(null, { status: 404, headers });
  }
  const response = NextResponse.json(readPreferences(visitor, viewOf(req)), { headers });
  response.cookies.set(VISITOR_COOKIE, token, cookieOptions);
  return response;
}
