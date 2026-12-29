import { boardOverview, boardSections } from "./board-sections";
import { catalogIndex, filterProductSummaries, listProducts } from "./queries";
import type { PlatformTabId } from "./types";
import type { Preferences } from "./preferences";

export type BoardQuery = {
  platform: PlatformTabId;
  q?: string;
  exclude: string[];
  // The all-platform tab has a curated preview; single tabs keep their
  // full, small set of summaries for immediate local drill-down.
  overview: boolean;
  type?: string;
};

export function readBoard(query: BoardQuery, viewer: Preferences) {
  const { platform, q, exclude, type } = query;
  const blocked = new Set(viewer.blocked);
  const pinned = new Set<string>();
  if (viewer.favorites.length) {
    const { byId } = catalogIndex();
    for (const id of viewer.favorites) {
      const offer = byId.get(id);
      if (offer && !blocked.has(offer.sourceId)) pinned.add(offer.productSlug);
    }
  }
  const slugs = query.overview
    ? new Set(boardOverview(boardSections(listProducts(), platform), pinned).flatMap(s => s.items.map(i => i.slug)))
    : undefined;
  const rows = filterProductSummaries(platform, { type, q, blocked, exclude, slugs });
  return { rows, favorites: [...pinned] };
}

export type BoardData = ReturnType<typeof readBoard>;
