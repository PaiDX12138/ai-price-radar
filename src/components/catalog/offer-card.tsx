"use client";

import { CardCornerArrow } from "@/components/catalog/card-corner-arrow";
import { Ban, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Mark, Preferences } from "@/lib/catalog/preferences";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  SOURCE_PLATFORM_LABEL,
  SourcePlatformLogo,
  resolveSourcePlatform,
} from "@/components/catalog/source-platform-logo";
import {
  formatCardTime,
  formatCny,
  formatListedAgo,
  formatRelativeTime,
  isOfferStale,
  OFFER_REMINDER_HINT,
  isOfferLive,
  resolveOfferStockLabel,
  statusBadge,
} from "@/lib/catalog/format";
import { offerPassedKyc } from "@/lib/catalog/kyc";
import { isSelfBuiltCardShop } from "@/lib/catalog/self-built";
import type { OfferWithSource } from "@/lib/catalog/types";
import { cn } from "@/lib/utils";

type OfferCardProps = {
  offer: OfferWithSource;
  ageLabel?: string | null;
  preferences: Preferences;
  busy: boolean;
  onMark: (kind: Mark, id: string, active: boolean) => void;
  /** Kept for call-site compat; delivery type is not shown on the card. */
  deliveryType?: string;
};

/** Tags that are collector/internal — never show to end users. */
const HIDDEN_TAG_RE =
  /^(shopapi|shop[\s_-]?api|kami|dujiao|card|publicproductsapi|getgptapi|ikunloveapi|xiaoheiwan|collector|api|raw|fixture)$/i;

/** Warranty / delivery / KYC noise already shown elsewhere. */
const REDUNDANT_TAG_RE =
  /^(有质保|无质保|质保|过kyc|已过kyc|成品账号|周边辅助|周边服务|辅助服务|订阅\/会员|中转服务)$/i;

function visibleProductTags(tags: string[]): string[] {
  return tags
    .filter((t) => {
      const s = t.trim();
      return s && !HIDDEN_TAG_RE.test(s) && !REDUNDANT_TAG_RE.test(s);
    })
    .slice(0, 3);
}

