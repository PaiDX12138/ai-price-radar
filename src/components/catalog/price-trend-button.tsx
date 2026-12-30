"use client";

import { useState } from "react";
import { ChartSpline } from "lucide-react";
import dynamic from "next/dynamic";
import { formatCny } from "@/lib/catalog/format";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Spark, money, useTrendData, type Data } from "./trend-series";

const Trend = dynamic(() => import("./price-trend"), {
  loading: () => <><DialogTitle className="sr-only">价格走势</DialogTitle><div role="status" aria-label="加载走势" className="row-span-3 h-[34.3125rem] rounded-lg bg-muted/40 motion-safe:animate-pulse sm:h-[29.6875rem]" /></>,
});

export function PriceTrendButton({ product, compact = false, initial, scoped, loading, currentLow, longWarranty }: {
  product: {slug:string; name:string; priceUnit?:string}; compact?:boolean; initial?:Data;
  loading?: boolean; scoped?: boolean; currentLow?: number; longWarranty?: number;
}) {
  const [open,setOpen] = useState(false);
  const {slug,name,priceUnit} = product;
  const displayOnly=priceUnit==="仅展示";
  const state=useTrendData(slug,!compact,true,!!initial);
  const history=state.data??initial;
  const points=history?.dates.slice(-7).map(day=>history?.rows.find(r=>r.slug===slug&&r.band===(displayOnly?"reference":"all")&&r.day===day))??[];
  const last=points.filter(p=>p!=null).at(-1);
  const hint=compact?"价格走势":last?"全站 "+last.day+(displayOnly?" 在售参考 · ":" 采样最低价 · ")+money(last.low):
    displayOnly?"不同规格，不统一比价":state.error?"价格走势加载失败":"近七天暂无可比记录";
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={
        <Button type="button" variant="ghost" size={compact ? "icon-sm" : "sm"}
          aria-label={name + "价格走势"} data-tooltip={compact?hint:hint+" · 点击查看走势"}
          className={compact
            ? "absolute right-12 top-3 z-10 size-7 cursor-pointer rounded-lg text-muted-foreground hover:bg-[var(--apr-ink-soft)] hover:text-[var(--apr-ink)]"
            : "group/trend h-[3.75rem] min-w-0 w-full cursor-pointer gap-3 rounded-md border border-[var(--apr-ink)]/20 bg-[var(--apr-ink-soft)] px-3 py-1.5 text-[var(--apr-ink)] transition-[background-color,border-color,box-shadow,transform] duration-200 hover:border-[var(--apr-ink)]/50 hover:bg-[var(--apr-ink)]/10 hover:text-[var(--apr-ink)] hover:shadow-sm motion-safe:hover:-translate-y-0.5 motion-safe:active:translate-y-0 md:w-auto md:shrink-0"}>
          {compact ? <ChartSpline className="size-4" aria-hidden /> : <>
            <span className="flex min-w-0 max-w-40 flex-1 flex-col items-stretch justify-center gap-0.5 md:w-[6.25rem] md:flex-none">
              {last ? <>
                <span className="h-6 w-full [&_svg]:!size-full"><Spark points={points}/></span>
                <span className="flex items-baseline justify-end gap-1 text-xs leading-4 tabular-nums">
                  {scoped ? <span className="text-muted-foreground">全站走势</span> : <>
                    <span className="text-[10px] font-normal text-muted-foreground">{last.day===history?.dates.at(-1)?"今日":last.day.slice(5).replace("-","/")}</span>
                    <span className="font-mono font-semibold">{money(last.low)}</span>
                  </>}
                </span>
              </> : <ChartSpline className="mx-auto size-5" aria-hidden />}
            </span>
            {!displayOnly && <span aria-busy={loading} className="grid shrink-0 motion-safe:transition-opacity aria-busy:opacity-40 grid-cols-[auto_auto] items-center gap-x-3 gap-y-1 border-l border-[var(--apr-ink)]/20 pl-3 text-left text-[11px] font-normal leading-5 text-muted-foreground">
              <span>{loading?"查询中":scoped?"筛选最低":"当前最低"}</span>
              <span className="min-w-[4rem] text-right font-mono text-sm font-semibold tabular-nums text-[var(--apr-price)]">
                {currentLow != null ? formatCny(currentLow) : <span className="font-sans text-xs font-normal text-muted-foreground">暂无</span>}
              </span>
              <span>长保最低</span>
              <span className="text-right font-mono text-sm font-semibold tabular-nums text-[var(--apr-price-warranty)]">
                {longWarranty != null ? formatCny(longWarranty) : <span className="font-sans text-xs font-normal text-muted-foreground">暂无</span>}
              </span>
            </span>}
          </>}
        </Button>
      } />
      <DialogContent className="content-start grid-rows-[2.5rem_5.8125rem_auto] gap-3 p-3.5 sm:grid-rows-[2.5rem_3.0625rem_auto] sm:max-w-[min(46rem,calc(100vw-3rem))] sm:p-5">
        {open && <Trend key={slug} product={{slug,name,priceUnit}} scope="全站报价" />}
      </DialogContent>
    </Dialog>
  );
}
