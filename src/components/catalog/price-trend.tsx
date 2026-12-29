"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ChartNoAxesCombined, Check, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { curve, money, Spark, useReveal, type Band, type TrendSection, type TrendItem, useTrendData, type Point, type Sample } from "./trend-series";

import type { PlatformId } from "@/lib/catalog/types";
import { DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PlatformLogo, PLATFORM_LABEL } from "./platform-logo";
import { ProductLogo } from "./product-logo";

const bands: Record<Band,string> = {all:"全部报价", ordinary:"普通成品", monthly:"月度独享", short:"非长保", long:"长保",reference:"在售参考"};
const dateText = (date:string) => date.slice(5).replace("-","/");
const ink = "var(--apr-ink)";
function DayChart({points, dates, focus, onFocus}:{
  points: Point[]; dates:string[]; focus:number; onFocus:(n:number)=>void;
}) {
  const ref=useRef<HTMLDivElement>(null);
  const id=useId();
  const [hover,setHover]=useState(false);
  const [{width,height},setSize]=useState({width:660,height:132});
  useLayoutEffect(()=>{
    const el=ref.current!;
    const measure=()=>setSize({width:Math.max(200,el.clientWidth),height:el.clientHeight-40});
    measure();
    const observer=new ResizeObserver(measure);
    observer.observe(el);
    return ()=>observer.disconnect();
  },[]);
  const prices=points.flatMap(p=>p?[p.low,p.mean]:[]);
  const a=Math.min(...prices), b=Math.max(...prices);
  const top=10;
  const step0=Math.max(1,(b-a)/3,b*.015);
  const unit=10**Math.floor(Math.log10(step0));
  const step=Math.ceil(([1,1.5,2,2.5,3,4,5,6,8,10].find(n=>n*unit>=step0)??10)*unit);
  const min=Math.max(0,Math.floor(a/step)*step-(a===b?step:0));
  const lines=Math.max(3,Math.ceil((b-min)/step));
  const max=min+lines*step;
  const left=18+String(max/100).length*6.5;
  const span=width-left-14;
  const x=(i:number)=>left+i*span/(dates.length-1);
  const y=(v:number)=>top+(max-v)*height/(max-min);
  // Missing observations are gaps, not zeroes or interpolated prices.
  const lows=curve(points.map(p=>p&&y(p.low)),x,top+height);
  const means=curve(points.map(p=>p&&y(p.mean)),x,top+height);
  const reveal=useReveal<SVGGElement>(points.map(p=>p?.low).join(","));
  const point=points[focus];
  const labels=width>450?7:4;
  const move=(clientX:number)=>{
    const pos=clientX-ref.current!.getBoundingClientRect().left-left;
    onFocus(Math.max(0,Math.min(points.length-1,Math.round(pos/span*(points.length-1)))));
  };
  return (
    <div ref={ref} role="slider" tabIndex={0} aria-label="查看每日价格" aria-valuemin={1} aria-valuemax={points.length}
      aria-valuenow={focus+1} aria-valuetext={dates[focus]+" 最低 "+money(point?.low)+" 均价 "+money(point?.mean)}
      className="relative h-full min-w-0 touch-pan-y cursor-crosshair rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onPointerLeave={()=>setHover(false)} onPointerMove={e=>{setHover(e.pointerType==="mouse");move(e.clientX)}} onPointerDown={e=>move(e.clientX)}
      onKeyDown={e=>{
        if(e.key==="ArrowLeft"||e.key==="ArrowRight"||e.key==="Home"||e.key==="End"){
          e.preventDefault();
          onFocus(e.key==="Home"?0:e.key==="End"?points.length-1:
            Math.max(0,Math.min(points.length-1,focus+(e.key==="ArrowRight"?1:-1))));
        }
      }}>
      <svg width="100%" height={top+height+30} className="block overflow-visible text-[10px] tabular-nums text-muted-foreground sm:text-[11px]" aria-hidden>
        <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor={ink} stopOpacity=".13"/><stop offset="1" stopColor={ink} stopOpacity=".005"/>
        </linearGradient></defs>
        {Array.from({length:lines+1},(_,i)=>{
          const n=min+i*step;
          return <g key={i}><line x1={left} x2={width-14} y1={y(n)} y2={y(n)} stroke="var(--border)" strokeDasharray={i?"3 4":undefined}/>
            <text x={left-9} y={y(n)+4} fill="currentColor" textAnchor="end">¥{n/100}</text></g>;
        })}
        {Array.from({length:labels},(_,j)=>{
          const i=Math.round(j*(dates.length-1)/(labels-1));
          return <text key={j} x={x(i)} y={height+top+21} textAnchor="middle" fill="currentColor">{i===dates.length-1?"今天":dateText(dates[i])}</text>;
        })}
        <g ref={reveal}>
        <path fill={`url(#${id})`} d={lows.area}/>
        <path d={means.line} fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="4 4" strokeLinecap="round" />
        <path d={lows.line} fill="none" stroke={ink} strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round"/>
        <line x1={x(focus)} x2={x(focus)} y1={top} y2={top+height} stroke={ink} strokeDasharray="3 4" opacity=".5"/>
        {points.map((p,i)=>p&&(i===focus||!points[i-1]||!points[i+1]||points.length===7)?
          <g key={i}>
            {i===focus&&<circle cx={x(i)} cy={y(p.mean)} r="3.5" fill="currentColor" stroke="var(--card)" strokeWidth="1.5"/>}
            {i===focus&&<circle cx={x(i)} cy={y(p.low)} r="10" fill={ink} opacity=".12"/>}
            <circle cx={x(i)} cy={y(p.low)} r={i===focus?5:3} fill={ink} stroke="var(--card)" strokeWidth="1.5"/>
          </g>:null)}
        </g>
      </svg>
      {hover&&point&&width>=460&&(
        <Tooltip key={point.day} open>
          <TooltipTrigger render={<span aria-hidden tabIndex={-1} className="pointer-events-none absolute size-px"
            style={{left:x(focus),top:y(point.low)}}/>}/>
          <TooltipContent side={x(focus)>width*.57?"left":"right"} sideOffset={14} className="pointer-events-none min-w-40 tabular-nums">
            <div className="mb-1 text-muted-foreground">{dateText(point.day)} · {new Date(point.at+28800000).toISOString().slice(11,16)}</div>
            <div className="flex justify-between gap-4"><span>{point.band==="reference"?"参考低价":"最低价"}</span><strong className="text-[var(--apr-ink)]">{money(point.low)}</strong></div>
            <div className="flex justify-between gap-4"><span>前 {point.shops} 家均价</span><span>{money(point.mean)}</span></div>
          </TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}

function Picker({label, value, options, onChange, className}: {
  label:string; value:string; options:{id:string; label:string; platform?:PlatformId}[];
  onChange:(id:string)=>void; className?:string;
}) {
  const choice=options.find(item=>item.id===value);
  return (
    <Select value={value} onValueChange={v=>{if(v&&v!==value)onChange(v)}}>
      <SelectTrigger aria-label={label} className={cn("w-full min-w-0 cursor-pointer gap-1 text-xs hover:bg-muted/50 data-[size=default]:h-9 sm:text-[13px]",className)}>
        <SelectValue className="min-w-0">
          {choice?.platform&&<PlatformLogo platform={choice.platform} size={14}/>}
          <span className="truncate">{choice?.label}</span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent align="start" alignItemWithTrigger={false} className="min-w-44">
        {options.map(item=>(
          <SelectItem key={item.id} value={item.id} className="min-h-9 cursor-pointer text-[13px] [&>span:first-child]:items-center">
            {item.platform&&<PlatformLogo platform={item.platform} size={14}/>}
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const defaultBand=(item:TrendItem):Band=>item.priceUnit==="仅展示"?"reference":"all";

function seriesFor(rows:Sample[], dates:string[], slug:string, band:Band) {
  const samples=new Map(rows.filter(r=>r.slug===slug&&r.band===band).map(r=>[r.day,r]));
  const points=dates.map(d=>samples.get(d));
  const known=points.filter((p):p is Sample=>!!p);
  const low=known.reduce<Sample|undefined>((a,p)=>!a||p.low<a.low?p:a,undefined);
  return {points,latest:known.at(-1),low};
}

function RelatedCards({group,slug,dates,rows,onSelect,selected}:{
  group:TrendSection;slug:string;selected:Band;dates:string[];rows:Sample[];onSelect:(item:TrendItem)=>void;
}) {
  const count=group.items.length;
  const list=useRef<HTMLDivElement>(null);
  // On small screens open on the selected row, without scrolling the page or dialog.
  useLayoutEffect(()=>{
    const el=list.current;
    const active=el?.querySelector("button[aria-pressed=true]");
    if(!el||!active||el.scrollHeight<=el.clientHeight)return;
    const delta=active.getBoundingClientRect().bottom-el.getBoundingClientRect().bottom;
    if(delta>0)el.scrollTop+=delta;
  },[]);
  const prefix=PLATFORM_LABEL[group.platform]+" ";
  return (
    <div ref={list} role="group" aria-label={group.label+"二级分类"}
      className={cn("grid min-w-0 grid-cols-2 auto-rows-[3.625rem] gap-2 overflow-y-auto overscroll-contain sm:auto-rows-fr sm:overflow-visible",
        count<=2&&"max-sm:grid-cols-1",count===1?"grid-cols-1":count===3?"sm:grid-cols-3":count>=4&&"sm:grid-cols-4",
        count>4&&"sm:gap-y-1.5")}>
      {group.items.map(item=>{
        const active=item.slug===slug;
        const band=active?selected:defaultBand(item);
        const {points,latest}=seriesFor(rows,dates,item.slug,band);
        const label=item.name.startsWith(prefix)?item.name.slice(prefix.length):item.name;
        const hint=latest?latest.day+" · "+bands[band]+" "+money(latest.low):"暂无记录";
        return (
          <Button key={item.slug} variant="outline" aria-pressed={active} aria-label={item.name}
            data-tooltip={item.name+" · "+hint}
            onClick={()=>{if(!active)onSelect(item)}}
            className={cn("h-full min-h-0 min-w-0 cursor-pointer flex-col items-stretch gap-1 rounded-lg border px-2 py-2 text-left font-normal shadow-none transition-colors sm:px-2.5",
              count>4?"sm:gap-0 sm:py-0.5":"sm:gap-2 sm:px-3",
              active?"border-[var(--apr-ink)]/40 bg-[var(--apr-ink-soft)] text-[var(--apr-ink)] hover:bg-[var(--apr-ink-soft)] hover:text-[var(--apr-ink)]":
                "border-border/80 bg-card hover:border-[var(--apr-ink)]/30 hover:bg-[var(--apr-ink-soft)]/60")}>
            <span className="flex min-w-0 items-center justify-between gap-1 text-[11px] font-medium sm:text-xs">
              <span className="truncate">{label}</span>{active&&<Check className="size-3 shrink-0" aria-hidden/>}
            </span>
            {latest?<span className={cn("flex min-h-5 min-w-0 items-center justify-between gap-1.5",count<=4&&"sm:min-h-7")}>
              <span className={cn("shrink-0 font-mono text-[13px] font-semibold tracking-tight tabular-nums",count<=4&&"sm:text-base")}>
                {money(latest.low)}
              </span>
              <span className={cn("block h-5 min-w-0 max-w-28 flex-1 [&_svg]:!size-full",count<=4&&"sm:h-7",active?"text-[var(--apr-ink)]":"text-muted-foreground/80")}>
                <Spark points={points}/>
              </span>
            </span>:<span className={cn("flex min-h-5 items-center text-[11px] text-muted-foreground",count<=4&&"sm:min-h-7")}>暂无记录</span>}
          </Button>
        );
      })}
    </div>
  );
}

export default function PriceTrend({product,scope}:{product:TrendItem;scope:string}) {
  const [slug,setSlug]=useState(product.slug);
  // A selection within the current group is entirely local, even after the cache expires.
  const [requestSlug,requestGroup]=useState(product.slug);
  const {data,error,retry}=useTrendData(requestSlug,true);
  const [days,setDays]=useState(7);
  const [selected,select]=useState<Band>(defaultBand(product));
  const [day,setDay]=useState("");
  const sections=data?.sections??[];
  // Keep the last complete panel in place while the next shelf loads.
  const group=sections.find(g=>g.items.some(item=>item.slug===requestSlug));
  const loaded=sections.find(g=>g.id===data?.groupId);
  const ready=!!loaded&&!!data;
  const switching=ready&&group?.id!==loaded.id;
  const current=loaded?.items.find(item=>item.slug===slug)??product;
  const reference=defaultBand(current)==="reference";
  const keys:Band[]=reference?["reference"]:slug==="chatgpt-plus"?["all","ordinary","monthly","long"]:["all","short","long"];
  const platforms=[...new Set(sections.map(s=>s.platform))];
  const dates=ready?data.dates.slice(-days):[];
  const {points,latest,low}=seriesFor(ready?data.rows:[],dates,slug,selected);
  const focus=dates.indexOf(dates.includes(day)?day:latest?.day??dates.at(-1)!);
  const value=points[focus];
  const plot=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!plot.current||window.matchMedia("(prefers-reduced-motion: reduce)").matches)return;
    const animation=plot.current.animate([{opacity:.45},{opacity:1}],
      {duration:240,easing:"cubic-bezier(.2,.8,.3,1)"});
    return ()=>animation.cancel();
  },[slug,selected,days,ready]);

  function pick(item:TrendItem) {
    setSlug(item.slug);
    select(defaultBand(item));
    setDay("");
  }
  // Keep the selected sibling and its graph until a different group is ready.
  if(loaded?.items.length&&!switching&&!loaded.items.some(item=>item.slug===slug)){
    pick(loaded.items[0]);
  }
  function switchGroup(section?:TrendSection) {
    const first=section?.items[0];
    if(!first)return;
    requestGroup(first.slug);
  }
  return (
    <>
      <div className="flex min-w-0 items-center gap-2.5 pr-7">
        <ProductLogo slug={current.slug} name={current.name} size={26}/>
        <div className="min-w-0">
          <DialogTitle data-tooltip={current.name} className="truncate text-[15px] leading-5 font-semibold tracking-tight sm:text-base">{current.name}</DialogTitle>
          <DialogDescription className="mt-0.5 flex min-w-0 items-center gap-2 text-[11px] sm:text-xs">
            <span className="truncate">价格走势{current.priceUnit&&<span className="max-sm:hidden"> · {reference?"不同规格":current.priceUnit}</span>} · {scope}</span>
            {dates[focus]&&<span className="shrink-0 tabular-nums">{dateText(dates[focus])}</span>}
          </DialogDescription>
        </div>
      </div>
      {group?<div className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] items-center gap-2 border-t pt-3 sm:grid-cols-[8.25rem_minmax(0,12rem)_8rem_1fr]">
        <Picker label="平台" value={group.platform}
          options={platforms.map(platform=>({id:platform,label:PLATFORM_LABEL[platform],platform}))}
          onChange={id=>switchGroup(sections.find(s=>s.platform===id))}/>
        <Picker label="一级分类" value={group.id}
          options={sections.filter(s=>s.platform===group.platform).map(({id,label})=>({id,label}))}
          onChange={id=>switchGroup(sections.find(s=>s.id===id))}/>
        <div inert={switching} className="min-w-0">
        {reference?<span className="flex h-9 items-center gap-1.5 px-1 text-xs text-muted-foreground">
          <span className="h-3 w-1 rounded-full bg-[var(--apr-ink)]"/>在售参考
        </span>:<Picker label="报价类型" value={selected} options={keys.map(id=>({id,label:bands[id]}))}
          onChange={id=>{select(id as Band);setDay("")}}/>}
        </div>
        <div role="group" aria-label="趋势范围" className="relative grid shrink-0 grid-cols-2 justify-self-end rounded-lg bg-muted p-1">
          <span aria-hidden className={cn("absolute inset-y-1 left-1 w-[calc(50%-4px)] rounded-md bg-background shadow-sm ring-1 ring-border/60 motion-safe:transition-transform motion-safe:duration-200",days===30&&"translate-x-full")}/>
          {[7,30].map(d=><Button key={d} size="sm" variant="ghost" aria-pressed={days===d}
            className="relative h-7 cursor-pointer rounded-md px-3 text-xs text-muted-foreground hover:bg-transparent aria-pressed:text-foreground sm:px-4"
            onClick={()=>{setDays(d);setDay("")}}>{d} 天</Button>)}
        </div>
      </div>:<div aria-hidden className="rounded-lg bg-muted/40"/>}
      <div inert={switching&&!error} className={cn("grid min-w-0 grid-rows-[3rem_9.5rem_7.75rem_2rem] gap-3 sm:grid-rows-[3rem_10.75rem_5.625rem_1rem] motion-safe:transition-opacity",
        switching&&!error&&"pointer-events-none opacity-50 delay-100")} aria-busy={(!ready||switching)&&!error}>
      {!ready||(error&&switching)?<div className="row-span-4 grid place-items-center rounded-lg bg-muted/35 text-sm text-muted-foreground">
        {error?<Button className="cursor-pointer" variant="outline" size="sm" onClick={retry}><RefreshCw/>重新加载</Button>:
          <div role="status" aria-label="加载价格走势" className="h-full w-full rounded-lg bg-muted motion-safe:animate-pulse"/>}
      </div>:<>
      <div className="grid grid-cols-3 gap-1 tabular-nums sm:gap-4">
        {[{name:reference?"参考低价":"最低价",price:value?.low},{name:"前五均价",price:value?.mean},{name:"近 "+days+" 天最低",price:low?.low}].map(({name,price},i)=>(
          <div key={i} className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground sm:text-xs">
              {i<2&&<span className={cn("w-3 border-t-2 sm:w-5",i?"border-dashed border-muted-foreground":"border-[var(--apr-ink)]")}/>}
              {name}
            </div>
            <div className={cn("mt-1 flex items-baseline gap-x-2 whitespace-nowrap font-mono text-[clamp(.75rem,3.6vw,1.2rem)] font-semibold tracking-tight",i===0&&"text-[var(--apr-price)]")}>
              {money(price)}
              {i===2&&low&&<span className="hidden text-xs font-normal text-muted-foreground sm:inline">{dateText(low.day)}</span>}
            </div>
          </div>
        ))}
      </div>
      <div ref={plot} className="min-h-0 min-w-0">
        {latest?<DayChart points={points} dates={dates} focus={focus} onFocus={i=>setDay(dates[i])}/>:
          <div className="flex h-[152px] flex-col items-center justify-center gap-2 rounded-lg bg-muted/30 text-xs text-muted-foreground sm:h-[172px]">
            <ChartNoAxesCombined className="size-6 opacity-50" aria-hidden/>近 {days} 天暂无记录
          </div>}
      </div>
      <RelatedCards key={loaded.id} selected={selected} group={loaded} slug={slug} dates={dates} rows={data.rows} onSelect={pick}/>
      <p className="text-[10px] leading-4 text-muted-foreground sm:text-[11px]">
        {reference?"规格不同，仅作在售报价参考，不参与最低价排名。":"北京时间 · 每日采样最低价，均价取同时刻最低的 5 家店铺，不足 5 家按实际计算。"}
      </p>
      </>}
      </div>
    </>
  );
}
