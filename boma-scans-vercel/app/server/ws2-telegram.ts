import { hasSignalEntry } from "@/app/lib/ws2/signal-entry";
import { registerTradePlan, enteredButtons } from "@/app/server/ws2-trade-monitor";
import { ws2RatedLines } from "@/app/lib/ws2/calibrated";
import type { Ws2Rated } from "@/app/lib/ws2/rating";
import { DEFAULT_RATING_FILTER, type RatingFilter } from "@/app/lib/ws2/rating-filter";
import { WS2_SCANNER_COOLDOWN_MS } from "@/app/lib/ws2-scanner-bridge";
import { deliverEvents, readOwnerRecord, telegramConfig, writeOwnerRecord } from "@/app/server/telegram-delivery";
import { ratingFilterFromSettings, ws2Settings } from "@/app/server/ws2/store";

export type Ws2Delivery = { sent: number; filtered: number; errors: string[]; skipped?: number; holds?: string[] };
export type Ws2SendOptions = { force?: boolean };
export const WS2_TELEGRAM_COOLDOWN_KEY = "ws2-telegram-cooldown";

async function readCooldown(): Promise<Record<string, number>> {
  try { return JSON.parse((await readOwnerRecord(WS2_TELEGRAM_COOLDOWN_KEY)) ?? "{}") as Record<string, number>; }
  catch { return {}; }
}

async function writeCooldown(value: Record<string, number>) {
  await writeOwnerRecord(WS2_TELEGRAM_COOLDOWN_KEY, JSON.stringify(value)).catch(() => undefined);
}

function cooldownHoldReason(symbol: string, last: number, now: number): string {
  const until = new Date(last + WS2_SCANNER_COOLDOWN_MS).toISOString();
  const minutes = Math.max(1, Math.ceil((last + WS2_SCANNER_COOLDOWN_MS - now) / 60_000));
  return symbol + ": 12-hour same-pair cooldown is active for another " + minutes + " min (until " + until + ")";
}

/** Completed whale analyses are reports; their verdict is not an instruction to enter. */
export async function sendWs2Analyses(
  results: Ws2Rated[],
  origin: string,
  source: "manual" | "automatic" | "scanner",
  deps: {
    telegramConfig: typeof telegramConfig;
    deliverEvents: typeof deliverEvents;
    ws2RatedLines: typeof ws2RatedLines;
    loadRatingFilter?: () => Promise<RatingFilter>;
    loadCooldown?: () => Promise<Record<string, number>>;
    saveCooldown?: (value: Record<string, number>) => Promise<void>;
    now?: () => number;
    registerTradePlan?: typeof registerTradePlan;
  } = {
    registerTradePlan,
    telegramConfig,
    deliverEvents,
    ws2RatedLines,
    loadRatingFilter: async () => ratingFilterFromSettings(await ws2Settings()),
    loadCooldown: readCooldown,
    saveCooldown: writeCooldown,
  },
  options: Ws2SendOptions = {},
): Promise<Ws2Delivery> {
  if (source === "automatic") return { sent: 0, filtered: results.length, errors: [], skipped: results.length, holds: results.map(result => result.symbol + ": automatic universe reports stay off") };
  const force = options.force === true;
  const filter = await (deps.loadRatingFilter ?? (async () => DEFAULT_RATING_FILTER))().catch(() => DEFAULT_RATING_FILTER);
  const now = deps.now?.() ?? Date.now();
  const cooldown = source === "manual" || force ? {} : await (deps.loadCooldown ?? readCooldown)().catch(() => ({} as Record<string, number>));
  const holds: string[] = [];
  const entries = results.filter(result => {
    if (!hasSignalEntry(result)) { holds.push(result.symbol + ": excluded — no usable signal entry, stop and targets."); return false; }
    if (source === "manual" || force) return true;
    const last = cooldown[result.symbol];
    if (typeof last === "number" && now - last < WS2_SCANNER_COOLDOWN_MS) {
      holds.push(cooldownHoldReason(result.symbol, last, now));
      return false;
    }
    return true;
  });
  const skipped = results.length - entries.length;
  for (const hold of holds) console.info("[scanner-whale] not sent · %s", hold);
  if (!entries.length) return { sent: 0, filtered: skipped, errors: [], skipped, holds };
  try {
    const config = await deps.telegramConfig();
    if (!config?.enabled) return { sent: 0, filtered: 0, errors: ["Telegram is not connected or alerts are disabled."], holds };
    const events = await Promise.all(entries.map(async result => {
      const id = await deps.registerTradePlan?.(result).catch(() => null);
      return ({
      key: force
        ? `ws2:analysis:button:${result.symbol}:${now}`
        : `ws2:analysis:${result.symbol}:${Math.floor(now / WS2_SCANNER_COOLDOWN_MS)}`,
      symbol: result.symbol,
      lines: deps.ws2RatedLines(result, filter),
      buttons: [...(id ? enteredButtons(id, result) : []), { text: "📋 Signals & trades", data: "tradecentre" }],
    }); }));
    const delivered = await deps.deliverEvents(config, events, origin);
    const duplicates = delivered.duplicates ?? [];
    for (const symbol of duplicates) {
      const hold = symbol + ": this 12-hour delivery key was already claimed, so Telegram was not sent again";
      holds.push(hold);
      console.info("[scanner-whale] not sent · %s", hold);
    }
    if (delivered.filtered) {
      for (const event of events) {
        holds.push(event.symbol + ": automatic Telegram policy did not allow this report");
      }
    }
    if (source !== "manual" && delivered.sent) {
      const next = { ...cooldown };
      for (const result of entries) next[result.symbol] = now;
      await (deps.saveCooldown ?? writeCooldown)(next);
    }
    return { ...delivered, filtered: delivered.filtered + skipped + duplicates.length, skipped: skipped + duplicates.length, holds };
  } catch {
    return { sent: 0, filtered: 0, errors: ["Telegram delivery could not be confirmed. Analysis is still available in the app."], holds };
  }
}

