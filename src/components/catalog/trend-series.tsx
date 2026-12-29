import { useEffect, useId, useRef, useState } from "react";
import { formatCny } from "@/lib/catalog/format";

import type { BoardSection } from "@/lib/catalog/board-sections";

export type TrendItem = { slug:string; name:string; priceUnit?:string };
export type TrendSection = Omit<BoardSection,"items"> & { items:TrendItem[] };
export type Band = "all" | "ordinary" | "monthly" | "short" | "long" | "reference";
export type Sample = {slug:string; day:string; band:Band; low:number; mean:number; shops:number; at:number};
export type Data = {dates:string[]; rows:Sample[]};
export type Point = Sample | undefined;
export const money = (fen?: number) => fen == null ? "—" : formatCny(fen/100);
type Payload = Data & {sections?:TrendSection[]; groupId?:string};
const cache = new Map<string,{data:Payload; until:number}>();

export function useTrendData(slug:string, enabled:boolean, mini=false, seeded=false) {
  const [data,setData]=useState<Payload>();
  const [error,setError]=useState(false);
  const [attempt,retry]=useState(0);
  useEffect(()=>{
    if(!enabled)return;
    const key=(mini?"mini:":"group:")+slug;
    const controller=new AbortController();
    let busy=false;
    async function read(){
      if (busy || document.hidden) return;
      const hit=cache.get(key);
      if(hit&&hit.until>Date.now()){setData(hit.data);setError(false);return}
      busy=true;
      setError(false);
      try{
        const res=await fetch("/api/catalog/trend?slug="+encodeURIComponent(slug)+(mini?"&mini=1":""),{
          signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10000)])
        });
        if(!res.ok)throw Error();
        const next:Payload=await res.json();
        if(controller.signal.aborted)return;
        if(cache.size>=18)cache.delete(cache.keys().next().value!);
        cache.set(key,{data:next,until:Date.now()+30000});
        setData(next);
      }catch{if(!controller.signal.aborted)setError(true)}
      finally{busy=false}
    }
    if(!seeded||attempt)queueMicrotask(()=>{if(!controller.signal.aborted)void read()});
    const timer=setInterval(read,300000);
    document.addEventListener("visibilitychange",read);
    return ()=>{controller.abort();clearInterval(timer);document.removeEventListener("visibilitychange",read)};
  },[slug,attempt,enabled,mini,seeded]);
  return {data,error,retry:()=>retry(n=>n+1)};
}

// Monotone cubic Hermite interpolation. No invented extremum between samples,
// and no path across missing days. Each run has its own area baseline.
export function curve(ys:(number|undefined)[],x:(i:number)=>number,base:number) {
  let line="",area="";
  let i=0;
  while(i<ys.length){
    if(ys[i]==null){i++;continue}
    const first=i;
    let part=`M${x(i)} ${ys[i]}`;
    const slope=(j:number)=>{
      const here=ys[j]!, left=ys[j-1],right=ys[j+1];
      if(left==null)return (right??here)-here;
      if(right==null)return here-left;
      const a=here-left,b=right-here;
      return a*b<=0?0:2*a*b/(a+b);
    };
    while(ys[i+1]!=null){
      const third=(x(i+1)-x(i))/3;
      part+=`C${x(i)+third} ${ys[i]!+slope(i)/3} ${x(i+1)-third} ${ys[i+1]!-slope(i+1)/3} ${x(i+1)} ${ys[i+1]}`;
      i++;
    }
    line+=part;
    if(first<i)area+=part+`V${base}H${x(first)}Z`;
    i++;
  }
  return {line,area};
}

export function useReveal<T extends SVGElement>(key:string) {
  const ref=useRef<T>(null);
  useEffect(()=>{
    if(!ref.current||window.matchMedia("(prefers-reduced-motion: reduce)").matches)return;
    const animation=ref.current.animate(
      [{clipPath:"inset(0 100% 0 0)",opacity:0.5},{clipPath:"inset(0 0% 0 0)",opacity:1}],
      {duration:520,easing:"cubic-bezier(.22,.75,.25,1)"});
    return ()=>animation.cancel();
  },[key]);
  return ref;
}

export function Spark({points}:{points:Point[]}) {
  const id=useId();
  const values=points.flatMap(p=>p?[p.low]:[]);
  const ref=useReveal<SVGSVGElement>(String(points.length)+":"+values.join(","));
  if(!values.length)return null;
  const min=Math.min(...values),max=Math.max(...values);
  const x=(i:number)=>4+92*i/(points.length-1);
  const ys=points.map(p=>!p?undefined:max===min?12:20-16*(p.low-min)/(max-min));
  const path=curve(ys,x,24);
  return <svg ref={ref} viewBox="0 0 100 24" preserveAspectRatio="none" className="block h-full w-full" aria-hidden>
    <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
      <stop stopColor="currentColor" stopOpacity=".18"/><stop offset="1" stopColor="currentColor" stopOpacity="0"/>
    </linearGradient></defs>
    <path fill={`url(#${id})`} d={path.area}/>
    <path d={path.line} stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" vectorEffect="non-scaling-stroke" fill="none"/>
    {ys.map((v,i)=>v!=null&&ys[i+1]==null&&<circle key={i} cx={x(i)} cy={v} r="2.6" fill="currentColor"/>)}
  </svg>;
}
