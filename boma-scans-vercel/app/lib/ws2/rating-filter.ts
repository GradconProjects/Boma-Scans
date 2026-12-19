import type { Side } from "@/app/lib/ws2/engine";
import type { Rating, Ws2Rated } from "@/app/lib/ws2/rating";

/** Whale System 2 calibrated grades. 1 is worst, 10 is best. ALL keeps every result, including unrated. */
export const CALIBRATED_RATINGS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
export type CalibratedRating = (typeof CALIBRATED_RATINGS)[number];
export type RatingChoice = "ALL" | CalibratedRating;
export type RatingPlan = "either" | "pullback" | "market";
export const DEFAULT_MINIMUM_RATING: CalibratedRating = 7;

export type RatingFilter = {
  /** Minimum calibrated rating. ALL shows every result, including unrated. */
  rating: RatingChoice;
  plan: RatingPlan;
};

export const DEFAULT_RATING_FILTER: RatingFilter = { rating: DEFAULT_MINIMUM_RATING, plan: "either" };

export type RatedSnapshot = {
  rating?: number | null;
  pullbackRating?: number | null;
  marketRating?: number | null;
  side?: string | null;
};

export function parseRatingChoice(value: unknown): RatingChoice | null {
  if (value === "ALL" || value === "all") return "ALL";
  const n = typeof value === "number" ? value : Number(String(value ?? "").trim());
  return CALIBRATED_RATINGS.includes(n as CalibratedRating) ? (n as CalibratedRating) : null;
}

export function parseRatingPlan(value: unknown): RatingPlan | null {
  const plan = String(value ?? "").trim().toLowerCase();
  if (plan === "lead" || plan === "either" || plan === "both") return "either";
  return plan === "pullback" || plan === "market" ? plan : null;
}

export function normalizeRatingFilter(input: Partial<RatingFilter> | { rating?: unknown; plan?: unknown } | null | undefined): RatingFilter {
  const rating = parseRatingChoice(input?.rating) ?? DEFAULT_MINIMUM_RATING;
  const plan = parseRatingPlan(input?.plan) ?? "either";
  return { rating, plan };
}

function grade(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 1 && value <= 10 ? value : null;
}

function sideRatings(reading: Ws2Rated, side: Side | null | undefined) {
  if (!side) return { pullback: null as Rating | null, market: null as Rating | null };
  return reading.calibration?.ratings?.[side] ?? { pullback: null, market: null };
}

/** Lead, pullback and market grades stay distinct. Missing plans stay unrated; no grade is invented. */
export function calibratedRatingOf(source: Ws2Rated | RatedSnapshot, plan: "lead" | "pullback" | "market" = "lead"): number | null {
  if ("calibration" in source && source.calibration) {
    const reading = source as Ws2Rated;
    if (plan === "lead") return grade(reading.calibration.lead?.rating);
    const ratings = sideRatings(reading, reading.side);
    return grade(plan === "pullback" ? ratings.pullback?.rating : ratings.market?.rating);
  }
  const row = source as RatedSnapshot;
  if (plan === "pullback") return grade(row.pullbackRating);
  if (plan === "market") return grade(row.marketRating);
  return grade(row.rating);
}

export function planMeetsMinimum(rating: number | null, minimum: RatingChoice): boolean {
  if (minimum === "ALL") return true;
  return rating !== null && rating >= minimum;
}

export function planRatingLabel(kind: "pullback" | "market", rating: number | null, filter: RatingFilter = DEFAULT_RATING_FILTER): string {
  const chosen = normalizeRatingFilter(filter);
  if (rating === null) return "🎓 Calibrated rating (" + kind + "): missing";
  if (chosen.rating === "ALL") return "🎓 Calibrated rating (" + kind + "): " + rating + "/10";
  return rating >= chosen.rating
    ? "🎓 Calibrated rating (" + kind + "): " + rating + "/10 · meets minimum " + chosen.rating + "/10"
    : "🎓 Calibrated rating (" + kind + "): " + rating + "/10 · below minimum " + chosen.rating + "/10 · not treated as passing";
}

