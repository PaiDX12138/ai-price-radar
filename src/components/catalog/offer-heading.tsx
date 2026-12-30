"use client";

import { useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { PLATFORM_LABEL } from "@/components/catalog/platform-logo";
import { Picker } from "./catalog-picker";
import { PriceTrendButton } from "./price-trend-button";
import type { Data as TrendData } from "./trend-series";
import { canSetPrice, cheapest, hasStock, isOfferLive } from "@/lib/catalog/format";
import type { Product, OfferWithSource } from "@/lib/catalog/types";
import type { BoardSection } from "@/lib/catalog/board-sections";

function ProductPath({ product, sections, children }: { product: Product; sections: BoardSection[]; children: ReactNode }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const groups = sections.filter(s => s.platform === product.platform);
  const group = groups.find(s => s.items.some(i => i.slug === product.slug));
  if (!group) return <div className="min-w-0 flex-1"><h1 className="text-base font-semibold">{product.name}</h1>{children}</div>;

  const platforms = [...new Set(sections.map(s => s.platform))];
  const prefix = PLATFORM_LABEL[product.platform] + " ";
  function open(slug?: string) {
    if (!slug || slug === product.slug) return;
    startTransition(() => router.replace("/products/" + encodeURIComponent(slug), { scroll: false }));
  }
  const trigger = "w-auto min-w-0 gap-0.5 rounded-md border-0 bg-transparent px-1 py-0 shadow-none transition-colors data-[size=default]:h-6 hover:bg-[var(--apr-ink-soft)] dark:bg-transparent [&>svg]:size-3 [&>svg]:opacity-65";
  const unit = product.priceUnit === "仅展示" ? "不同规格，仅展示" : product.priceUnit;
  return (
    <div role="group" aria-label="商品分类切换" aria-busy={pending}
      className="@container/identity relative h-[3.75rem] min-h-[3.75rem] min-w-0 flex-1 rounded-md border border-border bg-card">
      <h1 className="sr-only">{product.name}</h1>
      <div className="grid h-full min-w-0 grid-cols-[minmax(0,1fr)_auto] grid-rows-[1.5rem_1.25rem] content-center items-center gap-y-0.5 pr-2.5 pl-[3.8125rem]">
        <div className="col-span-full -mx-1 flex min-w-0 items-center gap-0.5 @min-[29rem]/identity:col-span-1 @min-[32rem]/identity:gap-1">
          <Picker label="商品平台" value={product.platform} brand
            options={platforms.map(platform => ({ platform, id:platform, label:PLATFORM_LABEL[platform] }))}
            className={trigger+" group/brand static shrink-0 text-sm font-semibold tracking-tight text-[var(--apr-ink)] @max-[23rem]/identity:absolute @max-[23rem]/identity:inset-y-0 @max-[23rem]/identity:left-0 @max-[23rem]/identity:w-14 @max-[23rem]/identity:data-[size=default]:h-full @max-[23rem]/identity:[&>svg]:hidden @max-[23rem]/identity:[&>[data-slot=select-value]]:sr-only"}
            onChange={id => open(sections.find(s => s.platform === id)?.items[0]?.slug)} />
          <span aria-hidden className="hidden h-3 w-px shrink-0 bg-border @min-[23rem]/identity:block" />
          <Picker label="一级分类" value={group.id}
            className={trigger+" max-w-[42%] text-[13px] font-medium text-muted-foreground hover:text-foreground"}
            options={groups.map(s => ({ id:s.id, label:s.label }))}
            onChange={id => open(groups.find(s => s.id === id)?.items[0]?.slug)} />
          <span aria-hidden className="h-3 w-px shrink-0 bg-border" />
          <Picker label="二级分类" value={product.slug}
            className={trigger+" text-[15px] font-semibold tracking-tight text-foreground @min-[26rem]/identity:text-base"}
            options={group.items.map(i => ({ id:i.slug, label:i.name.startsWith(prefix) ? i.name.slice(prefix.length) : i.name }))}
            onChange={open} />
        </div>
        <div className="row-start-2 flex min-w-0 items-center gap-1.5">
          <Badge variant="secondary" data-tooltip={[unit, product.summary].filter(Boolean).join(" · ")} className="h-[1.125rem] max-w-full shrink-0 bg-sky-500/10 px-1.5 text-[11px] font-normal text-sky-800 dark:text-sky-300">{product.deliveryType}</Badge>
          {unit && <Badge variant="secondary" data-tooltip={product.summary} className="hidden h-[1.125rem] min-w-0 shrink @min-[20.75rem]/identity:inline-flex bg-[var(--apr-ink)]/6 px-1.5 text-[11px] font-normal text-[var(--apr-ink)]"><span className="truncate">{unit}</span></Badge>}
          {product.summary && <p data-tooltip={product.summary} className="hidden min-w-0 flex-1 truncate text-xs leading-5 text-muted-foreground @min-[29rem]/identity:block">{product.summary}</p>}
        </div>
        {children}
      </div>
      {pending && <span role="status" aria-label="正在切换商品" className="absolute bottom-0 left-1 h-0.5 w-16 rounded-full bg-[var(--apr-ink)] motion-safe:animate-pulse" />}
    </div>
  );
}

export function OfferHeading({ product, sections, offers, children, demo, totals, scoped, loading, initialTrend }: {
  loading?: boolean;
  sections: BoardSection[];
  scoped?: boolean;
  initialTrend?: TrendData;
  product: Product;
  offers: OfferWithSource[];
  totals?: { live: number; total: number; referenceRange?: { low: number; high: number } };
  children: ReactNode;
  demo: boolean;
}) {
  const live = offers.filter(o => hasStock(o) && (demo || (isOfferLive(o) && o.source.collectStatus !== "failed")));
  const priced = live.filter(o => canSetPrice(o, product.slug, o.source, demo));
  const lowest = cheapest(priced);
  const long = cheapest(priced.filter(o => o.warranty));
  // SQLite supplies a range across all pages; the local path has all matches.
  let low = Infinity, high = 0;
  if (!totals && product.priceUnit === "仅展示") {
    for (const { price } of live) {
      if (!Number.isFinite(price) || price <= 0) continue;
      low = Math.min(low, price);
      high = Math.max(high, price);
    }
  }
  const range = totals?.referenceRange ?? (high > 0 ? { low, high } : undefined);
  return (
    <div aria-busy={loading} className="@container rounded-xl border border-border/80 bg-card px-3 py-3 sm:px-4">
      <div className={cn("min-w-0 gap-2", children
        ? "flex flex-col @min-[74rem]:flex-row @min-[74rem]:items-center"
        : "grid grid-cols-1 @min-[44rem]:grid-cols-[minmax(0,1fr)_clamp(19rem,30%,25rem)]")}>
        <ProductPath product={product} sections={sections}>
          <span aria-busy={loading} className="col-start-2 row-start-2 ml-1 flex items-center gap-1 whitespace-nowrap text-[11px] text-muted-foreground tabular-nums motion-safe:transition-opacity aria-busy:opacity-40 @min-[29rem]/identity:row-span-2 @min-[29rem]/identity:row-start-1 @min-[29rem]/identity:ml-3 @min-[29rem]/identity:grid @min-[29rem]/identity:grid-cols-[auto_auto] @min-[29rem]/identity:gap-x-2 @min-[29rem]/identity:gap-y-0.5 @min-[29rem]/identity:border-l @min-[29rem]/identity:pl-3">
            有货 <strong className="text-right font-mono text-[13px] font-semibold text-[var(--apr-price)]">{totals?.live ?? live.length}</strong>
            <span aria-hidden className="text-muted-foreground/40 @min-[29rem]/identity:hidden">/</span>
            渠道 <span className="text-right font-mono text-[13px] font-medium text-foreground">{totals?.total ?? offers.length}</span>
          </span>
        </ProductPath>
        <div className={cn("grid min-w-0 max-w-full grid-cols-1 items-center gap-1.5", children
          ? "min-[36rem]:grid-cols-[1.2fr_1fr] md:flex md:w-fit md:flex-wrap md:gap-2 @min-[74rem]:shrink-0"
          : "[&>button]:w-full")}
          aria-label="价格对比">
          <PriceTrendButton range={range} loading={loading} product={product} initial={initialTrend} scoped={scoped} currentLow={lowest?.price} longWarranty={long?.price} />
          {children}
        </div>
      </div>
    </div>
  );
}
