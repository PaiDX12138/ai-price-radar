import {
  listOfficialPlanSummaries,
  listOfficialProductCards,
  listOfficialRegionPrices,
} from "@/lib/official/queries";
import { loadOfficialSnapshot } from "@/lib/official/snapshot";
import { officialComparisonPool } from "@/lib/official/exclusive-price";
import type { OfficialRegionPrice, OfficialPlanSummary } from "@/lib/official/types";
import { loadEmailPlatformsSnapshot } from "@/lib/email-platforms/snapshot";
import { loadSmsPlatformsSnapshot } from "@/lib/sms-platforms/snapshot";
import { applyLiveFxToQuotes } from "@/lib/otp/apply-live-fx";
import { contains, equals, found, numberOrder, type Params } from "./schema";

function plan(v: OfficialPlanSummary) {
  return {
    planId: v.id,
    name: v.label,
    platform: v.catalogPlatform,
    app: v.appSlug,
    family: v.family,
    period: v.billingPeriod,
    regionCount: v.sampleCount,
    quoteCount: v.quoteCount ?? v.sampleCount,
    lowestCountry: v.lowest.countryCode,
    lowestCny: v.lowest.cnyPrice,
    lowestStatus: v.lowest.status,
    usCny: v.usCny,
    savePct: v.savePct,
    updatedAt: v.updatedAt,
  };
}
function buildIndex() {
  const snapshot = found(loadOfficialSnapshot());
  const regions = new Map(
    snapshot.summaries.map((v) => {
      const originals = new Map((snapshot.regionPricesByPlanId[v.id] ?? []).map((r) => [r.id, r]));
      return [
        v.id,
        listOfficialRegionPrices(v.id).map((r) => {
          const original = originals.get(r.id);
          return {
            ...r,
            originalTaxMode: original?.taxMode ?? null,
            originalPrice: original?.listPriceValue ?? original?.priceValue ?? null,
          };
        }),
      ] as const;
    }),
  );
  const rates = new Map<string, { currency: string; fxRate: number; fxDate: string | null }>();
  for (const prices of regions.values())
    for (const row of prices) {
      const c = row.currencyCode,
        old = rates.get(c);
      if (row.fxRateToCny && (!old || (row.fxDate ?? "") > (old.fxDate ?? "")))
        rates.set(c, { currency: c, fxRate: row.fxRateToCny, fxDate: row.fxDate });
    }
  return { snapshot, regions, rates, plans: listOfficialPlanSummaries(), cards: listOfficialProductCards() };
}
let cached: ReturnType<typeof buildIndex> | undefined;
export function officialData(key: string, p: Params) {
  const snapshot = found(loadOfficialSnapshot());
  if (!cached || cached.snapshot !== snapshot) cached = buildIndex();
  const { plans, regions, rates, cards } = cached;
  const match = (v: { catalogPlatform: string; appSlug: string }) =>
    !p.platform || p.platform === v.catalogPlatform || p.platform === v.appSlug;
  if (key === "officialProducts")
    return cards
      .filter((v) => match(v) && contains([v.appName, v.label, v.family, v.provider].join(" "), p.q))
      .map((v) => ({
        family: v.family,
        name: v.label,
        platform: v.catalogPlatform,
        monthlyId: v.monthly?.id ?? null,
        annualId: v.annual?.id ?? null,
        monthlyCny: v.monthly?.lowest.cnyPrice ?? null,
        annualCny: v.annual?.lowest.cnyPrice ?? null,
        monthlyStatus: v.monthly?.lowest.status ?? null,
        annualStatus: v.annual?.lowest.status ?? null,
        updatedAt: v.updatedAt,
      }));
  if (key === "rates") return [...rates.values()].filter((v) => equals(v.currency, p.currency));
  const selected = plans.filter((v) => match(v) && (!p.period || v.billingPeriod === p.period));
  if (key === "plans") return selected.map(plan);
  if (key === "plan") return plan(found(plans.find((v) => v.id === p.planId)));
  const prices = (planId: string) =>
    found(regions.get(planId)).filter(
      (r) => equals(r.countryCode, p.country || p.code) && equals(r.channel, p.channel),
    );
  const row = (
    planId: string,
    r: OfficialRegionPrice & { originalTaxMode?: string | null; originalPrice?: number | null },
  ) => ({
    planId,
    country: r.countryCode,
    countryName: r.countryLabel,
    channel: r.channel,
    currency: r.currencyCode,
    originalPrice: r.originalPrice ?? null,
    price: r.priceValue,
    cnyPrice: r.cnyPrice,
    taxMode: r.originalTaxMode ?? null,
    taxPercent: r.taxPercent ?? null,
    fxRate: r.fxRateToCny,
    fxDate: r.fxDate,
    status: r.status,
    updatedAt: r.updatedAt,
  });
  if (key === "country")
    return selected.flatMap((v) =>
      prices(v.id).map((r) => ({
        ...row(v.id, r),
        name: v.label,
        period: v.billingPeriod,
        platform: v.catalogPlatform,
      })),
    );
  const values = prices(p.planId);
  if (key === "cheapest") {
    const seen = new Set<string>();
    return officialComparisonPool(values)
      .filter((v) => !seen.has(v.countryCode) && seen.add(v.countryCode))
      .map((r) => row(p.planId, r));
  }
  if (p.sort === "price_desc")
    values.sort(
      (a, b) => Number(a.status === "estimated") - Number(b.status === "estimated") || b.cnyPrice - a.cnyPrice,
    );
  return values.map((r) => row(p.planId, r));
}
export function platformData(key: string, p: Params) {
  const snapshot = found(key === "sms" ? loadSmsPlatformsSnapshot() : loadEmailPlatformsSnapshot());
  const types = new Map(snapshot.types.map((t) => [t.id, t.label]));
  const { quotes } = applyLiveFxToQuotes([...snapshot.quotes]);
  return quotes
    .filter((q) => equals(q.platformId, p.platform) && equals(q.typeId, p.type))
    .sort((a, b) => numberOrder(a.cnyPrice, b.cnyPrice, p.sort))
    .map((q) => ({
      type: q.typeId,
      label: types.get(q.typeId) ?? q.typeId,
      platform: q.platformId,
      platformName: q.platformName,
      price: q.price,
      currency: q.currency,
      cnyPrice: q.cnyPrice,
      unit: q.unit,
      status: q.status,
      fxDate: q.fxDate ?? null,
      updatedAt: snapshot.capturedAt || snapshot.generatedAt,
    }));
}
