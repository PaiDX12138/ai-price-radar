"use client";

import { Ban, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { OfferCard } from "./offer-card";
import { resolveSourcePlatform, SOURCE_PLATFORM_LABEL, SourcePlatformLogo } from "./source-platform-logo";
import { usePreferences } from "./use-preferences";

const emptyStyle = "flex flex-col items-center gap-3 py-24 text-sm text-muted-foreground";
const listStyle = "min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain border-t bg-muted/25 p-3 pb-[max(.75rem,env(safe-area-inset-bottom))] sm:p-5 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1 duration-200";
const gridStyle = "grid grid-cols-1 gap-3 md:grid-cols-2";
const countStyle = "rounded-full bg-muted px-1.5 text-[11px] font-medium tabular-nums text-muted-foreground";

export default function SavedLists() {
  const { data, busy, setMark, error, reload } = usePreferences("drawer");
  const retry = error && <Button variant="ghost" size="sm" className="text-destructive" onClick={reload}>{error}</Button>;
  if (!data) return retry || <p className="text-center text-xs text-muted-foreground">正在加载…</p>;
  return (
    <Tabs defaultValue="favorites" className="min-h-0 w-full min-w-0 flex-1 flex-col gap-0">
      <TabsList variant="line" className="mx-3 shrink-0 gap-2 sm:gap-4 p-0 group-data-[orientation=horizontal]/tabs:h-9 sm:mx-5" aria-label="我的清单">
        <TabsTrigger value="favorites" className="h-9 px-1 text-[13px] group-data-[orientation=horizontal]/tabs:after:bottom-0 data-active:[&_svg]:text-amber-600">
          <Star aria-hidden className="size-3.5" />我的收藏
          <span className={countStyle}>{data.favorites.length}</span>
        </TabsTrigger>
        <TabsTrigger value="blocked" className="h-9 px-1 text-[13px] group-data-[orientation=horizontal]/tabs:after:bottom-0 data-active:[&_svg]:text-rose-600">
          <Ban aria-hidden className="size-3.5" />我的拉黑
          <span className={countStyle}>{data.blocked.length}</span>
        </TabsTrigger>
      </TabsList>
      {retry}
      <TabsContent value="favorites" className={listStyle}>
        {!data.favorites.length && <p className={emptyStyle}><Star aria-hidden className="size-6 opacity-50" />还没有收藏商品</p>}
        <ul className={gridStyle}>
          {data.savedOffers?.map(({ id, title, offer }) => (
            <li key={id} className="min-w-0">
              {offer ? <OfferCard offer={offer} preferences={data} busy={busy} onMark={setMark} /> : (
                <Card size="sm" className="flex-row items-center px-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate" data-tooltip={title}>{title}</p>
                    <p className="text-xs text-muted-foreground">暂无有效报价</p>
                  </div>
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => setMark("favorite", id, false)}>取消收藏</Button>
                </Card>
              )}
            </li>
          ))}
        </ul>
      </TabsContent>
      <TabsContent value="blocked" className={listStyle}>
        {!data.blocked.length && <p className={emptyStyle}><Ban aria-hidden className="size-6 opacity-50" />还没有拉黑店铺</p>}
        <ul className={gridStyle}>
          {data.savedShops?.map(({ id, title, source }) => (
            <li key={id} className="min-w-0">
              <Card size="sm" className="flex-row items-center gap-2.5 px-3 shadow-sm">
                {source && <SourcePlatformLogo platform={source.platform} host={source.host} size={32} framed={false} />}
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="truncate font-semibold tracking-tight" data-tooltip={source?.name ?? title}>
                    {source?.name ?? title}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {source ? [SOURCE_PLATFORM_LABEL[resolveSourcePlatform(source.platform, source.host)], source.host].filter(Boolean).join(" · ") : "暂未收录"}
                  </p>
                </div>
                <Button variant="outline" size="sm" disabled={busy}
                  onClick={() => setMark("block", id, false)} data-tooltip="恢复显示这家店铺的报价">
                  取消拉黑
                </Button>
              </Card>
            </li>
          ))}
        </ul>
      </TabsContent>
    </Tabs>
  );
}
