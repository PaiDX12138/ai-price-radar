import { extendZodWithOpenApi, OpenAPIRegistry, OpenApiGeneratorV31 } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import { endpoints, sections, errors, exampleOf } from "./contract";
import { rows, paramSchema } from "./schema";

extendZodWithOpenApi(z);
export const description =
  "无需 API Key。仅查询公开快照，不触发采集。每 IP 共用 60 次/分钟、1000 次/小时、5000 次/北京时间自然日；同等级共享额度。429 请遵守 Retry-After（秒）。列表默认 20 条，最多 50 条。meta.stale 为快照时效提示，空价格不代表免费。";
const error = z.object({
  code: z.number(),
  message: z.string(),
  error: z.string(),
  data: z.null(),
  retryAfter: z.number().optional(),
});
const pagination = z.object({
  page: z.number(),
  limit: z.number(),
  total: z.number(),
  totalPages: z.number(),
  hasNext: z.boolean(),
});
export function openapi() {
  const registry = new OpenAPIRegistry();
  const header = { description: "整数", schema: { type: "integer" as const } };
  const commonHeaders = {
    "X-RateLimit-Limit": header,
    "X-RateLimit-Remaining": header,
    "X-RateLimit-Reset": header,
  };
  for (const e of endpoints) {
    const params: Record<string, z.ZodType> = {},
      query: Record<string, z.ZodType> = {};
    for (const [k, p] of Object.entries(e.params)) {
      const schema = paramSchema(k, p).openapi({
        description: p.description,
        example: p.min !== undefined ? Number(p.example) : p.example || undefined,
      });
      if (e.path.includes("{" + k + "}")) params[k] = schema;
      else query[k] = p.required ? schema : schema.optional();
    }
    const row = rows.get(e.key)!;
    const response = z.object({
      code: z.literal(200),
      message: z.string(),
      data: e.list ? z.array(row) : row,
      ...(e.list ? { pagination } : {}),
      meta: z.object({ version: z.literal("v1"), generatedAt: z.string().nullable(), stale: z.boolean() }),
    });
    registry.registerPath({
      method: "get",
      path: e.path,
      operationId: e.key,
      tags: [sections[e.section]],
      summary: e.name,
      description: e.description + " 同级配额：" + e.tier + " 次/分钟/IP。",
      request: { params: z.object(params), query: z.object(query) },
      responses: {
        200: {
          description: "成功",
          headers: commonHeaders,
          content: { "application/json": { schema: response, example: exampleOf(e) } },
        },
        304: { description: "ETag 未变化" },
        ...Object.fromEntries(
          Object.entries(errors).map(([code, msg]) => [
            code,
            {
              description: msg,
              ...(code === "429" ? { headers: { "Retry-After": header } } : {}),
              content: { "application/json": { schema: error } },
            },
          ]),
        ),
      },
    });
  }
  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: "3.1.0",
    info: { title: "AI Price Radar · 开放 API", version: "1.0.0", description },
    servers: [{ url: "/api/v1" }],
  });
}
