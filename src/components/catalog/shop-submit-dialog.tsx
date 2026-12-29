"use client";

import { useId, useState, type ReactNode } from "react";
import {
  CheckCircle2,
  Store,
  Package,
  ChevronRight,
  CircleAlert,
  Send,
  Link2,
  LoaderCircle,
} from "lucide-react";
import { PLATFORM_LABEL, PlatformLogo } from "@/components/catalog/platform-logo";
import { SourcePlatformLogo, type SourcePlatformId } from "@/components/catalog/source-platform-logo";
import { useSearchParams } from "next/navigation";
import type { BoardSection } from "@/lib/catalog/board-sections";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { PlatformId, PlatformTabId } from "@/lib/catalog/types";
import { cn } from "@/lib/utils";

const MODE_HOME = "homepage";
const MODE_OTHER = "other";

const HOME_PLATFORM_LOGOS: SourcePlatformId[] = [
  "liandong", "yunmao", "qxvx", "shop16688", "kami", "dujiao",
];

type ShopSubmitDialogProps = {
  className?: string;
  sections: BoardSection[];
  active: PlatformTabId;
};

type FieldTone = "idle" | "error" | "warn" | "ok";

type SubmitResult = {
  ok: boolean;
  title: string;
  detail?: string;
  fieldHint?: string;
  /** 已收录 / 已核对过 → 琥珀色提示，不算失败 */
  duplicate?: boolean;
};

