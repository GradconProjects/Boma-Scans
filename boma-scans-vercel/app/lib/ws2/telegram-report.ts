import { fmt } from "@/app/lib/ws2/engine";
import { ws2EntryPlanLines } from "@/app/lib/ws2/entry-plan-lines";
import { ratingLines, type Ws2Rated } from "@/app/lib/ws2/rating";
import { DEFAULT_RATING_FILTER, type RatingFilter } from "@/app/lib/ws2/rating-filter";

function sideEmoji(side: string | null) {
  return side === "LONG" ? "🟢 LONG" : side === "SHORT" ? "🔴 SHORT" : "⚪ NO SIDE";
}

/** Completed whale analysis report for Telegram: blocked, with every existing fact kept. */
export function formatWs2TelegramReport(r: Ws2Rated, source?: "manual" | "automatic" | "scanner", filter: RatingFilter = DEFAULT_RATING_FILTER): string[] {
  const s = r.scores;
  const lines: string[] = [
    "🐋² WHALE SYSTEM 2" + (source ? " · " + source : ""),
    r.symbol + " · " + r.coin,
    sideEmoji(r.side) + " · " + r.status,
    "📍 Price " + (r.price ? fmt(r.price) : "n/a") + " · " + r.version,
    "",
    "✅ WHAT TO DO",
    r.headline,
    "",
    "🎓 CALIBRATED RATING",
    ...ratingLines(r),
    "",
    ...ws2EntryPlanLines(r, r.side, filter),
    "",
    "💰 SIZE NOTE",
    r.sizing,
    "",
    "📊 SCORES (each 0–100, independent; not probabilities)",
    "• Bullish bias " + s.bullishBias + " · Bearish bias " + s.bearishBias,
    "• LONG entry quality " + s.longEntry + " · SHORT entry quality " + s.shortEntry,
    "• Long-squeeze potential " + s.longSqueeze + " · Short-squeeze potential " + s.shortSqueeze,
    "• Exhaustion risk " + s.exhaustion + " · Data reliability " + s.reliability + " · Opportunity " + s.opportunity,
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
    "",
    "⏳ WAIT FOR",
    ...r.activate.map(a => "• " + a),
    "",
    "⛔ INVALID IF",
    ...r.invalidate.slice(0, 3).map(a => "• " + a),
  ];
  const explain = r.explain.filter(e => ["What could go wrong?", "Has the move already happened?"].includes(e.q));
  if (explain.length) {
    lines.push("", "❓ IN PLAIN WORDS");
    for (const item of explain) lines.push(item.q, item.a);
  }
  const cautions = [
    ...(r.missing.length ? r.missing.map(item => "Missing data: " + item) : []),
    ...r.calibration.flags,
  ];
  if (cautions.length) {
    lines.push("", "🚩 CAUTIONS / MISSING DATA");
    for (const caution of cautions) lines.push("• " + caution);
  }
  lines.push("", "No order is placed. Shadow mode: this signal is logged and scored later. An analysis report is not an instruction to enter.");
  return lines;
}
