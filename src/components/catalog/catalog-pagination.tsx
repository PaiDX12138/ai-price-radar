"use client";

import type { MouseEvent } from "react";
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
import {
  hrefForCatalog,
  pageWindow,
} from "@/lib/catalog/pagination";
import type { PlatformTabId } from "@/lib/catalog";

export {
  CATALOG_PAGE_SIZE,
  OFFERS_PAGE_SIZE,
  hrefForCatalog,
  parseCatalogPage,
  pageWindow,
} from "@/lib/catalog/pagination";

type CatalogPaginationProps = {
  basePath: string;
  platform: PlatformTabId;
  page: number;
  totalPages: number;
  totalItems: number;
  type?: string;
  section?: string;
  product?: string;
  q?: string;
  exclude?: string[];
};

type ListPaginationProps = {
  page: number;
  totalPages: number;
  totalItems: number;
  /** e.g. 个商品 / 条报价 */
  itemLabel?: string;
  hrefForPage: (page: number) => string;
  onPageClick?: (page: number, event: MouseEvent<HTMLAnchorElement>) => void;
};

/** Shared chrome with homepage catalog pagination. */
export function ListPagination({
  page,
  totalPages,
  totalItems,
  itemLabel = "个商品",
  hrefForPage,
  onPageClick,
}: ListPaginationProps) {
  if (totalPages <= 1) return null;

  const items = pageWindow(page, totalPages);
  const bind = (p: number) =>
    onPageClick
      ? {
          href: hrefForPage(p),
          onClick: (event: MouseEvent<HTMLAnchorElement>) => {
            if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            onPageClick(p, event);
          },
        }
      : { href: hrefForPage(p) };

  return (
    <div className="mt-8 flex flex-col items-center gap-3">
      <p className="text-xs text-muted-foreground">
        共 {totalItems} {itemLabel} · 第 {page}/{totalPages} 页
      </p>

      <Pagination>
        <PaginationContent className="max-sm:gap-0.5 max-sm:[&_a]:min-w-8 max-sm:[&_a]:px-1">
          <PaginationItem>
            {page > 1 ? (
              <PaginationPrevious {...bind(page - 1)} />
            ) : (
              <PaginationPrevious
                href={hrefForPage(1)}
                aria-disabled
                className="pointer-events-none opacity-40"
              />
            )}
          </PaginationItem>
          {items.map((item, idx) =>
            item === "ellipsis" ? (
              <PaginationItem key={`e-${idx}`} className="max-[26.25rem]:hidden">
                <PaginationEllipsis />
              </PaginationItem>
            ) : (
              <PaginationItem key={item} className={Math.abs(page - item) > 1 ? "max-[26.25rem]:hidden" : undefined}>
                <PaginationLink {...bind(item)} isActive={item === page}>
                  {item}
                </PaginationLink>
              </PaginationItem>
            )
          )}
          <PaginationItem>
            {page < totalPages ? (
              <PaginationNext {...bind(page + 1)} />
            ) : (
              <PaginationNext
                href={hrefForPage(totalPages)}
                aria-disabled
                className="pointer-events-none opacity-40"
              />
            )}
          </PaginationItem>
        </PaginationContent>
      </Pagination>
    </div>
  );
}

export function CatalogPagination({
  basePath,
  platform,
  page,
  totalPages,
  totalItems,
  type,
  section,
  product,
  q,
  exclude,
}: CatalogPaginationProps) {
  return (
    <ListPagination
      page={page}
      totalPages={totalPages}
      totalItems={totalItems}
      itemLabel="个商品"
      hrefForPage={(p) => hrefForCatalog(basePath, { platform, page: p, type, section, product, q, exclude })}
    />
  );
}

type OfficialListPaginationProps = {
  exclude?: string[];
  platform: PlatformTabId;
  page: number;
  totalPages: number;
  totalItems: number;
  q?: string;
};

/** 官网定价列表分页（可序列化 props，供 Server Component 使用）。 */
export function OfficialListPagination({
  platform,
  page,
  totalPages,
  totalItems,
  q,
  exclude,
}: OfficialListPaginationProps) {
  return (
    <ListPagination
      page={page}
      totalPages={totalPages}
      totalItems={totalItems}
      itemLabel="个标准套餐"
      hrefForPage={(p) => hrefForCatalog("/official", { platform, q, page: p, exclude })}
    />
  );
}

type OfficialDetailPaginationProps = {
  exclude?: string[];
  planId: string;
  page: number;
  totalPages: number;
  totalItems: number;
  /** 渠道筛选（web_direct / ios_store），翻页时保留 */
  channel?: string | null;
  /** 地区搜索词，翻页时保留 */
  q?: string;
  /** 客户端翻页时传入，避免整页导航 */
  onPageClick?: (page: number) => void;
};

/** 官网定价详情地区表分页。 */
export function OfficialDetailPagination({
  planId,
  page,
  totalPages,
  totalItems,
  channel,
  q,
  exclude,
  onPageClick,
}: OfficialDetailPaginationProps) {
  const base = `/official/${encodeURIComponent(planId)}`;
  return (
    <ListPagination
      page={page}
      totalPages={totalPages}
      totalItems={totalItems}
      itemLabel="条地区报价"
      hrefForPage={(p) => {
        const params = new URLSearchParams();
        if (channel) params.set("channel", channel);
        if (q?.trim()) params.set("q", q.trim());
        for (const term of exclude ?? []) params.append("exclude", term);
        if (p > 1) params.set("page", String(p));
        const qs = params.toString();
        return qs ? `${base}?${qs}` : base;
      }}
      onPageClick={
        onPageClick
          ? (p, event) => {
              event.preventDefault();
              onPageClick(p);
            }
          : undefined
      }
    />
  );
}
