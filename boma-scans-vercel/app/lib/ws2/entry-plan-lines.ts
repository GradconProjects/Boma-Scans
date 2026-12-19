import { fmt, type Levels, type Side } from "@/app/lib/ws2/engine";
import type { Ws2Rated } from "@/app/lib/ws2/rating";
import { DEFAULT_RATING_FILTER, calibratedRatingOf, planRatingLabel, type RatingFilter } from "@/app/lib/ws2/rating-filter";

const money = (value: number) => "$" + value.toFixed(2);

function planBlock(reading: Ws2Rated, side: Side, kind: "pullback" | "market", plan: Levels | null | undefined, filter: RatingFilter): string[] {
  const heading = kind === "pullback"
    ? "📍 PULLBACK ENTRY"
    : reading.status === "ENTRY READY"
      ? "📍 MARKET ENTRY"
      : "📍 MARKET ENTRY · " + reading.status;
  const lines = [
    heading + " (" + side + ")",
    kind === "pullback"
      ? "Wait for price to enter this zone. Cancel if the stop trades first."
      : "Recalculated from the current price, with its own stop and targets. Follow the analysis verdict; levels alone do not authorise entry.",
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
  lines.push("👉 Entry: " + fmt(plan.entry));
  lines.push("• Zone: " + fmt(plan.entryLow) + " – " + fmt(plan.entryHigh));
  lines.push("❌ Stop: " + fmt(plan.stop) + " (" + (Math.abs(plan.entry - plan.stop) / plan.entry * 100).toFixed(2) + "%)");
  if (!plan.targets.length) lines.push("No supported profit ladder for this plan. Wait; no profit targets are invented.");
  for (const [i, target] of plan.targets.entries()) {
    lines.push("🎯 TP" + (i + 1) + ": " + fmt(target.price) + " · " + target.r.toFixed(2) + "R · " + target.source +
      (target.exitPct === undefined ? "" : " · close " + target.exitPct.toFixed(1) + "%"));
  }
  lines.push("⚖️ Planned weighted reward: " + plan.weightedR.toFixed(2) + "R. A scenario, not an expected return or guarantee.");
  const size = plan.size;
  lines.push("💰 Position size: risk " + money(size.riskUsd) + " · quantity " + size.qty.toFixed(3) + " · notional " + money(size.notional) + " · margin " + money(size.margin));
  lines.push("Estimated liquidation: " + fmt(size.estLiquidation) + (size.liquidationSafe ? "" : " · WARNING: too close to stop; lower leverage."));
  lines.push(planRatingLabel(kind, rating, filter));
  return lines;
}

export function ws2EntryPlanLines(reading: Ws2Rated, side: Side | null = reading.side, filter: RatingFilter = DEFAULT_RATING_FILTER): string[] {
  if (!side) return ["No directional entry plan is available."];
  const plans = reading.plans?.[side];
  const pullback = planBlock(reading, side, "pullback", plans?.pullback, filter);
  const market = planBlock(reading, side, "market", plans?.market, filter);
  const hasTargets = Boolean(plans?.pullback?.targets.length || plans?.market?.targets.length);
  return [
    ...pullback,
    "",
    ...market,
    ...(hasTargets ? ["", "⚙️ Management: take half at 1.5R and move the stop to entry; close the rest at 2R."] : []),
  ];
}
