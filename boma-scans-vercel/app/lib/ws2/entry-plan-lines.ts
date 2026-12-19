import { fmt, type Levels, type Side } from "@/app/lib/ws2/engine";
import type { Ws2Rated } from "@/app/lib/ws2/rating";

export function ws2EntryPlanLines(reading: Ws2Rated, side: Side | null = reading.side): string[] {
  if (!side) return ["No directional entry plan is available."];
  const plans = reading.plans?.[side];
  const lines: string[] = [];
  const money = (value: number) => "$" + value.toFixed(2);
  function add(label: string, plan: Levels | null | undefined, kind: "pullback" | "market") {
    lines.push("", label + " (" + side + ")");
    lines.push(kind === "pullback"
      ? "Wait for price to enter this zone. Cancel if the stop trades first."
      : "Recalculated from the current price, with its own stop and targets. Follow the analysis verdict; levels alone do not authorise entry.");
    if (!plan) { lines.push("No supported plan available. Do not substitute the other entry's levels."); return; }
    lines.push("Entry: " + fmt(plan.entryLow) + " - " + fmt(plan.entryHigh));
    lines.push("Stop: " + fmt(plan.stop) + " (" + (Math.abs(plan.entry - plan.stop) / plan.entry * 100).toFixed(2) + "%)");
    if (!plan.targets.length) lines.push("No supported profit ladder for this plan. Wait; no profit targets are invented.");
    for (const [i, target] of plan.targets.entries()) {
      lines.push("TP" + (i + 1) + ": " + fmt(target.price) + " | " + target.r.toFixed(2) + "R | " + target.source +
        (target.exitPct === undefined ? "" : " | close " + target.exitPct.toFixed(1) + "%"));
    }
    if (plan.targets.length) lines.push("Management: take half at 1.5R and move the stop to entry; close the rest at 2R.");
    lines.push("Planned weighted reward: " + plan.weightedR.toFixed(2) + "R. A scenario, not an expected return or guarantee.");
    const rating = reading.calibration?.ratings?.[side!]?.[kind];
    if (rating) lines.push("Model rating: " + rating.rating + "/10");
    const size = plan.size;
    lines.push("Risk " + money(size.riskUsd) + " | quantity " + size.qty.toFixed(3) + " | notional " + money(size.notional) + " | margin " + money(size.margin));
    lines.push("Estimated liquidation: " + fmt(size.estLiquidation) + (size.liquidationSafe ? "" : " | WARNING: too close to stop; lower leverage."));
  }
  add("PULLBACK ENTRY", plans?.pullback, "pullback");
  add(reading.status === "ENTRY READY" ? "MARKET ENTRY NOW" : "MARKET ENTRY PLAN - " + reading.status, plans?.market, "market");
  return lines;
}
