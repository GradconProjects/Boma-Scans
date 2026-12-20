import { hasSignalEntry } from "@/app/lib/ws2/signal-entry";
import { createHash } from "node:crypto";
import type { Ws2Result } from "@/app/lib/ws2/engine";
import { fmt } from "@/app/lib/ws2/engine";
import { enterPlan, evaluateEnteredTrade, type TradePlan, type EnteredTrade, type PriceWindow } from "@/app/lib/ws2/trade-monitor";
import { env } from "@/app/server/env";
import { OWNER_ID } from "@/app/server/owner-auth";
import { readOwnerRecord, writeOwnerRecord, telegramConfig, deliverEvents } from "@/app/server/telegram-delivery";
import { bars, marketRead } from "@/app/server/market-analysis";
import type { TelegramButton } from "@/app/lib/telegram-events";

const validId = (id: string) => /^[a-f0-9]{24}$/.test(id);
const validTradeId = (id: string) => /^[a-f0-9]{24}[pm]$/.test(id);
const key = (id: string) => "ws2-entered:" + id;
function requireDatabase() { if (!env.DB) throw new Error("Trade monitoring needs the connected database to save trades across scheduled runs."); }

export async function registerTradePlan(result: Ws2Result): Promise<string | null> {
  if (!hasSignalEntry(result)) return null;
  const plans = result.side ? result.plans?.[result.side] ?? result.levels : result.levels;
  if (!result.side || ![plans.pullback, plans.market].some(p => p?.targets.length)) return null;
  requireDatabase();
  const data = { symbol: result.symbol, side: result.side, at: result.at, plans };
  const id = createHash("sha256").update(JSON.stringify(data)).digest("hex").slice(0, 24);
  if (!await readOwnerRecord("ws2-plan:" + id)) await writeOwnerRecord("ws2-plan:" + id, JSON.stringify({ ...data, id }));
  return id;
}
export function enteredButtons(id: string, result: Ws2Result): TelegramButton[] {
  const plans = result.side ? result.plans?.[result.side] ?? result.levels : result.levels;
  return (["pullback", "market"] as const).filter(k => plans[k]?.targets.length).map(k => ({
    text: "🔔 Monitor " + k, data: "ws2fill:" + id + ":" + (k === "pullback" ? "p" : "m"),
  }));
}
export async function monitoredTrades(): Promise<EnteredTrade[]> {
  if (!env.DB) return [];
  const rows = await env.DB.prepare("SELECT payload FROM account_records WHERE user_id=? AND record_key LIKE 'ws2-entered:%' AND (payload LIKE ? OR payload LIKE ?) ORDER BY updated_at DESC LIMIT 21")
    .bind(OWNER_ID, '%"status":"ACTIVE"%', '%"status":"REVIEW"%').all<{ payload: string }>();
  return rows.results.map(row => JSON.parse(row.payload) as EnteredTrade);
}

export async function allEnteredTrades(): Promise<EnteredTrade[]> {
  if (!env.DB) return [];
  const rows = await env.DB.prepare("SELECT payload FROM account_records WHERE user_id=? AND record_key LIKE 'ws2-entered:%' ORDER BY updated_at DESC").bind(OWNER_ID).all<{ payload: string }>();
  return rows.results.map(row => JSON.parse(row.payload) as EnteredTrade);
}
export async function setTradeMonitoring(id: string, enabled: boolean): Promise<EnteredTrade> {
  requireDatabase();
  if (!validTradeId(id)) throw new Error("Unknown monitored trade.");
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await env.DB!.prepare("SELECT payload,revision FROM account_records WHERE user_id=? AND record_key=?").bind(OWNER_ID,key(id)).first<{payload:string;revision:number}>();
    if (!row) throw new Error("Trade not found.");
    const trade = JSON.parse(row.payload) as EnteredTrade;
    if (trade.status === "CLOSED") throw new Error("This trade was marked closed; analyse a new signal to record a new trade.");
    if (enabled && trade.status !== "PAUSED" || !enabled && trade.status === "PAUSED") return trade;
    if (enabled && (await monitoredTrades()).length >= 20) throw new Error("Remove a monitored pair before adding another (limit 20).");
    const now = Date.now();
    const next: EnteredTrade = enabled
      ? { ...trade, status: trade.resumeStatus ?? "ACTIVE", checkedAt: now, monitorFrom: now, attemptedAt: now }
      : { ...trade, resumeStatus: trade.status === "REVIEW" ? "REVIEW" : "ACTIVE", status: "PAUSED" };
    const saved = await env.DB!.prepare("UPDATE account_records SET payload=?,revision=revision+1,updated_at=? WHERE user_id=? AND record_key=? AND revision=? RETURNING revision").bind(JSON.stringify(next),now,OWNER_ID,key(id),row.revision).first();
    if (saved) return next;
  }
  throw new Error("Monitor changed during the update. Please try again.");
}

