import { ws2EntryPlanLines } from "@/app/lib/ws2/entry-plan-lines";
import data from "@/app/lib/ws2/calibration-data.json";
import comparison from "@/app/lib/ws2/comparison-data.json";
import { runWs2, ws2Lines, type Ws2Input } from "@/app/lib/ws2/engine";
import { applyCalibration, ratingLines, type WeekdayStats, type Ws2Calibration, type Ws2Rated } from "@/app/lib/ws2/rating";

export const WS2_CALIBRATION = data as unknown as Ws2Calibration;
/** Scanner and System 2 replayed on the same footing: three years, every pair, same scoring. */
export const WS2_COMPARISON = comparison;
const WEEKDAYS = comparison.ws2["lead side by weekday"] as unknown as WeekdayStats;
/** The engine plus the calibrated rating and the weekday rule. This is what the app, the scan and Telegram use. */
export function runWs2Calibrated(input: Ws2Input): Ws2Rated { return applyCalibration(runWs2(input), WS2_CALIBRATION, WEEKDAYS); }
export function ws2RatedLines(r: Ws2Rated): string[] {
  const lines = ws2Lines(r);
  const first = lines.findIndex(line => line.includes("LEVELS IF IT ACTIVATES"));
  const size = lines.findIndex(line => line.includes("Size:"));
  const at = first >= 0 ? first : size >= 0 ? size : lines.length;
  const end = first >= 0 && size > first ? size : at;
  lines.splice(at, end - at, ...ws2EntryPlanLines(r));
  const scores = lines.findIndex(line => line.includes("SCORES"));
  lines.splice(Math.max(0, scores), 0, ...ratingLines(r), "");
  return lines;
}
