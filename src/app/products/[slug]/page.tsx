import { offerWindow } from "@/lib/catalog/offer-window";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { CatalogLoading } from "@/components/catalog/catalog-loading";
import { ProductBackLink } from "@/components/catalog/product-back-link";
import { ProductOffersPanel } from "@/components/catalog/product-offers-panel";
import { parseExclusions } from "@/lib/catalog/exclusions";
import { getViewerPreferences } from "@/lib/catalog/viewer";
import { PLATFORM_LABEL } from "@/components/catalog/platform-logo";
import { buttonVariants } from "@/components/ui/button-variants";
import {
  getOffersForProduct,
  getProduct,
  isDemoCatalog,
  listIntegratedSourcePlatforms,
} from "@/lib/catalog";
import { getOfficialCatalogQuote } from "@/lib/catalog/official-prices";
import { OfficialLowestStrip } from "@/components/official/official-lowest-strip";
import { OfficialUsPriceStrip } from "@/components/official/official-us-price-strip";
import { BRAND_NAME_ZH } from "@/lib/brand";
import { cn } from "@/lib/utils";

type PageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ q?: string; exclude?: string | string[] }>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  await connection();
  const { slug } = await params;
  const product = getProduct(slug);
  return { title: product ? product.name : "商品详情" };
}

export default function ProductPage({ params, searchParams }: PageProps) {
  return (
    <div className="mx-auto w-full max-w-[var(--apr-content-max)] space-y-3 px-3 py-4 sm:space-y-4 sm:px-4 sm:py-5 lg:px-6">
      <Suspense fallback={<CatalogLoading className="min-h-[min(50vh,22rem)]" />}>
        <ProductDetail params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function ProductDetail({ params, searchParams }: PageProps) {
  await connection();
  const { slug } = await params;
  const { q: qParam, exclude } = await searchParams;
  const initialExclude = parseExclusions(exclude);
  const initialQ = qParam?.trim() || "";
  const product = getProduct(slug);
  if (!product) notFound();

  const viewer = await getViewerPreferences(`product:${slug}`);
  const initialWindow = offerWindow(product, viewer, { q: initialQ, exclude: initialExclude });
  const offers = initialWindow ? [] : getOffersForProduct(slug);
  const sourcePlatforms = listIntegratedSourcePlatforms();
  const demo = isDemoCatalog();
  const platformLabel = PLATFORM_LABEL[product.platform] ?? product.platform;
  const platformHref = `/channels?platform=${encodeURIComponent(product.platform)}`;
  /** Soft fallback when session has no leave path (direct open / refresh). */
  const catalogFallbackHref = platformHref;
  const officialQuote = getOfficialCatalogQuote(slug);

  return (
    <>
      <nav
        aria-label="面包屑"
        className="flex items-center gap-1.5 text-xs [&>a]:shrink-0 sm:flex-wrap text-muted-foreground"
      >
        <ProductBackLink
          fallbackHref={catalogFallbackHref}
          className={cn(
            buttonVariants({ variant: "secondary", size: "sm" }),
            "mr-1 shrink-0 gap-1"
          )}
          aria-label="返回渠道列表"
        >
          <ArrowLeft className="size-3.5" aria-hidden />
          返回
        </ProductBackLink>
        <ProductBackLink
          fallbackHref={catalogFallbackHref}
          className="hover:text-foreground underline-offset-2 hover:underline"
        >
          {BRAND_NAME_ZH}
        </ProductBackLink>
        <ChevronRight className="size-3 shrink-0 opacity-60" aria-hidden />
        <Link
          href={platformHref}
          className="hover:text-foreground underline-offset-2 hover:underline"
        >
          {platformLabel}
        </Link>
        <ChevronRight className="size-3 shrink-0 opacity-60" aria-hidden />
        <span className="min-w-0 max-w-[min(100%,28rem)] truncate font-medium text-foreground">
          {product.name}
        </span>
        {demo ? (
          <Badge variant="warning" className="ml-auto shrink-0">
            示例数据，非真实报价
          </Badge>
        ) : null}
      </nav>


      <div className="flex flex-col gap-2">
        <ProductOffersPanel
          key={JSON.stringify([slug, initialQ, initialExclude])}
          initialExclude={initialExclude}
          demo={demo}
          product={product}
          initialPreferences={viewer}
          offers={offers}
          initialWindow={initialWindow}
          sourcePlatforms={sourcePlatforms}
          initialQ={initialQ}
        >
          {officialQuote ? (
            <Link
              href={`/official/${encodeURIComponent(officialQuote.planId)}`}
              className="flex min-w-0 max-w-full flex-wrap items-stretch md:max-w-none md:shrink-0 md:flex-nowrap max-md:w-full gap-1.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring sm:gap-2"
              data-tooltip="查看官网各地区报价"
            >
              {officialQuote.usCny != null ? (
                <OfficialUsPriceStrip
                  usListUsd={officialQuote.usListUsd}
                  usPriceText={officialQuote.usPriceText}
                  usCny={officialQuote.usCny}
                />
              ) : null}
              <OfficialLowestStrip
                row={officialQuote.row}
                usCny={officialQuote.usCny}
                className="ml-0"
              />
            </Link>
          ) : null}
        </ProductOffersPanel>
      </div>
    </>
  );
}
