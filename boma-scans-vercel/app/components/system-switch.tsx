"use client";
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";

export type SystemView = "scanner" | "whales2";
export const VIEW_EVENT = "boma:view";

/** Current system from the URL: /whales-2 means Whale System 2; everything else is the scanner. */
export function readView(): SystemView {
  if (typeof window === "undefined") return "scanner";
  return window.location.pathname.startsWith("/whales-2") ? "whales2" : "scanner";
}

/** Segmented switch between the ChatGPT-site Scanner and Whale System 2. */
export function SystemSwitch() {
  const pathname = usePathname();
  const router = useRouter();
  const [view, setView] = useState<SystemView>("scanner");
  useEffect(() => {
    const sync = () => setView(readView());
    sync();
    window.addEventListener("popstate", sync);
    window.addEventListener(VIEW_EVENT, sync);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener(VIEW_EVENT, sync);
    };
  }, [pathname]);
  const go = (next: SystemView) => {
    if (next === view) return;
    router.push(next === "whales2" ? "/whales-2" : "/");
  };
  return (
    <div role="tablist" aria-label="System" className="flex rounded-xl border border-white/10 bg-slate-950/60 p-0.5 text-xs font-semibold">
      <button type="button" role="tab" aria-selected={view === "scanner"} onClick={() => go("scanner")} className={"rounded-lg px-3 py-1.5 transition " + (view === "scanner" ? "bg-cyan-300/20 text-cyan-100" : "text-slate-400 hover:text-white")}>📡 Scanner</button>
      <button type="button" role="tab" aria-selected={view === "whales2"} onClick={() => go("whales2")} className={"rounded-lg px-3 py-1.5 transition " + (view === "whales2" ? "bg-fuchsia-300/20 text-fuchsia-100" : "text-slate-400 hover:text-white")}>🐋² Whale System 2</button>
    </div>
  );
}
