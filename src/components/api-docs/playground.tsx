"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, LoaderCircle, Play, RotateCcw, SquareTerminal, Timer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectTrigger, SelectContent, SelectItem, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { type Endpoint, exampleOf } from "@/lib/public-api/contract";
import { Code, CopyButton } from "./code";
import { buildUrl, languages, sample } from "./examples";

type Result = { text: string; ms: number; status: number; remaining: string | null; url: string };
function Options({
  label,
  value,
  options,
  onChange,
  optional = false,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (s: string) => void;
  optional?: boolean;
}) {
  const items = [
    ...(optional ? [{ label: "不指定", value: "" }] : []),
    ...options.map((v) => ({ label: v, value: v })),
  ];
  return (
    <Select items={items} value={value} onValueChange={(v) => onChange(v ?? "")}>
      <SelectTrigger
        size="sm"
        aria-label={label}
        className={cn("h-7 gap-1 bg-background text-xs", optional && "w-full", !value && "text-muted-foreground")}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value} className="text-xs">
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
function defaults(e: Endpoint) {
  return Object.fromEntries(
    Object.entries(e.params).map(([k, v]) => [
      k,
      v.required || k === "page" || k === "limit" || (e.key === "products" && k === "platform") ? v.example : "",
    ]),
  );
}
export function Playground({
  e,
  origin,
  lang,
  setLang,
  cooldown,
  onCooldown,
}: {
  e: Endpoint;
  origin: string;
  lang: string;
  setLang: (s: string) => void;
  cooldown: number;
  onCooldown: (s: number) => void;
}) {
  const [values, set] = useState(() => defaults(e));
  const [expanded, expand] = useState(false);
  const [result, show] = useState<Result | null>(null);
  const [sending, send] = useState(false);
  const [live, view] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const responsePanel = useRef<HTMLDivElement>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const url = buildUrl(origin, e, values);
  const snippet = sample(lang, url);
  const params = Object.entries(e.params);
  const response = live && result ? result.text : JSON.stringify(exampleOf(e), null, 2);
  const invalid = params.some(
    ([k, p]) => p.required && (!values[k]?.trim() || [".", ".."].includes(values[k].trim())),
  );
  async function run() {
    if (sending || invalid || cooldown) return;
    const abort = new AbortController();
    controller.current = abort;
    const start = performance.now();
    send(true);
    try {
      const res = await fetch(url, {
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(15000)]),
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        headers: { Accept: "application/json" },
      });
      const body = await res.json();
      if (res.status === 429) onCooldown(Number(res.headers.get("Retry-After")) || 1);
      show({
        status: res.status,
        ms: Math.round(performance.now() - start),
        remaining: res.headers.get("X-RateLimit-Remaining"),
        text: JSON.stringify(body, null, 2),
        url,
      });
    } catch {
      if (abort.signal.aborted) return;
      show({
        status: 0,
        ms: Math.round(performance.now() - start),
        remaining: null,
        text: "未收到 JSON 响应，请检查连接或稍后重试。",
        url,
      });
    } finally {
      if (!abort.signal.aborted) {
        send(false);
        view(true);
        requestAnimationFrame(() => {
          const panel = responsePanel.current;
          const aside = panel?.closest("aside");
          if (!panel || !aside) return;
          panel.querySelector("pre")?.scrollTo({ top: 0 });
          const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
          const top = panel.getBoundingClientRect().top;
          if (Math.min(window.innerHeight, aside.getBoundingClientRect().bottom) - top >= 180) return;
          // Keep the documentation and the left navigation in place on desktop.
          if (getComputedStyle(aside).position === "sticky") {
            aside.scrollBy({ top: top - aside.getBoundingClientRect().top - 96, behavior });
          } else {
            panel.scrollIntoView({ block: "nearest", behavior });
          }
        });
      }
    }
  }
  return (
    <aside
      id="playground"
      className="min-w-0 scroll-mt-16 space-y-4 lg:sticky lg:top-16 lg:max-h-[calc(100dvh-5rem)] lg:overflow-y-auto lg:overscroll-contain lg:px-0.5 lg:pb-1"
    >
      <div className="rounded-xl border bg-card shadow-xs">
        <div className="flex items-center gap-2 border-b px-4 py-3">
          <SquareTerminal className="size-4" />
          <h2 className="text-sm font-semibold">在线调试</h2>
          <Button
            variant="ghost"
            size="icon-xs"
            disabled={sending}
            className="ml-auto text-muted-foreground"
            aria-label="重置参数"
            data-tooltip="重置参数"
            onClick={() => {
              set(defaults(e));
              expand(false);
              show(null);
              view(false);
            }}
          >
            <RotateCcw className="size-3.5" />
          </Button>
        </div>
        <form
          className="space-y-3 p-4"
          onSubmit={(event) => {
            event.preventDefault();
            void run();
          }}
        >
          {params.length > 0 && (
            <div className="grid grid-cols-1 min-[26rem]:grid-cols-2 gap-x-3 gap-y-2.5">
              {params.slice(0, expanded ? undefined : 4).map(([name, p]) => {
                const change = (v: string) => set((prev) => ({ ...prev, [name]: v }));
                return (
                  <div key={name} className={cn("min-w-0 space-y-1.5", p.required && "col-span-2")}>
                    <label
                      htmlFor={"api-" + name}
                      className="block truncate font-mono text-xs"
                      data-tooltip={p.description}
                    >
                      {name}
                      {p.required && <span className="ml-1 text-destructive">*</span>}
                    </label>
                    {p.options ? (
                      <Options label={name} value={values[name]} options={p.options} onChange={change} optional />
                    ) : (
                      <Input
                        id={"api-" + name}
                        aria-label={name}
                        className="h-7 text-xs md:text-xs"
                        value={values[name]}
                        onChange={(event) => change(event.target.value)}
                        placeholder={p.example || "可选"}
                        required={p.required}
                        maxLength={name === "q" ? 64 : 160}
                        type={p.min === undefined ? "text" : "number"}
                        min={p.min}
                        max={p.max}
                        step={p.integer ? 1 : "any"}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {params.length > 4 && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="-ml-2 text-muted-foreground"
              aria-expanded={expanded}
              onClick={() => expand(!expanded)}
            >
              {expanded ? "收起参数" : "更多参数 · " + (params.length - 4)}
              <ChevronDown className={cn("size-3 transition-transform", expanded && "rotate-180")} />
            </Button>
          )}
          <div className="flex items-start gap-1 rounded-lg border bg-muted/40 px-2.5 py-2">
            <code className="flex-1 self-center text-xs leading-5 break-all">{url}</code>
            <CopyButton text={url} label="复制请求地址" />
          </div>
          <Button type="submit" className="h-9 w-full" disabled={!!cooldown || invalid || sending}>
            {sending ? (
              <LoaderCircle className="size-3.5 animate-spin" />
            ) : cooldown ? (
              <Timer />
            ) : (
              <Play className="size-3.5 fill-current" />
            )}
            {sending ? "正在请求…" : cooldown ? "冷却中 · " + cooldown + " 秒" : "发送请求"}
          </Button>
        </form>
      </div>
      <div className="overflow-hidden rounded-xl border bg-card">
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <h2 className="mr-auto pl-1 text-[13px] font-semibold">请求示例</h2>
          <Options label="示例语言" value={lang} options={languages} onChange={setLang} />
          <CopyButton text={snippet} label="复制代码" />
        </div>
        <Code className="bg-muted/35" text={snippet} />
      </div>
      <div ref={responsePanel} className="scroll-mt-16 overflow-hidden rounded-xl border bg-card">
        <div className="flex items-center gap-1 border-b px-2.5 py-2">
          <Button variant={live ? "ghost" : "secondary"} size="xs" aria-pressed={!live} onClick={() => view(false)}>
            响应示例
          </Button>
          <Button
            variant={live ? "secondary" : "ghost"}
            size="xs"
            aria-pressed={live}
            disabled={!result}
            onClick={() => view(true)}
          >
            实际响应
          </Button>
          <div className="ml-auto">
            <CopyButton text={response} label="复制响应" />
          </div>
        </div>
        <div aria-live="polite">
          {live && result && (
            <div className="space-y-1 border-b px-4 py-2 text-xs text-muted-foreground">
              <div className="flex flex-wrap items-center gap-x-3 tabular-nums">
                <b className={result.status === 200 ? "text-[var(--apr-ink)]" : "text-destructive"}>
                  {result.status || "连接失败"}
                </b>
                <span>{result.ms} ms</span>
                {result.remaining !== null && <span className="ml-auto">剩余 {result.remaining} 次</span>}
              </div>
              {result.url !== url && <p className="text-[var(--apr-amber)]">参数已更改，下方为上一次请求结果。</p>}
            </div>
          )}
        </div>
        <Code text={response} className="bg-muted/35" />
      </div>
    </aside>
  );
}
