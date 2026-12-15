"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import {
  BookOpenText,
  Boxes,
  Braces,
  ChevronDown,
  ChevronRight,
  Clock3,
  Download,
  FileText,
  Globe2,
  ListFilter,
  Menu,
  Search,
  ShieldCheck,
  Store,
  Waypoints,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { sections, endpoints, errors, exampleOf, type Endpoint } from "@/lib/public-api/contract";
import { CopyButton } from "./code";
import { Playground } from "./playground";
import { buildUrl } from "./examples";

const icons = [Boxes, Store, Globe2, Waypoints, Braces];
const subscribe = () => () => {};
function Get() {
  return (
    <span className="inline-flex h-5 shrink-0 items-center rounded-md bg-[var(--apr-ink-soft)] px-1.5 font-mono text-[11px] font-semibold text-[var(--apr-ink)]">
      GET
    </span>
  );
}
function Sidebar({ e, close }: { e: Endpoint; close: () => void }) {
  const [q, search] = useState("");
  const [hidden, collapse] = useState<number[]>([]);
  const needle = q.trim().toLowerCase();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const focus = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k" && input.current?.offsetWidth) {
        event.preventDefault();
        input.current.focus();
      }
    };
    document.addEventListener("keydown", focus);
    return () => document.removeEventListener("keydown", focus);
  }, []);
  useEffect(() => {
    const active = list.current?.querySelector<HTMLElement>('[aria-current="page"]');
    if (active && list.current) {
      const rect = active.getBoundingClientRect(),
        container = list.current.getBoundingClientRect();
      if (rect.top < container.top || rect.bottom > container.bottom)
        list.current.scrollTop += rect.top - container.top - 80;
    }
  }, [e.key]);
  const filtered = endpoints.filter((v) =>
    [v.name, v.path, sections[v.section]].join(" ").toLowerCase().includes(needle),
  );
  return (
    <nav aria-label="接口目录" className="flex min-h-0 flex-col gap-4">
      <div className="relative">
        <Search className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-muted-foreground" />
        <Input
          ref={input}
          value={q}
          onChange={(event) => search(event.target.value)}
          placeholder="搜索接口或路径"
          aria-label="搜索接口或路径"
          className="h-9 bg-background pl-8 md:text-[13px]"
        />
        {!q && (
          <kbd className="pointer-events-none absolute top-2 right-2 hidden rounded border bg-muted/50 px-1 text-[11px] text-muted-foreground xl:block">
            Ctrl K
          </kbd>
        )}
      </div>
      <div ref={list} className="min-h-0 space-y-3 overflow-y-auto overscroll-contain pb-4 [scrollbar-width:thin]">
        {sections.map((label, i) => {
          const group = filtered.filter((v) => v.section === i);
          if (!group.length) return null;
          const Icon = icons[i],
            open = !!needle || !hidden.includes(i);
          return (
            <div key={label}>
              <Button
                variant="ghost"
                size="sm"
                aria-expanded={open}
                className="h-8 w-full justify-start gap-2 px-2 font-semibold"
                onClick={() => collapse(open ? [...hidden, i] : hidden.filter((n) => n !== i))}
              >
                <Icon className="size-3.5 text-muted-foreground" />
                {label}
                <span className="ml-auto text-xs font-normal text-muted-foreground tabular-nums">
                  {group.length}
                </span>
                <ChevronDown
                  className={cn("size-3 text-muted-foreground transition-transform", !open && "-rotate-90")}
                />
              </Button>
              {open && (
                <div className="space-y-0.5 pt-1">
                  {group.map((v) => (
                    <a
                      key={v.key}
                      href={"?endpoint=" + v.key}
                      aria-current={v === e ? "page" : undefined}
                      className={cn(
                        "flex h-8 items-center gap-3 rounded-lg pr-2 pl-3 text-[13px] text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground",
                        e === v && "bg-accent font-medium text-foreground",
                      )}
                      onClick={(event) => {
                        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                        event.preventDefault();
                        window.history.pushState(null, "", "?endpoint=" + v.key);
                        window.scrollTo({ top: 0, behavior: "instant" });
                        close();
                      }}
                    >
                      <span className="font-mono text-[10px] font-semibold text-[var(--apr-ink)]">GET</span>
                      {v.name}
                    </a>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        {!filtered.length && <p className="px-2 text-sm text-muted-foreground">未找到匹配的接口</p>}
      </div>
    </nav>
  );
}
function Detail({ e }: { e: Endpoint }) {
  const params = Object.entries(e.params);
  return (
    <article className="min-w-0 space-y-7 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 motion-safe:duration-200">
      <div>
        <div className="mb-3 flex items-center gap-1.5 text-xs text-muted-foreground">
          {sections[e.section]}
          <ChevronRight className="size-3" />
          <span className="font-mono">{e.key}</span>
        </div>
        <h1 className="text-[26px] font-semibold tracking-tight">{e.name}</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">{e.description}</p>
        <div className="mt-4 flex items-center gap-2.5 rounded-lg border bg-muted/35 px-3 py-2.5">
          <Get />
          <code className="flex-1 text-[13px] font-medium break-all">/api/v1{e.path}</code>
          <CopyButton text={"/api/v1" + e.path} label="复制接口路径" />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="size-3.5" />
            无需密钥
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Clock3 className="size-3.5" />
            {e.tier} 次 / 分钟 / IP
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Braces className="size-3.5" />
            JSON
          </span>
        </div>
      </div>
      <section>
        <h2 className="mb-3 flex items-center gap-2 font-semibold">
          <ListFilter className="size-4 text-muted-foreground" />
          请求参数
        </h2>
        {params.length === 0 ? (
          <p className="text-sm text-muted-foreground">无需传入参数，直接发送 GET 请求。</p>
        ) : (
          <div className="overflow-hidden rounded-xl border">
            <div className="grid grid-cols-[minmax(102px,32%)_minmax(0,1fr)] wrap-anywhere gap-2 border-b bg-muted/45 px-3.5 py-2 text-xs font-medium text-muted-foreground">
              <span>参数名</span>
              <span>说明与可选值</span>
            </div>
            {params.map(([key, v]) => (
              <div
                key={key}
                className="grid grid-cols-[minmax(102px,32%)_minmax(0,1fr)] wrap-anywhere items-start gap-2 border-b px-3.5 py-3 text-[13px] last:border-0"
              >
                <div>
                  <code className="font-medium break-all">{key}</code>
                  {v.required && <span className="ml-1 text-destructive">*</span>}
                  <div className="mt-1 font-mono text-[11px] text-muted-foreground">
                    {v.integer ? "integer" : v.min !== undefined ? "number" : "string"} ·{" "}
                    {e.path.includes("{" + key + "}") ? "path" : "query"}
                  </div>
                </div>
                <div className="min-w-0 leading-5">
                  {v.description}
                  {!!v.options?.length ? (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {v.options.map((value) => (
                        <code key={value} className="rounded bg-muted px-1.5 text-[11px] break-all">
                          {value}
                        </code>
                      ))}
                    </div>
                  ) : (
                    v.example && (
                      <div className="mt-0.5 text-xs break-all text-muted-foreground">
                        示例：<code>{v.example}</code>
                      </div>
                    )
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        {params.some(([, v]) => v.required) && (
          <p className="mt-2 text-xs text-muted-foreground">
            <span className="text-destructive">*</span> 必填参数
          </p>
        )}
      </section>
      <section>
        <h2 className="mb-2 flex items-center gap-2 font-semibold">
          <Braces className="size-4 text-muted-foreground" />
          响应字段
        </h2>
        <p className="mb-3 text-xs leading-5 text-muted-foreground">
          {e.list ? "data[] 为结果列表，pagination 返回页码、总数及是否有下一页。" : "data 为单个结果对象。"}{" "}
          meta.stale 表示快照可能已过期，null 表示暂无数据。
        </p>
        <dl className="divide-y rounded-xl border">
          {Object.entries(e.fields).map(([k, v]) => (
            <div key={k} className="grid grid-cols-[minmax(110px,43%)_minmax(0,1fr)] wrap-anywhere gap-2 px-3.5 py-2.5 text-[13px]">
              <dt className="font-mono break-all">
                {k}
                <span className="mt-0.5 block text-[11px] text-muted-foreground">
                  {Array.isArray(v.example) ? "string[]" : typeof v.example}
                  {v.nullable ? " | null" : ""}
                </span>
              </dt>
              <dd className="text-muted-foreground">{v.description}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="space-y-3 text-[13px] leading-6">
        <h2 className="text-base font-semibold">限流与错误码</h2>
        <p>
          同一 IP 全局限额 5 次/秒、20 次/10 秒、60 次/分钟、1,000 次/小时、5,000 次/北京时间自然日，最多 3
          个并发。同级接口共享分钟配额。
        </p>
        <p>
          返回 429 时请等待 Retry-After 指定的秒数。重复超限将从 30–60 秒逐级延长至 5 分钟、15 分钟、1 小时、6
          小时和 24 小时。正常浏览网页不占额度。
        </p>
        <p>响应头 X-RateLimit-Remaining 为剩余额度，X-RateLimit-Reset 为额度恢复时间（Unix 秒）。</p>
        <dl className="divide-y">
          {Object.entries(errors).map(([k, v]) => (
            <div className="flex gap-6 py-1.5" key={k}>
              <dt className="font-mono">{k}</dt>
              <dd className="text-muted-foreground">{v}</dd>
            </div>
          ))}
        </dl>
      </section>
    </article>
  );
}

export function ApiReference() {
  const search = useSearchParams();
  const e = endpoints.find((v) => v.key === search.get("endpoint")) ?? endpoints.find((v) => v.key === "products")!;
  const origin = useSyncExternalStore(
    subscribe,
    () => window.location.origin,
    () => "https://example.com",
  );
  const [mobile, open] = useState(false);
  const [lang, setLang] = useState("cURL");
  const [until, setUntil] = useState(0);
  const [seconds, tick] = useState(0);
  useEffect(() => {
    if (!until) return;
    const timer = setInterval(() => {
      const t = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      tick(t);
      if (t === 0) clearInterval(timer);
    }, 500);
    return () => clearInterval(timer);
  }, [until]);
  const aiText = [
    e.name,
    e.description,
    "GET " +
      buildUrl(
        origin,
        e,
        Object.fromEntries(
          Object.entries(e.params)
            .filter(([, p]) => p.required)
            .map(([k, p]) => [k, p.example]),
        ),
      ),
    "OpenAPI: " + origin + "/docs/api/openapi.json",
    "无需鉴权，同级配额 " + e.tier + " 次/分钟/IP；429 请等待 Retry-After 秒。",
    ...Object.entries(e.params).map(
      ([k, v]) =>
        k +
        (v.required ? "（必填）" : "（可选）") +
        "：" +
        v.description +
        " " +
        (v.options?.join(" / ") ?? v.example),
    ),
    "响应示例（模拟）",
    JSON.stringify(exampleOf(e)),
  ].join("\n");
  return (
    <div className="mx-auto max-w-[var(--apr-content-max)] px-3 pb-12 sm:px-4 lg:px-6">
      <div className="flex h-16 items-center gap-2 border-b">
        <Button
          className="md:hidden"
          variant="ghost"
          size="icon-sm"
          aria-label="接口目录"
          aria-expanded={mobile}
          onClick={() => open(!mobile)}
        >
          <Menu />
        </Button>
        <BookOpenText className="hidden size-[18px] md:block" />
        <span className="text-base font-semibold">接口文档</span>
        <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">v1.0</span>
        <div className="ml-auto flex items-center gap-1">
          <CopyButton text={aiText} label="复制给 AI" visible />
          <a
            className={cn(
              buttonVariants({ size: "sm", variant: "ghost" }),
              "hidden text-muted-foreground sm:inline-flex",
            )}
            href="/docs/api/llms.txt"
            target="_blank"
            rel="noreferrer"
          >
            <FileText className="size-3.5" />
            llms.txt
          </a>
          <a
            className={cn(buttonVariants({ size: "sm", variant: "outline" }), "px-2")}
            href="/docs/api/openapi.json"
            download="ai-price-radar.openapi.json"
            aria-label="下载 OpenAPI"
            data-tooltip="下载 OpenAPI 3.1 文档"
          >
            <Download className="size-3.5" />
            <span className="hidden min-[440px]:inline">OpenAPI</span>
          </a>
        </div>
      </div>
      <div className="grid min-w-0 items-start gap-y-6 pt-5 md:grid-cols-[200px_minmax(0,1fr)] md:gap-x-6 lg:grid-cols-[190px_minmax(0,1fr)_minmax(320px,32%)] xl:grid-cols-[224px_minmax(0,1fr)_minmax(360px,33%)] xl:gap-x-9">
        <div
          className={cn(
            "top-16 min-h-0 md:sticky md:row-span-2 md:block md:border-r md:pr-4 [&>nav]:max-h-[65dvh] md:[&>nav]:max-h-[calc(100dvh-5rem)]",
            !mobile && "hidden",
          )}
        >
          <Sidebar e={e} close={() => open(false)} />
        </div>
        <div className="min-w-0">
          <a
            href="#playground"
            className={cn(buttonVariants({ size: "sm", variant: "outline" }), "float-right lg:hidden")}
          >
            在线调试
            <ChevronDown />
          </a>
          <Detail e={e} key={e.key} />
        </div>
        <Playground
          e={e}
          origin={origin}
          lang={lang}
          setLang={setLang}
          key={"play-" + e.key}
          cooldown={seconds}
          onCooldown={(s) => {
            tick(s);
            setUntil(Date.now() + s * 1000);
          }}
        />
      </div>
    </div>
  );
}
