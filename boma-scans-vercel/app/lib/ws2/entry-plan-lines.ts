import { fmt, type Levels, type Side } from "@/app/lib/ws2/engine";
import type { Ws2Rated } from "@/app/lib/ws2/rating";
import { DEFAULT_RATING_FILTER, calibratedRatingOf, planRatingLabel, type RatingFilter } from "@/app/lib/ws2/rating-filter";

const usd = (value: number) => "$" + (value >= 1000 ? Math.round(value).toLocaleString("en-AU") : value.toFixed(2));
export function targetRewardText(target: { r: number; source: string }) {
  const label = target.r + "R", source = (target.source ?? "").trim();
  return !source ? label : source === label || source.startsWith(label + " ") || source.startsWith(label + "·") ? source : label + " · " + source;
}

export function targetMovePct(side: Side, entry: number, target: number) {
  return (side === "LONG" ? target - entry : entry - target) / entry * 100;
}

function signalBlock(reading: Ws2Rated, side: Side, kind: "pullback" | "market", plan: Levels | null | undefined): string[] {
  const heading = kind === "pullback" ? "📍 PULLBACK ENTRY (" + side + ")"
    : (reading.status === "ENTRY READY" ? "📍 MARKET ENTRY NOW (" : "📍 MARKET ENTRY · " + reading.status + " (") + side + ")";
  if (!plan) return ["━━━━━━━━━━━━━━━━", heading, "", "No supported plan available. Do not substitute the other entry's levels."];
  return [
    "━━━━━━━━━━━━━━━━", heading, "",
    "👉 Entry " + fmt(plan.entryLow) + " – " + fmt(plan.entryHigh),
    "", "❌ Stop " + fmt(plan.stop),
    "", "🎯 TAKE-PROFIT LADDER", "",
    ...(plan.targets.length ? plan.targets.flatMap((target, i) => ["🎯 TP" + (i + 1) + " " + fmt(target.price), ""])
      : ["No nearby confirmed targets. Wait; no targets are invented."]),
    ...(kind === "market" && reading.status !== "ENTRY READY" ? ["⏸ Conditional plan · " + reading.status + " · not an instruction to enter."] : []),
  ];
}

function detailBlock(reading: Ws2Rated, side: Side, kind: "pullback" | "market", plan: Levels | null | undefined, filter: RatingFilter): string[] {
  const lines = [kind === "pullback" ? "🟩 PULLBACK DETAILS" : "🟦 MARKET DETAILS", ""];
  if (!plan) return [...lines, "No plan details available."];
  lines.push(kind === "pullback" ? "Wait for price to enter the zone. Cancel if the stop trades first."
    : "Levels are calculated from the current price. Follow the verdict before entering.", "");
  if (plan.targetPolicy === "STRUCTURE_ATR_V2") lines.push("Target basis: confirmed chart swings, capped by the recent 24h range and six hourly ATRs.", "");
  lines.push("Reference entry: " + fmt(plan.entry) + ". Moves and R below are gross, before fees; your actual fill changes them.", "");
  for (const [i, target] of plan.targets.entries()) {
    const move = targetMovePct(side, plan.entry, target.price);
    const r = Math.abs(target.price - plan.entry) / Math.abs(plan.entry - plan.stop);
    lines.push("TP" + (i + 1) + ": " + (move >= 0 ? "+" : "") + move.toFixed(2) + "% · " + r.toFixed(2) + "R · " + (target.exitPct === undefined ? "close allocation unavailable" : "close " + target.exitPct.toFixed(1) + "%"),
      "↳ " + target.source, "");
  }
  lines.push("Stop distance: " + (Math.abs(plan.entry - plan.stop) / plan.entry * 100).toFixed(2) + "% · " + plan.stopAtr + " ATR",
    "⚖️ Weighted reward " + plan.weightedR + "R", "Planned scenario only — not an expected return.", "",
    "💼 POSITION SIZE · IF ACTIVATED", "",
    "💰 If it activates (" + side + "): risk " + usd(plan.size.riskUsd),
    "📦 Quantity: " + plan.size.qty.toFixed(3),
    "💳 Notional: " + usd(plan.size.notional) + " · Margin: " + usd(plan.size.margin), "",
    "🛡 LIQUIDATION CHECK", "",
    "🧯 Estimated liquidation: " + fmt(plan.size.estLiquidation),
    "Stop loss: " + fmt(plan.stop),
    plan.size.liquidationSafe ? "✅ Estimated liquidation sits beyond the stop with a volatility buffer."
      : "⚠️ LEVERAGE WARNING: liquidation may occur before the stop, or the buffer is too small. Lower leverage.",
    "Estimate only: isolated margin, 0.5% maintenance margin, no extra collateral. Confirm the exchange's actual mark-price liquidation and margin mode.", "",
    planRatingLabel(kind, calibratedRatingOf({ ...reading, side }, kind), filter));
  return lines;
}

export function ws2EntryPlanDetailsLines(reading: Ws2Rated, side: Side | null = reading.side, filter: RatingFilter = DEFAULT_RATING_FILTER): string[] {
  if (!side) return ["No directional entry plan is available."];
  const plans = reading.plans?.[side];
  return ["🧾 PLAN DETAILS", "", ...detailBlock(reading, side, "pullback", plans?.pullback, filter), "",
    ...detailBlock(reading, side, "market", plans?.market, filter)];
}

export function ws2EntryPlanLines(reading: Ws2Rated, side: Side | null = reading.side, filter: RatingFilter = DEFAULT_RATING_FILTER, includeDetails = true): string[] {
  if (!side) return ["No directional entry plan is available."];
  const plans = reading.plans?.[side];
  const levels = [...signalBlock(reading, side, "pullback", plans?.pullback), "", ...signalBlock(reading, side, "market", plans?.market)];
  return includeDetails ? [...levels, "", ...ws2EntryPlanDetailsLines(reading, side, filter)] : levels;
}
