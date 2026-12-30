"use client";

import { memo, startTransition, useEffect, useRef, useMemo, useState, type ReactNode } from "react";
import type { OfferWindow } from "@/lib/catalog/offer-window";
import { offerHay, matchesDeliveryType } from "@/lib/catalog/offer-match";
import { ExclusionFilter } from "./exclusion-filter";
import type { Data as TrendData } from "./trend-series";
import type { BoardSection } from "@/lib/catalog/board-sections";
import { OfferHeading } from "./offer-heading";
import { exclusionTest } from "@/lib/catalog/exclusions";
import { Ban, Search, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePreferences } from "./use-preferences";
import { orderOffers, type Mark, type Preferences } from "@/lib/catalog/preferences";
import { ListPagination } from "@/components/catalog/catalog-pagination";
import { OFFERS_PAGE_SIZE, parseCatalogPage } from "@/lib/catalog/pagination";
import { formatListedAgo } from "@/lib/catalog/format";
import { OfferCard } from "@/components/catalog/offer-card";
import {
  SOURCE_PLATFORM_LABEL,
  resolveSourcePlatform,
  type SourcePlatformId,
} from "@/components/catalog/source-platform-logo";
import { StickyPlatformFilter } from "@/components/catalog/sticky-platform-filter";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { offerPassedKyc } from "@/lib/catalog/kyc";
import { isSelfBuiltCardShop } from "@/lib/catalog/self-built";
import type { OfferWithSource, Product } from "@/lib/catalog/types";
import { cn } from "@/lib/utils";

const ALL = "__all__";

// Do not repaint 24 cards for a preference revision elsewhere on the site.
const LiveOfferCard = memo(OfferCard, (a, b) => {
  if (a.ageLabel !== b.ageLabel || a.busy !== b.busy || a.onMark !== b.onMark || a.offer !== b.offer) return false;
  const { id, sourceId } = a.offer;
  const l = a.preferences, r = b.preferences;
  return l.favorites.includes(id) === r.favorites.includes(id) &&
    l.blocked.includes(sourceId) === r.blocked.includes(sourceId) &&
    l.favoriteCounts[id] === r.favoriteCounts[id] && l.blockCounts[sourceId] === r.blockCounts[sourceId];
});

function mergeWindow(prev: OfferWindow | undefined, next: OfferWindow) {
  if (!prev) return next;
  const existing = new Map(prev.items.map(o => [o.id, o]));
  const items = next.items.map(o => {
    const old = existing.get(o.id);
    return old && JSON.stringify(old) === JSON.stringify(o) ? old : o;
  });
  return { ...next, items };
}

/** GPT：成品账号 / 订阅/会员 / 额度充值 / 辅助服务 / 中转服务 */
export const GPT_DELIVERY_TYPES = [
  "成品账号",
  "订阅/会员",
  "额度充值",
  "辅助服务",
  "中转服务",
] as const;

/** Claude：成品账号 / 接码/验证 / 订阅/会员 / 中转服务 / 辅助服务 */
export const CLAUDE_DELIVERY_TYPES = [
  "成品账号",
  "接码/验证",
  "订阅/会员",
  "中转服务",
  "辅助服务",
] as const;

/** Cursor：成品账号（普号）/ 订阅档（Pro·Pro+·Ultra）/ 辅助服务 */
export const CURSOR_DELIVERY_TYPES = ["成品账号", "订阅/会员", "辅助服务"] as const;

/** Kiro：成品账号 / 订阅档 / 额度充值 / 中转 / 辅助 */
export const KIRO_DELIVERY_TYPES = [
  "成品账号",
  "订阅/会员",
  "额度充值",
  "中转服务",
  "辅助服务",
] as const;

/** Gemini：成品账号 / 充值开通 / 订阅 / 中转 / 辅助 */
export const GEMINI_DELIVERY_TYPES = [
  "成品账号",
  "充值/开通",
  "订阅/会员",
  "中转服务",
  "辅助服务",
] as const;

/** 邮箱：统一 邮箱/账号（分档靠标准商品卡，不靠类型筛） */
export const EMAIL_DELIVERY_TYPES = ["邮箱/账号"] as const;

