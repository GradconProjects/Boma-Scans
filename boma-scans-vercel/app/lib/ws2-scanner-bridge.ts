import { ws2EntryPlanLines } from "@/app/lib/ws2/entry-plan-lines";
import { formatPrice } from "@/app/lib/chatgpt-scanner/market";
import type { SignalSnapshot } from "@/app/lib/chatgpt-scanner/signal-alerts";
import type { TelegramEvent } from "@/app/lib/telegram-events";
import type { Ws2Rated } from "@/app/lib/ws2/rating";

/** 12-hour cooldown per (symbol, side) to prevent repeat spam on the same setup. */
export const WS2_SCANNER_COOLDOWN_MS = 12 * 3_600_000;

export type Ws2AlignmentVerdict =
  | "AGREES_READY"
  | "AGREES_EARLY"
  | "NEUTRAL"
  | "DISAGREES"
  | "UNAVAILABLE";

export type Ws2Assessment = {
  verdict: Ws2AlignmentVerdict;
  label: string;
  agrees: boolean;
  status: string;
  ws2Side: "LONG" | "SHORT" | null;
  rating: number | null;
  lowRating: boolean;
  headline: string;
  reasons: string[];
  cautions: string[];
};

export function coinOfSymbol(symbol: string): string {
  return symbol.toUpperCase().replace(/USDT$/, "");
}

export function ws2ScannerCooldownKey(symbol: string, side: "LONG" | "SHORT"): string {
  return symbol.toUpperCase() + ":" + side;
}

/** Deterministic dedupe key per pair, direction, and 12-hour bucket (used by telegram_deliveries). */
export function ws2ScannerEventKey(
  symbol: string,
  side: "LONG" | "SHORT",
  now: number,
  cooldownMs = WS2_SCANNER_COOLDOWN_MS,
): string {
  return "ws2:scanner:" + symbol.toUpperCase() + ":" + side + ":" + Math.floor(now / cooldownMs);
}

export function filterCooldownSignals(
  signals: SignalSnapshot[],
  cooldowns: Record<string, number>,
  now: number,
  cooldownMs = WS2_SCANNER_COOLDOWN_MS,
): {
  due: SignalSnapshot[];
  skipped: Array<{ symbol: string; side: "LONG" | "SHORT"; until: number }>;
} {
  const due: SignalSnapshot[] = [];
  const skipped: Array<{ symbol: string; side: "LONG" | "SHORT"; until: number }> = [];
  const seenInBatch = new Set<string>();

  for (const signal of signals) {
    const key = ws2ScannerCooldownKey(signal.symbol, signal.side);
    if (seenInBatch.has(key)) continue;
    seenInBatch.add(key);

    const lastAt = cooldowns[key];
    if (typeof lastAt === "number" && Number.isFinite(lastAt) && now - lastAt < cooldownMs) {
      skipped.push({ symbol: signal.symbol, side: signal.side, until: lastAt + cooldownMs });
      continue;
    }
    due.push(signal);
  }
  return { due, skipped };
}

export function recordCooldowns(
  cooldowns: Record<string, number>,
  dispatched: Array<{ symbol: string; side: "LONG" | "SHORT" }>,
  now: number,
  cooldownMs = WS2_SCANNER_COOLDOWN_MS,
): Record<string, number> {
  const next: Record<string, number> = {};
  for (const [k, at] of Object.entries(cooldowns)) {
    if (typeof at === "number" && Number.isFinite(at) && now - at < cooldownMs) next[k] = at;
  }
  for (const item of dispatched) {
    next[ws2ScannerCooldownKey(item.symbol, item.side)] = now;
  }
  return next;
}

/**
 * Compares a qualified ChatGPT v1.5 scanner signal against Whale System 2's independent analysis.
 * Matches Whale System 2's calibrated-rating philosophy ("flags, never blocks"):
 * disagreements and low ratings are surfaced clearly rather than silently dropped.
 */
