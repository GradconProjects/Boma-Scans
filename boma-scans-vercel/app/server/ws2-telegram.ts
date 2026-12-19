import { ws2RatedLines } from "@/app/lib/ws2/calibrated";
import type { Ws2Rated } from "@/app/lib/ws2/rating";
import { deliverEvents, telegramConfig } from "@/app/server/telegram-delivery";

export type Ws2Delivery = { sent: number; filtered: number; errors: string[]; skipped?: number };

/** Only confirmed ENTRY READY readings with a direction may be sent. */
export async function sendWs2Analyses(
  results: Ws2Rated[],
  origin: string,
  source: "manual" | "automatic" | "scanner",
  deps = { telegramConfig, deliverEvents, ws2RatedLines },
): Promise<Ws2Delivery> {
  const entries = results.filter(result => result.status === "ENTRY READY" && (result.side === "LONG" || result.side === "SHORT"));
  const skipped = results.length - entries.length;
  if (!entries.length) return { sent: 0, filtered: 0, errors: [], skipped };
  try {
    const config = await deps.telegramConfig();
    if (!config?.enabled) return { sent: 0, filtered: 0, errors: ["Telegram is not connected or alerts are disabled."] };
    const events = entries.map(result => ({
      // Retrying delivery of the same reading cannot create a second message.
      // A fresh analysis is a new report, even if its verdict has not changed.
      key: `ws2:analysis:${source}:${result.symbol}:${result.at}`,
      symbol: result.symbol,
      lines: [
        `Whale analysis report (${source}) — ${result.symbol}: ${result.status}`,
        ...deps.ws2RatedLines(result),
        "🔗 Open in app: " + origin.replace(/\/$/, "") + "/whales-2?coin=" + encodeURIComponent(result.coin),
      ],
    }));
    return { ...await deps.deliverEvents(config, events, origin), skipped };
  } catch {
    return { sent: 0, filtered: 0, errors: ["Telegram delivery could not be confirmed. Analysis is still available in the app."] };
  }
}
