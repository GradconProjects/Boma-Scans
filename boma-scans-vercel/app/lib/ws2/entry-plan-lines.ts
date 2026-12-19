import { fmt, type Levels, type Side } from "@/app/lib/ws2/engine";
import type { Ws2Rated } from "@/app/lib/ws2/rating";
import { DEFAULT_RATING_FILTER, calibratedRatingOf, planRatingLabel, type RatingFilter } from "@/app/lib/ws2/rating-filter";

const usd = (value: number) => "$" + (value >= 1000 ? Math.round(value).toLocaleString("en-AU") : value.toFixed(2));

/** Show the R multiple once. Strategy sources already start with "1.5R" or "2R". */
export function targetRewardText(target: { r: number; source: string }) {
  const rLabel = target.r + "R";
  const source = (target.source ?? "").trim();
  if (!source) return rLabel;
  if (source === rLabel || source.startsWith(rLabel + " ") || source.startsWith(rLabel + " ·") || source.startsWith(rLabel + "·")) return source;
  return rLabel + " · " + source;
}

function planBlock(reading: Ws2Rated, side: Side, kind: "pullback" | "market", plan: Levels | null | undefined, filter: RatingFilter): string[] {
  const heading = kind === "pullback"
    ? "📍 PULLBACK ENTRY (" + side + ")"
    : (reading.status === "ENTRY READY" ? "📍 MARKET ENTRY NOW (" : "📍 MARKET ENTRY · " + reading.status + " (") + side + ")";
  const lines = [
    "━━━━━━━━━━━━━━━━",
    heading,
    "",
    kind === "pullback"
      ? "Preferred: wait for price to come to you. Cancelled, with no loss recorded, if the stop level trades first."
      : "Recalculated from the current price with its own stop and targets. Only for ENTRY READY.",
  ];
  if (kind === "market" && reading.status !== "ENTRY READY") {
    lines.push("⏸ Inactive plan · " + reading.status + " · not an instruction to enter.");
  }
  const rating = calibratedRatingOf({ ...reading, side }, kind);
  if (!plan) {
    lines.push("No supported plan available. Do not substitute the other entry's levels.");
    lines.push(planRatingLabel(kind, rating, filter));
    return lines;
  }
  lines.push("");
  lines.push("👉 Entry " + fmt(plan.entryLow) + " – " + fmt(plan.entryHigh));
  lines.push("❌ Stop " + fmt(plan.stop) + " (" + plan.stopAtr + " ATR, " + (Math.abs(plan.entry - plan.stop) / plan.entry * 100).toFixed(2) + "%)");
  lines.push("", "🎯 TAKE-PROFIT LADDER");
  if (!plan.targets.length) lines.push("No supported profit ladder for this plan. Wait; no profit targets are invented.");
  for (const [i, target] of plan.targets.entries()) {
    lines.push("🎯 TP" + (i + 1) + " " + fmt(target.price) + " · " + targetRewardText(target) +
      (target.exitPct === undefined ? "" : " | close " + target.exitPct.toFixed(1) + "%"));
  }
  lines.push("", "⚖️ Weighted reward " + plan.weightedR + "R", "Planned scenario only — not an expected return.");
  const size = plan.size;
  lines.push(
    "", "💼 POSITION SIZE · IF ACTIVATED", "",
    "💰 If it activates (" + side + "): risk " + usd(size.riskUsd),
    "📦 Quantity: " + size.qty.toFixed(3),
    "💳 Notional: " + usd(size.notional) + " · Margin: " + usd(size.margin),
    "🧯 Estimated liquidation: " + fmt(size.estLiquidation),
  );
  if (!size.liquidationSafe) lines.push("", "⚠️ LEVERAGE WARNING", "Liquidation is too close to the stop. Lower the leverage.");
  else lines.push("✅ Liquidation is safely beyond the stop.");
  lines.push("");
  lines.push(planRatingLabel(kind, rating, filter));
  return lines;
}

export function ws2EntryPlanLines(reading: Ws2Rated, side: Side | null = reading.side, filter: RatingFilter = DEFAULT_RATING_FILTER): string[] {
  if (!side) return ["No directional entry plan is available."];
  const plans = reading.plans?.[side];
  return [
    ...planBlock(reading, side, "pullback", plans?.pullback, filter),
    "",
    ...planBlock(reading, side, "market", plans?.market, filter),
  ];
}

