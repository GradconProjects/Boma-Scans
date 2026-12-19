"use client";
import { Button } from "@/components/ui/button";
import { CALIBRATED_RATINGS, DEFAULT_MINIMUM_RATING, type RatingChoice, type RatingFilter, type RatingPlan, ratingFilterLabel } from "@/app/lib/ws2/rating-filter";

const PLANS: Array<{ id: RatingPlan; label: string }> = [
  { id: "either", label: "Either plan" },
  { id: "pullback", label: "Pullback" },
  { id: "market", label: "Market" },
];

export function RatingFilterButtons({
  filter,
  onChange,
}: {
  filter: RatingFilter;
  onChange: (next: RatingFilter) => void;
}) {
  const chooseRating = (rating: RatingChoice) => onChange({ ...filter, rating });
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs font-semibold text-cyan-100">Minimum calibrated rating</p>
        <button type="button" aria-pressed={filter.rating === "ALL"} onClick={() => chooseRating("ALL")} className={"rounded-xl border px-3 py-1.5 text-xs font-bold " + (filter.rating === "ALL" ? "border-cyan-300/30 bg-cyan-300/10 text-cyan-200" : "border-white/[0.07] bg-white/[0.025] text-slate-500 hover:text-slate-200")}>All ratings</button>
        {CALIBRATED_RATINGS.map(rating => (
          <button type="button" key={rating} aria-pressed={filter.rating === rating} onClick={() => chooseRating(rating)} className={"rounded-xl border px-2.5 py-1.5 text-xs font-bold " + (filter.rating === rating ? "border-fuchsia-300/30 bg-fuchsia-300/10 text-fuchsia-100" : "border-white/[0.07] bg-white/[0.025] text-slate-500 hover:text-slate-200")}>{rating}+</button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs text-slate-400">Plan</p>
        {PLANS.map(plan => (
          <button type="button" key={plan.id} aria-pressed={filter.plan === plan.id} onClick={() => onChange({ ...filter, plan: plan.id })} className={"rounded-xl border px-3 py-1.5 text-xs font-bold " + (filter.plan === plan.id ? "border-violet-300/25 bg-violet-300/10 text-violet-200" : "border-white/[0.07] bg-white/[0.025] text-slate-500 hover:text-slate-200")}>{plan.label}</button>
        ))}
        <span className="text-xs text-slate-500">{ratingFilterLabel(filter)}. Pullback and market grades stay separate. A missing rating is not treated as {DEFAULT_MINIMUM_RATING}/10.</span>
      </div>
      {(filter.rating !== DEFAULT_MINIMUM_RATING || filter.plan !== "either") && (
        <Button type="button" size="sm" variant="outline" className="rounded-lg" onClick={() => onChange({ rating: DEFAULT_MINIMUM_RATING, plan: "either" })}>Reset to default 7/10</Button>
      )}
    </div>
  );
}
