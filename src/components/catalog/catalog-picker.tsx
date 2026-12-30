"use client";

import type { PlatformId } from "@/lib/catalog/types";
import { PlatformLogo } from "./platform-logo";
import { cn } from "@/lib/utils";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export function Picker({label, value, options, onChange, className, brand = false}: {
  brand?: boolean;
  label:string; value:string; options:{id:string; label:string; platform?:PlatformId}[];
  onChange:(id:string)=>void; className?:string;
}) {
  const choice=options.find(item=>item.id===value);
  return (
    // The full-size logo is a child of the trigger but extends outside its
    // text box. A modal backdrop intercepts mouseup there and cancels opening.
    <Select modal={!brand} value={value} onValueChange={v=>{if(v&&v!==value)onChange(v)}}>
      <SelectTrigger aria-label={label} data-tooltip={choice?.label} className={cn("w-full min-w-0 cursor-pointer gap-1 text-xs hover:bg-muted/50 data-[size=default]:h-9 sm:text-[13px]",className)}>
        {brand && choice?.platform && (
          <PlatformLogo platform={choice.platform} size={32}
            className="absolute top-1/2 left-2 -translate-y-1/2 transition-transform motion-safe:group-hover/brand:scale-105" />
        )}
        <SelectValue className="flex min-w-0 items-center gap-1.5">
          {!brand && choice?.platform && <PlatformLogo platform={choice.platform} size={14} className="shrink-0" />}
          <span className="truncate">{choice?.label}</span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent align="start" alignItemWithTrigger={false} className="min-w-44 max-w-[calc(100vw-2rem)]">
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
