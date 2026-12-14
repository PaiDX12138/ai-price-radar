import type { OfferWithSource, Source } from "./types";

export type Mark = "favorite" | "block";
export type PreferenceView = "board" | "drawer" | `product:${string}`;
export type Preferences = {
  revision: string;
  catalog: string;
  favorites: string[];
  blocked: string[];
  favoriteCounts: Record<string, number>;
  blockCounts: Record<string, number>;
  savedOffers?: { id: string; title: string; offer?: OfferWithSource }[];
  savedShops?: { id: string; title: string; source?: Source }[];
};

export function orderOffers(offers: OfferWithSource[], prefs: Preferences, order: Mark | null) {
  const favorites = new Set(prefs.favorites);
  const blocked = new Set(prefs.blocked);
  const score = (o: OfferWithSource) => order === "favorite" ? prefs.favoriteCounts[o.id] ?? 0
    : order === "block" ? prefs.blockCounts[o.sourceId] ?? 0 : 0;
  const rows = offers.filter(o => !blocked.has(o.sourceId));
  if (favorites.size || order) {
    rows.sort((a, b) => Number(favorites.has(b.id)) - Number(favorites.has(a.id)) || score(b) - score(a));
  }
  return rows;
}
