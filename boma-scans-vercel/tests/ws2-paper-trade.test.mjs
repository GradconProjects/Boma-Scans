import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import Module, { createRequire } from "node:module";
import ts from "typescript";
const require=createRequire(import.meta.url),file=fileURLToPath(new URL("../app/lib/ws2/paper-trade.ts",import.meta.url)),m=new Module(file);m.require=require;
m._compile(ts.transpileModule(readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);
const {createPaperTrade,evaluatePaperTrade,closePaperAt}=m.exports;
const NOW=60_000,plan={id:"a".repeat(24),at:NOW,symbol:"TESTUSDT",side:"LONG",plans:{
 pullback:{entry:100,entryLow:99,entryHigh:101,stop:90,targets:[{price:110,exitPct:50},{price:120,exitPct:50}],size:{qty:1,riskUsd:10}},
 market:{entry:100,entryLow:99,entryHigh:101,stop:90,targets:[{price:110,exitPct:50},{price:120,exitPct:50}],size:{qty:1,riskUsd:10}},
}};
const make=(p=plan,kind="pullback",fees=0,slip=0)=>createPaperTrade(p,kind,NOW,fees,slip);
const bar=(time,open,high,low,close)=>({time,open,high,low,close});
const check=(trade,candles,at=180000,price=100,gap=false)=>evaluatePaperTrade(trade,{at,price,candles,gap},at);
test("Paper pullbacks wait for a post-submission zone touch, without changing a real record",()=>{
 const t=make();assert.equal(check(t,[bar(0,100,120,80,100)]).status,"WAITING");
 const wait=check(t,[bar(60000,105,107,103,105)],120000,105);assert.equal(wait.status,"WAITING");
 const fill=check(wait,[bar(120000,103,104,100,102)]);assert.equal(fill.status,"OPEN");assert.equal(fill.entry,101);
 assert.equal(t.status,"WAITING");assert.equal(plan.plans.pullback.entry,100);
});
test("Fill-candle stop wins over TP; there are no free entry-candle winners",()=>{
 const t=check(make(),[bar(60000,100,125,85,100)],120000);
 assert.equal(t.status,"CLOSED");assert.match(t.reason,/Stop/);assert.equal(t.grossPnl,-11);
});
test("Paper exit allocations, fees and adverse stop slippage are accounted once",()=>{
 const first=check(make(plan,"market",0.1,0),[bar(60000,100,111,99,110)],120000,110);
 assert.equal(first.remaining,0.5);assert.equal(first.grossPnl,5);assert.equal(first.fees,0.155);
 const repeated=check(first,[bar(60000,100,111,99,110)],120000,110);assert.equal(repeated.grossPnl,5);
 const done=check(first,[bar(120000,110,121,109,120)],180000,120);
 assert.equal(done.status,"CLOSED");assert.equal(done.grossPnl,15);assert.ok(Math.abs(done.fees-0.215)<1e-10);
 const stopped=check(make(plan,"market",0,1),[bar(60000,100,102,85,95)],120000,95);
 assert.equal(stopped.entry,101);assert.ok(Math.abs(stopped.grossPnl+11.9)<1e-8);
});
test("SHORT paper trades use opposite price crossings and exact frozen allocations",()=>{
 const short={...plan,side:"SHORT",plans:{pullback:{...plan.plans.pullback,stop:110,targets:[{price:90,exitPct:50},{price:80,exitPct:50}]},market:null}};
 const done=check(make(short),[bar(60000,100,101,79,80)],120000,80);
 assert.equal(done.status,"CLOSED");assert.equal(done.entry,99);assert.equal(done.grossPnl,14);
});
test("Paper simulations cancel unfilled/invalid plans and flag gaps rather than inventing returns",()=>{
 assert.throws(()=>make({...plan,plans:{pullback:{...plan.plans.pullback,targets:[{price:110}]} }}),/allocations/);
 assert.throws(()=>createPaperTrade(plan,"market",NOW+86400001,0,0),/24 hours/);
 const gap=check(make(),[],120000,100,true);assert.equal(gap.status,"REVIEW");
 const missing=check(make(),[bar(120000,100,101,99,100)],180000,100);assert.equal(missing.status,"REVIEW");
 const expired=check(make(),[],NOW+5*3600000,100);assert.equal(expired.status,"CANCELLED");
 const gappedMarket=check(make(plan,"market"),[bar(60000,121,125,120,123)],120000,123);assert.equal(gappedMarket.status,"CANCELLED");
});
test("Manual paper close cannot affect closed/cancelled trades and charges the remaining size",()=>{
 const opened=check(make(plan,"market",0.1),[bar(60000,100,105,99,104)],120000,104);
 const closed=closePaperAt(opened,105,121000,"Manual paper exit");assert.equal(closed.grossPnl,5);assert.equal(closed.fees,0.20500000000000002);
 assert.deepEqual(closePaperAt(closed,1,122000,"again"),closed);
});