/**
 * A result is kept when the chosen plan's own calibrated rating meets the minimum.
 * Default "either": keep the analysis if pullback or market is at least the minimum.
 * A missing rating is never treated as 7 or higher.
 */
export function matchesRatingFilter(source: Ws2Rated | RatedSnapshot | null | undefined, filter: RatingFilter): boolean {
  const chosen = normalizeRatingFilter(filter);
  if (chosen.rating === "ALL") return true;
  if (!source) return false;
  const pullback = calibratedRatingOf(source, "pullback");
  const market = calibratedRatingOf(source, "market");
  if (chosen.plan === "pullback") return planMeetsMinimum(pullback, chosen.rating);
  if (chosen.plan === "market") return planMeetsMinimum(market, chosen.rating);
  return planMeetsMinimum(pullback, chosen.rating) || planMeetsMinimum(market, chosen.rating);
}

export function filterByRating<T>(items: T[], ratingOf: (item: T) => Ws2Rated | RatedSnapshot | null | undefined, filter: RatingFilter): T[] {
  const chosen = normalizeRatingFilter(filter);
  if (chosen.rating === "ALL") return items;
  return items.filter(item => matchesRatingFilter(ratingOf(item), chosen));
}

/** Automatic, scanner and manual Telegram reports use the saved minimum. Default 7/10. */
export function shouldDeliverRatedReport(source: Ws2Rated | RatedSnapshot, _sourceKind: "manual" | "automatic" | "scanner", filter: RatingFilter): boolean {
  return matchesRatingFilter(source, filter);
}

export function ratingFilterLabel(filter: RatingFilter): string {
  const chosen = normalizeRatingFilter(filter);
  if (chosen.rating === "ALL") return "All calibrated ratings, including unrated";
  const plan = chosen.plan === "either" ? "pullback or market" : chosen.plan;
  return "minimum " + chosen.rating + "/10 · " + plan;
}

export function ratingKeyboard(filter: RatingFilter = DEFAULT_RATING_FILTER) {
  const chosen = normalizeRatingFilter(filter);
  const mark = (active: boolean, text: string) => (active ? "• " : "") + text;
  return {
    inline_keyboard: [
      [{ text: mark(chosen.rating === "ALL", "All ratings"), callback_data: "rating:ALL" }, { text: mark(chosen.rating === 7, "Default 7/10"), callback_data: "rating:7" }],
      CALIBRATED_RATINGS.slice(0, 5).map(n => ({ text: mark(chosen.rating === n, "Min " + n), callback_data: "rating:" + n })),
      CALIBRATED_RATINGS.slice(5).map(n => ({ text: mark(chosen.rating === n, "Min " + n), callback_data: "rating:" + n })),
      [
        { text: mark(chosen.plan === "either", "Either plan"), callback_data: "rplan:either" },
        { text: mark(chosen.plan === "pullback", "Pullback"), callback_data: "rplan:pullback" },
        { text: mark(chosen.plan === "market", "Market"), callback_data: "rplan:market" },
      ],
    ],
  };
}

export function ratingFilterSummary(filter: RatingFilter): string {
  const chosen = normalizeRatingFilter(filter);
  const delivery = chosen.rating === "ALL"
    ? "Automatic Telegram sends every completed whale analysis, including waiting, non-entry, opposing-direction and unrated reports."
    : "Automatic Telegram sends a completed analysis only when the chosen plan rating meets this minimum. Pullback and market are judged separately. A missing rating is not treated as " + chosen.rating + "/10. If neither plan meets the minimum, the report is not sent.";
  return "🎓 CALIBRATED RATING FILTER\nShowing: " + ratingFilterLabel(chosen) + "\nDefault minimum is 7/10 until you choose otherwise.\n\n" + delivery + "\n\nChoose a minimum from 1 to 10, or All ratings.";
}
