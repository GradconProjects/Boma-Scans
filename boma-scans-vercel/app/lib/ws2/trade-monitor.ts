import type { Levels, Side } from "./engine";

export type TradePlan = { id: string; symbol: string; side: Side; at: number; plans: { pullback: Levels | null; market: Levels | null } };
export type EnteredTrade = {
  id: string; symbol: string; side: Side; kind: "pullback" | "market"; entry: number; stop: number;
  targets: Array<{ price: number; exitPct?: number }>; enteredAt: number; checkedAt: number; attemptedAt?: number;
  status: "ACTIVE" | "REVIEW" | "PAUSED" | "CLOSED"; resumeStatus?: "ACTIVE" | "REVIEW"; monitorFrom?: number; seen: string[]; lastPrice?: number; error?: string; deliveryError?: string; notice?: string;
};
export type PriceWindow = { at: number; price: number; candles: Array<{ time: number; high: number; low: number; open?: number; close?: number }>; gap?: boolean };
export type TradeAlert = { key: string; title: string; price: number; detail: string };

export function enterPlan(plan: TradePlan, kind: "pullback" | "market", fill: number | undefined, now: number): EnteredTrade {
  const lv = plan.plans[kind];
  if (!lv || !lv.targets.length) throw new Error("This signal has no usable entry plan and targets.");
  if (now < plan.at || now - plan.at > 86_400_000) throw new Error("This signal is over 24 hours old. Analyse the pair again.");
  const entry = fill ?? lv.entry, direction = plan.side === "LONG" ? 1 : -1;
  if (![entry, lv.stop, ...lv.targets.map(t => t.price)].every(n => Number.isFinite(n) && n > 0)
    || direction * (entry - lv.stop) <= 0 || lv.targets.some(t => direction * (t.price - entry) <= 0)
    || lv.targets.some((t, i, all) => i > 0 && direction * (t.price - all[i - 1].price) <= 0)) {
    throw new Error("Fill must be between this plan's stop and TP1. Use a fresh analysis if the old targets are behind your fill.");
  }
  return { id: plan.id + (kind === "pullback" ? "p" : "m"), symbol: plan.symbol, side: plan.side, kind, entry, stop: lv.stop,
    targets: lv.targets.map(t => ({ price: t.price, exitPct: t.exitPct })), enteredAt: now, checkedAt: now, status: "ACTIVE", seen: [] };
}

/** Only ranges from minutes beginning after entry/last check are eligible; current price is always checked.
 * Stop takes precedence if one observation covers both sides: intrabar ordering is unknowable.
 */
export function evaluateEnteredTrade(trade: EnteredTrade, window: PriceWindow, now: number): { trade: EnteredTrade; alerts: TradeAlert[] } {
  if (trade.status !== "ACTIVE") return { trade, alerts: [] };
  if (!Number.isFinite(window.price) || window.price <= 0 || window.at < trade.checkedAt || Math.abs(now - window.at) > 60_000) {
    return { trade: { ...trade, error: "Fresh price unavailable. Monitoring will retry." }, alerts: [] };
  }
  const candles = window.candles.filter(c => c.time >= (trade.monitorFrom ?? trade.enteredAt) && c.time >= Math.floor(trade.checkedAt / 60_000) * 60_000
    && c.time + 60_000 <= window.at && Number.isFinite(c.high) && Number.isFinite(c.low) && c.low > 0 && c.high >= c.low);
  const high = Math.max(window.price, ...candles.map(c => c.high)), low = Math.min(window.price, ...candles.map(c => c.low));
  const dir = trade.side === "LONG" ? 1 : -1;
  const profitTouched = (p: number) => dir === 1 ? high >= p : low <= p;
  const lossTouched = (p: number) => dir === 1 ? low <= p : high >= p;
  const next: EnteredTrade = { ...trade, checkedAt: window.at, lastPrice: window.price, error: undefined,
    notice: window.gap ? "Some history was unavailable; missed touches cannot be ruled out." : trade.notice, seen: [...trade.seen] };
  const alerts: TradeAlert[] = [];
  const add = (key: string, title: string, price: number, detail: string) => {
    if (next.seen.includes(key)) return;
    next.seen.push(key); alerts.push({ key, title, price, detail });
  };
  if (lossTouched(trade.stop)) {
    add("stop", "🛑 Stop level touched", trade.stop, "Monitoring paused. Check your exchange position and confirm whether you closed it. No exchange execution is confirmed.");
    next.status = "REVIEW";
    return { trade: next, alerts };
  }
  const adverseMid = (trade.entry + trade.stop) / 2;
  if (lossTouched(adverseMid)) add("risk-half", "⚠️ Halfway towards the stop", adverseMid, "Price moved halfway from your recorded entry towards the original stop. Review the position; the stop has not been moved.");
  trade.targets.forEach((target, i) => {
    const from = i === 0 ? trade.entry : trade.targets[i - 1].price, mid = (from + target.price) / 2;
    if (profitTouched(mid)) add("mid-" + i, "🔔 Halfway to TP" + (i + 1), mid,
      "Midpoint between " + (i === 0 ? "your entry" : "TP" + i) + " and TP" + (i + 1) + ". Next target: " + target.price + ". No fill confirmed.");
    if (profitTouched(target.price)) add("tp-" + i, "🎯 TP" + (i + 1) + " level touched", target.price,
      "Original plan: close " + (target.exitPct === undefined ? "the saved allocation" : target.exitPct + "% of the original position") + " here. Check your actual fill; this is a price alert.");
  });
  if (next.seen.includes("tp-" + (trade.targets.length - 1))) next.status = "REVIEW";
  return { trade: next, alerts };
}

