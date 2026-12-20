import { fmt } from "@/app/lib/ws2/engine";
import { ws2EntryPlanLines, ws2EntryPlanDetailsLines } from "@/app/lib/ws2/entry-plan-lines";
import type { Ws2Rated } from "@/app/lib/ws2/rating";
import { DEFAULT_RATING_FILTER, type RatingFilter } from "@/app/lib/ws2/rating-filter";

const melbourne = (t: number) => new Date(t).toLocaleString("en-AU", { timeZone: "Australia/Melbourne", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) + " Melbourne";
const signedR = (value: number) => (value >= 0 ? "+" : "−") + Math.abs(value).toFixed(2) + "R";

function ratingPips(rating: number) {
  const filled = rating <= 2 ? "🟥" : rating <= 5 ? "🟨" : "🟩";
  return filled.repeat(Math.max(0, Math.min(10, rating))) + "⬜".repeat(Math.max(0, 10 - rating));
}

function scoreLine(marker: string, label: string, value: number) {
  return marker + " " + label + " " + value;
}

/** Telegram whale report: only the Whale System 2 screenshot cards. */
export function formatWs2TelegramReport(r: Ws2Rated, _source?: "manual" | "automatic" | "scanner", filter: RatingFilter = DEFAULT_RATING_FILTER): string[] {
  const s = r.scores;
  const lead = r.calibration.lead;
  const lines: string[] = [
    "🐋² BOMA MAIN SCAN | WHALE SYSTEM 2",
    r.coin + " · " + r.symbol,
    "💹 Price: " + (r.price ? fmt(r.price) : "no price"),
    "🕒 " + melbourne(r.at),
    "🧭 Status: " + r.status + (r.side ? " · " + r.side : ""),
    "",
    ...ws2EntryPlanLines(r, r.side, filter, false),
    "",
    ...ws2EntryPlanDetailsLines(r, r.side, filter),
    "", "🔬 SUPPORTING ANALYSIS",
    "", "🧭 ANALYSIS VERDICT", "",
    (r.status === "ENTRY READY" ? "✅ " : "⏸ ") + r.status + (r.side ? " · bias " + r.side : ""),
    "",
    "📝 What to do: " + r.headline,
    "",
    "💰 Position size: " + r.sizing,
    "",
    "🎓 CALIBRATED RATING AND TRACK RECORD",
  ];
  if (lead && r.side) {
    lines.push(
      "⭐ " + lead.rating + "/10",
      ratingPips(lead.rating),
      "",
      "📚 Historical win rate: " + Math.round(lead.won * 100) + "%",
      "📈 Average after fees: " + signedR(lead.avgNetR),
      "🔎 Sample: " + lead.n.toLocaleString("en-AU") + " unseen setups",
      "",
      r.calibration.leadPlain,
    );
  } else {
    lines.push(r.calibration.leadPlain);
  }
  if (r.calibration.flags.length) {
    lines.push("", "🚩 FLAGS · INFORMATION ONLY, NOTHING IS BLOCKED", ...r.calibration.flags.map(flag => flag.startsWith("🚩") ? flag : "🚩 " + flag));
  }
  lines.push(
    "",
    "",
    "━━━━━━━━━━━━━━━━",
    "📊 INDEPENDENT SCORES (0–100 EACH)",
    "",
    r.scoreNote,
    "",
    scoreLine("🟩", "Bullish directional bias", s.bullishBias),
    scoreLine("🟥", "Bearish directional bias", s.bearishBias),
    scoreLine("🟦", "Risk-adjusted opportunity", s.opportunity),
    "",
    scoreLine("🟩", "LONG entry quality", s.longEntry),
    scoreLine("🟥", "SHORT entry quality", s.shortEntry),
    scoreLine("🟨", "Market exhaustion risk", s.exhaustion),
    "",
    scoreLine("🟥", "Long-squeeze potential", s.longSqueeze),
    scoreLine("🟩", "Short-squeeze potential", s.shortSqueeze),
    scoreLine("🟪", "Data reliability", s.reliability),
    "",
    "Bullish and bearish do not add up to 100. Both can be low at once, and then the answer is no trade.",
  );
  return lines;
}

