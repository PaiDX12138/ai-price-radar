import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { ProductLogo } from "@/components/catalog/product-logo";
import { PLATFORM_LABEL } from "@/components/catalog/platform-logo";
import { PriceTrendButton } from "./price-trend-button";
import type { Data as TrendData } from "./trend-series";
import { canSetPrice, cheapest, hasStock, isOfferLive } from "@/lib/catalog/format";
import type { Product, OfferWithSource } from "@/lib/catalog/types";

export function OfferHeading({ product, offers, children, demo, totals, initialTrend }: {
  initialTrend?: TrendData;
  product: Product;
  offers: OfferWithSource[];
  totals?: { live: number; total: number };
  children: ReactNode;
  demo: boolean;
}) {
  const platformLabel = PLATFORM_LABEL[product.platform] ?? product.platform;
  const live = offers.filter(o => hasStock(o) && (demo || (isOfferLive(o) && o.source.collectStatus !== "failed")));
  const priced = live.filter(o => canSetPrice(o, product.slug, o.source, demo));
  const none = cheapest(priced.filter(o => o.comparison?.warranty.kind === "none"));
  const long = cheapest(priced.filter(o => o.warranty));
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
            <h1 className="text-base font-semibold max-xl:text-pretty wrap-anywhere tracking-tight sm:text-[17px]">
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
              <p className="basis-full text-pretty text-xs leading-5 text-muted-foreground wrap-anywhere">
                {product.summary}
              </p>
            ) : null}
          </div>
        </div>
      </div>

      <div className="grid min-w-0 max-w-full grid-cols-1 items-center gap-1.5 min-[36rem]:has-[a]:grid-cols-[1.2fr_1fr] md:flex md:w-fit md:flex-wrap md:gap-2 xl:shrink-0"
        aria-label="价格对比">
        <PriceTrendButton product={product} initial={initialTrend} noWarranty={none?.price} longWarranty={long?.price} />
        {children}
      </div>
    </div>
  );
}
