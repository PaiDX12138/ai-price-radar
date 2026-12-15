"use client";

import { useId, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MAX_EXCLUSIONS, MAX_TERM_LENGTH, parseExclusions } from "@/lib/catalog/exclusions";
import { cn } from "@/lib/utils";

type Props = {
  terms: string[];
  onChange: (next: string[]) => void;
};

/** Draft keystrokes stay in this component; only committed tags change results. */
export function ExclusionFilter({ terms, onChange }: Props) {
  const [open, setOpen] = useState(terms.length > 0);
  const [draft, setDraft] = useState("");
  const saved = useRef<string[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const id = useId();
  const enabled = open || terms.length > 0;
  const full = terms.length >= MAX_EXCLUSIONS;
  const focus = () => requestAnimationFrame(() => {
    input.current?.focus({ preventScroll: true });
    if (strip.current) strip.current.scrollLeft = strip.current.scrollWidth;
  });

  function toggle() {
    setOpen(!enabled);
    if (enabled) {
      saved.current = terms;
      if (terms.length) onChange([]);
    } else {
      if (saved.current.length) onChange(saved.current);
      focus();
    }
  }

  function add() {
    if (!draft.trim() || full) return;
    const next = parseExclusions([...terms, draft]);
    if (next.length > terms.length) onChange(next);
    setDraft("");
    focus();
  }

  return (
    <>
      <Button type="button" variant="outline" size="sm" role="switch"
        aria-label="反向筛选" aria-checked={enabled} aria-controls={id} onClick={toggle}
        data-tooltip="排除包含任一关键词的结果"
        className={cn("h-7 gap-1.5 max-sm:px-1.5 border-input bg-background/40 px-2 text-xs text-muted-foreground",
          enabled && "border-violet-600/25 bg-violet-500/5 text-violet-700 hover:bg-violet-500/10")}>
        <span aria-hidden className={cn("flex h-3.5 w-6 items-center rounded-full p-0.5 transition-colors",
          enabled ? "bg-violet-600" : "bg-muted-foreground/35")}>
          <span className={cn("size-2.5 rounded-full bg-white shadow-sm transition-transform motion-reduce:transition-none",
            enabled && "translate-x-2.5")} />
        </span>
        <span className="hidden sm:inline">反向筛选</span>
        <span className="sm:hidden">排除</span>
      </Button>
      <div id={id} inert={!enabled} className={cn("min-w-0 overflow-hidden transition-[flex-grow,opacity] duration-200 ease-out motion-reduce:transition-none",
        enabled ? "basis-full grow opacity-100 sm:basis-0" : "hidden sm:block sm:-ml-2 sm:basis-0 sm:grow-0 sm:opacity-0")}>
        <div className="flex h-9 min-w-0 items-center sm:h-7 gap-1 rounded-lg border border-input bg-background/40 pr-0.5 pl-1 focus-within:border-violet-500/60">
          {terms.length > 0 && (
            <div ref={strip} className="flex min-w-0 shrink items-center gap-1 overflow-x-auto [scrollbar-width:none]">
              {terms.map(term => (
                <Button key={term} type="button" size="xs" variant="ghost"
                  aria-label={`移除排除词 ${term}`} data-tooltip={`移除「${term}」`}
                  className="h-7 max-w-32 sm:h-5 gap-1 rounded-md bg-violet-500/10 px-1.5 text-[11px] text-violet-800 hover:bg-violet-500/15 motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-95"
                  onClick={() => { onChange(terms.filter(t => t !== term)); input.current?.focus(); }}>
                  <span className="truncate">{term}</span><X className="size-3" aria-hidden />
                </Button>
              ))}
            </div>
          )}
          <Input ref={input} value={draft} onChange={e => setDraft(e.target.value)}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter") { e.preventDefault(); add(); }
              if (e.key === "Backspace" && !draft && terms.length) onChange(terms.slice(0, -1));
            }}
            maxLength={MAX_TERM_LENGTH} autoComplete="off" spellCheck={false}
            placeholder={full ? "已达上限" : terms.length ? "排除词" : "输入排除词，回车添加"}
            aria-label="输入排除关键词"
            className="h-6 min-w-14 flex-1 rounded-none border-0 px-1 text-xs shadow-none focus-visible:ring-0 md:text-xs" />
          <Button type="button" variant="ghost" size="icon-xs" disabled={!draft.trim() || full}
            onClick={add} data-tooltip="添加排除词" aria-label="添加排除词" className="max-sm:size-8 text-muted-foreground hover:text-violet-700">
            <Plus className="size-3.5" aria-hidden />
          </Button>
        </div>
      </div>
    </>
  );
}
