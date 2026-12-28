"use client";

import { useEffect, useRef, useState } from "react";
import { Popover } from "@base-ui/react/popover";
import { Check, ChevronDown, ChevronRight, LayoutGrid, ListFilter } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PLATFORM_LABEL, PlatformLogo } from "./platform-logo";
import type { BoardSection } from "@/lib/catalog/board-sections";
import type { PlatformId } from "@/lib/catalog/types";
import { cn } from "@/lib/utils";

type Selection = { type: string; section: string; product: string };
type Props = {
  sections: BoardSection[];
  deliveryTypes: string[];
  allPlatforms: boolean;
  value: Selection;
  onChange: (selection: Selection, platform?: PlatformId) => void;
};

const empty = { type: "", section: "", product: "" };
const row = "h-auto min-h-10 w-full justify-start gap-1 px-1.5 py-2 text-left text-xs font-normal whitespace-normal text-balance min-[400px]:text-[13px] sm:min-h-9 sm:gap-2 sm:px-2";
const active = "bg-[var(--apr-ink-soft)] font-medium text-[var(--apr-ink)] hover:bg-[var(--apr-ink-soft)] hover:text-[var(--apr-ink)]";

export function SectionPicker({ sections, deliveryTypes, allPlatforms, value, onChange }: Props) {
  const selected = sections.find(s => s.id === value.section);
  const product = selected?.items.find(i => i.slug === value.product);
  const type = !selected && deliveryTypes.includes(value.type) ? value.type : "";
  const shortName = product && selected ? product.name.replace(PLATFORM_LABEL[selected.platform] + " ", "") : "";
  const label = shortName || selected?.label || type || "全部分类";
  const [open, setOpen] = useState(false);
  const [branch, setBranch] = useState("");
  // Allow diagonal mouse travel into the right pane without switching
  // categories on every crossed row. Touch and keyboard remain immediate.
  const hover = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(hover.current), []);
  const branches = allPlatforms
    ? [...new Set(sections.map(s => s.platform))].map(id => ({ id, label: PLATFORM_LABEL[id], platform: id }))
    : sections.map(({ id, label }) => ({ id, label, platform: undefined }));
  const current = branches.find(b => b.id === branch);
  const shelf = sections.find(s => s.id === branch);

  function choose(next: Partial<Selection>, platform?: PlatformId) {
    setOpen(false);
    onChange({ ...empty, ...next }, platform);
    if (window.scrollY > 160) window.scrollTo({ top: 0, behavior: "instant" });
  }

  function option(key: string, name: string, checked: boolean, select: () => void) {
    return (
      <Button key={key} variant="ghost" className={cn(row, checked && active)} aria-pressed={checked} onClick={select}>
        <span className="min-w-0 flex-1 leading-5">{name}</span>
        {checked && <Check className="size-3.5" aria-hidden />}
      </Button>
    );
  }

  return (
    <Popover.Root open={open} onOpenChange={next => {
      window.clearTimeout(hover.current);
      if (next) setBranch(type ? "type" : (allPlatforms ? selected?.platform : selected?.id) ?? branches[0]?.id ?? "type");
      setOpen(next);
    }}>
      <Popover.Trigger
        render={<Button variant="outline" size="sm" />}
        aria-label={"商品分类：" + (product?.name || label)}
        data-tooltip={product?.name || selected?.label}
        className={cn(
          "h-9 w-[5.6rem] min-w-0 justify-between gap-1 border-input bg-background/40 px-2 text-xs sm:h-7 sm:w-36 sm:text-[13px]",
          (selected || type) && "border-[var(--apr-ink)]/30 text-[var(--apr-ink)]",
        )}
      >
        <span className="truncate">{label}</span>
        <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner align="start" sideOffset={6} collisionPadding={10} className="isolate z-50">
          <Popover.Popup
            aria-label="商品分类"
            className="flex w-[min(26rem,calc(100vw-1.5rem))] max-w-(--available-width) overflow-hidden rounded-xl bg-popover text-popover-foreground shadow-lg ring-1 ring-foreground/10 outline-none"
          >
            <div className="flex max-h-[min(24rem,55dvh,var(--available-height))] w-full">
              <div className="w-[40%] shrink-0 overflow-y-auto overscroll-contain border-r bg-muted/40 p-1 sm:p-1.5">
                <Button variant="ghost" className={cn(row, !selected && !type && "font-medium text-[var(--apr-ink)]")} onClick={() => choose({})}>
                  <LayoutGrid className="size-3.5" aria-hidden />全部分类
                </Button>
                {[...branches, { id: "type", label: "交付类型", platform: undefined }].map(b => (
                  <Button
                    key={b.id}
                    variant="ghost"
                    aria-pressed={branch === b.id}
                    className={cn(row, branch === b.id && active)}
                    onPointerEnter={e => {
                      window.clearTimeout(hover.current);
                      if (e.pointerType === "mouse") hover.current = window.setTimeout(() => setBranch(b.id), 130);
                    }}
                    onPointerLeave={() => window.clearTimeout(hover.current)}
                    onClick={() => setBranch(b.id)}
                  >
                    {b.platform && <PlatformLogo platform={b.platform} size={14} />}
                    {b.id === "type" && <ListFilter className="hidden size-3.5 min-[380px]:block" aria-hidden />}
                    <span className="min-w-0 flex-1">{b.label}</span>
                    <ChevronRight className="size-3 opacity-60 max-[360px]:hidden" aria-hidden />
                  </Button>
                ))}
              </div>
              <div key={branch} className="min-w-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
                {branch === "type" && deliveryTypes.map(t => option(t, t, type === t, () => choose({ type: t })))}
                {current?.platform && <>
                  {option("platform", "全部 " + current.label, false, () => choose({}, current.platform))}
                  {sections.filter(s => s.platform === branch).map(s =>
                    option(s.id, s.label, selected?.id === s.id, () => choose({ section: s.id }, s.platform)))}
                </>}
                {shelf && <>
                  {option("section", "全部 · " + shelf.label, selected === shelf && !product, () => choose({ section: shelf.id }))}
                  {shelf.items.map(i => option(i.slug, i.name, product?.slug === i.slug,
                    () => choose({ section: shelf.id, product: i.slug })))}
                </>}
              </div>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
