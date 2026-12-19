import { fmt } from "@/app/lib/ws2/engine";
import { ws2EntryPlanLines } from "@/app/lib/ws2/entry-plan-lines";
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

/** Completed whale analysis report for Telegram, matching the Whale System 2 site cards. */
export function formatWs2TelegramReport(r: Ws2Rated, source?: "manual" | "automatic" | "scanner", filter: RatingFilter = DEFAULT_RATING_FILTER): string[] {
  const s = r.scores;
  const lead = r.calibration.lead;
  const lines: string[] = [
    "🐋² WHALE SYSTEM 2" + (source ? " · " + source : ""),
    r.coin + " · " + r.symbol + " · " + (r.price ? fmt(r.price) : "no price") + " · " + melbourne(r.at),
    r.status + (r.side ? " · bias " + r.side : ""),
    "✅ What to do: " + r.headline,
    "💰 Position size: " + r.sizing,
    "",
    "🎓 CALIBRATED RATING AND TRACK RECORD",
  ];
  if (lead && r.side) {
    lines.push(
      lead.rating + "/10  " + ratingPips(lead.rating),
      "Finished in profit " + Math.round(lead.won * 100) + "% of the time · average " + signedR(lead.avgNetR) + " after fees · " + lead.n.toLocaleString("en-AU") + " unseen setups",
      r.calibration.leadPlain,
    );
  } else {
    lines.push(r.calibration.leadPlain);
  }
  if (r.calibration.flags.length) {
    lines.push("🚩 FLAGS · INFORMATION ONLY, NOTHING IS BLOCKED", ...r.calibration.flags.map(flag => flag.startsWith("🚩") ? flag : "🚩 " + flag));
  }
  if (r.calibration.weekday && !r.calibration.weekday.early) lines.push("📅 " + r.calibration.weekday.note);
  lines.push(
    "Both sides, for comparison: " + (["LONG", "SHORT"] as const).map(sd => sd + " pullback " + (r.calibration.ratings[sd].pullback ? r.calibration.ratings[sd].pullback!.rating + "/10" : "missing") + ", market " + (r.calibration.ratings[sd].market ? r.calibration.ratings[sd].market!.rating + "/10" : "missing")).join(" · "),
  );
  if (r.calibration.pair && r.calibration.pair.ratedSetups >= 20 && r.calibration.pair.avgNetR !== null) {
    lines.push("📒 " + r.symbol + " itself: " + r.calibration.pair.ratedSetups + " well-rated setups (8–10) over the whole test averaged " + signedR(r.calibration.pair.avgNetR) + ", " + Math.round((r.calibration.pair.won ?? 0) * 100) + "% in profit. Small sample.");
  }
  lines.push(
    "",
    ...ws2EntryPlanLines(r, r.side, filter),
    "",
    "📊 INDEPENDENT SCORES (0–100 EACH)",
    r.scoreNote,
    scoreLine("🟩", "Bullish directional bias", s.bullishBias),
    scoreLine("🟥", "Bearish directional bias", s.bearishBias),
    scoreLine("🟦", "Risk-adjusted opportunity", s.opportunity),
    scoreLine("🟩", "LONG entry quality", s.longEntry),
    scoreLine("🟥", "SHORT entry quality", s.shortEntry),
    scoreLine("🟨", "Market exhaustion risk", s.exhaustion),
    scoreLine("🟥", "Long-squeeze potential", s.longSqueeze),
    scoreLine("🟩", "Short-squeeze potential", s.shortSqueeze),
    scoreLine("🟪", "Data reliability", s.reliability),
    "Bullish and bearish do not add up to 100. Both can be low at once, and then the answer is no trade.",
    "",
    "⏳ WAIT FOR",
    ...r.activate.map(a => "• " + a),
    "",
    "⛔ INVALID IF",
    ...r.invalidate.map(a => "• " + a),
    "",
    "🐋 WHALES",
    r.whales.verdict,
    ...r.whales.lines.slice(0, 3).map(l => "• " + l),
    "",
    "🏦 EXCHANGE TOP TRADERS",
    r.institutions.verdict,
    ...r.institutions.lines.slice(0, 2).map(l => "• " + l),
    "",
    "👥 RETAIL CROWD",
    r.retail.verdict,
    ...r.retail.lines.slice(0, 3).map(l => "• " + l),
    "",
    "💸 FUNDING",
    r.fundingRead.verdict,
    "",
    "📈 OPEN INTEREST",
    r.oi?.read ?? "UNAVAILABLE",
    "",
    "🔥 SQUEEZE",
    "Long squeeze: " + r.squeeze.long.stage + " · Short squeeze: " + r.squeeze.short.stage,
    "",
    "₿ BITCOIN",
    r.btc.verdict,
  );
  if (r.explain.length) {
    lines.push("", "❓ IN PLAIN WORDS");
    for (const item of r.explain) lines.push(item.q, item.a);
  }
  if (r.missing.length) {
    lines.push("", "🚩 MISSING DATA");
    for (const item of r.missing) lines.push("• " + item);
  }
  lines.push("", "No order is placed. Shadow mode: this signal is logged and scored later. An analysis report is not an instruction to enter.");
  return lines;
}
