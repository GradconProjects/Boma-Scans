import { ws2RatedLines } from "@/app/lib/ws2/calibrated";
import type { Ws2Rated } from "@/app/lib/ws2/rating";
import { DEFAULT_RATING_FILTER, shouldDeliverRatedReport, type RatingFilter } from "@/app/lib/ws2/rating-filter";
import { deliverEvents, telegramConfig } from "@/app/server/telegram-delivery";
import { ratingFilterFromSettings, ws2Settings } from "@/app/server/ws2/store";

export type Ws2Delivery = { sent: number; filtered: number; errors: string[]; skipped?: number };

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
  } = {
    telegramConfig,
    deliverEvents,
    ws2RatedLines,
    loadRatingFilter: async () => ratingFilterFromSettings(await ws2Settings()),
  },
): Promise<Ws2Delivery> {
  const filter = await (deps.loadRatingFilter ?? (async () => DEFAULT_RATING_FILTER))().catch(() => DEFAULT_RATING_FILTER);
  const entries = results.filter(result => shouldDeliverRatedReport(result, source, filter));
  const skipped = results.length - entries.length;
  if (!entries.length) return { sent: 0, filtered: skipped, errors: [], skipped };
  try {
    const config = await deps.telegramConfig();
    if (!config?.enabled) return { sent: 0, filtered: 0, errors: ["Telegram is not connected or alerts are disabled."] };
    const events = entries.map(result => ({
      // Retrying delivery of the same reading cannot create a second message.
      // A fresh analysis is a new report, even if its verdict has not changed.
      key: `ws2:analysis:${source}:${result.symbol}:${result.at}`,
      symbol: result.symbol,
      lines: [
        "Whale analysis report (" + source + ") — " + result.symbol + ": " + result.status,
        "",
        ...deps.ws2RatedLines(result, filter),
        "",
        "🔗 Open in app: " + origin.replace(/\/$/, "") + "/whales-2?coin=" + encodeURIComponent(result.coin),
      ],
    }));
    const delivered = await deps.deliverEvents(config, events, origin);
    return { ...delivered, filtered: delivered.filtered + skipped, skipped };
  } catch {
    return { sent: 0, filtered: 0, errors: ["Telegram delivery could not be confirmed. Analysis is still available in the app."] };
  }
}
