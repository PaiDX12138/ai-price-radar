import { endpoints, sections } from "@/lib/public-api/contract";
import { description } from "@/lib/public-api/openapi";

export function GET() {
  const lines = [
    "# AI Price Radar API v1",
    description,
    "Base: /api/v1",
    "[OpenAPI 3.1](/docs/api/openapi.json)",
    "参数 * 为必填。价格以 currency、priceUnit 及 currencyKind 为准，不能跨计费单位直接比较。",
  ];
  for (const e of endpoints) {
    lines.push(
      "",
      "## " + sections[e.section] + " / " + e.name,
      "GET /api/v1" + e.path,
      e.description,
      ...Object.entries(e.params).map(
        ([key, p]) =>
          "- " +
          key +
          (p.required ? "*" : "") +
          ": " +
          p.description +
          (p.options ? " (" + p.options.join(", ") + ")" : ""),
      ),
      "data" + (e.list ? "[]" : "") + ": " + Object.keys(e.fields).join(", "),
    );
  }
  return new Response(lines.join("\n"), {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}
