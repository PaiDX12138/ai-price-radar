import { connection } from "next/server";
import Link from "next/link";
import { ChevronDown, ChevronRight } from "lucide-react";
import { boardOverview, boardSections, sectionPages } from "@/lib/catalog/board-sections";
import { PLATFORM_LABEL, PlatformLogo } from "./platform-logo";
import { getViewerPreferences } from "@/lib/catalog/viewer";
import { catalogIndex } from "@/lib/catalog/queries";
import { parseExclusions } from "@/lib/catalog/exclusions";
import { CatalogSync } from "@/components/catalog/use-preferences";
import { Badge } from "@/components/ui/badge";
import { CatalogPagination } from "@/components/catalog/catalog-pagination";
import { CATALOG_PAGE_SIZE, parseCatalogPage } from "@/lib/catalog/pagination";
import { CatalogNavState } from "@/components/catalog/catalog-nav-state";
import { CatalogFilterChrome } from "@/components/catalog/catalog-filter-chrome";
import { ProductCard } from "@/components/catalog/product-card";
import { ShopIndexedCard } from "@/components/catalog/shop-indexed-card";
import { ShopSubmitDialog } from "@/components/catalog/shop-submit-dialog";
import { SiteSponsors } from "@/components/layout/site-sponsors";
import { getIndexedShopCount } from "@/lib/catalog/shop-count";
import {
  filterProductSummaries,
  getCatalogMeta,
  getPlatformTabs,
  listDeliveryTypes,
  listProducts,
  parsePlatformTab,
  type PlatformId,
  type PlatformTabId,
} from "@/lib/catalog";
import { BRAND_NAME_EN, BRAND_NAME_ZH } from "@/lib/brand";

type CatalogBoardProps = {
  platformParam?: string;
  pageParam?: string;
  typeParam?: string;
  sectionParam?: string;
  productParam?: string;
  qParam?: string;
  excludeParam?: string | string[];
  basePath: string;
  title?: string;
};

