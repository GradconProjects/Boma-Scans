"use client";
import Link from "next/link";
import { hasLoggedSignalEntry, hasUsableEntryPlan } from "@/app/lib/ws2/signal-entry";
import { useCallback, useEffect, useState } from "react";
import type { EnteredTrade } from "@/app/lib/ws2/trade-monitor";
import type { PaperTrade } from "@/app/lib/ws2/paper-trade";
import type { Ws2LogEntry } from "@/app/lib/ws2/outcomes";
import { TRADE_STORAGE_KEY, parseStoredTrades, type TrackedTrade } from "@/app/lib/chatgpt-scanner/trade-manager";
import { SIGNAL_STORAGE_KEY, parseSignalLedger, type SignalSnapshot } from "@/app/lib/chatgpt-scanner/signal-alerts";
import { fmt } from "@/app/lib/ws2/engine";
type Board={setupType?:string;hasSignalEntry?:boolean;symbol:string;coin:string;side:string|null;status:string;at:number;price:number|null};
type Data={entered:EnteredTrade[];paper:PaperTrade[];signals:Ws2LogEntry[];board:Board[]};
const tabs=["signals","monitored","entered","paper"] as const;
type Tab=typeof tabs[number];
const labels={signals:"All signals",monitored:"Monitored pairs",entered:"Entered pairs",paper:"Paper trades"};
const time=(at:number)=>new Date(at).toLocaleString("en-AU",{timeZone:"Australia/Melbourne"});
const dollars=(n:number)=>(n<0?"−$":"$")+Math.abs(n).toFixed(2);
export function TradeCentre(){
  const [tab,setTab]=useState<Tab>("signals"),[data,setData]=useState<Data|null>(null),[localTrades,setLocalTrades]=useState<TrackedTrade[]>([]);
  const [localSignals,setLocalSignals]=useState<SignalSnapshot[]>([]),[error,setError]=useState(""),[busy,setBusy]=useState(""),[query,setQuery]=useState("");
  const [coin,setCoin]=useState(""),[loading,setLoading]=useState(true),[needsLogin,setNeedsLogin]=useState(false);
  const load=useCallback(async()=>{
    try{const response=await fetch("/api/trade-centre",{cache:"no-store"}),d=await response.json();
      setNeedsLogin(response.status===401);if(!response.ok){if(response.status===401)setData(null);throw new Error(d.error||"Lists could not be loaded.");}setData(d);setError("");
    }catch(error){setError(error instanceof Error?error.message:"Lists could not be loaded.");}finally{setLoading(false);}
    try{setLocalTrades(parseStoredTrades(localStorage.getItem(TRADE_STORAGE_KEY)));setLocalSignals(parseSignalLedger(localStorage.getItem(SIGNAL_STORAGE_KEY)).notifications);}catch{/* keep cloud lists available */}
  },[]);
  useEffect(()=>{const value=new URLSearchParams(window.location.search).get("tab");if(tabs.includes(value as Tab))setTab(value as Tab);
    void load();const timer=window.setInterval(()=>void load(),30_000);const refresh=()=>void load();window.addEventListener("ws2-trades-updated",refresh);return()=>{window.clearInterval(timer);window.removeEventListener("ws2-trades-updated",refresh);};},[load]);
  async function action(id:string,action:string,paper=false){
    setBusy(id);setError("");
    try{const response=await fetch(paper?"/api/trade-centre":"/api/ws2/trades",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action,id})});
      const d=await response.json();if(!response.ok)throw new Error(d.error||"Update failed.");await load();
    }catch(error){setError(error instanceof Error?error.message:"Update failed.");}finally{setBusy("");}
  }
  const localReal=localTrades.filter(t=>t.mode!=="PAPER"),localPaper=localTrades.filter(t=>t.mode==="PAPER");
  const entered=data?.entered??[], monitored=entered.filter(t=>["ACTIVE","REVIEW"].includes(t.status)),paper=data?.paper??[];
  const filter=(symbol:string)=>symbol.toUpperCase().includes(query.trim().toUpperCase().replace("/",""));
  const signals=[
    ...(data?.signals??[]).filter(hasLoggedSignalEntry).map(s=>({id:"whale:"+s.id,symbol:s.symbol,side:s.side,status:s.status,at:s.at,entry:s.plan?.entry,source:"Whale analysis",setupType:s.setup?.type??"UNCLASSIFIED / LEGACY",note:"Saved signal; not an entered position"})),
    ...(data?.board??[]).filter(b=>b.hasSignalEntry===true).filter(b=>!(data?.signals??[]).some(s=>s.symbol===b.symbol&&s.at>=b.at)).map(b=>({id:"board:"+b.symbol,symbol:b.symbol,side:b.side,status:b.status,at:b.at,entry:b.price??undefined,source:"Latest whale reading",setupType:b.setupType??"UNCLASSIFIED / LEGACY",note:"Quote at analysis, not an entry fill"})),
    ...localSignals.filter(s=>hasUsableEntryPlan(s.side,{entry:s.entry,entryLow:s.entryLow,entryHigh:s.entryHigh,stop:s.stop,targets:s.targets})).map(s=>({id:"scanner:"+s.id,symbol:s.symbol,side:s.side,status:s.withdrawnAt?"WITHDRAWN":s.expiresAt<Date.now()?"EXPIRED":"SCANNER SIGNAL",at:s.createdAt,entry:s.entry,source:"Scanner · this device",setupType:s.setupType,note:"Saved signal; not an entered position"})),
  ].sort((a,b)=>b.at-a.at);
  const scored=paper.filter(t=>t.status==="CLOSED"),net=scored.reduce((n,t)=>n+t.grossPnl-t.fees,0),wins=scored.filter(t=>t.grossPnl-t.fees>0).length;
  return <main className="mx-auto max-w-6xl space-y-5 px-4 py-6 pb-24 text-slate-100">
    <div><h1 className="text-3xl font-bold">📋 Signals & trades</h1><p className="mt-2 text-sm text-slate-400">Every saved signal, monitored trade and recorded entry in one place. Paper trades stay separate.</p></div>
    <form action="/whales-2" className="flex flex-wrap items-end gap-3 rounded-2xl border border-emerald-300/30 bg-emerald-300/5 p-4">
      <label className="text-sm font-semibold">Add a pair to monitor or paper trade<input name="coin" required value={coin} onChange={e=>setCoin(e.target.value)} placeholder="BTC, SOL, ETH…" className="mt-2 block rounded-lg border border-white/20 bg-slate-950 px-3 py-2 text-white"/></label>
      <button className="rounded-xl bg-emerald-400 px-4 py-3 font-bold text-slate-950">Show entry plans</button>
      <p className="w-full text-xs text-slate-400">Analyse the pair, then choose “I entered — add to monitor” or “Paper trade”.</p>
    </form>
    <nav aria-label="Trade lists" className="flex flex-wrap gap-2">{tabs.map(t=><button key={t} type="button" onClick={()=>setTab(t)} aria-pressed={tab===t}
      className={"rounded-xl border px-4 py-3 text-sm font-bold "+(tab===t?"border-cyan-300 bg-cyan-300 text-slate-950":"border-white/20 text-slate-200")}>
      {labels[t]} · {!data ? (loading ? "…" : "unavailable") : t==="signals"?signals.length:t==="monitored"?monitored.length:t==="entered"?entered.length+localReal.length:paper.length+localPaper.length}</button>)}</nav>
    <div className="flex flex-wrap gap-3"><label className="text-sm">Find pair <input value={query} onChange={e=>setQuery(e.target.value)} placeholder="e.g. SOLUSDT" className="ml-2 rounded-lg border border-white/20 bg-slate-950 px-3 py-2"/></label>
      <button type="button" onClick={()=>void load()} className="rounded-lg border border-white/20 px-3 py-2 text-sm">Refresh lists</button></div>
    {loading&&!data&&<p role="status">Loading saved trades…</p>}
    {error&&<p role="alert" className="rounded-xl border border-amber-300/30 p-3 text-amber-100">{error} {needsLogin&&<Link href="/login" className="underline">Sign in to see your saved monitors</Link>}</p>}
    {tab==="signals"&&<><p className="text-xs text-slate-400">Includes retained whale history (up to 800 saved readings), latest whale-board rows and saved scanner signals on this device. Only readings with usable entry, stop and target levels are shown; valid waiting setups remain visible.</p>
      <div className="space-y-2">{signals.filter(s=>filter(s.symbol)).map(s=><article key={s.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 p-4">
        <div><p className="mb-1 text-sm font-black tracking-wide text-cyan-200">{s.setupType}</p><p className="font-bold">{s.symbol} · {s.side??"NO DIRECTION"} · {s.status}</p><p className="mt-1 text-xs text-slate-400">{s.source} · {time(s.at)} · {s.note}</p>{s.entry&&<p className="mt-1 font-mono text-sm">Reference {fmt(s.entry)}</p>}</div>
        <Link href={"/whales-2?coin="+encodeURIComponent(s.symbol)} className="rounded-lg bg-cyan-300 px-3 py-2 text-sm font-bold text-slate-950">View plans / add monitor / paper</Link>
      </article>)}{!signals.length&&data&&<p>No saved signals yet. Run a scan or analyse a pair.</p>}</div></>}
    {tab==="monitored"&&data&&<><p className="text-xs text-slate-400">Active: {monitored.filter(t=>t.status==="ACTIVE").length} · Needs review: {monitored.filter(t=>t.status==="REVIEW").length} · Paused: {entered.filter(t=>t.status==="PAUSED").length}. Remove stops alerts only. It preserves your entered-trade record and never closes an exchange position.</p>
      {monitored.filter(t=>filter(t.symbol)).map(t=><article key={t.id} className="mt-3 space-y-2 rounded-xl border border-cyan-300/20 p-4">
        <p className="font-bold">{t.symbol} · {t.side} · {t.kind.toUpperCase()} · {t.status==="REVIEW"?"Needs review · alerts paused":"Monitoring · alerts active"}</p>
        <p className="font-mono text-sm">Entry {fmt(t.entry)} · Stop {fmt(t.stop)} · {t.targets.map((v,i)=>"TP"+(i+1)+" "+fmt(v.price)).join(" · ")}</p>
        <p className="text-sm text-cyan-100">Latest price: {t.lastPrice ? fmt(t.lastPrice) : "awaiting first check"} · {t.checkedAt===t.enteredAt ? "Waiting for first scheduled check" : "Last checked: "+time(t.checkedAt)}</p>
        <p className="text-xs text-slate-400">Started {time(t.enteredAt)} · {t.seen.length} milestones observed · Midpoint, TP and stop alerts</p>
        {[t.error,t.deliveryError,t.notice].filter(Boolean).map((message,i)=><p key={i} className="text-xs text-amber-200">{message}</p>)}
        <button type="button" disabled={busy===t.id} onClick={()=>void action(t.id,"pause")} className="rounded-lg border border-rose-300/40 px-3 py-2 text-sm">Remove from monitor</button>
      </article>)}{entered.filter(t=>t.status==="PAUSED"&&filter(t.symbol)).map(t=><article key={t.id} className="mt-3 space-y-2 rounded-xl border border-white/20 p-4"><p className="font-bold">{t.symbol} · {t.side} · {t.kind.toUpperCase()} · Paused</p><p className="text-sm">Entry {fmt(t.entry)} · Stop {fmt(t.stop)} · Alerts off</p><button type="button" disabled={busy===t.id} onClick={()=>void action(t.id,"resume")} className="rounded-lg bg-emerald-400 px-3 py-2 text-sm font-bold text-slate-950">Add back to monitor</button></article>)}{!monitored.length&&!entered.some(t=>t.status==="PAUSED")&&<p className="text-slate-400">No monitored pairs. Use “Show entry plans” above to add one.</p>}</>}
    {tab==="entered"&&data&&<><p className="text-xs text-slate-400">Whale entries are cloud-saved. Scanner entries below are from this browser’s existing journal; paper entries are labelled separately.</p>
      {entered.filter(t=>filter(t.symbol)).map(t=><article key={t.id} className="mt-3 space-y-2 rounded-xl border border-white/10 p-4">
        <p className="font-bold">{t.symbol} · {t.side} · {t.kind.toUpperCase()} · {t.status==="PAUSED"?"Not monitored":t.status}</p>
        <p className="text-sm">Recorded entry {fmt(t.entry)} · {time(t.enteredAt)} · Whale plan</p>
        <div className="flex flex-wrap gap-2">{t.status==="PAUSED"&&<button disabled={busy===t.id} onClick={()=>void action(t.id,"resume")} className="rounded-lg bg-emerald-400 px-3 py-2 text-sm font-bold text-slate-950">Add back to monitor</button>}
        {["ACTIVE","REVIEW"].includes(t.status)&&<button disabled={busy===t.id} onClick={()=>void action(t.id,"pause")} className="rounded-lg border border-white/20 px-3 py-2 text-sm">Remove from monitor</button>}
        {t.status!=="CLOSED"&&<button disabled={busy===t.id} onClick={()=>void action(t.id,"close")} className="rounded-lg border border-white/20 px-3 py-2 text-sm">I closed this trade</button>}</div>
      </article>)}
      {localReal.filter(t=>filter(t.symbol)).map(t=><article key={"local:"+t.id} className="mt-3 rounded-xl border border-white/10 p-4"><p className="font-bold">{t.symbol} · {t.side} · {t.status} · {t.mode==="PAPER"?"SCANNER PAPER":"SCANNER MANUAL"}</p>
        <p className="mt-1 text-sm text-slate-400">Entry {fmt(t.entryPrice)} · {time(t.openedAt)} · This device</p><Link href="/#trade-manager" className="mt-2 inline-block text-sm text-cyan-200 underline">Manage in scanner journal</Link></article>)}
      {!entered.length&&!localReal.length&&<p>No recorded entries yet.</p>}</>}
    {tab==="paper"&&<><div className="rounded-xl border border-violet-300/30 bg-violet-300/5 p-4"><p className="font-bold">🧪 Virtual forward test · no real orders</p>
      <p className="mt-2 text-sm">{scored.length} closed · {wins} wins · Model net P&L {dollars(net)}</p>
      <p className="mt-2 text-xs leading-5 text-slate-400">Uses complete one-minute candles after submission. Market fills at the next eligible minute’s open; pullbacks wait for the zone. Stops win same-candle conflicts. Fees and configured slippage are included; funding and order-book fill limits are excluded. These are simulated results, not historical backtests or proof of profitability.</p></div>
      {localPaper.filter(t=>filter(t.symbol)).map(t=><article key={"local-paper:"+t.id} className="mt-3 rounded-xl border border-violet-300/20 p-4"><p className="font-bold">SCANNER PAPER · {t.symbol} · {t.side} · {t.status}</p><p className="text-xs text-slate-400">This device · legacy gross P&amp;L {dollars(t.realizedPnl)} · excluded from whale paper totals</p><Link href="/#trade-manager" className="text-cyan-200 underline">Manage in scanner journal</Link></article>)}
      {paper.filter(t=>filter(t.symbol)).map(t=><article key={t.id} className="mt-3 space-y-2 rounded-xl border border-violet-300/20 p-4"><p className="font-bold">PAPER · {t.symbol} · {t.side} · {t.kind.toUpperCase()} · {t.status}</p>
        <p className="text-sm">Entry {fmt(t.entry)} · Stop {fmt(t.stop)} · Gross {dollars(t.grossPnl)} · Fees {dollars(t.fees)} · Model realised net {dollars(t.grossPnl-t.fees)}</p>
        <p className="text-xs text-slate-400">{time(t.createdAt)} · {t.reason??"Waiting for next scheduled price check"}{t.error?" · "+t.error:""}</p>
        {["WAITING","OPEN","REVIEW"].includes(t.status)&&<button disabled={busy===t.id} onClick={()=>void action(t.id,"paper-close",true)} className="rounded-lg border border-white/20 px-3 py-2 text-sm">{t.status==="OPEN"?"Close paper trade at fresh price":"Cancel paper trade"}</button>}
      </article>)}{!paper.length&&!localPaper.length&&<p>No paper trades yet. Show a pair’s entry plans and choose Paper trade.</p>}</>}
  </main>;
}

