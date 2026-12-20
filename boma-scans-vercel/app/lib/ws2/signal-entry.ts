type Side = "LONG" | "SHORT";
type Plan = { entry?: number; entryLow?: number; entryHigh?: number; stop?: number; targets?: Array<number | { price: number }> };
const excluded = new Set(["DATA UNAVAILABLE", "NO TRADE", "WATCHING", "INVALIDATED", "EXPIRED", "MISSED ENTRY"]);
export function hasUsableEntryPlan(side: unknown, plan: Plan | null | undefined): boolean {
  if ((side !== "LONG" && side !== "SHORT") || !plan) return false;
  const entry=plan.entry,stop=plan.stop,low=plan.entryLow??entry,high=plan.entryHigh??entry;
  if (![entry,stop,low,high].every(n=>typeof n==="number"&&Number.isFinite(n)&&n>0) || low!>high! || entry!<low! || entry!>high!) return false;
  const sign=side==="LONG"?1:-1;
  if (sign*(entry!-stop!)<=0 || (side==="LONG"?stop!>=low!:stop!<=high!) || !Array.isArray(plan.targets) || !plan.targets.length) return false;
  let prior=side==="LONG"?high!:low!;
  for(const t of plan.targets){const price=typeof t==="number"?t:t?.price;if(!Number.isFinite(price)||price<=0||sign*(price-prior)<=0)return false;prior=price;}
  return true;
}
export function hasSignalEntry(value: unknown): boolean {
  const r=value as {side?:Side|null;status?:string;plans?:Partial<Record<Side,{pullback?:Plan|null;market?:Plan|null}>>;levels?:{pullback?:Plan|null;market?:Plan|null}}|null;
  if (!r || (r.side!=="LONG" && r.side!=="SHORT") || excluded.has(r.status??"")) return false;
  const plans=r.plans?.[r.side]??r.levels;
  return hasUsableEntryPlan(r.side,plans?.pullback)||hasUsableEntryPlan(r.side,plans?.market);
}
export function hasLoggedSignalEntry(value: unknown): boolean {
  const r=value as {side?:unknown;status?:string;plan?:Plan|null}|null;
  return !!r&&!excluded.has(r.status??"")&&hasUsableEntryPlan(r.side,r.plan);
}