/** 接码：统一 接码/验证（分档靠标准商品卡） */
export const SMS_DELIVERY_TYPES = ["接码/验证"] as const;

/** 其他：工具账号 / 订阅 / 虚拟卡 / 礼品卡 / 其他 */
export const OTHER_DELIVERY_TYPES = [
  "工具账号",
  "订阅/会员",
  "虚拟卡",
  "礼品卡",
  "其他",
] as const;

type ProductOffersPanelProps = {
  product: Product;
  demo: boolean;
  children: ReactNode;
  initialExclude: string[];
  initialPreferences: Preferences;
  offers: OfferWithSource[];
  initialWindow?: OfferWindow;
  sections: BoardSection[];
  initialTrend?: TrendData;
  /** 全站已接入卡网平台；缺省时回退为当前报价里出现的平台 */
  sourcePlatforms?: Array<{ id: SourcePlatformId; label: string }>;
  /** 从列表页带入的搜索词（填入「搜索渠道 / 标题」并立即筛选） */
  initialQ?: string;
};

export function ProductOffersPanel({
  product,
  demo,
  children,
  initialExclude,
  initialPreferences,
  initialWindow,
  initialTrend,
  sections,
  offers,
  sourcePlatforms,
  initialQ = "",
}: ProductOffersPanelProps) {
  const { slug, platform, deliveryType } = product;
  const [exclude, setExclude] = useState(initialExclude);
  const { data, setMark, busy, error, reload } = usePreferences(`product:${slug}`, initialPreferences, !!initialWindow);
  const preferences = data ?? initialPreferences;
  const [order, setOrder] = useState<Mark | null>(null);
  const [type, setType] = useState(ALL);
  const [shopPlatform, setShopPlatform] = useState(ALL);
  const [warrantyOnly, setWarrantyOnly] = useState(false);
  const [kycOnly, setKycOnly] = useState(false);
  /** 开启后隐藏商家自建卡网；默认不过滤 */
  const [hideSelfBuilt, setHideSelfBuilt] = useState(false);
  const [minPrice, setMinPrice] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [q, setQ] = useState(() => initialQ.trim());
  const [page, setPage] = useState(1);
  const showKycFilter = platform === "claude";

  function changeFilter(update: () => void) {
    update();
    setPage(1);
  }

  const typeOptions = useMemo(() => {
    if (platform === "chatgpt") return [...GPT_DELIVERY_TYPES];
    if (platform === "claude") return [...CLAUDE_DELIVERY_TYPES];
    if (platform === "cursor") return [...CURSOR_DELIVERY_TYPES];
    if (platform === "kiro") return [...KIRO_DELIVERY_TYPES];
    if (platform === "gemini") return [...GEMINI_DELIVERY_TYPES];
    if (platform === "email") return [...EMAIL_DELIVERY_TYPES];
    if (platform === "sms") return [...SMS_DELIVERY_TYPES];
    if (platform === "other") return [...OTHER_DELIVERY_TYPES];
    const set = new Set<string>();
    if (deliveryType.trim()) set.add(deliveryType.trim());
    return [...set];
  }, [platform, deliveryType]);

  // 全站接入平台（链动/云猫…）对各 AI 板块一视同仁；不按本页报价裁剪
  const platformOptions = useMemo(() => {
    if (sourcePlatforms && sourcePlatforms.length > 0) {
      return sourcePlatforms.map((p) => [p.id, p.label] as [SourcePlatformId, string]);
    }
    const map = new Map<SourcePlatformId, string>();
    for (const offer of offers) {
      const id = resolveSourcePlatform(offer.source.platform, offer.source.host);
      map.set(id, SOURCE_PLATFORM_LABEL[id]);
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1], "zh-CN"));
  }, [sourcePlatforms, offers]);

  const searchTexts = useMemo(() => offers.map(offer =>
    (offerHay(offer) + "\n" + offer.source.host).toLowerCase()), [offers]);
  const matches = useMemo(() => {
    const excluded = exclusionTest(exclude);
    const needle = q.trim().toLowerCase();
    const min = minPrice.trim() === "" ? null : Number(minPrice);
    const max = maxPrice.trim() === "" ? null : Number(maxPrice);
    const minOk = min != null && Number.isFinite(min) ? min : null;
    const maxOk = max != null && Number.isFinite(max) ? max : null;
    const typeSel = type === ALL ? "" : type;
    const platSel = shopPlatform === ALL ? "" : shopPlatform;

    return offers.filter((offer, index) => {
      const text = searchTexts[index];
      if ((needle && !text.includes(needle)) || excluded(text)) return false;
      if (typeSel && !matchesDeliveryType(offer, typeSel, deliveryType)) return false;
      if (platSel) {
        const id = resolveSourcePlatform(offer.source.platform, offer.source.host);
        if (id !== platSel) return false;
      }
      if (warrantyOnly && !offer.warranty) return false;
      if (kycOnly && !offerPassedKyc(offer)) return false;
      if (
        hideSelfBuilt &&
        isSelfBuiltCardShop({
          platform: offer.source.platform,
          host: offer.source.host,
          collectorKind: offer.source.collectorKind,
        })
      ) {
        return false;
      }
      if (minOk != null && offer.price < minOk) return false;
      if (maxOk != null && offer.price > maxOk) return false;
      return true;
    });
  }, [
    offers,
    exclude,
    searchTexts,
    type,
    shopPlatform,
    warrantyOnly,
    kycOnly,
    hideSelfBuilt,
    minPrice,
    maxPrice,
    q,
    deliveryType,
  ]);

  const filtered = useMemo(() => orderOffers(matches, preferences, order), [matches, preferences, order]);
  const [remote, setRemote] = useState(initialWindow);
  const [loadError, setLoadError] = useState(false);
  const [loading, setLoading] = useState(false);
  const payload = JSON.stringify({slug,page,type,shopPlatform,warrantyOnly,kycOnly,hideSelfBuilt,minPrice,maxPrice,q,exclude,order});
  const revision = preferences.revision;
  const applied = useRef({ payload, revision });
  useEffect(() => {
    if (!initialWindow) return;
    const background = applied.current.payload === payload;
    setLoading(!background);
    setLoadError(false);
    if (background && applied.current.revision === revision) return;
    const controller = new AbortController();
    // A catalog tick is not a filter change. Never unmount the grid while
    // refreshing it: collapsing the document resets native scroll position.
    let retry: ReturnType<typeof setTimeout> | undefined;
    const read = async (attempt = 0) => {
      try {
        const response = await fetch("/api/catalog/window", {
          method: "POST", body: payload, headers: { "Content-Type": "application/json" },
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
        });
        if (!response.ok) throw Error("unavailable");
        const data: OfferWindow = await response.json();
        if (controller.signal.aborted) return;
        applied.current = { payload, revision };
        setRemote(prev => mergeWindow(prev, data));
      } catch {
        if (controller.signal.aborted) return;
        if (!background) setLoadError(true);
        else if (attempt < 2) retry = setTimeout(() => void read(attempt + 1), 8000);
      } finally {
        if (!controller.signal.aborted && !background) setLoading(false);
      }
    };
    const timer = setTimeout(() => void read(), background ? 0 : 140);
    return () => { clearTimeout(timer); clearTimeout(retry); controller.abort(); };
  }, [initialWindow, revision, payload]);
  const totalItems = remote?.total ?? filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / OFFERS_PAGE_SIZE));
  const safePage = parseCatalogPage(String(page), totalPages);
  const pageOffers = remote?.items ?? filtered.slice(
    (safePage - 1) * OFFERS_PAGE_SIZE,
    safePage * OFFERS_PAGE_SIZE
  );

  const goPage = (next: number) => {
    const p = parseCatalogPage(String(next), totalPages);
    setPage(p);
    // 翻页后滚到筛选条附近，避免停在页底
    requestAnimationFrame(() => {
      const el = document.querySelector("[data-slot='product-offer-filter']");
      if (el instanceof HTMLElement) {
        el.scrollIntoView({ block: "start", behavior: "smooth" });
      }
    });
  };

  return (
    <div className="flex flex-col gap-2">
      <OfferHeading sections={sections} scoped={!!(q.trim() || exclude.length || type!==ALL || shopPlatform!==ALL ||
        warrantyOnly || kycOnly || hideSelfBuilt || minPrice || maxPrice || preferences.blocked.length)}
        loading={loading} initialTrend={initialTrend} product={product} offers={remote ? (loadError ? [] : remote.leaders) : filtered} totals={loadError ? undefined : remote} demo={demo}>{children}</OfferHeading>
      <StickyPlatformFilter wide>
        <div
          data-slot="product-offer-filter"
          className="flex w-full min-w-0 scroll-mt-14 flex-col gap-2 px-0.5 py-0.5"
        >
          <div className="apr-offer-options flex min-w-0 flex-wrap items-center gap-2">
            <Select
              value={type}
              onValueChange={(v) => changeFilter(() => setType(v ?? ALL))}
            >
              <SelectTrigger size="sm" className="w-[7.5rem] shrink-0 bg-background/40">
                <SelectValue placeholder="类型">
                  {(value: string | null) =>
                    !value || value === ALL ? "全部类型" : value
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="start" alignItemWithTrigger={false}>
                <SelectItem value={ALL}>全部类型</SelectItem>
                {typeOptions.map((t) => (
                  <SelectItem key={t} value={t}>
                    {t}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={shopPlatform}
              onValueChange={(v) => changeFilter(() => setShopPlatform(v ?? ALL))}
            >
              <SelectTrigger size="sm" className="w-[8rem] shrink-0 bg-background/40">
                <SelectValue placeholder="卡网平台">
                  {(value: string | null) => {
                    if (!value || value === ALL) return "全部平台";
                    return SOURCE_PLATFORM_LABEL[value as SourcePlatformId] ?? value;
                  }}
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="start" alignItemWithTrigger={false}>
                <SelectItem value={ALL}>全部平台</SelectItem>
                {platformOptions.map(([id, label]) => (
                  <SelectItem key={id} value={id}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <button
              type="button"
              role="switch"
              aria-checked={warrantyOnly}
              onClick={() => changeFilter(() => setWarrantyOnly((v) => !v))}
              className={cn(
                "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border px-2 text-xs transition-colors",
                warrantyOnly
                  ? "border-emerald-800/30 bg-emerald-800/10 text-emerald-800"
                  : "border-input bg-background/40 text-muted-foreground"
              )}
            >
              <span
                className={cn(
                  "size-3.5 rounded-full border transition-colors",
                  warrantyOnly
                    ? "border-emerald-800 bg-emerald-800"
                    : "border-muted-foreground/40 bg-transparent"
                )}
                aria-hidden
              />
              质保 ≥15 天
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={hideSelfBuilt}
              data-tooltip="开启后隐藏 Kami / 独角等商家自建卡网，仅保留联动/云猫/QXVX 平台店"
              onClick={() => changeFilter(() => setHideSelfBuilt((v) => !v))}
              className={cn(
                "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border px-2 text-xs transition-colors",
                hideSelfBuilt
                  ? "border-orange-700/35 bg-orange-500/12 text-orange-900"
                  : "border-input bg-background/40 text-muted-foreground"
              )}
            >
              <span
                className={cn(
                  "size-3.5 rounded-full border transition-colors",
                  hideSelfBuilt
                    ? "border-orange-700 bg-orange-600"
                    : "border-muted-foreground/40 bg-transparent"
                )}
                aria-hidden
              />
              过滤自建
            </button>

            {showKycFilter ? (
              <button
                type="button"
                role="switch"
                data-slot="kyc-filter"
                aria-checked={kycOnly}
                onClick={() => changeFilter(() => setKycOnly((v) => !v))}
                className={cn(
                  "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border px-2 text-xs transition-colors",
                  kycOnly
                    ? "border-violet-700/35 bg-violet-600/12 text-violet-800"
                    : "border-input bg-background/40 text-muted-foreground"
                )}
              >
                <span
                  className={cn(
                    "size-3.5 rounded-full border transition-colors",
                    kycOnly
                      ? "border-violet-700 bg-violet-700"
                      : "border-muted-foreground/40 bg-transparent"
                  )}
                  aria-hidden
                />
                过Kyc
              </button>
            ) : null}

            <div className="flex shrink-0 items-center gap-1.5 max-md:contents">
              {([["favorite", "最多收藏", Star], ["block", "最多拉黑", Ban]] as const).map(([key, label, Icon]) => (
                <Button key={key} variant="outline" size="sm" aria-pressed={order === key}
                  onClick={() => changeFilter(() => setOrder(order === key ? null : key))}
                  className={cn("gap-1.5 border-input bg-background/40 px-2 text-xs text-muted-foreground",
                    order === key && (key === "favorite"
                      ? "border-amber-700/30 bg-amber-500/10 text-amber-800 hover:bg-amber-500/15"
                      : "border-rose-600/30 bg-rose-500/10 text-rose-700 hover:bg-rose-500/15"))}>
                  <Icon aria-hidden className="size-3.5" />{label}
                </Button>
              ))}
            </div>

            <div data-slot="price-range" className="flex shrink-0 items-center gap-1">
              <Input
                type="number"
                inputMode="decimal"
                min={0}
                step="0.01"
                value={minPrice}
                onChange={(e) => changeFilter(() => setMinPrice(e.target.value))}
                placeholder="最低价"
                aria-label="最低价"
                className="h-7 w-[4.75rem] bg-background/40 px-2 text-xs"
              />
              <span className="text-xs text-muted-foreground" aria-hidden>
                –
              </span>
              <Input
                type="number"
                inputMode="decimal"
                min={0}
                step="0.01"
                value={maxPrice}
                onChange={(e) => changeFilter(() => setMaxPrice(e.target.value))}
                placeholder="最高价"
                aria-label="最高价"
                className="h-7 w-[4.75rem] bg-background/40 px-2 text-xs"
              />
            </div>
          </div>

          <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:flex-nowrap">
            <div className="relative min-w-0 flex-1">
              <Search
                className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                defaultValue={initialQ}
                onChange={e => {
                  if ((e.nativeEvent as InputEvent).isComposing) return;
                  const value = e.target.value;
                  startTransition(() => changeFilter(() => setQ(value)));
                }}
                onCompositionEnd={e => {
                  const value = e.currentTarget.value;
                  startTransition(() => changeFilter(() => setQ(value)));
                }}
                placeholder="搜索渠道 / 标题"
                aria-label="搜索渠道"
                autoComplete="off"
                spellCheck={false}
                className="h-7 w-full bg-background/40 pr-2 pl-7 text-xs"
              />
            </div>
            <ExclusionFilter terms={exclude} onChange={terms => changeFilter(() => setExclude(terms))} />
          </div>
        </div>
      </StickyPlatformFilter>

      {error && <Button variant="ghost" size="sm" className="text-destructive" onClick={reload}>{error}</Button>}
      {loadError || (loading && totalItems === 0) ? (
        <p role="status" className="py-8 text-center text-sm text-muted-foreground">{loading ? "正在查询报价…" : "报价查询失败，请刷新重试"}</p>
      ) : totalItems === 0 ? (
        <p className="rounded-xl border border-dashed border-border/80 px-4 py-8 text-center text-sm text-muted-foreground">
          {!(remote?.available ?? offers.length) ? "暂无渠道报价" : (remote?.matched ?? matches.length) ? "相关店铺已拉黑，可在右上角「我的拉黑」中恢复" : "没有符合筛选的渠道"}
        </p>
      ) : (
        <>
          <ul aria-busy={loading} inert={loading} aria-label={loading ? "正在查询报价" : "渠道报价"}
            className="grid grid-cols-1 items-stretch gap-3 motion-safe:transition-opacity motion-safe:duration-150 aria-busy:opacity-40 md:grid-cols-2 xl:grid-cols-3">
            {pageOffers.map((offer) => (
              <li key={offer.id} className="flex min-w-0">
                <LiveOfferCard offer={offer} preferences={preferences} busy={busy} onMark={setMark}
                  ageLabel={formatListedAgo(offer.lastSeenAt || offer.capturedAt)} />
              </li>
            ))}
          </ul>
          <ListPagination
            page={safePage}
            totalPages={totalPages}
            totalItems={totalItems}
            itemLabel="条报价"
            hrefForPage={(p) => (p > 1 ? `#offers-page-${p}` : "#offers")}
            onPageClick={goPage}
          />
        </>
      )}
    </div>
  );
}
