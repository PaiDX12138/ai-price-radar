import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { TextBand, type TextBandTone } from "@/components/catalog/text-band";
import { ProductLogo } from "@/components/catalog/product-logo";
import { PLATFORM_LABEL } from "@/components/catalog/platform-logo";
import { canSetPrice, cheapest, formatCny, isOfferLive, isOfferStale, OFFER_REMINDER_HINT } from "@/lib/catalog/format";
import type { Product, OfferWithSource } from "@/lib/catalog/types";
import { cn } from "@/lib/utils";

export function OfferHeading({ product, offers, children, demo, totals }: {
  product: Product;
  offers: OfferWithSource[];
  totals?: { live: number; total: number };
  children: ReactNode;
  demo: boolean;
}) {
  const platformLabel = PLATFORM_LABEL[product.platform] ?? product.platform;
  // The comparison strip follows the entire filtered set, not just this page.
  const trial = product.slug === "chatgpt-plus";
  const live = offers.filter(o => o.status !== "out_of_stock" && (demo || (isOfferLive(o) && o.source.collectStatus !== "failed")));
  const priced = live.filter(o => canSetPrice(o, product.slug, o.source, demo));
  const primary = cheapest(trial ? priced : priced.filter(o => !o.warranty));
  const ordinary = trial ? cheapest(priced.filter(o=>!o.comparison?.restricted)) : null;
  const long = cheapest(priced.filter(o => o.warranty));
  const monthly = trial ? cheapest(priced.filter(o => o.comparison?.monthlyExclusive)) : null;
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border/80 bg-card px-3 py-2.5 xl:flex-row xl:items-center sm:gap-4 sm:px-3.5">
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <ProductLogo
          slug={product.slug}
          name={product.name}
          size={32}
          className="mt-0.5"
        />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <h1 className="text-base font-semibold max-xl:text-pretty max-xl:wrap-anywhere xl:truncate tracking-tight sm:text-[17px]">
              {product.name}
            </h1>
            <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
              有货 {totals?.live ?? live.length} / 渠道 {totals?.total ?? offers.length}
            </span>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <Badge variant="secondary" className="h-5 px-1.5 text-[11px] font-normal">
              {product.deliveryType}
            </Badge>
            <Badge variant="outline" className="h-5 px-1.5 text-[11px] font-normal">
              {platformLabel}
            </Badge>
            {product.priceUnit && <Badge variant="outline">{product.priceUnit === "仅展示" ? "不同规格，仅展示" : "比价：" + product.priceUnit}</Badge>}
            {product.summary ? (
              <p className="min-w-0 basis-full text-xs text-pretty xl:flex-1 xl:truncate text-muted-foreground">
                {product.summary}
              </p>
            ) : null}
          </div>
        </div>
      </div>

      <div
        className="flex w-full min-w-0 flex-wrap items-stretch gap-1.5 sm:gap-2 xl:w-auto xl:max-w-[72%] xl:justify-end"
        aria-label="价格对比"
      >
        {children}
        {primary != null ||
        long != null ? (
          <div
            className={cn(
              // 默认格宽 ≈ 原 5.5rem；价格变长时整组按内容加宽，避免 ¥1,800 挤出
              "inline-grid w-max max-w-full items-stretch max-md:w-full gap-1.5 sm:gap-2",
              ordinary && monthly && long ? "grid-cols-2 xl:grid-cols-4" : ordinary ? "grid-cols-2" : monthly != null && long != null
                ? "grid-cols-3" : monthly != null || primary != null &&
                long != null
                ? "grid-cols-2 md:grid-cols-[repeat(2,minmax(5.5rem,max-content))]"
                : "grid-cols-1 md:grid-cols-[minmax(5.5rem,max-content)]",
            )}
          >
            {primary != null ? (
              <CompareBlock
                label={trial ? (primary.comparison?.restricted ? "全部最低·受限" : "全部最低") : "非长保最低"}
                labelTone="ink"
                soft="border-[color-mix(in_oklab,var(--apr-ink)_28%,var(--border))] bg-[var(--apr-ink-soft)]"
                valueClass="text-[var(--apr-price)]"
                value={formatCny(primary.price)} reminder={!demo && isOfferStale(primary)}
              />
            ) : null}
            {ordinary ? (
              <CompareBlock label="普通成品" soft="border-border bg-muted/40" valueClass="text-foreground" value={formatCny(ordinary.price)} reminder={!demo && isOfferStale(ordinary)} />
            ) : null}
            {monthly != null ? (
              <CompareBlock label="月度独享" soft="border-border bg-muted/40" valueClass="text-foreground" value={formatCny(monthly.price)} reminder={!demo && isOfferStale(monthly)} />
            ) : null}
            {long != null ? (
              <CompareBlock
                label="长保最低"
                labelTone="amber"
                soft="border-[color-mix(in_oklab,var(--apr-amber)_28%,var(--border))] bg-[var(--apr-amber-soft)]"
                valueClass="text-[var(--apr-price-warranty)]"
                value={formatCny(long.price)} reminder={!demo && isOfferStale(long)}
              />
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function CompareBlock({
  label,
  labelTone = "violet",
  soft,
  valueClass,
  value,
  reminder,
}: {
  label: string;
  labelTone?: TextBandTone;
  soft: string;
  valueClass: string;
  value: ReactNode;
  reminder: boolean;
}) {
  return (
    <div
      className={cn(
        "flex h-full min-h-[3.75rem] min-w-[5.5rem] flex-col rounded-md border px-2 py-1.5 text-center sm:text-left",
        soft,
      )}
    >
      <div className="shrink-0 text-[10px] font-medium leading-none text-foreground">
        <TextBand tone={labelTone}>{label}</TextBand>
      </div>
      <div
        className={cn(
          "flex flex-1 items-center justify-center sm:justify-start",
          "whitespace-nowrap font-mono text-sm font-semibold tabular-nums leading-none sm:text-[15px]",
          valueClass,
        )}
      >
        {value}
      </div>
      {reminder && (
        <span className="text-[10px] font-medium text-[var(--apr-amber)]" data-tooltip={OFFER_REMINDER_HINT}>
          待更新
        </span>
      )}
    </div>
  );
}
