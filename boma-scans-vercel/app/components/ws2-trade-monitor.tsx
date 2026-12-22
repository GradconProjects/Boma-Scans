"use client";
import { useCallback, useEffect, useState } from "react";
import { fmt } from "@/app/lib/ws2/engine";
import type { EnteredTrade } from "@/app/lib/ws2/trade-monitor";

export function EnterTradeButton({ planId, kind, entry }: { planId?: string | null; kind: "pullback" | "market"; entry: number }) {
  const [fill, setFill] = useState(String(entry)), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const [paperMessage, setPaperMessage] = useState("");
  const [started, setStarted] = useState(false);
  useEffect(() => { setFill(String(entry)); setMessage(""); setPaperMessage(""); setStarted(false); }, [planId, kind, entry]);
  async function enter() {
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/ws2/trades", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "enter", id: planId, kind, fill: Number(fill) }) });
      const data = await response.json() as { trade?: EnteredTrade; schedule?: { ok: boolean } | null; error?: string };
      if (!response.ok || !data.trade) throw new Error(data.error || "Could not save this trade.");
      setStarted(true); setMessage((data.trade.status === "ACTIVE" ? "Monitoring " + data.trade.kind + " from " + fmt(data.trade.entry) : "This saved trade is " + data.trade.status.toLowerCase() + "; it has not been restarted") + ". See Monitored pairs in Signals & trades." + (data.schedule?.ok ? "" : " Scheduled checks could not be confirmed; check scheduler status."));
      window.dispatchEvent(new Event("ws2-trades-updated"));
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not save this trade."); }
    finally { setBusy(false); }
  }
  async function paper() {
    setBusy(true); setPaperMessage("");
    try { const response=await fetch("/api/trade-centre",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"paper-start",id:planId,kind})});
      const data=await response.json();if(!response.ok)throw new Error(data.error||"Could not queue paper trade.");
      setPaperMessage("Paper trade saved. It will wait for an eligible simulated fill; view Paper trades in Signals & trades."+(data.schedule?.ok?"":" Scheduled checks could not be confirmed."));
    } catch(error){setPaperMessage(error instanceof Error?error.message:"Paper trade failed.");} finally{setBusy(false);}
  }
  return <div className="mt-4 space-y-2 rounded-xl border border-emerald-300/30 bg-emerald-300/5 p-3">
    <label className="block text-xs text-slate-200">My actual entry price
      <input aria-label={kind + " actual entry price"} type="number" min="0" step="any" value={fill} disabled={started}
        onChange={e => setFill(e.target.value)} className="mt-1 block w-full rounded-lg border border-white/20 bg-slate-950 p-2 font-mono text-white"/>
    </label>
    <button type="button" disabled={!planId || busy || started || !fill || Number(fill) <= 0} onClick={() => void enter()}
      className="w-full rounded-xl bg-emerald-400 px-3 py-3 text-sm font-bold text-slate-950 disabled:opacity-50">
      {busy ? "Saving…" : started ? "✅ Trade is recorded" : "✅ I entered — add to monitor"}
    </button>
    <button type="button" disabled={!planId || busy} onClick={() => void paper()} className="w-full rounded-xl border border-violet-300/50 bg-violet-300/10 px-3 py-3 text-sm font-bold text-violet-100">🧪 Paper trade this plan</button>
    {paperMessage && <p role="status" className="text-xs text-violet-100">{paperMessage} <a href="/trade-centre?tab=paper" className="underline">View paper trades</a></p>}
    <p className="text-xs leading-5 text-slate-400">{planId ? "Starts now using this plan's fixed stop and targets. Halfway and level-touch alerts go to connected Telegram. No orders are placed." : "Run a fresh analysis to enable saved-plan monitoring. A connected database is required."}</p>
    {message && <p role="status" className="text-xs leading-5 text-cyan-100">{message} <a href="/trade-centre?tab=monitored" className="font-bold underline">View monitored pairs →</a></p>}
  </div>;
}
export function MonitoredTrades() {
  const [loaded, setLoaded] = useState(false), [needsLogin, setNeedsLogin] = useState(false);
  const [trades, setTrades] = useState<EnteredTrade[]>([]), [error, setError] = useState(""), [busy, setBusy] = useState("");
  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/ws2/trades", { cache: "no-store" }), data = await response.json();
      setNeedsLogin(response.status === 401);
      if (!response.ok) throw new Error(data.error || "Monitor list unavailable.");
      setTrades(data.entered.filter((t: EnteredTrade) => t.status !== "CLOSED")); setLoaded(true); setError("");
    } catch (error) { setError(error instanceof Error ? error.message : "Monitor list unavailable."); }
  }, []);
  useEffect(() => {
    void load(); const timer = window.setInterval(() => void load(), 60_000);
    const refresh = () => void load(); window.addEventListener("ws2-trades-updated", refresh);
    return () => { window.clearInterval(timer); window.removeEventListener("ws2-trades-updated", refresh); };
  }, [load]);
  async function close(id: string) {
    setBusy(id);
    try {
      const response = await fetch("/api/ws2/trades", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: trades.find(t => t.id === id)?.status === "PAUSED" ? "resume" : "pause", id }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error || "Could not remove from monitor.");
      await load();
    } catch (error) { setError(error instanceof Error ? error.message : "Could not remove from monitor."); }
    finally { setBusy(""); }
  }
  return <section className="mt-5 space-y-3 rounded-2xl border border-cyan-300/20 bg-slate-950/50 p-4">
    <h2 className="font-bold text-cyan-100">🔔 My monitored trades</h2>
    <a href="/trade-centre?tab=monitored" className="inline-block rounded-xl bg-emerald-400 px-4 py-3 text-sm font-bold text-slate-950">Add / remove monitored pairs</a>
    <p className="text-xs leading-5 text-slate-400">Mark a pullback or market plan as entered above. Telegram checks normally run every 5 minutes, with recent closed one-minute candles checked for missed touches. This is a journal and alert service; fills and exits must be confirmed on your exchange.</p>
    {error && <p role="alert" className="text-sm text-rose-200">{error} {needsLogin && <a href="/login" className="underline">Sign in to view saved monitors</a>}</p>}
    {!loaded && !error && <p role="status" className="text-sm text-slate-400">Loading saved monitors…</p>}
    {loaded && !error && !trades.length && <p className="text-sm text-slate-400">No entered trades are being monitored.</p>}
    {!needsLogin && trades.map(t => <article key={t.id} className="space-y-2 rounded-xl border border-white/10 p-3 text-sm">
      <p className="font-bold text-white">{t.symbol} · {t.side} · {t.kind.toUpperCase()} <span className="text-cyan-200">{t.status === "REVIEW" ? "Check position · monitor paused" : t.status === "PAUSED" ? "Paused · alerts off" : "Monitoring · alerts active"}</span></p>
      <p className="font-mono text-slate-200">Entry {fmt(t.entry)} · Stop {fmt(t.stop)}{t.lastPrice ? " · Last " + fmt(t.lastPrice) : ""}</p>
      <p className="text-xs text-emerald-200">{t.targets.map((v, i) => "TP" + (i + 1) + " " + fmt(v.price)).join(" · ")}</p>
      <p className="text-xs text-slate-400">{t.checkedAt === t.enteredAt ? "Waiting for first scheduled check" : "Checked " + new Date(t.checkedAt).toLocaleString("en-AU")} · {t.seen.length} price milestones observed</p>
      {(t.error || t.deliveryError || t.notice) && <p className="text-xs text-amber-200">{[t.error, t.deliveryError, t.notice].filter(Boolean).join(" · ")}</p>}
      <button type="button" disabled={busy === t.id} onClick={() => void close(t.id)} className="rounded-lg border border-white/20 px-3 py-2 text-xs text-white">{busy === t.id ? "Saving…" : t.status === "PAUSED" ? "Add back to monitor" : "Remove from monitor"}</button>
    </article>)}
  </section>;
}