export async function CatalogBoard({
  platformParam,
  pageParam,
  typeParam,
  sectionParam,
  productParam,
  qParam,
  excludeParam,
  basePath,
  title = BRAND_NAME_ZH,
}: CatalogBoardProps) {
  // Request-time boundary before catalog TTL clock
  await connection();
  const platform: PlatformTabId = parsePlatformTab(platformParam);
  const deliveryTypes = listDeliveryTypes(platform);
  const sections = boardSections(listProducts(), platform);
  const selected = sections.find(s => s.id === sectionParam);
  const product = selected?.items.find(item => item.slug === productParam);
  const type = !selected && typeParam && deliveryTypes.includes(typeParam) ? typeParam : undefined;
  const q = qParam?.trim() || undefined;
  const meta = getCatalogMeta();
  const demo = meta.isDemo;
  const shopCount = getIndexedShopCount();
  const snapshotCount = shopCount === null && !demo ? catalogIndex().sources.size : null;

  const productPlatforms: PlatformId[] = [
    "chatgpt",
    "claude",
    "cursor",
    "grok",
    "kiro",
    "gemini",
    "email",
    "sms",
    "other",
  ];
  const deliveryTypesByPlatform = Object.fromEntries(
    productPlatforms.map((id) => [id, listDeliveryTypes(id)]),
  ) as Partial<Record<PlatformTabId, string[]>>;

  const viewer = await getViewerPreferences("board");
  const blocked = new Set(viewer.blocked);
  const exclude = parseExclusions(excludeParam);
  const pinned = new Set<string>();
  if (viewer.favorites.length) {
    const { byId } = catalogIndex();
    for (const id of viewer.favorites) {
      const offer = byId.get(id);
      if (offer && !blocked.has(offer.sourceId)) pinned.add(offer.productSlug);
    }
  }
  const overview = platform === "all" && !selected && !type && !q && !exclude.length
    ? boardOverview(sections, pinned) : null;
  const visible = overview ?? (selected ? [selected] : sections);
  const slugs = product
    ? new Set([product.slug])
    : overview || selected ? new Set(visible.flatMap(s => s.items.map(i => i.slug))) : undefined;
  const filtered = filterProductSummaries(platform, { type, q, blocked, exclude, slugs });
  const totalItems = filtered.length;
  const pages = sectionPages(visible, filtered, pinned, overview ? Math.max(1, totalItems) : CATALOG_PAGE_SIZE);
  const totalPages = pages.length;
  const page = parseCatalogPage(pageParam, totalPages);
  const groups = pages[page - 1];

  return (
    <div className="mx-auto w-full max-w-[var(--apr-content-max)] px-3 pb-8 pt-4 sm:px-4 lg:px-6">
      <CatalogNavState />
      <CatalogSync initial={viewer} />
      <div className="mb-3">
        {/* 标题与收录申请同一行垂直居中；副标题/徽章不参与该行对齐 */}
        <div className="flex flex-col gap-2.5 md:flex-row md:items-center md:justify-between md:gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <h1 className="truncate text-[22px] font-bold leading-none tracking-[-0.03em] text-foreground sm:text-[1.75rem]">
              {title}
            </h1>
            <span className="h-4 w-px shrink-0 bg-border" aria-hidden />
            <p className="shrink-0 text-[11px] font-medium uppercase tracking-[0.22em] text-muted-foreground">
              {BRAND_NAME_EN}
            </p>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-stretch gap-2 md:flex md:shrink-0 md:items-center md:justify-end">
            <ShopIndexedCard count={shopCount} snapshotCount={snapshotCount} className="min-w-0 max-md:max-w-none md:shrink-0" />
            <ShopSubmitDialog
              className="shrink-0"
              deliveryTypesByPlatform={deliveryTypesByPlatform}
            />
          </div>
        </div>
        {(meta.degraded || demo) && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {meta.degraded ? (
              <Badge variant="outline" className="text-muted-foreground">
                快照降级
              </Badge>
            ) : null}
            {demo ? (
              <Badge
                variant="outline"
                className="border-[color-mix(in_oklab,var(--apr-amber)_35%,var(--border))] bg-[var(--apr-amber-soft)] text-[var(--apr-amber)]"
              >
                示例数据，非真实报价
              </Badge>
            ) : null}
          </div>
        )}
      </div>

      <CatalogFilterChrome
        tabs={getPlatformTabs()}
        active={platform}
        basePath={basePath}
        deliveryTypes={deliveryTypes}
        sections={sections}
        className="mb-4"
      />

      {groups.length === 0 ? (
        <p className="py-12 text-center text-sm text-muted-foreground">
          {demo
            ? totalItems === 0
              ? "没有符合筛选的示例商品"
              : "该平台暂无示例商品"
            : totalItems === 0
              ? "没有符合筛选的商品"
              : "该平台暂无报价"}
        </p>
      ) : (
        <>
          <div className="space-y-5 sm:space-y-7" key={JSON.stringify([platform, page, type, selected?.id, product?.slug, q, exclude])}>
            {groups.map(group => (
              <details open key={group.id} className="group/shelf" data-section={group.id}>
                <summary className="flex min-h-8 cursor-pointer list-none items-center gap-2 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                  {platform === "all" ? (
                    <>
                      <PlatformLogo platform={group.platform} size={17} />
                      <span className="text-sm font-semibold sm:text-base">{PLATFORM_LABEL[group.platform]}</span>
                      {!overview && <span className="h-3.5 w-px bg-border" aria-hidden />}
                    </>
                  ) : (
                    <span className="h-4 w-1 rounded-full bg-[var(--apr-ink)]/80" aria-hidden />
                  )}
                  {overview && <ChevronDown aria-hidden className="size-4 shrink-0 -rotate-90 text-muted-foreground transition-transform group-open/shelf:rotate-0" />}
                  {!overview && (
                    <>
                      <h2 className="text-sm font-semibold tracking-tight sm:text-base">{group.label}</h2>
                      <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs tabular-nums text-muted-foreground">{group.items.length}</span>
                    </>
                  )}
                  <span className="mx-1 h-px flex-1 bg-border/80" aria-hidden />
                  {overview && (
                    <Link
                      href={basePath + "?platform=" + group.platform}
                      prefetch={false}
                      aria-label={"查看全部 " + PLATFORM_LABEL[group.platform] + " 分类"}
                      className="inline-flex min-h-8 items-center gap-0.5 rounded-md px-1 text-xs font-medium text-[var(--apr-ink)] hover:bg-[var(--apr-ink-soft)]"
                    >
                      全部 {overview.find(s => s.platform === group.platform)?.total} 项
                      <ChevronRight className="size-3.5" aria-hidden />
                    </Link>
                  )}
                  {!overview && <ChevronDown aria-hidden className="mr-1 size-4 shrink-0 -rotate-90 text-muted-foreground transition-transform group-open/shelf:rotate-0" />}
                </summary>
                <div className={`mt-2 grid grid-cols-1 gap-3 sm:mt-3 sm:grid-cols-2 sm:gap-4 ${group.items.length === 3 ? "lg:grid-cols-3" : "xl:grid-cols-4"}`}>
                  {group.items.map(item => (
                    <ProductCard key={item.slug} product={item} q={q} exclude={exclude} />
                  ))}
                </div>
              </details>
            ))}
          </div>
          <CatalogPagination
            basePath={basePath}
            platform={platform}
            page={page}
            totalPages={totalPages}
            totalItems={totalItems}
            type={type}
            section={selected?.id}
            product={product?.slug}
            q={q}
            exclude={exclude}
          />
        </>
      )}
      <SiteSponsors />
    </div>
  );
}
