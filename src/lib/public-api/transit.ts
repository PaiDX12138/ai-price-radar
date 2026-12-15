import { listTransitSites } from "@/lib/transit/queries";
import { loadTransitSnapshot } from "@/lib/transit/snapshot";
import { getTransitModelMonitor, getTransitMonitor, toTransitView } from "@/lib/transit/view";
import { contains, equals, found, numberOrder, publicUrl, type Params } from "./schema";

function protocols(json?: string | null): string[] {
  try {
    const items: unknown = JSON.parse(json ?? "[]");
    return Array.isArray(items) ? items.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}
function buildIndex() {
  const snapshot = loadTransitSnapshot();
  const sites = listTransitSites().map((site) => {
    const s = site.station,
      view = toTransitView(site, {}, { includeModelMonitors: true });
    const station = {
      stationId: s.id,
      stationName: s.name,
      url: publicUrl(s.site_url),
      modelCount: view.models.length,
      groupCount: site.groups.length,
      serviceState: s.service_state?.closed ? "closed" : s.status,
      updatedAt: view.updatedAt,
    };
    const originals = new Map(site.groups.flatMap((g) => g.offers.map((o) => [o.id, o] as const)));
    const prices = view.detail.quotes.map((q) => {
      const o = found(originals.get(q.id));
      return {
        stationId: s.id,
        stationName: s.name,
        group: q.groupKey,
        groupName: q.group,
        model: q.model,
        standardModel: o.standard_model ?? null,
        family: q.family,
        modality: q.category,
        inputPrice: q.input,
        outputPrice: q.output,
        cacheReadPrice: q.cacheRead,
        cacheWritePrice: q.cacheWrite,
        fixedPrice: q.fixedPrice,
        currency: o.currency,
        currencyKind: q.currencyKind ?? null,
        priceUnit: q.unit,
        discountRatio: o.discount_ratio ?? null,
        updatedAt: o.updated_at,
      };
    });
    return { site, view, station, prices };
  });
  return { snapshot, sites, prices: sites.flatMap((item) => item.prices) };
}
let cached: ReturnType<typeof buildIndex> | undefined;
export function transitData(key: string, p: Params) {
  if (!cached || cached.snapshot !== loadTransitSnapshot()) cached = buildIndex();
  const { sites, prices } = cached;
  if (key === "stations") {
    const rows = sites
      .filter(
        ({ station, view }) =>
          contains(station.stationName + " " + station.url, p.q) &&
          (!p.model || view.models.some((v) => contains(v, p.model))),
      )
      .map((v) => v.station);
    if (p.sort)
      rows.sort((a, b) =>
        p.sort === "models_desc" ? b.modelCount - a.modelCount : b.updatedAt.localeCompare(a.updatedAt),
      );
    return rows;
  }
  if (key === "models") {
    const models = new Map<string, { model: string; family: string; modality: string; stations: Set<string> }>();
    for (const v of prices) {
      if (!contains(v.model, p.q) || !equals(v.family, p.family) || !equals(v.modality, p.modality)) continue;
      const k = v.model + ":" + v.modality;
      const item = models.get(k) ?? {
        model: v.model,
        family: v.family,
        modality: v.modality,
        stations: new Set<string>(),
      };
      item.stations.add(v.stationId);
      models.set(k, item);
    }
    return [...models.values()].map(({ stations, ...row }) => ({ ...row, stationCount: stations.size }));
  }
  if (key === "compare") {
    const basis = (v: (typeof prices)[number]) =>
      [
        v.currency,
        v.currencyKind ?? v.stationId,
        v.modality,
        v.priceUnit,
        v.inputPrice == null ? "fixed" : "token",
      ].join(":");
    return prices
      .filter(
        (v) => (equals(v.model, p.model) || equals(v.standardModel, p.model)) && equals(v.modality, p.modality),
      )
      .sort(
        (a, b) =>
          basis(a).localeCompare(basis(b)) ||
          numberOrder(a.inputPrice ?? a.fixedPrice, b.inputPrice ?? b.fixedPrice, p.sort),
      );
  }
  const item = found(sites.find((v) => v.station.stationId === p.id));
  const { site, station, view } = item;
  if (key === "station")
    return {
      ...station,
      description: site.station.description ?? null,
      docsUrl: publicUrl(site.station.docs_url),
      currencyKind: view.currencyKind ?? null,
      rechargeRatio: view.rechargeMultiplier ?? null,
    };
  if (key === "groups")
    return site.groups.map(({ group: g }) => ({
      stationId: p.id,
      group: g.group_key,
      groupName: g.display_name,
      ratio: g.model_ratio ?? null,
      channel: g.channel_type ?? null,
      protocols: protocols(g.supported_protocols_json),
    }));
  if (key === "performance") {
    const stats = found(p.model ? getTransitModelMonitor(view, p.model) : getTransitMonitor(view, p.group ?? null));
    return {
      stationId: p.id,
      group: p.group ?? null,
      model: p.model ?? null,
      availability: stats.availability,
      ttftMs: stats.latestTtftMs ?? null,
      latencyMs: stats.averageLatencyMs ?? null,
      throughputTps: stats.averageThroughputTps ?? null,
      samples: stats.samples,
      windowHours: stats.windowHours,
      updatedAt: stats.latestBucketAt ?? null,
    };
  }
  return item.prices.filter(
    (v) =>
      equals(v.group, p.group) &&
      contains(v.model, p.model) &&
      equals(v.family, p.family) &&
      equals(v.modality, p.modality),
  );
}
