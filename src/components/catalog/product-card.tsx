import { PriceTrendButton } from "./price-trend-button";
import { CardCornerArrow } from "@/components/catalog/card-corner-arrow";
import Link from "next/link";
import Image from "next/image";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  CardMeta,
  CardMetaRow,
  CardUpdatedRow,
} from "@/components/catalog/card-meta";
import { PlatformLogo, PLATFORM_LABEL } from "@/components/catalog/platform-logo";
import { ProductLogo } from "@/components/catalog/product-logo";
import {
  SOURCE_PLATFORM_LABEL,
  SourcePlatformLogo,
  resolveSourcePlatform,
} from "@/components/catalog/source-platform-logo";
import { formatCny, OFFER_REMINDER_HINT } from "@/lib/catalog/format";
import type { ProductSummary } from "@/lib/catalog/types";
import { cn } from "@/lib/utils";

type ProductCardProps = {
  product: ProductSummary;
  ageLabel?: string | null;
  /** 列表页搜索词，带入详情「搜索渠道 / 标题」 */
  q?: string;
  exclude?: string[];
};

/** Summary card — title links to detail; shop name is a sibling external link (no nested anchors). */
export function ProductCard({ product, q, exclude, ageLabel }: ProductCardProps) {
  const reference = product.referenceRange;
  const primary = product.slug === "chatgpt-plus" ? product.lowestPrice : product.nonWarrantyLowestPrice;
  const long = product.warrantyLowestPrice;
  const both = primary != null && long != null &&
    (product.slug !== "chatgpt-plus" || product.nonWarrantyLowestPrice != null);
  const params = new URLSearchParams();
  if (q?.trim()) params.set("q", q.trim());
  for (const term of exclude ?? []) params.append("exclude", term);
  const href = `/products/${product.slug}` + (params.size ? "?" + params.toString() : "");
  const sourcePlatformId = product.lowestSourcePlatform
    ? resolveSourcePlatform(product.lowestSourcePlatform, product.lowestSourceHost ?? undefined)
    : null;
  const sourcePlatformLabel = sourcePlatformId
    ? SOURCE_PLATFORM_LABEL[sourcePlatformId]
    : null;

  return (
    <div className="group h-full rounded-xl outline-none">
      <Card
        size="sm"
        className={cn(
          "relative h-full bg-card shadow-sm ring-1 ring-foreground/10",
          "transition-[box-shadow,transform,ring-color] duration-200",
          "group-hover:-translate-y-0.5 group-hover:shadow-md group-hover:ring-foreground/20"
        )}
      >
        <CardHeader className="gap-2 border-b border-border/80 pb-(--card-spacing)">
          <Link
            prefetch={false}
            href={href}
            aria-label={`查看详情：${product.name}`}
            className={cn(
              "flex min-w-0 items-start gap-2.5 pr-16 rounded-md outline-none",
              "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            )}
          >
            <ProductLogo slug={product.slug} name={product.name} size={22} />
            <div className="min-w-0 flex-1">
              {/* 名称：下半高淡紫映衬，宽度随文字（勿拉满一行） */}
              <CardTitle className="relative inline-block max-w-full truncate text-[15px] font-semibold leading-snug tracking-tight text-neutral-900">
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-[50%] rounded-md bg-violet-200/75 dark:bg-violet-400/25"
                />
                <span className="relative">{product.name}</span>
              </CardTitle>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                {/* 类型：淡蓝标签 */}
                <span
                  className={cn(
                    "inline-flex h-5 max-w-[10rem] items-center truncate rounded-md px-1.5",
                    "bg-sky-100 text-[11px] font-medium tracking-tight text-sky-800",
                    "ring-1 ring-sky-200/80 dark:bg-sky-400/15 dark:text-sky-300 dark:ring-sky-400/25"
                  )}
                >
                  {product.deliveryType}
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                  {product.slug.startsWith("x-twitter-") ? (
                    <>
                      {/* X 订阅档挂 Grok 页，角标用 X logo */}
                      <Image
                        src="/brands/x.svg"
                        alt=""
                        width={12}
                        height={12}
                        className="size-3 shrink-0 object-contain"
                        aria-hidden
                      />
                      X
                    </>
                  ) : (
                    <>
                      <PlatformLogo platform={product.platform} size={12} />
                      {PLATFORM_LABEL[product.platform]}
                    </>
                  )}
                </span>
                {product.priceUnit && (
                  <span className="text-[11px] text-muted-foreground" data-tooltip="长保指明确质保至少 15 天；仅展示的报价不参与最低价。">
                    {product.priceUnit}
                  </span>
                )}
              </div>
            </div>
          </Link>
          <PriceTrendButton compact product={product} />
          <CardCornerArrow className="absolute right-3 top-3" />
        </CardHeader>

        <CardContent className="space-y-3">
          <div className={cn("grid min-h-[3.75rem] gap-2",both?"grid-cols-2":"grid-cols-1")}>
            {primary != null && (both || long == null) && (
              <PriceBlock
                label={product.slug === "chatgpt-plus" ? "最低·含受限" : "非长保最低"}
                value={primary}
                reminder={product.slug === "chatgpt-plus" ? product.lowestNeedsUpdate : product.nonWarrantyNeedsUpdate}
                tone="ink"
              />
            )}
            {long != null && (
              <PriceBlock label="长保最低" value={long} reminder={product.warrantyNeedsUpdate} tone="amber" />
            )}
            {primary == null && long == null && (
              <div className="flex min-w-0 flex-col justify-center gap-0.5 rounded-lg border border-border/80 bg-muted/30 px-2.5 py-1.5"
                data-tooltip={reference ? "在售渠道报价含不同规格或待核验费用，不参与最低价和历史走势" : undefined}>
                <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span>{reference ? "在售报价" : "渠道状态"}</span>
                  <Badge variant="secondary" className="h-5 text-[10px] font-normal">
                    {product.priceUnit==="仅展示" ? "规格不一" : product.inStockCount ? "待核验" : "暂无可比"}
                  </Badge>
                </div>
                {reference ? (
                  <span className="font-mono text-[15px] font-semibold tabular-nums tracking-tight">
                    {formatCny(reference.low)}{reference.low!==reference.high && " – "+formatCny(reference.high)}
                  </span>
                ) : (
                  <span className="text-sm font-medium">{product.inStockCount ? "暂无符合比价条件的报价" :
                    product.outStockCount ? "暂无现货" : product.channelCount ? "库存待更新" : "暂无报价"}</span>
                )}
              </div>
            )}
          </div>

          <CardMeta>
            <CardMetaRow label="渠道">
              <span className="block truncate tabular-nums max-[24rem]:text-[11px] max-[24rem]:tracking-tight" data-tooltip={`有货 ${product.inStockCount} / 缺货 ${product.outStockCount} · 共 ${product.channelCount}`}>
                <span className="font-semibold text-[var(--apr-ink)]">
                  有货 {product.inStockCount}
                </span>
                <span className="text-muted-foreground"> / </span>
                <span className="font-semibold text-destructive/80">
                  缺货 {product.outStockCount}
                </span>
                <span className="text-muted-foreground">
                  {" "}
                  · 共 {product.channelCount}
                </span>
              </span>
            </CardMetaRow>
            <CardMetaRow label={product.lowestSourceName ? "店铺" : reference ? "来源" : "比价"}>
              {product.lowestSourceName ? (
                <span
                  className="flex w-full min-w-0 items-center justify-end gap-1.5"
                  data-tooltip={
                    product.lowestSourceTitle
                      ? `${product.lowestSourceTitle}${product.lowestPrice != null ? ` · ${formatCny(product.lowestPrice)}` : ""}`
                      : undefined
                  }
                >
                  {product.lowestSourceUrl ? (
                    <a
                      href={product.lowestSourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-w-0 truncate font-medium text-foreground underline-offset-2 hover:underline"
                    >
                      {product.lowestSourceName}
                    </a>
                  ) : (
                    <span className="min-w-0 truncate">{product.lowestSourceName}</span>
                  )}
                  {sourcePlatformLabel && product.lowestSourcePlatform ? (
                    <>
                      <span className="h-3 w-px shrink-0 bg-border" aria-hidden />
                      <span
                        className="inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground"
                        data-tooltip="卡网平台"
                      >
                        <SourcePlatformLogo
                          platform={product.lowestSourcePlatform}
                          host={product.lowestSourceHost ?? undefined}
                          size={12}
                          framed={false}
                        />
                        {sourcePlatformLabel}
                      </span>
                    </>
                  ) : null}
                  {product.lowestPrice != null ? (
                    <>
                      <span className="h-3 w-px shrink-0 bg-border" aria-hidden />
                      <span className="shrink-0 font-mono font-semibold tabular-nums text-[var(--apr-ink)]">
                        {formatCny(product.lowestPrice)}
                      </span>
                    </>
                  ) : null}
                </span>
              ) : (
                <span className="text-muted-foreground">{reference ? reference.shops+" 家在售店铺 · 仅供参考" :
                  product.inStockCount ? "报价待核验" : "暂无有效报价"}</span>
              )}
            </CardMetaRow>
            <CardUpdatedRow ageLabel={ageLabel} updatedAt={product.lowestPrice != null ? product.lowestUpdatedAt : reference?.seen ?? product.updatedAt} />
          </CardMeta>
        </CardContent>
      </Card>
    </div>
  );
}

function PriceBlock({
  label,
  value,
  tone,
  reminder,
}: {
  label: string;
  value: number;
  tone: "ink" | "amber";
  reminder: boolean;
}) {
  const soft =
    tone === "amber"
      ? "border-[color-mix(in_oklab,var(--apr-amber)_28%,var(--border))] bg-[var(--apr-amber-soft)]"
      : "border-[color-mix(in_oklab,var(--apr-ink)_28%,var(--border))] bg-[var(--apr-ink-soft)]";
  const priceClass =
    tone === "amber" ? "text-[var(--apr-amber)]" : "text-[var(--apr-ink)]";
  const stockLabel = reminder ? "待更新" : "有货";
  return (
    <div className={cn("relative min-w-0 rounded-lg border px-2.5 py-2 pr-12 max-sm:grid max-sm:grid-cols-[1fr_auto] max-sm:items-center max-sm:gap-x-0.5 max-sm:px-1.5", soft)}>
      <Badge
        variant={reminder ? "warning" : "success"}
        data-tooltip={reminder ? OFFER_REMINDER_HINT : undefined}
        className={cn(
          "absolute right-1.5 top-1.5 h-5 px-1.5 text-[10px] font-medium max-sm:static max-sm:col-start-2 max-sm:row-start-1 max-sm:px-1",
        )}
      >
        {stockLabel}
      </Badge>
      <div className="text-[10px] font-medium tracking-[0.08em] text-muted-foreground max-sm:row-start-1 max-sm:tracking-normal">
        {label}
      </div>
      <div
        className={cn(
          "mt-0.5 font-mono text-base font-semibold tabular-nums max-sm:col-span-full max-sm:wrap-anywhere",
          priceClass
        )}
      >
        {formatCny(value)}
      </div>
    </div>
  );
}
