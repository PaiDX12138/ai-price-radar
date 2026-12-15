"use client";

import { exclusionTest, parseExclusions } from "@/lib/catalog/exclusions";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef } from "react";
import { SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { useRouter, useSearchParams } from "next/navigation";
import { CatalogFilterChrome } from "@/components/catalog/catalog-filter-chrome";
import type { TransitSiteView as TransitDemo } from "@/lib/transit/view";
import { getTransitMonitor } from "@/lib/transit/view";
import Image from "next/image";
import { CardMeta, CardUpdatedRow } from "@/components/catalog/card-meta";
import { TransitHomepageLink } from "@/components/transit/transit-homepage-link";
import { TransitSponsorMark } from "@/components/transit/transit-sponsor-mark";
import { TransitModelPrices } from "@/components/transit/transit-model-prices";
import { transitTabs, platformNames, matchesTransitTab } from "@/components/transit/transit-tabs";
import { CardCornerArrow } from "@/components/catalog/card-corner-arrow";
import { TransitMonitor, TransitMonitorSource } from "@/components/transit/transit-monitor";
import { transitModelModality } from "@/lib/transit/model-order";
import { TransitBillingBadge, TransitServiceStatus } from "@/components/transit/transit-site-badges";
import { ListPagination } from "@/components/catalog/catalog-pagination";
import { paginateTransitSites, transitSitePageHref } from "@/lib/transit/pagination";
import { navigateTransitPage, useTransitPageSearch } from "@/lib/transit/use-page-search";
import { SiteSponsors } from "@/components/layout/site-sponsors";


function supports(site: TransitDemo, id: string) {
  return site.prices.some((price) => matchesTransitTab(price, id) && (id === "image" || id === "video" || transitModelModality(price, site.modelCatalog) === "text"));
}

const systemTypes = ["New API", "Sub2API", "自研"];

export function TransitBoard({ sites: transitDemos }: { sites: TransitDemo[] }) {
  const router = useRouter();
  const serverParams = useSearchParams();
  const pageSearch = useTransitPageSearch(serverParams.toString());
  const params = new URLSearchParams(pageSearch);
  const gridRef = useRef<HTMLDivElement>(null);
  const scrollSnapshot = useRef<{ x: number; y: number } | null>(null);
  const query = params.get("q") ?? "";
  const excluded = exclusionTest(parseExclusions(params.getAll("exclude")));
  const needle = query.trim().toLowerCase();
  const active = transitTabs.find((tab) => tab.id === params.get("platform"))?.id ?? "all";
  const system = params.get("type");
  const filtered = transitDemos.filter((site) => {
    if ((system && systemTypes.includes(system) && site.system !== system) || !supports(site, active)) return false;
    if (!needle && !params.has("exclude")) return true;
    const text = [site.name, site.system, ...site.prices.filter(price => matchesTransitTab(price, active) && (active === "image" || active === "video" || transitModelModality(price, site.modelCatalog) === "text")).map(price => price.modelName), ...site.channels, ...Object.entries(platformNames).filter(([id]) => supports(site, id)).flatMap(([, names]) => names)].join(" ").toLowerCase();
    return text.includes(needle) && !excluded(text);
  });
  const pagination = paginateTransitSites(filtered, params.get("page"));
  const hrefForPage = (page: number) => transitSitePageHref(pageSearch, page);

  useEffect(() => {
    if (gridRef.current) gridRef.current.style.minHeight = "";
    scrollSnapshot.current = null;
  }, [active, system, query]);
  useLayoutEffect(() => {
    const saved = scrollSnapshot.current;
    if (!saved) return;
    scrollSnapshot.current = null;
    if (window.scrollX !== saved.x || window.scrollY !== saved.y) {
      window.scrollTo({ left: saved.x, top: saved.y, behavior: "instant" });
    }
  }, [pagination.page, pageSearch]);

  return (
    <div>
      <div className="mb-3">
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="truncate text-2xl font-bold leading-none tracking-[-0.03em] text-foreground sm:text-[1.75rem]">中转站点</h1>
          <span className="hidden h-4 w-px shrink-0 bg-border sm:block" aria-hidden />
          <p className="hidden shrink-0 text-[11px] font-medium uppercase tracking-[0.22em] text-muted-foreground sm:block">API Transit</p>
        </div>
      </div>

      <CatalogFilterChrome tabs={transitTabs} active={active} basePath="/api-transit" deliveryTypes={systemTypes} searchPlaceholder="搜索 AI 平台 / 站点名称 / 模型" searchLabel="搜索中转站点" clientNavigation />

      <div ref={gridRef} className="grid grid-cols-1 content-start gap-4 [overflow-anchor:none] sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {pagination.items.map((site) => <div key={site.id} className="group h-full rounded-xl outline-none"><Card size="sm" className="relative h-full gap-2 bg-card shadow-sm ring-1 ring-foreground/10 transition-[box-shadow,transform,ring-color] duration-200 group-hover:-translate-y-0.5 group-hover:shadow-md group-hover:ring-foreground/20">
          <Link href={`/api-transit/${site.id}`} data-tooltip-surface aria-label={`查看 ${site.name} 详情`} className="absolute inset-0 z-10 cursor-pointer rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background" />
          <CardHeader className="min-h-12 grid-cols-1 shrink-0 pb-1">
            <div className="flex items-start gap-3">
              <Image src={site.logoPath} alt={`${site.name} Logo`} width={32} height={32} className={`size-8 shrink-0 rounded-lg${site.id === "soleapi" ? " dark:invert" : ""}`} />
              <div className="min-w-0 flex-1"><h2 className="flex min-w-0 items-center gap-1.5 text-[15px] font-semibold"><TransitHomepageLink site={site} /><TransitSponsorMark sponsorship={site.sponsorship} /></h2><div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground"><TransitBillingBadge site={site} />{site.serviceState && (!site.serviceState.allowSignup || !site.serviceState.allowTopup) && <TransitServiceStatus site={site} />}<TransitMonitorSource stats={getTransitMonitor(site)} /></div></div>
              <CardCornerArrow />
            </div>
          </CardHeader>
          <CardContent className="grid grid-rows-[128px_88px_auto] gap-2">
            <TransitModelPrices prices={site.prices.filter((price) => matchesTransitTab(price, active))} media={active === "image" || active === "video"} query={query} platform={active} catalog={site.modelCatalog} />
            <TransitMonitor name={site.name} stats={getTransitMonitor(site)} showSource={false} />
            <CardMeta className="gap-0 py-2">
              <CardUpdatedRow updatedAt={site.updatedAt} nowMs={site.renderedAt} />
            </CardMeta>
          </CardContent>
        </Card></div>)}
      </div>
      <ListPagination page={pagination.page} totalPages={pagination.totalPages} totalItems={pagination.totalItems} itemLabel="个站点" hrefForPage={hrefForPage}
        onPageClick={(page) => {
          if (page === pagination.page) return;
          if (gridRef.current) gridRef.current.style.minHeight = `${Math.ceil(gridRef.current.getBoundingClientRect().height)}px`;
          scrollSnapshot.current = { x: window.scrollX, y: window.scrollY };
          navigateTransitPage(hrefForPage(page));
        }} />
      {filtered.length === 0 && <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed py-14"><SearchX className="size-7 text-muted-foreground" /><h2 className="text-sm font-medium">没有匹配的平台</h2><p className="text-xs text-muted-foreground">试试其他名称、模型或来源渠道。</p><Button variant="outline" size="sm" onClick={() => router.replace("/api-transit", { scroll: false })}>重置筛选</Button></div>}
      <SiteSponsors />
    </div>
  );
}
