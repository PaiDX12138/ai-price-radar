import { z } from "zod";
import { endpoints, type Endpoint, type Param, type Field } from "./contract";

export type Params = Record<string, string>;
export class ApiError extends Error {
  constructor(
    public status: number,
    message?: string,
  ) {
    super(message);
  }
}
export function paramSchema(key: string, p: Param) {
  if (p.min !== undefined) {
    const n = z.coerce.number().min(p.min).max(p.max!);
    return p.integer ? n.int() : n;
  }
  if (p.options) return z.enum(p.options);
  if (key === "country" || key === "code") return z.string().regex(/^[A-Za-z]{2}$/);
  if (key === "currency") return z.string().regex(/^[A-Za-z]{3}$/);
  return z
    .string()
    .min(1)
    .max(key === "q" ? 64 : 160)
    .regex(/^[^\x00-\x1f\x7f]+$/);
}
function fieldSchema(f: Field) {
  const primitive =
    typeof f.example === "number"
      ? z.number()
      : typeof f.example === "boolean"
        ? z.boolean()
        : Array.isArray(f.example)
          ? z.array(z.string())
          : z.string();
  return (f.nullable ? primitive.nullable() : primitive).describe(f.description);
}
export const rows = new Map(
  endpoints.map((e) => [
    e.key,
    z.object(Object.fromEntries(Object.entries(e.fields).map(([key, f]) => [key, fieldSchema(f)]))),
  ]),
);
const routes = endpoints
  .map((endpoint) => ({
    endpoint,
    segments: endpoint.path.slice(1).split("/"),
    validators: Object.fromEntries(Object.entries(endpoint.params).map(([key, p]) => [key, paramSchema(key, p)])),
  }))
  .sort((a, b) => a.endpoint.path.split("{").length - b.endpoint.path.split("{").length);
export function matchRoute(path: string[]) {
  return routes.find(
    ({ segments }) =>
      path.length === segments.length && segments.every((v, i) => v.startsWith("{") || v === path[i]),
  );
}
export function readParams(e: Endpoint, path: string[], query: URLSearchParams): Params {
  const params: Params = Object.create(null);
  const { segments, validators } = routes.find((r) => r.endpoint === e)!;
  segments.forEach((k, i) => {
    if (k.startsWith("{")) params[k.slice(1, -1)] = path[i];
  });
  for (const [key, value] of query) {
    if (!Object.hasOwn(e.params, key) || Object.hasOwn(params, key))
      throw new ApiError(400, "包含未知或重复的参数");
    params[key] = value.trim();
  }
  for (const [k, p] of Object.entries(e.params)) {
    const value = params[k];
    if (value === undefined && !p.required) continue;
    if (
      !value ||
      (p.min !== undefined && !/^\d+(?:\.\d+)?$/.test(value)) ||
      !validators[k].safeParse(value).success
    )
      throw new ApiError(400, "参数缺失或不合法：" + k);
  }
  if (Number(params.minPrice) > Number(params.maxPrice)) throw new ApiError(400, "最低价格不能高于最高价格");
  if (e.key === "performance" && params.group && params.model) throw new ApiError(400, "分组和模型只能指定其一");
  return params;
}
export function found<T>(value: T | null | undefined): T {
  if (value == null) throw new ApiError(404);
  return value;
}
export function contains(s: string | null | undefined, term?: string) {
  return !term || (s ?? "").toLowerCase().includes(term.toLowerCase());
}
export function equals(s: string | null | undefined, term?: string) {
  return !term || s?.toLowerCase() === term.toLowerCase();
}
export function numberOrder(a: number | null | undefined, b: number | null | undefined, sort?: string) {
  return a == null ? (b == null ? 0 : 1) : b == null ? -1 : (a - b) * (sort === "price_desc" ? -1 : 1);
}
export function publicUrl(value?: string | null) {
  try {
    const url = new URL(value ?? "");
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    for (const key of [...url.searchParams.keys()])
      if (/token|auth|secret|key|sign|session|password|cookie/i.test(key)) url.searchParams.delete(key);
    return url.href;
  } catch {
    return null;
  }
}