export async function startTrade(id: string, kind: "pullback" | "market", fill?: number): Promise<EnteredTrade> {
  requireDatabase();
  if (!validId(id) || !["pullback", "market"].includes(kind)) throw new Error("Unknown saved signal.");
  const tradeId = id + (kind === "pullback" ? "p" : "m");
  const previous = await readOwnerRecord(key(tradeId));
  if (previous) return JSON.parse(previous) as EnteredTrade;
  if ((await monitoredTrades()).length >= 20) throw new Error("20 trades are already monitored. Close one before adding another.");
  const raw = await readOwnerRecord("ws2-plan:" + id);
  if (!raw) throw new Error("Saved signal not found. Analyse this pair again.");
  const trade = enterPlan(JSON.parse(raw) as TradePlan, kind, fill, Date.now());
  // First tap wins, including concurrent Telegram and browser taps.
  await env.DB!.prepare("INSERT INTO account_records(user_id,record_key,payload,revision,updated_at) VALUES(?,?,?,1,?) ON CONFLICT(user_id,record_key) DO NOTHING")
    .bind(OWNER_ID, key(trade.id), JSON.stringify(trade), Date.now()).run();
  return JSON.parse((await readOwnerRecord(key(trade.id)))!) as EnteredTrade;
}
export async function closeTrade(id: string): Promise<void> {
  requireDatabase();
  if (!validTradeId(id)) throw new Error("Unknown monitored trade.");
  // A CAS loop also prevents a scheduled check from resurrecting a closed trade.
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await env.DB!.prepare("SELECT payload,revision FROM account_records WHERE user_id=? AND record_key=?")
      .bind(OWNER_ID, key(id)).first<{ payload: string; revision: number }>();
    if (!row) throw new Error("Trade not found.");
    const trade = JSON.parse(row.payload) as EnteredTrade;
    const saved = await env.DB!.prepare("UPDATE account_records SET payload=?,revision=revision+1,updated_at=? WHERE user_id=? AND record_key=? AND revision=? RETURNING revision")
      .bind(JSON.stringify({ ...trade, status: "CLOSED" }), Date.now(), OWNER_ID, key(id), row.revision).first();
    if (saved) return;
  }
  throw new Error("Trade changed during the update. Please try closing it again.");
}
export function tradeConfirmation(trade: EnteredTrade): string[] {
  return ["✅ " + (trade.status === "ACTIVE" ? "TRADE MONITORING ON" : "TRADE " + trade.status), "",
    trade.symbol + " · " + trade.side + " · " + trade.kind.toUpperCase(), "",
    "👉 Recorded entry: " + fmt(trade.entry), "❌ Original stop: " + fmt(trade.stop),
    ...trade.targets.map((t, i) => "🎯 TP" + (i + 1) + ": " + fmt(t.price)), "",
    "🔔 Halfway to each TP, target touches, halfway towards the stop and stop touches.",
    "Checks run on the existing scheduled monitor (normally every 5 minutes); Telegram button processing can take one cycle.",
    "This records your manual entry only. No orders are placed, stops moved or exchange fills confirmed."];
}

