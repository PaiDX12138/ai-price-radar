"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { memo, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { boardOverview, sectionPages, type BoardSection } from "@/lib/catalog/board-sections";
import type { BoardData, BoardQuery } from "@/lib/catalog/board-data";
import type { Preferences } from "@/lib/catalog/preferences";
import { CATALOG_PAGE_SIZE, parseCatalogPage } from "@/lib/catalog/pagination";
import { PLATFORM_LABEL, PlatformLogo } from "./platform-logo";
import { CatalogPagination } from "./catalog-pagination";
import { formatListedAgo } from "@/lib/catalog/format";
import { ProductCard } from "./product-card";
import { usePreferences } from "./use-preferences";

const LiveCard = memo(ProductCard);

type Props = {
  basePath: string;
  demo: boolean;
  initial: BoardData;
  viewer: Preferences;
  query: BoardQuery;
  sections: BoardSection[];
  deliveryTypes: string[];
};

export function LiveBoard({ basePath, demo, initial, viewer, query, sections, deliveryTypes }: Props) {
  const params = useSearchParams();
  const { platform, q, exclude } = query;
  const selected = sections.find(s => s.id === params.get("section"));
  const product = selected?.items.find(i => i.slug === params.get("product"));
  const requested = params.get("type");
  const type = !selected && requested && deliveryTypes.includes(requested) ? requested : undefined;
  const pageParam = params.get("page") ?? undefined;
  const { data } = usePreferences("board", viewer, true);
  const revision = data?.revision ?? viewer.revision;
  const applied = useRef(viewer.revision);
  const [snapshot, setSnapshot] = useState(initial);
  const payload = JSON.stringify(query);

  useEffect(() => {
    if (revision === applied.current) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh(attempt = 0) {
      try {
        const response = await fetch("/api/catalog/board", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: payload,
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
        });
        if (!response.ok) throw Error("unavailable");
        const next: BoardData = await response.json();
        if (controller.signal.aborted) return;
        applied.current = revision;
        setSnapshot(prev => {
          const previous = new Map(prev.rows.map(p => [p.slug, p]));
          const rows = next.rows.map(row => {
            const old = previous.get(row.slug);
            return old && JSON.stringify(old) === JSON.stringify(row) ? old : row;
          });
          return { rows, favorites: next.favorites };
        });
      } catch {
        // A temporary background failure must not remove the current grid.
        if (!controller.signal.aborted && attempt < 2) timer = setTimeout(() => void refresh(attempt + 1), 8000);
      }
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [revision, payload]);

  const pinned = new Set(snapshot.favorites);
  const overview = query.overview ? boardOverview(sections, pinned) : null;
  const visible = overview ?? (selected ? [selected] : sections);
  const filtered = snapshot.rows.filter(row =>
    (!type || type === row.deliveryType) &&
    (!selected || selected.items.some(i => i.slug === row.slug)) &&
    (!product || product.slug === row.slug));
  const totalItems = filtered.length;
  const pages = sectionPages(visible, filtered, pinned, overview ? Math.max(1, totalItems) : CATALOG_PAGE_SIZE);
  const totalPages = pages.length;
  const page = parseCatalogPage(pageParam, totalPages);
  const groups = pages[page - 1];

  return (
    <>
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
                    <LiveCard key={item.slug} product={item} q={q} exclude={exclude}
                      ageLabel={formatListedAgo(item.lowestPrice != null ? item.lowestUpdatedAt : item.updatedAt)} />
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
    </>
  );
}
