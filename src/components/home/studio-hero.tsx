"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight, Plus, Radio } from "lucide-react";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { VisitorCount } from "@/components/layout/visitor-count";
import { cn } from "@/lib/utils";
import { ModelViewer } from "./model-viewer";

const bands = [
  { name: "卡网行情", href: "/channels", line: "比较店铺报价、现货库存和质保条件。" },
  { name: "官网定价", href: "/official", line: "按地区和套餐对比官方订阅价，统一折算成人民币。" },
  { name: "中转站点", href: "/api-transit", line: "选择模型，比较各站点的 API 输入与输出单价。" },
];

function Rosette() {
  return <svg aria-hidden viewBox="-50 -50 100 100" className="qb-rosette absolute -top-[0.015em] left-[calc(100%+.1em)] size-[.58em] text-[#a4da13]">
    {Array.from({ length: 6 }, (_, i) =>
      <rect key={i} transform={`rotate(${i * 30})`} fill="currentColor" x="-6" y="-49" width="12" height="98" />
    )}
  </svg>;
}

export function StudioHero() {
  const [active, setActive] = useState(0);
  const band = bands[active];

  return (
    <section aria-label="AI 价格行情台"
      className="relative isolate border-b border-foreground/15 bg-[#f6f7f2] text-[#151714] dark:bg-[#171915] dark:text-foreground">
      <div className="qb-grid pointer-events-none absolute inset-0 -z-10" />
      <div className="mx-auto grid max-w-[var(--apr-content-max)] items-center gap-4 px-3 pt-6 pb-5 sm:gap-5 sm:px-5 sm:pt-7 sm:pb-6 min-[860px]:min-h-[min(76svh,710px)] min-[860px]:grid-cols-[42%_58%] min-[860px]:gap-0 min-[860px]:px-[5vw] min-[860px]:pt-3 min-[860px]:pb-7 2xl:px-16">
        <div className="relative z-10 flex flex-col items-center min-[860px]:items-start">
          <div className="flex items-center gap-2 text-sm font-semibold tracking-wider">
            <Radio aria-hidden className="size-[18px]" />
            AI 价格行情台
          </div>
          <h1 aria-label="Quote Board" className="qb-wordmark mt-5 pr-[.52em] max-sm:pr-[.68em] text-[clamp(4.5rem,20vw,8rem)] leading-[.88] font-[770] tracking-[-.058em] min-[860px]:-ml-[.055em] min-[860px]:text-[min(10.1vw,9.25rem)]">
            <span className="relative block w-fit">Quote<Rosette /></span>
            <span className="block">Board</span>
          </h1>
          <p className="mt-5 text-center text-base font-medium tracking-[.075em] text-foreground/80 sm:text-lg min-[860px]:mt-7 min-[860px]:text-left">
            订阅比价，性价比为王
          </p>
          <div className="mt-5 flex w-full flex-wrap items-center justify-center gap-x-3 gap-y-2 min-[860px]:justify-start sm:mt-8 sm:gap-x-6">
            <Link href={band.href} prefetch={false} className={cn(buttonVariants({ size: "xl" }),
              "group h-12 gap-3 rounded-full max-sm:h-11 max-sm:gap-2 max-sm:pl-3.5 max-sm:text-sm bg-[#161815] pr-1.5 pl-5 font-semibold text-white hover:bg-[#30332e] sm:h-14 sm:gap-5 sm:pr-2 sm:pl-6")}>
              <span key={active} className="motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1">进入{band.name}</span>
              <span className="grid size-8 place-items-center rounded-full bg-[#c1fa3b] text-[#171914] motion-safe:transition-transform motion-safe:duration-300 group-hover:rotate-45 sm:size-10">
                <ArrowUpRight strokeWidth={2.4} className="size-5" aria-hidden />
              </span>
            </Link>
            <VisitorCount />
          </div>
        </div>
        <div className="relative mx-auto w-full max-w-[36rem] min-[860px]:max-w-none">
          <div className="relative">
            <Plus className="absolute top-1 left-1 size-4 text-foreground/35" aria-hidden />
            <Plus className="absolute top-1 right-1 size-4 text-foreground/35" aria-hidden />
            <div className="mx-auto max-w-[clamp(28rem,88svh,46rem)]">
              <Button variant="ghost" aria-label={`转动旋钮，切换至${bands[(active + 1) % bands.length].name}`}
                onClick={() => setActive((active + 1) % bands.length)}
                className="group relative block h-auto w-full cursor-pointer rounded-[25%] border-0 p-0 hover:bg-transparent active:scale-[.98] dark:hover:bg-transparent">
                <ModelViewer mode={active} />
              </Button>
            </div>
          </div>
          <div role="group" aria-label="切换行情板块" className="relative mx-auto flex w-fit max-w-full items-center justify-center gap-1 max-[360px]:gap-0 sm:gap-4">
            {bands.map((item, i) => (
              <Button key={item.href} variant="ghost" aria-pressed={i === active} onClick={() => setActive(i)}
                className={cn("h-9 cursor-pointer gap-1.5 rounded-none px-1.5 max-[360px]:gap-1 max-[360px]:px-1 text-xs hover:bg-transparent sm:gap-2 sm:px-2 sm:text-sm dark:hover:bg-transparent",
                  active === i ? "font-bold" : "text-foreground/55 hover:text-foreground")}>
                <span className={cn("px-1 font-mono text-[10px] font-semibold transition-colors sm:text-xs", active === i && "bg-[#c1fa3b] text-[#151714]")}>0{i + 1}</span>
                {item.name}
              </Button>
            ))}
          </div>
          <p aria-live="polite" className="mt-1 text-center text-balance text-xs text-foreground/60 sm:text-[13px]">
            <span key={active} className="inline-block motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 motion-safe:duration-300">{band.line}</span>
          </p>
        </div>
      </div>
    </section>
  );
}