function CategorySelect({ label, value, options, onChange }: {
  label: string;
  value: string;
  options: { id: string; label: string }[];
  onChange: (id: string) => void;
}) {
  const selected = options.find(o => o.id === value);
  return (
    <div className="grid min-w-0 gap-1.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <Select value={selected?.id ?? null} disabled={!options.length} onValueChange={id => { if (id) onChange(id); }}>
        <SelectTrigger aria-label={label} className="w-full min-w-0 gap-1 data-[size=default]:h-9">
          <SelectValue className="min-w-0" placeholder={"选择" + label}>
            <span className="truncate">{selected?.label ?? ("选择" + label)}</span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent align="start" alignItemWithTrigger={false} className="min-w-[min(17rem,calc(100vw-2.5rem))] max-w-[calc(100vw-2.5rem)]">
          {options.map(o => (
            <SelectItem key={o.id} value={o.id} className="min-h-9 px-2 pr-7 text-[13px] [&>span:first-child]:shrink [&>span:first-child]:whitespace-normal">
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function FieldHint({
  tone,
  children,
}: {
  tone: FieldTone;
  children: ReactNode;
}) {
  if (!children) return null;
  return (
    <p
      role="status"
      className={cn(
        "flex items-start gap-1.5 text-[12px] font-medium leading-snug",
        "animate-in fade-in-0 slide-in-from-top-1 duration-200",
        tone === "error" && "text-rose-600 dark:text-rose-400",
        tone === "warn" && "text-amber-700 dark:text-amber-400",
        tone === "ok" && "text-emerald-700 dark:text-emerald-400",
        tone === "idle" && "text-muted-foreground",
      )}
    >
      <CircleAlert
        className={cn(
          "mt-0.5 size-3.5 shrink-0",
          tone === "error" && "text-rose-500",
          tone === "warn" && "text-amber-500",
          tone === "ok" && "text-emerald-500",
        )}
        aria-hidden
        strokeWidth={2.25}
      />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

export function ShopSubmitDialog({ className, sections, active }: ShopSubmitDialogProps) {
  const formId = useId();
  const params = useSearchParams();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<string>(MODE_HOME);
  const [url, setUrl] = useState("");
  const [productLine, setProductLine] = useState<PlatformId>("chatgpt");
  const [sectionId, setSectionId] = useState("");
  const [slug, setSlug] = useState("");
  const [fieldHint, setFieldHint] = useState<string | null>(null);
  const [fieldTone, setFieldTone] = useState<FieldTone>("idle");
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<SubmitResult | null>(null);

  const lines = [...new Set(sections.map(s => s.platform))];
  const groups = sections.filter(s => s.platform === productLine);
  const section = groups.find(s => s.id === sectionId);
  const product = section?.items.find(i => i.slug === slug);
  const detail = mode === MODE_OTHER;

  const reset = () => {
    setMode(MODE_HOME);
    setUrl("");
    setSectionId("");
    setSlug("");
    setFieldHint(null);
    setFieldTone("idle");
    setPending(false);
    setResult(null);
  };

  const clearHint = () => {
    setFieldHint(null);
    setFieldTone("idle");
  };

  const showFieldError = (text: string, tone: FieldTone = "error") => {
    setFieldHint(text);
    setFieldTone(tone);
  };

  const onOpenChange = (next: boolean) => {
    if (pending) return;
    if (next) {
      const platform = lines.find(id => id === params.get("platform")) ??
        (params.has("platform") && active !== "all" ? active : lines[0]);
      const group = sections.find(s => s.platform === platform && s.id === params.get("section"));
      setProductLine(platform);
      setSectionId(group?.id ?? "");
      setSlug(group?.items.find(i => i.slug === params.get("product"))?.slug ?? "");
    }
    setOpen(next);
    if (!next) reset();
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pending) return;

    if (!url.trim()) {
      showFieldError("请填写链接");
      return;
    }
    if (detail && !product) {
      showFieldError("请选择商品分类", "warn");
      return;
    }

    setPending(true);
    clearHint();

    try {
      const res = await fetch("/api/shops/submit", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          mode,
          url: url.trim(),
          productLine: mode === MODE_OTHER ? productLine : undefined,
          productSlug: detail ? product?.slug : undefined,
        }),
      });
      const data = (await res.json().catch(() => null)) as
        | (SubmitResult & { fieldHint?: string; code?: string })
        | null;

      if (!data) {
        setResult({
          ok: false,
          title: "提交失败",
          detail: "服务无响应，请稍后重试",
        });
        showFieldError("暂时无法提交");
        return;
      }

      if (!data.ok) {
        if (data.fieldHint) showFieldError(data.fieldHint, "error");
        setResult({
          ok: false,
          title: data.title || "未通过",
          detail: data.detail,
          fieldHint: data.fieldHint,
        });
        return;
      }

      const duplicate =
        Boolean(data.duplicate) ||
        data.code === "shop_duplicate" ||
        data.code === "detail_duplicate";

      if (duplicate && data.fieldHint) {
        showFieldError(data.fieldHint, "warn");
      } else {
        clearHint();
      }
      setResult({
        ok: true,
        duplicate,
        title: data.title || "已完成",
        detail: data.detail,
        fieldHint: data.fieldHint,
      });
    } catch {
      setResult({
        ok: false,
        title: "网络异常",
        detail: "请检查网络后重试",
      });
      showFieldError("网络异常");
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger
        className={cn(
          "group relative flex max-w-[16.5rem] items-center gap-2 rounded-lg border border-border/80",
          "bg-card px-2.5 py-1.5 text-left shadow-[0_1px_0_color-mix(in_oklab,var(--foreground)_4%,transparent)]",
          "transition-[border-color,background-color,box-shadow,transform] duration-200 ease-out",
          "hover:border-[color-mix(in_oklab,var(--apr-ink)_28%,var(--border))]",
          "hover:bg-[color-mix(in_oklab,var(--apr-ink-soft)_55%,var(--card))]",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
          "active:translate-y-px",
          className,
        )}
      >
        <span
          className="absolute left-0 top-1/2 h-[52%] w-[3px] -translate-y-1/2 rounded-r-full bg-[var(--apr-ink)]/80"
          aria-hidden
        />
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-[var(--apr-ink-soft)] text-[var(--apr-ink)]">
          <Send className="size-3.5" aria-hidden strokeWidth={2} />
        </span>
        <span className="min-w-0 flex-1 leading-none">
          <span className="hidden text-[11px] leading-none text-muted-foreground min-[480px]:block">
            没有你的／想看见的店铺？
          </span>
          <span className="flex items-center gap-0.5 min-[480px]:mt-1">
            <span className="relative inline-block font-semibold tracking-[-0.02em] text-foreground">
              <span
                className="absolute inset-x-[-2px] bottom-[0.08em] z-0 h-[0.42em] rounded-[1px] bg-[color-mix(in_oklab,var(--apr-ink)_22%,transparent)]"
                aria-hidden
              />
              <span className="relative z-10 text-[13px] sm:text-sm">收录申请</span>
            </span>
            <ChevronRight
              className="relative z-10 size-3.5 text-[var(--apr-ink)]/70 transition-transform group-hover:translate-x-0.5"
              aria-hidden
              strokeWidth={2.25}
            />
          </span>
        </span>
      </DialogTrigger>

      <DialogContent className="gap-5 sm:max-w-lg" showCloseButton={!pending}>
        {result ? (
          <div className="flex flex-col items-center gap-4 py-4 text-center animate-in fade-in-0 zoom-in-95 duration-200">
            <span
              className={cn(
                "flex size-12 items-center justify-center rounded-full ring-1",
                !result.ok
                  ? "bg-rose-500/10 text-rose-600 ring-rose-500/20 dark:text-rose-400"
                  : result.duplicate
                    ? "bg-amber-500/10 text-amber-700 ring-amber-500/25 dark:text-amber-400"
                    : "bg-emerald-500/10 text-emerald-600 ring-emerald-500/20 dark:text-emerald-400",
              )}
            >
              {!result.ok || result.duplicate ? (
                <CircleAlert className="size-6" strokeWidth={2} aria-hidden />
              ) : (
                <CheckCircle2 className="size-6" strokeWidth={2} aria-hidden />
              )}
            </span>
            <div className="space-y-1.5">
              <h2 className="text-base font-semibold tracking-tight text-foreground">
                {result.title}
              </h2>
              {result.detail ? (
                <p className="mx-auto max-w-[22rem] text-[13px] leading-relaxed text-muted-foreground">
                  {result.detail}
                </p>
              ) : null}
            </div>
            <DialogFooter className="w-full sm:justify-center">
              {result.ok ? (
                <DialogClose render={<Button type="button" className="min-w-28" />}>
                  完成
                </DialogClose>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  className="min-w-28"
                  onClick={() => setResult(null)}
                >
                  返回修改
                </Button>
              )}
            </DialogFooter>
          </div>
        ) : (
          <>
            <DialogHeader className="gap-1.5 pr-6">
              <DialogTitle className="flex items-center gap-2">
                <span className="h-4 w-[3px] rounded-full bg-[var(--apr-ink)]" aria-hidden />
                收录申请
              </DialogTitle>
              <DialogDescription className="sr-only">店铺首页或商品详情</DialogDescription>
            </DialogHeader>

            <form id={formId} onSubmit={onSubmit} className="min-w-0">
              <fieldset disabled={pending} className="grid min-w-0 grid-cols-1 gap-4">
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1" role="group" aria-label="收录方式">
                  {([ [MODE_HOME, "店铺首页", Store], [MODE_OTHER, "商品详情", Package] ] as const).map(([id, text, Icon]) => (
                    <Button key={id} type="button" variant="ghost" aria-pressed={mode === id}
                      className={cn("h-auto min-w-0 flex-col gap-1.5 px-1 py-2 text-[13px] text-muted-foreground", mode === id &&
                        "bg-background text-[var(--apr-ink)] shadow-sm ring-1 ring-border/60 hover:bg-background")}
                      onClick={() => { if (mode !== id) { setMode(id); setUrl(""); clearHint(); } }}>
                      <span className="inline-flex items-center gap-2">
                        <Icon className="size-4" aria-hidden />{text}
                      </span>
                      {id === MODE_HOME && (
                        <span className="inline-flex items-center gap-1 max-[380px]:gap-0.5 max-[350px]:-space-x-0.5 max-[350px]:gap-0">
                          {HOME_PLATFORM_LOGOS.map(platform => (
                            <SourcePlatformLogo key={platform} platform={platform} size={14} framed />
                          ))}
                        </span>
                      )}
                    </Button>
                  ))}
                </div>
                {detail && <>
                  <div className="grid gap-1.5">
                    <span className="text-xs text-muted-foreground">平台</span>
                    <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="商品平台">
                      {lines.map(id => (
                        <Button type="button" key={id} variant="outline" aria-pressed={productLine === id}
                          onClick={() => {
                            if (id === productLine) return;
                            setProductLine(id);
                            setSectionId("");
                            setSlug("");
                            clearHint();
                          }}
                          className={cn("h-9 min-w-0 gap-1.5 px-1 text-xs font-medium max-[360px]:gap-1 max-[360px]:text-[11px]",
                            productLine === id && "border-[var(--apr-ink)]/35 bg-[var(--apr-ink-soft)] text-[var(--apr-ink)]")}>
                          <PlatformLogo platform={id} size={14} />{PLATFORM_LABEL[id]}
                        </Button>
                      ))}
                    </div>
                  </div>
                  <div className="grid min-w-0 grid-cols-1 gap-3 min-[480px]:grid-cols-[2fr_3fr]">
                    <CategorySelect label="板块" value={sectionId} options={groups}
                      onChange={id => { if (id !== sectionId) { setSectionId(id); setSlug(""); clearHint(); } }} />
                    <CategorySelect label="商品分类" value={slug}
                      options={section?.items.map(i => ({ id: i.slug, label: i.name })) ?? []}
                      onChange={id => { setSlug(id); clearHint(); }} />
                  </div>
                </>}
                <div className="grid min-w-0 gap-1.5">
                  <Label htmlFor={formId + "-url"} className="text-xs text-muted-foreground">
                    {detail ? "商品链接" : "店铺链接"}
                  </Label>
                  <div className="relative">
                    <Link2 className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
                    <Input id={formId + "-url"} type="url" inputMode="url" autoComplete="off"
                      placeholder={detail ? "https://…/item/…" : "https://…/shop/…"}
                      value={url} onChange={e => { setUrl(e.target.value); clearHint(); }}
                      aria-invalid={fieldTone === "error" || undefined} className="h-9 pl-8" />
                  </div>
                  {fieldHint && <FieldHint tone={fieldTone}>{fieldHint}</FieldHint>}
                </div>
              </fieldset>
            </form>

            <DialogFooter className="flex-row justify-end py-3">
              <DialogClose
                render={<Button type="button" variant="outline" disabled={pending} />}
              >
                取消
              </DialogClose>
              <Button type="submit" form={formId} disabled={pending || !url.trim() || (detail && !product)} className="gap-1.5">
                {pending ? (
                  <>
                    <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
                    检查中
                  </>
                ) : (
                  detail ? "核对" : "提交"
                )}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
