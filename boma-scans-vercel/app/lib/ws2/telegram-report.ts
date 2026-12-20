import { fmt } from "@/app/lib/ws2/engine";
import { ws2EntryPlanLines, targetMovePct } from "@/app/lib/ws2/entry-plan-lines";
import type { Ws2Rated } from "@/app/lib/ws2/rating";
import { DEFAULT_RATING_FILTER, type RatingFilter } from "@/app/lib/ws2/rating-filter";

/** Signal prices first. Extended analysis, historical scores and sizing explanations stay in the app. */
export function formatWs2TelegramReport(r: Ws2Rated, _source?: "manual" | "automatic" | "scanner", filter: RatingFilter = DEFAULT_RATING_FILTER): string[] {
  const lines = ["🐋 BOMA MAIN SCAN", r.coin + " · " + r.symbol,
    "🕒 " + new Date(r.at).toLocaleString("en-AU", { timeZone: "Australia/Melbourne", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) + " Melbourne",
    "🚨 SIGNAL TYPE: " + (r.setup?.type ?? "UNCLASSIFIED / LEGACY"),
    "🧭 " + r.status + (r.side ? " · " + r.side : ""), "💹 Current price: " + (r.price ? fmt(r.price) : "unavailable"), "",
    "📍 HOW TO ENTER",
    "Pullback: enter only inside its zone after the closed 15m confirmation below; do not chase.",
    r.setup?.trigger ?? "Use the activation conditions in the app; setup classification is unavailable for this older reading.",
    "Market: only when ENTRY READY and price is still inside its own entry zone.",
    "Cancel if its stop trades first; re-analyse after four hours. Do not mix the two plans.", "",
    ...ws2EntryPlanLines(r, r.side, filter, false), "", "📐 PLAN DETAILS · before costs", ""];
  if (r.side) for (const kind of ["pullback", "market"] as const) {
    const plan = r.plans?.[r.side]?.[kind];
    if (!plan) continue;
    lines.push((kind === "pullback" ? "PULLBACK" : "MARKET") + " · reference entry " + fmt(plan.entry));
    plan.targets.forEach((t, i) => {
      const move = targetMovePct(r.side!, plan.entry, t.price), risk = Math.abs(plan.entry - plan.stop);
      lines.push("TP" + (i + 1) + ": " + (move >= 0 ? "+" : "") + move.toFixed(2) + "% · " + (risk > 0 ? (Math.abs(t.price - plan.entry) / risk).toFixed(2) : "n/a") + "R · " + (t.exitPct === undefined ? "allocation unavailable" : "close " + t.exitPct.toFixed(0) + "%"));
    });
    const leverage = plan.size.margin > 0 ? plan.size.notional / plan.size.margin : null;
    lines.push("Risk $" + plan.size.riskUsd.toFixed(2) + (leverage && Number.isFinite(leverage) ? " · " + leverage.toFixed(1) + "x leverage" : ""));
    lines.push("🛡 Est. liquidation " + fmt(plan.size.estLiquidation) + (plan.size.liquidationSafe ? " · beyond stop (estimate)" : " · ⚠️ may occur before stop / buffer too small; lower leverage"), "");
  }
  lines.push("📝 " + r.headline);
  if (r.missing?.length) lines.push("⚠️ Missing data: " + r.missing.join("; "));
  lines.push("", "Use the plan-specific monitor button after entering. Full analysis is in the app.");
  return lines;
}

