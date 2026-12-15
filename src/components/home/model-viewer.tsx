"use client";

import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Radar } from "lucide-react";
import type { createInstrument } from "./instrument";

const Fallback = lazy(() => import("./receiver").then(m => ({ default: m.Receiver })));

export function ModelViewer({ mode }: { mode: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const model = useRef<ReturnType<typeof createInstrument> | null>(null);
  const band = useRef(mode);
  const [state, setState] = useState<"loading" | "ready" | "fallback">("loading");

  useEffect(() => {
    band.current = mode;
    model.current?.select(mode);
  }, [mode]);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    let closed = false;
    const fallback = () => {
      model.current?.dispose();
      model.current = null;
      setState("fallback");
    };
    el.addEventListener("webglcontextlost", fallback);
    // Import the renderer only on this route, after the first paint.
    import("./instrument").then(({ createInstrument }) => {
      if (closed) return;
      model.current = createInstrument(el, band.current);
      setState("ready");
    }).catch(() => {
      if (!closed) fallback();
    });
    return () => {
      closed = true;
      el.removeEventListener("webglcontextlost", fallback);
      model.current?.dispose();
      model.current = null;
    };
  }, []);

  return (
    <span aria-hidden className="relative block aspect-[1.28] w-full">
      {state === "loading" && <span className="absolute inset-0 grid place-items-center">
        <Radar className="size-14 text-[var(--apr-ink)]/40 motion-safe:animate-pulse" />
      </span>}
      {state === "fallback" && <Suspense fallback={null}><Fallback mode={mode} /></Suspense>}
      <canvas ref={canvas} className="absolute inset-0 size-full motion-safe:transition-opacity motion-safe:duration-300"
        style={{ opacity: state === "ready" ? 1 : 0 }} />
    </span>
  );
}
