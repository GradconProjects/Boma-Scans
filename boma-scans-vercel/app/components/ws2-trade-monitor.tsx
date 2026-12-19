"use client";
import { useCallback, useEffect, useState } from "react";
import { fmt } from "@/app/lib/ws2/engine";
import type { EnteredTrade } from "@/app/lib/ws2/trade-monitor";

export function EnterTradeButton({ planId, kind, entry }: { planId?: string | null; kind: "pullback" | "market"; entry: number }) {
  const [fill, setFill] = useState(String(entry)), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const [started, setStarted] = useState(false);
  useEffect(() => { setFill(String(entry)); setMessage(""); setStarted(false); }, [planId, kind, entry]);
  async function enter() {
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/ws2/trades", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "enter", id: planId, kind, fill: Number(fill) }) });
      const data = await response.json() as { trade?: EnteredTrade; schedule?: { ok: boolean } | null; error?: string };
      if (!response.ok || !data.trade) throw new Error(data.error || "Could not save this trade.");
      setStarted(true); setMessage((data.trade.status === "ACTIVE" ? "Monitoring " + data.trade.kind + " from " + fmt(data.trade.entry) : "This saved trade is " + data.trade.status.toLowerCase() + "; it has not been restarted") + ". See My monitored trades above." + (data.schedule?.ok ? "" : " Scheduled checks could not be confirmed; check scheduler status."));
      window.dispatchEvent(new Event("ws2-trades-updated"));
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not save this trade."); }
    finally { setBusy(false); }
  }
  return <div className="mt-4 space-y-2 rounded-xl border border-emerald-300/30 bg-emerald-300/5 p-3">
    <label className="block text-xs text-slate-200">My actual entry price
      <input aria-label={kind + " actual entry price"} type="number" min="0" step="any" value={fill} disabled={started}
        onChange={e => setFill(e.target.value)} className="mt-1 block w-full rounded-lg border border-white/20 bg-slate-950 p-2 font-mono text-white"/>
    </label>
    <button type="button" disabled={!planId || busy || started || !fill || Number(fill) <= 0} onClick={() => void enter()}
      className="w-full rounded-xl bg-emerald-400 px-3 py-3 text-sm font-bold text-slate-950 disabled:opacity-50">
      {busy ? "Saving…" : started ? "✅ Trade is recorded" : "✅ I entered this trade · monitor it"}
    </button>
    <p className="text-xs leading-5 text-slate-400">{planId ? "Starts now using this plan's fixed stop and targets. Halfway and level-touch alerts go to connected Telegram. No orders are placed." : "Run a fresh analysis to enable saved-plan monitoring. A connected database is required."}</p>
    {message && <p role="status" className="text-xs leading-5 text-cyan-100">{message}</p>}
  </div>;
}
export function MonitoredTrades() {
  const [trades, setTrades] = useState<EnteredTrade[]>([]), [error, setError] = useState(""), [busy, setBusy] = useState("");
  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/ws2/trades", { cache: "no-store" }), data = await response.json();
      if (!response.ok) throw new Error(data.error || "Monitor list unavailable.");
      setTrades(data.trades); setError("");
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
      const response = await fetch("/api/ws2/trades", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "close", id }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error || "Could not stop monitoring.");
      await load();
    } catch (error) { setError(error instanceof Error ? error.message : "Could not stop monitoring."); }
    finally { setBusy(""); }
  }
  return <section className="mt-5 space-y-3 rounded-2xl border border-cyan-300/20 bg-slate-950/50 p-4">
    <h2 className="font-bold text-cyan-100">🔔 My monitored trades</h2>
    <p className="text-xs leading-5 text-slate-400">Mark a pullback or market plan as entered above. Telegram checks normally run every 5 minutes, with recent closed one-minute candles checked for missed touches. This is a journal and alert service; fills and exits must be confirmed on your exchange.</p>
    {error && <p role="alert" className="text-sm text-rose-200">{error}</p>}
    {!trades.length && <p className="text-sm text-slate-400">No entered trades are being monitored.</p>}
    {trades.map(t => <article key={t.id} className="space-y-2 rounded-xl border border-white/10 p-3 text-sm">
      <p className="font-bold text-white">{t.symbol} · {t.side} · {t.kind.toUpperCase()} <span className="text-cyan-200">{t.status === "REVIEW" ? "Check position · monitor paused" : "Monitoring"}</span></p>
      <p className="font-mono text-slate-200">Entry {fmt(t.entry)} · Stop {fmt(t.stop)}{t.lastPrice ? " · Last " + fmt(t.lastPrice) : ""}</p>
      <p className="text-xs text-emerald-200">{t.targets.map((v, i) => "TP" + (i + 1) + " " + fmt(v.price)).join(" · ")}</p>
      <p className="text-xs text-slate-400">{t.checkedAt === t.enteredAt ? "Waiting for first scheduled check" : "Checked " + new Date(t.checkedAt).toLocaleString("en-AU")} · {t.seen.length} price milestones observed</p>
      {(t.error || t.deliveryError || t.notice) && <p className="text-xs text-amber-200">{t.error || t.deliveryError || t.notice}</p>}
      <button type="button" disabled={busy === t.id} onClick={() => void close(t.id)} className="rounded-lg border border-white/20 px-3 py-2 text-xs text-white">{busy === t.id ? "Saving…" : "✅ I closed this trade · stop monitoring"}</button>
    </article>)}
  </section>;
}

