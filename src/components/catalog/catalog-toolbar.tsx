"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ExclusionFilter } from "./exclusion-filter";
import { SectionPicker } from "./section-picker";
import type { BoardSection } from "@/lib/catalog/board-sections";
import type { PlatformId } from "@/lib/catalog/types";
import { parseExclusions } from "@/lib/catalog/exclusions";
import { navigateTransitFilter } from "@/lib/transit/use-page-search";
import { cn } from "@/lib/utils";

const TYPE_ALL = "__all__";

/** Internal value → trigger / item label */
function typeLabel(value: string): string {
  if (!value || value === TYPE_ALL) return "全部";
  return value;
}

type CatalogToolbarProps = {
  sections?: BoardSection[];
  deliveryTypes: string[];
  className?: string;
  searchPlaceholder?: string;
  searchLabel?: string;
  clientNavigation?: boolean;
};

function readFilters(params: Pick<URLSearchParams, "get" | "getAll">) {
  return {
    type: params.get("type") ?? "",
    section: params.get("section") ?? "",
    product: params.get("product") ?? "",
    q: params.get("q") ?? "",
    exclude: parseExclusions(params.getAll("exclude")),
  };
}

export function CatalogToolbar({ sections, deliveryTypes, className, searchPlaceholder = "搜索商品 / 类型 / 标题", searchLabel = "搜索商品", clientNavigation }: CatalogToolbarProps) {
  const router = useRouter();
  const pathname = usePathname() || "/";
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [filters, setFilters] = useState(() => readFilters(searchParams));
  const [observed, setObserved] = useState(searchParams.toString());
  const timer = useRef<number | undefined>(undefined);
  const composing = useRef(false);
  const typeValue = deliveryTypes.includes(filters.type) ? filters.type : TYPE_ALL;
  // A same-platform reset link can update the URL without remounting this toolbar.
  const current = searchParams.toString();
  if (!pending && observed !== current) {
    setObserved(current);
    const before = readFilters(new URLSearchParams(observed));
    const next = readFilters(searchParams);
    if (JSON.stringify(before) !== JSON.stringify(next)) {
      setFilters({
        ...next,
        // Keep text typed while an older navigation was still in flight.
        q: filters.q.trim() !== before.q.trim() && filters.q.trim() !== next.q.trim() ? filters.q : next.q,
      });
    }
  }

  useEffect(() => {
    const restore = () => {
      window.clearTimeout(timer.current);
      setFilters(readFilters(new URLSearchParams(window.location.search)));
    };
    window.addEventListener("popstate", restore);
    return () => {
      window.clearTimeout(timer.current);
      window.removeEventListener("popstate", restore);
    };
  }, []);

  // Commit the entire draft together: fast tag edits cannot overwrite a pending text search.
  function update(patch: Partial<typeof filters>, debounce = false, platform?: PlatformId) {
    const next = { ...filters, ...patch };
    setFilters(next);
    window.clearTimeout(timer.current);
    if (composing.current) return;
    const commit = () => {
      const params = new URLSearchParams(window.location.search);
      params.delete("page");
      if (sections) {
        if (platform) params.set("platform", platform);
        if (next.section) params.set("section", next.section);
        else params.delete("section");
        if (next.product) params.set("product", next.product);
        else params.delete("product");
      }
      if (next.q.trim()) params.set("q", next.q.trim());
      else params.delete("q");
      if (deliveryTypes.includes(next.type)) params.set("type", next.type);
      else params.delete("type");
      params.delete("exclude");
      for (const term of next.exclude) params.append("exclude", term);
      const href = pathname + (params.size ? "?" + params.toString() : "");
      startTransition(() => {
        // All cards for this platform are already in LiveBoard. Avoid an
        // RSC round trip unless a keyword, exclusion or platform changed.
        const local = sections && !platform && sections.length && searchParams.get("platform") === sections[0].platform &&
          (searchParams.get("q") ?? "").trim() === next.q.trim() &&
          JSON.stringify(parseExclusions(searchParams.getAll("exclude"))) === JSON.stringify(next.exclude);
        if (local) window.history.replaceState(null, "", href);
        else if (clientNavigation) navigateTransitFilter(href, true);
        else router.replace(href, { scroll: false });
      });
    };
    if (debounce) timer.current = window.setTimeout(commit, 180);
    else commit();
  }

  return (
    <div
      data-slot="catalog-toolbar"
      aria-busy={pending}
      className={cn(
        "flex w-full min-w-0 flex-wrap items-center gap-1.5 px-0.5 pt-0.5 sm:flex-nowrap sm:gap-2",
        className,
      )}
    >
      {sections ? (
        <SectionPicker
          sections={sections}
          allPlatforms={new Set(sections.map(s => s.platform)).size > 1}
          deliveryTypes={deliveryTypes}
          value={filters}
          onChange={(next, platform) => update(next, false, platform)}
        />
      ) : (
        <Select
          value={typeValue}
          onValueChange={(value) => {
            update({ type: !value || value === TYPE_ALL ? "" : String(value) });
          }}
        >
          <SelectTrigger size="sm" className="w-[4.6rem] min-w-0 shrink-0 bg-background/40 max-sm:gap-1 max-sm:px-1.5 max-sm:text-xs sm:w-[7rem]">
            <SelectValue placeholder="全部">
              {(value: string | null) => typeLabel(value ?? TYPE_ALL)}
            </SelectValue>
          </SelectTrigger>
          <SelectContent align="start" alignItemWithTrigger={false}>
            <SelectItem value={TYPE_ALL}>{typeLabel(TYPE_ALL)}</SelectItem>
            {deliveryTypes.map((t) => (
              <SelectItem key={t} value={t}>
                {typeLabel(t)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}

      <div className="relative min-w-0 flex-1">
        <Search
          className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          value={filters.q}
          onChange={e => update({ q: e.target.value }, true)}
          onCompositionStart={() => { composing.current = true; window.clearTimeout(timer.current); }}
          onCompositionEnd={e => { composing.current = false; update({ q: e.currentTarget.value }, true); }}
          placeholder={searchPlaceholder}
          aria-label={searchLabel}
          autoComplete="off"
          spellCheck={false}
          className="peer h-7 w-full bg-background/40 pr-2 pl-7 text-xs max-sm:placeholder:text-transparent"
        />
        <span aria-hidden className="pointer-events-none absolute inset-y-0 right-1 left-7 hidden items-center truncate text-xs text-muted-foreground max-sm:peer-placeholder-shown:flex">
          {searchLabel}
        </span>
      </div>
      <ExclusionFilter terms={filters.exclude} onChange={exclude => update({ exclude })} />
    </div>
  );
}