/** Shared channel offer card — all platforms. */
export function OfferCard({ offer, preferences, busy, onMark, ageLabel }: OfferCardProps) {
  const favorite = preferences.favorites.includes(offer.id);
  const blocked = preferences.blocked.includes(offer.sourceId);
  const stars = preferences.favoriteCounts[offer.id] ?? 0;
  const blocks = preferences.blockCounts[offer.sourceId] ?? 0;
  const starLabel = favorite ? "取消收藏商品" : "收藏商品";
  const blockLabel = blocked ? "取消拉黑店铺" : "拉黑店铺";
  const live = isOfferLive(offer) && offer.source.collectStatus !== "failed";
  const stale = isOfferStale(offer);
  const stockHint = offer.lifecycleReason === "unknown_stock"
    ? "店铺未提供可核实的库存，暂不参与最低价"
    : offer.lifecycle === "pending"
      ? "商品未在最新完整列表中确认，暂不参与最低价"
      : offer.source.collectStatus === "failed"
        ? "最近一次采集失败，显示的是上次成功采到的数据"
        : !live ? "报价已满 60 分钟或时间无效，仅展示历史记录，不参与最低价"
        : stale ? OFFER_REMINDER_HINT : undefined;
  const badge = live ? statusBadge(offer.status) : { label: "待核验", className: "" };
  const inStock = live && offer.status !== "out_of_stock";
  const passedKyc = offerPassedKyc(offer);
  const selfBuilt = isSelfBuiltCardShop({
    platform: offer.source.platform,
    host: offer.source.host,
    collectorKind: offer.source.collectorKind,
  });
  const shopBadges = (
    <>
      {passedKyc ? (
        <Badge
          variant="outline"
          className="h-5 shrink-0 border-violet-700/30 bg-violet-600/12 px-1.5 text-[11px] font-medium text-violet-800 dark:border-violet-400/35 dark:bg-violet-400/15 dark:text-violet-300 @max-[23.5rem]/offer:px-1"
        >
          过Kyc
        </Badge>
      ) : null}
      {selfBuilt ? (
        <span
          data-tooltip="商家自建卡网（非联动/云猫/QXVX 平台店）"
          className="relative inline-block shrink-0 text-[11px] font-medium tracking-tight text-foreground"
        >
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[50%] rounded-md bg-orange-400/70 dark:bg-orange-500/45"
          />
          <span className="relative">自建<span className="@max-[23.5rem]/offer:hidden">卡网</span></span>
        </span>
      ) : null}
    </>
  );
  const comparison = offer.comparison;
  const warrantyLabel = offer.warranty ? "长保" : ({
    short: "短保", initial: "首登/开通", limited: "有限质保", none: "无质保", unknown: "质保未明", long: "长保",
  })[comparison?.warranty?.kind ?? "unknown"];
  const productTags = visibleProductTags(offer.tags);
  const platformId = resolveSourcePlatform(offer.source.platform, offer.source.host);
  const platformLabel = SOURCE_PLATFORM_LABEL[platformId];
  const listedAgo = formatListedAgo(offer.source.listedAt);
  const updatedAgo = ageLabel ?? formatListedAgo(offer.lastSeenAt || offer.capturedAt);
  const priceColor = !inStock
    ? undefined
    : offer.warranty
      ? "var(--apr-price-warranty)"
      : "var(--apr-price)";

  return (
    <div className="group @container/offer relative flex h-full w-full min-w-0 flex-1">
      <Card
        size="sm"
        className={cn(
          // 取消 Card 默认竖向 gap，避免色带与底栏之间被撑开；色带/底栏均为贴边兄弟块
          "relative flex w-full min-w-0 flex-1 flex-col gap-0 bg-card py-0 pb-0 shadow-sm ring-1 ring-foreground/10",
          "transition-[box-shadow,transform,ring-color] duration-200",
          "group-hover:-translate-y-0.5 group-hover:shadow-md group-hover:ring-foreground/20"
        )}
      >
        <a
          href={offer.url}
          data-tooltip-surface
          target="_blank"
          rel="noopener noreferrer"
          className="absolute inset-0 z-10 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          aria-label={`打开原站 ${offer.source.name}`}
        />
        {/* 店名用尽可用空间后才省略；计数、标记和箭头始终同排。 */}
        <CardHeader className="min-w-0 grid-cols-[minmax(0,1fr)] gap-0 rounded-none border-0 py-2.5">
          <div className="flex min-w-0 items-center gap-2 whitespace-nowrap @max-[22rem]/card-header:gap-1">
            <SourcePlatformLogo
              platform={offer.source.platform}
              host={offer.source.host}
              size={32}
              framed={false}
              className="size-8 shrink-0 [&>img]:max-h-full [&>img]:max-w-full @max-[22rem]/card-header:size-6"
            />
            <CardTitle
              data-tooltip={offer.source.name}
              className="relative min-w-0 truncate text-sm font-semibold tracking-tight text-foreground"
            >
              <span
                aria-hidden
                className="pointer-events-none absolute inset-x-0 bottom-0 h-[50%] rounded-md bg-violet-200/75 dark:bg-violet-400/25"
              />
              <span className="relative">{offer.source.name}</span>
            </CardTitle>
            <span className="inline-flex shrink-0 items-center gap-2 text-[11px] tabular-nums text-muted-foreground @max-[22rem]/card-header:gap-1">
              <span className="inline-flex items-center gap-0.5" data-tooltip={`${stars} 人收藏了这件商品`}>
                <Star aria-hidden className="size-3.5 text-amber-600" />
                <span className="sr-only">收藏商品人数</span>{stars}
              </span>
              <span className="inline-flex items-center gap-0.5" data-tooltip={`${blocks} 人拉黑了这家店铺`}>
                <Ban aria-hidden className="size-3.5 text-rose-500" />
                <span className="sr-only">拉黑店铺人数</span>{blocks}
              </span>
            </span>
            <Badge
              variant="outline"
              className={cn(
                "h-5 shrink-0 px-1.5 text-[11px] font-medium @max-[22rem]/card-header:px-1",
                offer.warranty
                  ? "border-emerald-800/25 bg-emerald-800/10 text-emerald-800 dark:border-emerald-400/30 dark:bg-emerald-400/10 dark:text-emerald-400"
                  : "border-amber-700/25 bg-amber-500/12 text-amber-800 dark:border-amber-400/30 dark:bg-amber-400/12 dark:text-amber-300"
              )}
            >
              {warrantyLabel}
            </Badge>
            {comparison?.restricted && (
              <Badge variant="secondary" className="h-5 shrink-0 px-1.5 text-[11px]">
                {comparison.restricted==="proxy"?"仅反代":"仅网页"}
              </Badge>
            )}
            {!comparison?.restricted && comparison?.unit === "试用成品" && comparison.status === "eligible" && comparison.term == null && (
              <Badge variant="secondary" className="h-5 shrink-0 px-1.5 text-[11px]">非明确月卡</Badge>
            )}
            {comparison?.status === "excluded" && (
              <Badge variant="secondary" data-tooltip={comparison.reasons.join("；")} className="h-5 shrink-0 px-1.5 text-[11px]">
                仅展示
              </Badge>
            )}
            <span className="contents @max-[21rem]/offer:hidden">{shopBadges}</span>
            <CardCornerArrow className="ml-auto @max-[22rem]/card-header:size-5" />
          </div>
        </CardHeader>

      {/* 标题区可伸缩：多余空白留在标题与标签之间，标签始终贴分割线上方 */}
      <div className="flex min-h-0 flex-1 flex-col">
        {/* padding 放在外层：避免与 -webkit-line-clamp 同元素时行高取整露出半行 */}
        <div className="bg-[#f0f5fb] px-(--card-spacing) py-2.5">
          <p
            className="min-w-0 overflow-hidden break-words text-[15px] leading-5 font-medium text-neutral-900"
            style={{
              display: "-webkit-box",
              WebkitBoxOrient: "vertical",
              WebkitLineClamp: 3,
            }}
            data-tooltip={offer.sourceTitle}
          >
            {offer.sourceTitle}
          </p>
        </div>

        <div className="mt-auto flex flex-wrap items-center gap-2 max-sm:gap-1.5 border-b border-border/80 px-(--card-spacing) pt-1 pb-1.5">
          <span
            className="inline-flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground"
            data-tooltip="卡网平台"
          >
            <SourcePlatformLogo
              platform={offer.source.platform}
              host={offer.source.host}
              size={12}
              framed={false}
            />
            <span className="shrink-0">{platformLabel}</span>
          </span>
          {listedAgo ? (
            <>
              <span className="h-3 w-px shrink-0 bg-border" aria-hidden />
              <span
                className="relative inline-block shrink-0 tracking-tight text-neutral-900 max-sm:text-xs"
                data-tooltip={
                  offer.source.listedAt
                    ? `收录于 ${formatRelativeTime(offer.source.listedAt)}`
                    : undefined
                }
              >
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-[50%] rounded-md bg-emerald-200/80 dark:bg-emerald-400/30"
                />
                <span className="relative">收录于{listedAgo}</span>
              </span>
            </>
          ) : null}
          <span className="hidden @max-[21rem]/offer:contents">{shopBadges}</span>
          {productTags.length > 0 ? (
            <span className="hidden h-3 w-px shrink-0 bg-border sm:block" aria-hidden />
          ) : null}
          {productTags.length > 0 && (
            <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
              {productTags.map((tag) => (
                <span
                  key={tag}
                  data-tooltip={`商品类型：${tag}`}
                  className={cn(
                    "max-w-[10rem] truncate rounded-md px-1.5 leading-5",
                    "bg-[var(--apr-ink-soft)] text-[11px] font-medium tracking-tight text-[var(--apr-ink)]",
                    "ring-1 ring-[color-mix(in_oklab,var(--apr-ink)_18%,transparent)]"
                  )}
                >
                  {tag}
                </span>
              ))}
            </span>
          )}
        </div>
      </div>

      {/* 底栏：价格 | 库存（全宽贴边） */}
      <CardContent className="mt-auto shrink-0 space-y-2 bg-[#f0f5fb] pt-2.5 pb-(--card-spacing)">
        <div className="flex items-baseline gap-2 sm:gap-3">
          <div className="flex min-w-fit flex-[1.25] items-baseline gap-2 whitespace-nowrap @max-[21rem]/offer:flex-1 @max-[21rem]/offer:gap-1.5">
            <div
              className={cn(
                "font-mono text-xl font-semibold tabular-nums tracking-tight max-sm:text-lg",
                !inStock && "text-muted-foreground line-through"
              )}
              data-tooltip={offer.feeStatus==="unknown" ? "原站未确认买家手续费，仅展示标价，不计入最低价" :
                offer.buyerFee ? (offer.buyerFee.estimated?"预估手续费 ":"已含手续费 ")+formatCny(offer.buyerFee.amount) :
                offer.feeStatus==="free" ? "已确认买家免手续费" : undefined}
              style={priceColor ? { color: priceColor } : undefined}
            >
              {formatCny(offer.price)}
            </div>
            {offer.feeStatus==="unknown" ? (
              <span className="text-xs text-muted-foreground" data-tooltip="手续费未确认，标价不参与实付比价">标价</span>
            ) : offer.buyerFee && offer.buyerFee.amount > 0 ? (
              <span className="text-[13px] leading-none font-normal text-muted-foreground tabular-nums max-sm:text-xs @max-[21rem]/offer:text-[11px]">
                {offer.buyerFee.estimated ? "预估手续费" : "手续费"} {offer.buyerFee.amount.toFixed(2)} 元
              </span>
            ) : null}
          </div>
          <span
            className="h-7 w-px shrink-0 self-center bg-border"
            aria-hidden
          />
          <div className="min-w-0 flex-1">
            {(() => {
              const qual = resolveOfferStockLabel(offer);
              const isManual = qual === "人工发货";
              return (
            <div
              data-tooltip={stockHint}
              className={cn(
                "font-mono text-xl font-semibold tabular-nums tracking-tight max-sm:text-lg max-sm:wrap-anywhere",
                !inStock
                  ? "text-muted-foreground"
                  : isManual
                    ? "text-amber-700 dark:text-amber-400"
                  : offer.status === "low_stock"
                    ? "text-amber-700 dark:text-amber-400"
                    : "text-emerald-800 dark:text-emerald-400"
              )}
            >
              {live && offer.stockCount !== null && offer.stockCount !== undefined ? (
                <>
                  <span>{offer.stockCount}</span>
                  <span className="ml-1.5 inline-block whitespace-nowrap text-sm font-medium max-sm:text-xs @max-[21rem]/offer:ml-1 @max-[21rem]/offer:text-[11px]">{stale ? "上次 · " : ""}{badge.label}</span>
                </>
              ) : live && qual ? (
                // 无计件：库存一般 / 库存非常多；16688 人工发货 → 琥珀色「人工发货」
                <span className="text-sm font-medium max-sm:text-xs">{stale ? "上次 · " : ""}{qual}</span>
              ) : (
                <>
                  {/* 有货未计件且无文案：只显示状态，避免像漏数 */}
                  <span className="text-sm font-medium max-sm:text-xs">{live && stale ? "上次 · " : ""}{badge.label}</span>
                </>
              )}
            </div>
              );
            })()}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {live && stale && (
            <Badge variant="warning" className="h-5 shrink-0 px-1.5 text-[11px]" data-tooltip={OFFER_REMINDER_HINT}>
              待更新
            </Badge>
          )}
          <span className="min-w-0 flex-1 truncate text-xs tabular-nums text-[var(--apr-amber)]"
            suppressHydrationWarning
            data-tooltip={`上次更新 · ${formatRelativeTime(offer.lastSeenAt || offer.capturedAt)}`}>
            <span className="max-[24rem]:sr-only">上次更新 · </span>{formatCardTime(offer.lastSeenAt || offer.capturedAt)}
            {updatedAgo ? ` · ${updatedAgo}` : null}
          </span>
          <span className="h-3.5 w-px shrink-0 bg-border" aria-hidden />
          <div className="relative z-20 -my-1 flex shrink-0 gap-0.5 max-sm:[&>button]:size-8">
            <Button variant="ghost" size="icon-sm" aria-label={starLabel} data-tooltip={starLabel}
              aria-pressed={favorite} disabled={busy} onClick={() => onMark("favorite", offer.id, !favorite)}
              className={cn("text-muted-foreground hover:bg-amber-100 hover:text-amber-700", favorite && "text-amber-600")}>
              <Star aria-hidden className={cn("size-4", favorite && "fill-current")} />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label={blockLabel} data-tooltip={blockLabel}
              aria-pressed={blocked} disabled={busy} onClick={() => onMark("block", offer.sourceId, !blocked)}
              className={cn("text-muted-foreground hover:bg-rose-100 hover:text-rose-700", blocked && "text-rose-600")}>
              <Ban aria-hidden className="size-4" />
            </Button>
          </div>
        </div>
      </CardContent>
      </Card>
    </div>
  );
}
