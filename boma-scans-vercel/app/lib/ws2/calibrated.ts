import data from "@/app/lib/ws2/calibration-data.json";
import comparison from "@/app/lib/ws2/comparison-data.json";
import { runWs2, type Ws2Input } from "@/app/lib/ws2/engine";
import { applyCalibration, type WeekdayStats, type Ws2Calibration, type Ws2Rated } from "@/app/lib/ws2/rating";
import { formatWs2TelegramReport } from "@/app/lib/ws2/telegram-report";
import type { RatingFilter } from "@/app/lib/ws2/rating-filter";

export const WS2_CALIBRATION = data as unknown as Ws2Calibration;
/** Scanner and System 2 replayed on the same footing: three years, every pair, same scoring. */
export const WS2_COMPARISON = comparison;
const WEEKDAYS = comparison.ws2["lead side by weekday"] as unknown as WeekdayStats;
/** The engine plus the calibrated rating and the weekday rule. This is what the app, the scan and Telegram use. */
export function runWs2Calibrated(input: Ws2Input): Ws2Rated { return applyCalibration(runWs2(input), WS2_CALIBRATION, WEEKDAYS); }
export function ws2RatedLines(r: Ws2Rated, filter?: RatingFilter): string[] {
  return formatWs2TelegramReport(r, undefined, filter);
}
