import { OFFER_PRICE_MAX_AGE_MS, OFFER_REMINDER_MS } from "@/lib/catalog/format";
import { connection, NextResponse } from "next/server";
import { guarded } from "@/lib/public-api/gateway";
import { getCatalogMeta, listProducts } from "@/lib/catalog";
import {
  getCatalogCacheTtlSeconds,
  loadPersistedCatalogEntry,
} from "@/lib/catalog/store";

/** s-maxage in 60–300; aligns with process TTL when possible. */
function catalogSMaxAgeSeconds(): number {
  const ttl = getCatalogCacheTtlSeconds();
  return Math.min(300, Math.max(60, ttl));
}

function withCatalogCache(response: NextResponse): NextResponse {
  const sMaxAge = catalogSMaxAgeSeconds();
  response.headers.set(
    "Cache-Control",
    `public, max-age=0, s-maxage=${sMaxAge}, stale-while-revalidate=60`,
  );
  return response;
}

/**
 * Public catalog meta/snapshot summary.
 * Read-only from on-disk explorer snapshot (+ process TTL). No shop HTTP.
 */
export async function GET(request: Request) {
  await connection();
  return guarded(request, "catalog", 60, summary);
}
function summary() {
  const entry = loadPersistedCatalogEntry();
  const meta = getCatalogMeta();
  const ttlSeconds = getCatalogCacheTtlSeconds();
  const sMaxAge = catalogSMaxAgeSeconds();

  if (!entry) {
    return withCatalogCache(
      NextResponse.json({
        ok: true,
        isDemo: true,
        degraded: false,
        generatedAt: null,
        mode: "demo",
        ttlSeconds,
        sMaxAge,
        cacheHit: false,
        productCount: listProducts().length,
        offerCount: null,
      }),
    );
  }

  return withCatalogCache(
    NextResponse.json({
      ok: true,
      isDemo: false,
      comparisonVersion: 5,
      priceMaxAgeSeconds: OFFER_PRICE_MAX_AGE_MS / 1000,
      priceReminderSeconds: OFFER_REMINDER_MS / 1000,
      degraded: entry.degraded,
      generatedAt: entry.snapshot.generatedAt,
      mode: entry.snapshot.mode,
      ttlSeconds: entry.ttlSeconds,
      sMaxAge,
      cacheHit: entry.cacheHit,
      productCount: entry.snapshot.products.length,
      storage: entry.market ? "sqlite" : "json",
      offerCount: entry.offerCount ?? entry.snapshot.offers.length,
      stats: entry.snapshot.stats ? {
        sourcesAttempted: entry.snapshot.stats.sourcesAttempted,
        sourcesSuccess: entry.snapshot.stats.sourcesSuccess,
        sourcesFailed: entry.snapshot.stats.sourcesFailed,
        offersRaw: entry.snapshot.stats.offersRaw,
        offersClassified: entry.snapshot.stats.offersClassified,
        offersComparable: entry.snapshot.stats.offersComparable,
      } : null,
      meta,
    }),
  );
}
