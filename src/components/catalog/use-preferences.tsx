"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import type { Mark, Preferences, PreferenceView } from "@/lib/catalog/preferences";

const channelName = "radar-preferences";
const differs = (a: string[], b: string[]) => a.length !== b.length || a.some((id, i) => b[i] !== id);

export function usePreferences(view: PreferenceView, initial?: Preferences) {
  const router = useRouter();
  const url = "/api/preferences?view=" + encodeURIComponent(view);
  const [update, setUpdate] = useState<{ base?: Preferences; data: Preferences }>();
  const data = update && update.base === initial ? update.data : initial;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const channel = useRef<BroadcastChannel | null>(null);
  const request = useRef(0);

  const apply = useCallback((next: Preferences) => {
    setUpdate({ base: initial, data: next });
    if (initial && (next.catalog !== initial.catalog ||
        differs(initial.blocked, next.blocked) ||
        (view === "board" && differs(initial.favorites, next.favorites)))) {
      router.refresh();
    }
  }, [initial, router, view]);

  const reload = useCallback(async () => {
    if (document.hidden || writing.current) return;
    const id = ++request.current;
    try {
      const res = await fetch(url, {
        cache: "no-store", signal: AbortSignal.timeout(10000),
        headers: data ? { "X-Radar-Revision": data.revision } : {},
      });
      if (!res.ok) throw new Error();
      const next = res.status === 204 ? null : await res.json();
      if (id !== request.current) return;
      if (next) apply(next);
      setError("");
    } catch {
      if (id === request.current) setError("更新失败，点击重试");
    }
  }, [url, data, apply]);

  const check = useEffectEvent(reload);
  useEffect(() => {
    const sync = () => void check();
    const bus = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(channelName) : null;
    channel.current = bus;
    if (bus) bus.onmessage = sync;
    const timer = window.setInterval(sync, 30000);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("pageshow", sync);
    // Next may restore a previous page from its client navigation cache.
    const first = window.setTimeout(sync, 0);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("pageshow", sync);
      bus?.close();
      channel.current = null;
    };
  }, [view]);

  async function setMark(kind: Mark, target: string, active: boolean) {
    if (writing.current) return;
    writing.current = true;
    ++request.current;
    setBusy(true);
    const write = async () => {
      const send = () => fetch(url, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, target, active }), signal: AbortSignal.timeout(10000),
      });
      let res = await send();
      if (res.status === 428) res = await send();
      if (res.status === 428) throw new Error("cookies");
      if (!res.ok) throw new Error();
      return res.json() as Promise<Preferences>;
    };
    try {
      // Serialize first writes across tabs so they share the same anonymous cookie.
      const next = navigator.locks ? await navigator.locks.request(channelName, write) : await write();
      apply(next);
      setError("");
      if (channel.current) channel.current.postMessage("updated");
      else if (typeof BroadcastChannel !== "undefined") {
        const notification = new BroadcastChannel(channelName);
        notification.postMessage("updated");
        notification.close();
      }
    } catch (reason) {
      setError(reason instanceof Error && reason.message === "cookies"
        ? "请允许本站使用 Cookie 后重试" : "操作未确认，请刷新重试");
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  return { data, busy, error, setMark, reload };
}

export function CatalogSync({ initial }: { initial: Preferences }) {
  usePreferences("board", initial);
  return null;
}