export function assessWs2ForSignal(
  signal: Pick<SignalSnapshot, "symbol" | "side">,
  ws2: Ws2Rated | null,
  error?: string,
): Ws2Assessment {
  if (!ws2 || ws2.status === "DATA UNAVAILABLE") {
    return {
      verdict: "UNAVAILABLE",
      label: "WS2 DATA UNAVAILABLE",
      agrees: false,
      status: ws2?.status ?? "DATA UNAVAILABLE",
      ws2Side: null,
      rating: null,
      lowRating: false,
      headline: ws2?.headline ?? "Whale System 2 could not analyse " + coinOfSymbol(signal.symbol) + " right now.",
      reasons: [],
      cautions: [error ? "WS2 error: " + error : "Whale System 2 data was unavailable; verify manually before entering."],
    };
  }

  const rating = ws2.calibration.lead?.rating ?? null;
  const lowRating = Boolean(ws2.calibration.lowRating || (rating !== null && rating <= 3));
  const cautions: string[] = [];

  let verdict: Ws2AlignmentVerdict;
  let label: string;
  let agrees = false;

  if (ws2.side === signal.side && ws2.status === "ENTRY READY") {
    verdict = "AGREES_READY";
    label = "AGREES · ENTRY READY";
    agrees = true;
  } else if (ws2.side === signal.side) {
    verdict = "AGREES_EARLY";
    label = "AGREES ON DIRECTION · " + ws2.status;
    agrees = true;
    cautions.push("Whale System 2 agrees on " + signal.side + " bias, but its own timing status is " + ws2.status + ".");
  } else if (ws2.side === null) {
    verdict = "NEUTRAL";
    label = "NEUTRAL · " + ws2.status;
    cautions.push("Whale System 2 sees no clear directional edge yet (" + ws2.status + ").");
  } else {
    verdict = "DISAGREES";
    label = "DISAGREES · WS2 BIAS " + ws2.side + " (" + ws2.status + ")";
    cautions.push(
      "Whale System 2 disagrees with the scanner's " +
        signal.side +
        " — WS2 favours " +
        ws2.side +
        " (" +
        ws2.status +
        "). Treat with caution.",
    );
  }

  if (lowRating && rating !== null) {
    cautions.push("Low WS2 calibrated rating (" + rating + "/10): historically weaker expectancy.");
  }
  if (ws2.calibration.weekday) {
    cautions.push(ws2.calibration.weekday.note);
  }
  for (const flag of ws2.calibration.flags) {
    cautions.push(flag);
  }

  const reasons: string[] = [
    "Whales: " + ws2.whales.verdict,
    "Top traders: " + ws2.institutions.verdict,
    "Retail crowd: " + ws2.retail.verdict,
    "Funding: " + ws2.fundingRead.verdict,
    "Open interest: " + (ws2.oi?.read ?? "UNAVAILABLE"),
    "BTC: " + ws2.btc.verdict,
  ];

  return {
    verdict,
    label,
    agrees,
    status: ws2.status,
    ws2Side: ws2.side,
    rating,
    lowRating,
    headline: ws2.headline,
    reasons,
    cautions,
  };
}


function ratingText(rating: { rating: number } | null | undefined): string {
  return rating ? rating.rating + "/10" : "unrated";
}

