import { ws2RatedLines } from "@/app/lib/ws2/calibrated";
import type { Ws2Rated } from "@/app/lib/ws2/rating";
import { DEFAULT_RATING_FILTER, shouldDeliverRatedReport, type RatingFilter } from "@/app/lib/ws2/rating-filter";
import { WS2_SCANNER_COOLDOWN_MS } from "@/app/lib/ws2-scanner-bridge";
import { deliverEvents, readOwnerRecord, telegramConfig, writeOwnerRecord } from "@/app/server/telegram-delivery";
import { ratingFilterFromSettings, ws2Settings } from "@/app/server/ws2/store";

export type Ws2Delivery = { sent: number; filtered: number; errors: string[]; skipped?: number };
export const WS2_TELEGRAM_COOLDOWN_KEY = "ws2-telegram-cooldown";

async function readCooldown(): Promise<Record<string, number>> {
  try { return JSON.parse((await readOwnerRecord(WS2_TELEGRAM_COOLDOWN_KEY)) ?? "{}") as Record<string, number>; }
  catch { return {}; }
}

async function writeCooldown(value: Record<string, number>) {
  await writeOwnerRecord(WS2_TELEGRAM_COOLDOWN_KEY, JSON.stringify(value)).catch(() => undefined);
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
  } = {
    telegramConfig,
    deliverEvents,
    ws2RatedLines,
    loadRatingFilter: async () => ratingFilterFromSettings(await ws2Settings()),
    loadCooldown: readCooldown,
    saveCooldown: writeCooldown,
  },
): Promise<Ws2Delivery> {
  if (source === "automatic") return { sent: 0, filtered: results.length, errors: [], skipped: results.length };
  const filter = await (deps.loadRatingFilter ?? (async () => DEFAULT_RATING_FILTER))().catch(() => DEFAULT_RATING_FILTER);
  const now = deps.now?.() ?? Date.now();
  const cooldown = source === "manual" ? {} : await (deps.loadCooldown ?? readCooldown)().catch(() => ({} as Record<string, number>));
  const rated = results.filter(result => shouldDeliverRatedReport(result, source, filter));
  const entries = rated.filter(result => {
    if (source === "manual") return true;
    const last = cooldown[result.symbol];
    return !(typeof last === "number" && now - last < WS2_SCANNER_COOLDOWN_MS);
  });
  const skipped = results.length - entries.length;
  if (!entries.length) return { sent: 0, filtered: skipped, errors: [], skipped };
  try {
    const config = await deps.telegramConfig();
    if (!config?.enabled) return { sent: 0, filtered: 0, errors: ["Telegram is not connected or alerts are disabled."] };
    const events = entries.map(result => ({
      key: `ws2:analysis:${result.symbol}:${Math.floor(now / WS2_SCANNER_COOLDOWN_MS)}`,
      symbol: result.symbol,
      lines: deps.ws2RatedLines(result, filter),
      buttons: [{ text: "🎓 Calibrated rating", data: "rating" }],
    }));
    const delivered = await deps.deliverEvents(config, events, origin);
    if (source !== "manual" && delivered.sent) {
      const next = { ...cooldown };
      for (const result of entries) next[result.symbol] = now;
      await (deps.saveCooldown ?? writeCooldown)(next);
    }
    return { ...delivered, filtered: delivered.filtered + skipped, skipped };
  } catch {
    return { sent: 0, filtered: 0, errors: ["Telegram delivery could not be confirmed. Analysis is still available in the app."] };
  }
}
