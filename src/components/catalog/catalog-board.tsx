import { readBoard } from "@/lib/catalog/board-data";
import { LiveBoard } from "./live-board";
import { connection } from "next/server";
import { boardSections } from "@/lib/catalog/board-sections";
import { getViewerPreferences } from "@/lib/catalog/viewer";
import { catalogIndex } from "@/lib/catalog/queries";
import { parseExclusions } from "@/lib/catalog/exclusions";
import { Badge } from "@/components/ui/badge";
import { CatalogNavState } from "@/components/catalog/catalog-nav-state";
import { CatalogFilterChrome } from "@/components/catalog/catalog-filter-chrome";
import { ShopIndexedCard } from "@/components/catalog/shop-indexed-card";
import { ShopSubmitDialog } from "@/components/catalog/shop-submit-dialog";
import { SiteSponsors } from "@/components/layout/site-sponsors";
import { getIndexedShopCount } from "@/lib/catalog/shop-count";
import {
  getCatalogMeta,
  getPlatformTabs,
  listDeliveryTypes,
  listProducts,
  parsePlatformTab,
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
  typeParam,
  sectionParam,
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
  const type = !selected && typeParam && deliveryTypes.includes(typeParam) ? typeParam : undefined;
  const q = qParam?.trim() || undefined;
  const meta = getCatalogMeta();
  const demo = meta.isDemo;
  const shopCount = getIndexedShopCount();
  const snapshotCount = shopCount === null && !demo ? catalogIndex().sources.size : null;

  const viewer = await getViewerPreferences("board");
  const exclude = parseExclusions(excludeParam);
  const query = {
    platform, q, exclude, type: platform === "all" ? type : undefined,
    overview: platform === "all" && !selected && !type && !q && !exclude.length,
  };
  const initial = readBoard(query, viewer);

  return (
    <div className="mx-auto w-full max-w-[var(--apr-content-max)] px-3 pb-8 pt-4 sm:px-4 lg:px-6">
      <CatalogNavState />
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
              active={platform}
              sections={platform === "all" ? sections : boardSections(listProducts(), "all")}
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

      <LiveBoard
        key={JSON.stringify(query)}
        query={query}
        initial={initial}
        viewer={viewer}
        basePath={basePath}
        sections={sections}
        deliveryTypes={deliveryTypes}
        demo={demo}
      />
      <SiteSponsors />
    </div>
  );
}