function entryPlanLines(signal: SignalSnapshot, ws2: Ws2Rated | null): string[] {
  const side = signal.side;
  if (ws2?.plans?.[side]) return ws2EntryPlanLines(ws2, side);
  const sideRatings = ws2?.calibration?.ratings?.[side];
  const ws2Pullback = ws2?.plans?.[side]?.pullback ?? null;
  const ws2Market = ws2?.plans?.[side]?.market ?? null;
  const zoneLow = typeof signal.entryLow === "number" && Number.isFinite(signal.entryLow) ? signal.entryLow : null;
  const zoneHigh = typeof signal.entryHigh === "number" && Number.isFinite(signal.entryHigh) ? signal.entryHigh : null;
  const zoneMid = zoneLow !== null && zoneHigh !== null ? (zoneLow + zoneHigh) / 2 : null;
  const preferredIsPullback =
    zoneMid !== null && Math.abs(signal.entry - zoneMid) <= Math.abs(zoneHigh! - zoneLow!) / 2 + Math.abs(zoneMid) * 1e-9;
  const lines: string[] = [];

  lines.push("", "📍 PULLBACK ENTRY");
  if (ws2Pullback) {
    lines.push("👉 Entry: " + formatPrice(ws2Pullback.entry));
    lines.push("• Zone: " + formatPrice(ws2Pullback.entryLow) + " – " + formatPrice(ws2Pullback.entryHigh));
    lines.push("❌ Stop: " + formatPrice(ws2Pullback.stop));
    for (const [index, tp] of ws2Pullback.targets.entries()) {
      lines.push("🎯 TP" + (index + 1) + ": " + formatPrice(tp.price) + " · " + tp.r.toFixed(2) + "R");
    }
  } else if (zoneMid !== null) {
    lines.push("👉 Entry: " + formatPrice(preferredIsPullback ? signal.entry : zoneMid));
    lines.push("• Zone: " + formatPrice(zoneLow!) + " – " + formatPrice(zoneHigh!));
    if (preferredIsPullback) {
      lines.push("❌ Stop: " + formatPrice(signal.stop));
      for (const [index, tp] of signal.targets.entries()) {
        lines.push(
          "🎯 TP" + (index + 1) + ": " + formatPrice(tp.price) + " · " + tp.rewardR.toFixed(2) + "R (" + tp.exitPct + "%)",
        );
      }
    }
  } else if (signal.setupType === "PULLBACK") {
    lines.push("👉 Entry: " + formatPrice(signal.entry));
    lines.push("❌ Stop: " + formatPrice(signal.stop));
    for (const [index, tp] of signal.targets.entries()) {
      lines.push(
        "🎯 TP" + (index + 1) + ": " + formatPrice(tp.price) + " · " + tp.rewardR.toFixed(2) + "R (" + tp.exitPct + "%)",
      );
    }
  } else {
    lines.push("• Pullback entry plan unavailable on this scan.");
  }
  lines.push(sideRatings?.pullback ? "🎓 Calibrated rating (pullback): " + ratingText(sideRatings.pullback) : "🎓 Calibrated rating (pullback): missing");

  const market = signal.marketEntry;
  lines.push("", "📍 MARKET ENTRY");
  if (market) {
    lines.push("• Status: " + market.status + " · Score " + market.score + "/100");
    lines.push("👉 Entry: " + formatPrice(market.entry));
    lines.push("❌ Stop: " + formatPrice(market.stop));
    for (const [index, tp] of market.targets.entries()) {
      lines.push("🎯 TP" + (index + 1) + ": " + formatPrice(tp.price) + " · " + tp.rewardR.toFixed(2) + "R");
    }
  } else if (ws2Market) {
    lines.push("👉 Entry: " + formatPrice(ws2Market.entry));
    lines.push("❌ Stop: " + formatPrice(ws2Market.stop));
    for (const [index, tp] of ws2Market.targets.entries()) {
      lines.push("🎯 TP" + (index + 1) + ": " + formatPrice(tp.price) + " · " + tp.r.toFixed(2) + "R");
    }
  } else {
    lines.push("👉 Entry: " + formatPrice(signal.entry));
    lines.push("❌ Stop: " + formatPrice(signal.stop));
  }
  lines.push(sideRatings?.market ? "🎓 Calibrated rating (market): " + ratingText(sideRatings.market) : "🎓 Calibrated rating (market): missing");
  lines.push("", "⚙️ Management: take half at 1.5R and move the stop to entry; close the rest at 2R.");

  return lines;
}