export async function freshWindow(trade: Pick<EnteredTrade, "symbol" | "checkedAt">): Promise<PriceWindow> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const data = Promise.all([marketRead({ kind: "ticker", symbol: trade.symbol }), bars(trade.symbol, "1", 1000)]);
  const [quote, candles] = await Promise.race([data, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Price check timed out; will retry next cycle.")), 8_000); })]).finally(() => clearTimeout(timer));
  const at = Number(quote.time), price = Number((quote.result?.list[0] as { lastPrice?: string })?.lastPrice);
  if (!Number.isFinite(at) || Math.abs(Date.now() - at) > 15_000) throw new Error("Price feed is stale; no trade alert was generated.");
  return { at, price, candles, gap: candles.length === 0 || candles[0].time > trade.checkedAt + 60_000 };
}
export async function checkMonitoredTrades(origin: string, budgetMs = 18_000) {
  const config = await telegramConfig(), stats = { checked: 0, sent: 0, errors: [] as string[] };
  if (!env.DB || !config?.enabled) return stats;
  const trades = (await monitoredTrades()).filter(t => t.status === "ACTIVE").sort((a, b) => (a.attemptedAt ?? a.checkedAt) - (b.attemptedAt ?? b.checkedAt));
  const deadline = Date.now() + budgetMs;
  // One pair at a time bounds load; oldest checks get the next available cycle.
  for (const trade of trades) {
    if (Date.now() > deadline) break;
    const row = await env.DB.prepare("SELECT payload,revision FROM account_records WHERE user_id=? AND record_key=?")
      .bind(OWNER_ID, key(trade.id)).first<{ payload: string; revision: number }>();
    if (!row) continue;
    const current = JSON.parse(row.payload) as EnteredTrade;
    if (current.status !== "ACTIVE") continue;
    let evaluated;
    try { evaluated = evaluateEnteredTrade(current, await freshWindow(current), Date.now()); }
    catch (error) {
      const message = error instanceof Error ? error.message : "Trade price check failed.";
      evaluated = { trade: { ...current, error: message }, alerts: [] };
      stats.errors.push(current.symbol + ": " + message);
    }
    evaluated.trade.attemptedAt = Date.now();
    const saved = await env.DB.prepare("UPDATE account_records SET payload=?,revision=revision+1,updated_at=? WHERE user_id=? AND record_key=? AND revision=? RETURNING revision")
      .bind(JSON.stringify(evaluated.trade), Date.now(), OWNER_ID, key(current.id), row.revision).first<{ revision: number }>();
    if (!saved) continue;
    stats.checked++;
    if (!evaluated.alerts.length) continue;
    const delivered = await deliverEvents(config, [{
      key: "ws2:trade:" + current.id + ":" + evaluated.alerts.map(a => a.key).join("-"),
      symbol: current.symbol,
      lines: ["🔔 ENTERED TRADE UPDATE", "", current.symbol + " · " + current.side + " · " + current.kind.toUpperCase(),
        "Recorded entry: " + fmt(current.entry), "Latest observed price: " + fmt(evaluated.trade.lastPrice!), "",
        ...evaluated.alerts.flatMap(a => [a.title + " · " + fmt(a.price), a.detail, ""]),
        ...(evaluated.trade.notice ? ["⚠️ " + evaluated.trade.notice, ""] : []),
        "These are observed price levels, not exchange fill confirmations. No order or stop was changed."],
      buttons: [{ text: "Remove from monitor", data: "ws2pause:" + current.id }, { text: "I closed this trade", data: "ws2close:" + current.id }],
    }], origin).catch(error => ({ sent: 0, errors: [error instanceof Error ? error.message : "Telegram delivery failed"] }));
    stats.sent += delivered.sent; stats.errors.push(...delivered.errors);
    if (delivered.errors.length) {
      // Expose unconfirmed delivery; never silently pretend a failed send arrived.
      await env.DB.prepare("UPDATE account_records SET payload=?,revision=revision+1,updated_at=? WHERE user_id=? AND record_key=? AND revision=?")
        .bind(JSON.stringify({ ...evaluated.trade, deliveryError: "Telegram delivery unconfirmed: " + delivered.errors.join(" ") }), Date.now(), OWNER_ID, key(current.id), saved.revision).run();
    }
  }
  return stats;
}

