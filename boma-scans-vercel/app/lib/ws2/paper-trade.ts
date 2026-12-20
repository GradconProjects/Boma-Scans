import type { TradePlan, PriceWindow } from "./trade-monitor";
export type PaperTrade = {
  id: string; planId: string; symbol: string; side: "LONG" | "SHORT"; kind: "pullback" | "market";
  status: "WAITING" | "OPEN" | "CLOSED" | "CANCELLED" | "REVIEW";
  createdAt: number; checkedAt: number; attemptedAt?: number; filledAt?: number; closedAt?: number;
  entryLow: number; entryHigh: number; entry: number; stop: number; quantity: number;
  targets: Array<{ price: number; exitPct: number }>; nextTarget: number; remaining: number;
  grossPnl: number; fees: number; riskUsd: number; feePct: number; slippagePct: number; lastPrice?: number;
  reason?: string; error?: string;
};
export function createPaperTrade(plan: TradePlan, kind: "pullback" | "market", now: number, feePct: number, slippagePct: number): PaperTrade {
  const lv = plan.plans[kind], dir = plan.side === "LONG" ? 1 : -1;
  if (now < plan.at || now - plan.at > 86_400_000) throw new Error("Signal is over 24 hours old. Analyse again.");
  if (!lv || !lv.targets.length || ![lv.entry, lv.stop, lv.size.qty, lv.size.riskUsd].every(x => Number.isFinite(x) && x > 0)
    || dir * (lv.entry - lv.stop) <= 0 || lv.targets.some((t,i,a) => !Number.isFinite(t.price) || dir * (t.price - (i ? a[i-1].price : lv.entry)) <= 0
      || !Number.isFinite(t.exitPct) || t.exitPct! <= 0) || Math.abs(lv.targets.reduce((n,t)=>n+t.exitPct!,0)-100)>0.01) {
    throw new Error("Paper trading needs a valid saved plan with complete exit allocations.");
  }
  if (![feePct,slippagePct].every(n=>Number.isFinite(n)&&n>=0&&n<=1)) throw new Error("Invalid simulation costs.");
  return {id:plan.id+(kind==="pullback"?"p":"m"),planId:plan.id,symbol:plan.symbol,side:plan.side,kind,status:"WAITING",
    createdAt:now,checkedAt:now,entryLow:lv.entryLow,entryHigh:lv.entryHigh,entry:lv.entry,stop:lv.stop,quantity:lv.size.qty,
    targets:lv.targets.map(t=>({price:t.price,exitPct:t.exitPct!})),nextTarget:0,remaining:1,grossPnl:0,fees:0,riskUsd:lv.size.riskUsd,feePct,slippagePct};
}
export function closePaperAt(trade: PaperTrade, price: number, now: number, reason: string): PaperTrade {
  if (trade.status!=="OPEN") return trade;
  if (!(price>0) || !Number.isFinite(price)) throw new Error("Fresh exit price unavailable.");
  const dir=trade.side==="LONG"?1:-1, exit=price*(1-dir*trade.slippagePct/100),qty=trade.quantity*trade.remaining;
  return {...trade,status:"CLOSED",closedAt:now,remaining:0,lastPrice:price,reason,
    grossPnl:trade.grossPnl+dir*(exit-trade.entry)*qty,fees:trade.fees+exit*qty*trade.feePct/100};
}
/** Minute-candle forward simulation, not historical replay or an exchange execution.
 * Market fills at the first complete post-submission minute's open; pullbacks wait for their zone.
 * A stop and TP in the same candle is always scored stop first, including the fill candle.
 */
export function evaluatePaperTrade(trade: PaperTrade, window: PriceWindow, now: number): PaperTrade {
  if (!["WAITING","OPEN"].includes(trade.status)) return trade;
  if (!Number.isFinite(window.at)||Math.abs(now-window.at)>60_000||!Number.isFinite(window.price)||window.price<=0)
    return {...trade,error:"Fresh price unavailable; simulation will retry."};
  if (window.gap) return {...trade,status:"REVIEW",reason:"History gap: excluded from scored results. Review or cancel this simulation."};
  let next: PaperTrade={...trade,error:undefined,lastPrice:window.price};
  const start=Math.ceil(trade.createdAt/60_000)*60_000;
  const candles=window.candles.filter(c=>c.time>=start&&c.time>=trade.checkedAt&&c.time+60_000<=window.at)
    .sort((a,b)=>a.time-b.time);
  const dir=trade.side==="LONG"?1:-1;
  for (const c of candles) {
    if(c.time>Math.max(start,Math.ceil(next.checkedAt/60_000)*60_000))return {...next,status:"REVIEW",reason:"Missing minute candles: excluded from scored results."};
    const bar=c as typeof c & {open?:number;close?:number};
    if (![bar.open,bar.close,c.high,c.low].every(v=>typeof v==="number"&&Number.isFinite(v)&&v>0)
      || c.low>c.high || bar.open!<c.low || bar.open!>c.high || bar.close!<c.low || bar.close!>c.high) continue;
    if (next.status==="WAITING") {
      if (c.time>next.createdAt+4*3_600_000) return {...next,status:"CANCELLED",reason:"Entry not filled within four hours."};
      const touched=c.low<=next.entryHigh&&c.high>=next.entryLow;
      if (next.kind==="pullback"&&!touched) {
        if (dir===1?c.low<=next.stop:c.high>=next.stop) return {...next,status:"CANCELLED",reason:"Stop touched before entry."};
        next.checkedAt=c.time+60_000;continue;
      }
      const fill=next.kind==="market"?bar.open!*(1+dir*next.slippagePct/100):(dir===1?next.entryHigh:next.entryLow);
      if (dir*(fill-next.stop)<=0||dir*(next.targets[0].price-fill)<=0) return {...next,status:"CANCELLED",reason:"Price passed this plan's stop or TP1 before simulated entry."};
      next={...next,status:"OPEN",entry:fill,filledAt:c.time,fees:fill*next.quantity*next.feePct/100};
    }
    const stopTouched=dir===1?c.low<=next.stop:c.high>=next.stop;
    if (stopTouched) return closePaperAt(next,dir===1?Math.min(next.stop,bar.open!):Math.max(next.stop,bar.open!),c.time+60_000,"Stop touched (conservative candle ordering)");
    while(next.nextTarget<next.targets.length&&(dir===1?c.high>=next.targets[next.nextTarget].price:c.low<=next.targets[next.nextTarget].price)){
      const target=next.targets[next.nextTarget],share=Math.min(next.remaining,target.exitPct/100),qty=next.quantity*share;
      next={...next,nextTarget:next.nextTarget+1,remaining:Math.max(0,next.remaining-share),
        grossPnl:next.grossPnl+dir*(target.price-next.entry)*qty,fees:next.fees+target.price*qty*next.feePct/100};
    }
    next.checkedAt=c.time+60_000;
    if(next.remaining<1e-8)return {...next,status:"CLOSED",remaining:0,closedAt:c.time+60_000,reason:"All saved targets reached"};
    if(c.time+60_000>=next.filledAt!+24*3_600_000)return closePaperAt(next,bar.close!,c.time+60_000,"24-hour simulation exit");
  }
  if(next.status==="WAITING"&&now-next.createdAt>4*3_600_000)return {...next,status:"CANCELLED",reason:"Entry not filled within four hours."};
  return next;
}