export function formatWs2ScannerTelegramLines(
  signal: SignalSnapshot,
  ws2: Ws2Rated | null,
  origin: string,
  error?: string,
): string[] {
  const coin = coinOfSymbol(signal.symbol);
  const assessment = assessWs2ForSignal(signal, ws2, error);
  const cleanOrigin = origin.replace(/\/$/, "");
  const sideEmoji = signal.side === "LONG" ? "🟢" : "🔴";
  const verdictEmoji =
    assessment.verdict === "AGREES_READY"
      ? "✅"
      : assessment.verdict === "AGREES_EARLY"
        ? "🟡"
        : assessment.verdict === "DISAGREES"
          ? "⚠️"
          : "⚪";

  const lines: string[] = [
    "🐋² WHALE SYSTEM 2 × BOMA SCANNER",
    coin + " · " + signal.symbol,
    sideEmoji + " " + signal.side,
    verdictEmoji + " WS2 VERDICT: " + assessment.label,
    "",
    "🧠 WHALE SYSTEM 2 ANALYSIS",
    "• Status: " + assessment.status + (assessment.ws2Side ? " · Bias " + assessment.ws2Side : " · Bias NONE"),
  ];

  if (ws2) {
    if (assessment.rating !== null) {
      lines.push(
        "• Calibrated rating: " +
          assessment.rating +
          "/10" +
          (assessment.lowRating ? " · LOW" : "") +
          (ws2.calibration.leadPlain ? " — " + ws2.calibration.leadPlain : ""),
      );
    } else {
      lines.push("• Calibrated rating: unrated (no leading WS2 side)");
    }
    lines.push("• Read: " + assessment.headline);
    lines.push(
      "• Scores: Bull " +
        ws2.scores.bullishBias +
        " · Bear " +
        ws2.scores.bearishBias +
        " · Entry(L/S) " +
        ws2.scores.longEntry +
        "/" +
        ws2.scores.shortEntry +
        " · Exhaustion " +
        ws2.scores.exhaustion +
        " · Reliability " +
        ws2.scores.reliability +
        " · Opp " +
        ws2.scores.opportunity,
    );
    for (const reason of assessment.reasons) lines.push("• " + reason);
  } else {
    lines.push("• Read: " + assessment.headline);
  }

  lines.push(
    "",
    sideEmoji + " SCANNER SETUP (" + signal.symbol + " · " + signal.side + ")",
    "• Mode: " + signal.style + " · " + signal.flexibility + " · " + signal.setupType + " (" + signal.regime + ")",
    "• Scanner scores: Rating " +
      signal.rating +
      " (" +
      signal.grade +
      ") · Score " +
      signal.score +
      " · Entry " +
      signal.entryQuality +
      " (" +
      signal.entryGrade +
      ") · Risk " +
      signal.riskBand,
    ...entryPlanLines(signal, ws2),
    "⚖️ Scanner reference R:R " +
      signal.rewardR.toFixed(2) +
      "R (net " +
      signal.netRewardR.toFixed(2) +
      "R) · Leverage " +
      signal.leverage +
      "x · Est. risk " +
      signal.riskPct.toFixed(2) +
      "% ($" +
      Math.round(signal.riskAmount) +
      ")",
    "",
    "₿ BITCOIN",
    "₿ Scanner BTC read: " + signal.btcVerdict + " — " + signal.btcRelationship,
  );

  if (assessment.cautions.length) {
    lines.push("", "🚩 CAUTIONS (signal sent with analysis — nothing blocked)");
    for (const caution of assessment.cautions) lines.push("• " + caution);
  }

  lines.push(
    "",
    "🔗 Open in Whale System 2: " + cleanOrigin + "/whales-2?coin=" + coin,
    "🔗 Open in Scanner: " + cleanOrigin + "/?pair=" + signal.symbol,
    "No order is placed. Signals only.",
  );

  return lines;
}

export function buildWs2ScannerEvent(
  signal: SignalSnapshot,
  ws2: Ws2Rated | null,
  origin: string,
  now: number,
  error?: string,
  cooldownMs = WS2_SCANNER_COOLDOWN_MS,
): TelegramEvent {
  return {
    key: ws2ScannerEventKey(signal.symbol, signal.side, now, cooldownMs),
    symbol: signal.symbol,
    lines: formatWs2ScannerTelegramLines(signal, ws2, origin, error),
  };
}
