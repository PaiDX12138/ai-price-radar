"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Activity } from "lucide-react";

const Audience = createContext<number | null>(null);

async function usageTotal(readOnly: boolean) {
  const response = await fetch("/api/visitors", {
    method: "POST", headers: { "X-Radar-Visit": readOnly ? "read" : "1" },
    cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(8000),
  });
  if (response.status !== 200) return null;
  const { total } = await response.json();
  return Number.isSafeInteger(total) && total >= 0 ? total : null;
}

export function VisitorProvider({ children }: { children: ReactNode }) {
  const [total, setTotal] = useState<number | null>(null);
  useEffect(() => {
    let closed = false;
    let pending = false;
    let lastVisit = -1;
    const day = () => Math.floor((Date.now() + 8 * 3600000) / 86400000);
    function sync(readOnly: boolean) {
      if (closed || pending || document.visibilityState !== "visible") return;
      pending = true;
      const requestDay = day();
      usageTotal(readOnly).then(value => {
        if (closed || value === null) return;
        if (!readOnly) lastVisit = requestDay;
        setTotal(value);
      }).catch(() => {}).finally(() => { pending = false; });
    }
    const visit = () => sync(false);
    const resume = () => { if (day() !== lastVisit) visit(); };
    visit();
    document.addEventListener("visibilitychange", visit);
    document.addEventListener("pointerdown", resume, { passive: true });
    document.addEventListener("keydown", resume);
    const timer = window.setInterval(() => {
      if (window.location.pathname === "/") sync(lastVisit !== -1);
    }, 30000);
    return () => {
      closed = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", visit);
      document.removeEventListener("pointerdown", resume);
      document.removeEventListener("keydown", resume);
    };
  }, []);
  return <Audience.Provider value={total}>{children}</Audience.Provider>;
}

const format = new Intl.NumberFormat("zh-CN");

function AnimatedTotal({ total }: { total: number }) {
  const current = useRef(0);
  const number = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = number.current;
    if (!el) return;
    const start = current.current;
    const duration = start ? 580 : 1050;
    const began = performance.now();
    const instant = window.matchMedia("(prefers-reduced-motion: reduce)").matches || total <= start;
    const roll = !instant && el.animate?.(
      [{ transform: "translateY(-100%)", opacity: 0 }, { transform: "translateY(0)", opacity: 1 }],
      { duration: 420, easing: "cubic-bezier(.2,.75,.3,1)" },
    );
    let frame = 0;
    function tick(now: number) {
      const t = instant ? 1 : Math.min(1, Math.max(0, now - began) / duration);
      const value = Math.round(start + (total - start) * (1 - (1 - t) ** 3));
      if (el && (value !== current.current || t === 1)) {
        el.textContent = format.format(value);
        current.current = value;
      }
      if (t < 1) frame = requestAnimationFrame(tick);
    }
    tick(began);
    return () => {
      cancelAnimationFrame(frame);
      if (roll) roll.cancel();
    };
  }, [total]);
  return <strong className="inline-grid overflow-hidden font-mono text-sm font-bold tabular-nums text-foreground">
    <span className="invisible col-start-1 row-start-1" aria-hidden>{format.format(total)}</span>
    <span ref={number} className="col-start-1 row-start-1 text-right" aria-hidden>0</span>
    <span className="sr-only">{format.format(total)}</span>
  </strong>;
}

export function VisitorCount() {
  const total = useContext(Audience);
  return (
    <p className="flex min-h-5 items-center text-xs whitespace-nowrap text-foreground/65 sm:text-[13px]">
      {total !== null && (
        <span className="inline-flex items-center gap-1.5">
          <Activity className="size-4" aria-hidden />
          累计被使用 <AnimatedTotal total={total} /> 次
        </span>
      )}
    </p>
  );
}
