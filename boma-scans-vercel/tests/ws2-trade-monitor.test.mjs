import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import Module, { createRequire } from "node:module";
import ts from "typescript";
import { PGlite } from "@electric-sql/pglite";
const require = createRequire(import.meta.url);
function load(rel, mocks = {}) {
  const file = fileURLToPath(new URL("../" + rel, import.meta.url)), mod = new Module(file);
  mod.require = id => id in mocks ? mocks[id] : require(id);
  mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, file);
  return mod.exports;
}
const logic = load("app/lib/ws2/trade-monitor.ts");
const entryGate = load("app/lib/ws2/signal-entry.ts");
const now = Date.now(), minute = Math.ceil(now / 60000) * 60000;
const levels = (entry, stop, prices) => ({ entry, stop, targets: prices.map((price, i) => ({ price, exitPct: [50,30,20][i] })), size:{qty:1,riskUsd:10} });
const plan = { id: "a".repeat(24), symbol: "SOLUSDT", side: "LONG", at: now, plans: {
  pullback: levels(100, 90, [110,120,130]), market: levels(105,95,[115,125,135]),
} };
const open = (p = plan, kind = "pullback", fill) => logic.enterPlan(p, kind, fill, now);
const evaluate = (trade, price, candles = [], at = now + 1000) => logic.evaluateEnteredTrade(trade, { at, price, candles }, at);

test("Entry records the selected plan and actual fill without mutating signal levels", () => {
  const a = open(plan, "pullback", 102), b = open(plan, "market");
  assert.equal(a.entry, 102); assert.equal(a.stop, 90); assert.equal(b.stop,95);
  assert.deepEqual(a.targets.map(t => t.price), [110,120,130]); assert.notEqual(a.id,b.id);
  a.targets[0].price = 999; assert.equal(plan.plans.pullback.targets[0].price,110);
  assert.throws(() => open(plan,"pullback",111), /Fill must/);
  assert.throws(() => logic.enterPlan(plan,"pullback",undefined,now+86400001), /24 hours/);
});
test("Long midpoints are emitted once and remain separate from target touches", () => {
  const first = evaluate(open(),105);
  assert.deepEqual(first.alerts.map(a => a.key),["mid-0"]);
  assert.deepEqual(evaluate(first.trade,106).alerts,[]);
  const target = evaluate(first.trade,110);
  assert.deepEqual(target.alerts.map(a=>a.key),["tp-0"]);
  const leg = evaluate(target.trade,115);
  assert.deepEqual(leg.alerts.map(a=>a.key),["mid-1"]);
  assert.match(target.alerts[0].detail,/50% of the original/);
});
test("Short progress and adverse midpoint use the opposite crossing direction", () => {
  const short = { ...plan, side:"SHORT", plans:{pullback:levels(100,110,[90,80,70]),market:null} };
  assert.deepEqual(evaluate(open(short),95).alerts.map(a=>a.key),["mid-0"]);
  assert.deepEqual(evaluate(open(short),105).alerts.map(a=>a.key),["risk-half"]);
  const final = evaluate(open(short),69);
  assert.equal(final.trade.status,"REVIEW");
  assert.equal(final.alerts.at(-1).key,"tp-2");
});
test("Only post-entry closed candles are eligible; stop wins ambiguous ranges", () => {
  const t = {...open(), enteredAt: minute+10000, checkedAt:minute+10000};
  const before = {time:minute,high:140,low:80};
  assert.deepEqual(evaluate(t,100,[before],minute+120000).alerts,[]);
  const after = {time:minute+60000,high:140,low:80};
  const e = evaluate(t,100,[after],minute+120000);
  assert.deepEqual(e.alerts.map(a=>a.key),["stop"]); assert.equal(e.trade.status,"REVIEW");
  assert.deepEqual(evaluate(e.trade,140).alerts,[]);
});
test("Stale, invalid and pre-check quotes never trigger alerts; history gaps are visible", () => {
  const t = open();
  for (const window of [{at:now-1,price:140,candles:[]},{at:now,price:NaN,candles:[]},{at:now,price:140,candles:[]}]) {
    assert.deepEqual(logic.evaluateEnteredTrade(t,window,now+120000).alerts,[]);
  }
  const gap = logic.evaluateEnteredTrade(t,{at:now+1000,price:105,candles:[],gap:true},now+1000);
  assert.match(gap.trade.notice,/missed touches/);
});
test("Closed trades ignore new price events", () => {
  assert.deepEqual(evaluate({...open(),status:"CLOSED"},140).alerts,[]);
});

// Exercise persistence, repeat taps, monitor checks and authenticated API through real Postgres SQL.
const dbModule = load("app/server/env.ts"), pg = new PGlite();
for (const sql of dbModule.POSTGRES_SCHEMA) await pg.exec(sql);
const DB = dbModule.makeDatabase(async () => async (sql,args) => {
  const result = await pg.query(dbModule.toPositional(sql),args); return {rows:result.rows,rowsAffected:result.affectedRows??0};
});
const env = {DB}, deliveries = [];
let deliveryFails = false;
let quotePrice = 100, user = {userId:"owner"};
const records = {
  readOwnerRecord: async key => (await DB.prepare("SELECT payload FROM account_records WHERE user_id=? AND record_key=?").bind("owner",key).first())?.payload??null,
  writeOwnerRecord: async (key,payload) => { await DB.prepare("INSERT INTO account_records(user_id,record_key,payload,revision,updated_at) VALUES(?,?,?,1,?) ON CONFLICT(user_id,record_key) DO UPDATE SET payload=excluded.payload,revision=account_records.revision+1,updated_at=excluded.updated_at").bind("owner",key,payload,Date.now()).run(); },
  telegramConfig:async()=>({enabled:true,chatId:"TEST_ONLY"}),
  deliverEvents:async (_config,events)=>{ deliveries.push(...events); return {sent:deliveryFails ? 0 : events.length,errors:deliveryFails ? ["simulated failure"] : [],filtered:0,duplicates:[]}; },
};
const server = load("app/server/ws2-trade-monitor.ts",{
  "@/app/lib/ws2/signal-entry":entryGate,
  "@/app/lib/ws2/engine":{fmt:String},
  "@/app/lib/ws2/trade-monitor":logic,
  "@/app/server/env":{env}, "@/app/server/owner-auth":{OWNER_ID:"owner"},
  "@/app/server/telegram-delivery":records,
  "@/app/server/market-analysis":{bars:async()=>[],marketRead:async()=>({time:Date.now(),result:{list:[{lastPrice:String(quotePrice)}]}})},
});
test("Postgres: saved-plan IDs, simultaneous taps, one-time alerts and close", async () => {
  const signal = {...plan, at:Date.now(),levels:plan.plans};
  const id = await server.registerTradePlan(signal);
  const buttons = server.enteredButtons(id,signal);
  assert.equal(buttons.length,2);
  assert.ok(buttons.every(b=>Buffer.byteLength(b.data)<64));
  const [a,b] = await Promise.all([server.startTrade(id,"pullback",101),server.startTrade(id,"pullback",102)]);
  assert.equal(a.entry,b.entry);
  assert.equal((await server.monitoredTrades()).length,1);
  quotePrice=106;
  await server.checkMonitoredTrades("https://test.local");
  assert.equal(deliveries.length,1);
  assert.match(deliveries[0].key,/^ws2:trade:/);
  await server.checkMonitoredTrades("https://test.local");
  assert.equal(deliveries.length,1);
  await server.closeTrade(a.id); quotePrice=140;
  await server.checkMonitoredTrades("https://test.local");
  assert.equal(deliveries.length,1); assert.equal((await server.monitoredTrades()).length,0);
  assert.equal((await server.startTrade(id,"pullback")).status,"CLOSED","old taps cannot resurrect a closed trade");
  assert.deepEqual(server.enteredButtons(id,{...signal,levels:{pullback:null,market:null}}),[]);
});
test("Pause and add-back preserve the entered record, levels and milestone history",async()=>{
 const signal={...plan,at:Date.now(),levels:plan.plans}; const id=await server.registerTradePlan(signal);
 const t=await server.startTrade(id,"pullback");
 const removed=await server.setTradeMonitoring(t.id,false); assert.equal(removed.status,"PAUSED");
 assert.ok((await server.allEnteredTrades()).some(x=>x.id===t.id));
 assert.ok(!(await server.monitoredTrades()).some(x=>x.id===t.id));
 const restored=await server.setTradeMonitoring(t.id,true); assert.equal(restored.status,"ACTIVE");
 assert.deepEqual(restored.targets,t.targets); assert.deepEqual(restored.seen,t.seen);assert.equal(restored.entry,t.entry);
 assert.ok(restored.monitorFrom>=t.enteredAt); await server.closeTrade(t.id);
});
const api = load("app/api/ws2/trades/route.ts",{
  "@/app/server/cron-schedule":{ensureSchedule:async()=>({ok:true})},
  "@/app/server/owner-auth":{getOwnerUser:async()=>user},
  "@/app/server/ws2-trade-monitor":server,
});
const request = (body,origin="https://test.local") => ({
  nextUrl:new URL("https://test.local/api/ws2/trades"),headers:new Headers({origin}),text:async()=>JSON.stringify(body),
});
test("Trade API rejects unauthenticated and cross-origin writes and invalid fills",async()=>{
  user=null; assert.equal((await api.POST(request({}))).status,401);
  user={userId:"owner"}; assert.equal((await api.POST(request({},"https://foreign.local"))).status,403);
  assert.equal((await api.POST(request({action:"enter",id:plan.id,kind:"pullback",fill:"100"}))).status,400);
  assert.equal((await api.POST(request({action:"enter",id:"unknown",kind:"pullback"}))).status,400);
});
test("Unconfirmed Telegram delivery remains visible after later successful price checks",async()=>{
  const signal = {...plan,at:Date.now(),levels:plan.plans};
  const id = await server.registerTradePlan(signal);
  await server.startTrade(id,"market"); quotePrice=111; deliveryFails=true;
  await server.checkMonitoredTrades("https://test.local"); deliveryFails=false;
  assert.match((await server.monitoredTrades())[0].deliveryError,/simulated failure/);
  await server.checkMonitoredTrades("https://test.local");
  assert.match((await server.monitoredTrades())[0].deliveryError,/simulated failure/);
});
test("Monitoring refuses nonpersistent fallback rather than silently losing entered trades",async()=>{
  env.DB=undefined;
  await assert.rejects(server.startTrade(plan.id,"pullback"),/connected database/);
  env.DB=DB;
});

const paperLogic=load("app/lib/ws2/paper-trade.ts");
const paperServer=load("app/server/ws2-paper-trades.ts",{
 "@/app/server/env":{env},"@/app/server/owner-auth":{OWNER_ID:"owner"},
 "@/app/server/telegram-delivery":records,
 "@/app/server/ws2-trade-monitor":{freshWindow:async()=>({at:Date.now(),price:100,candles:[]})},
 "@/app/lib/ws2/paper-trade":paperLogic,
});
const centreApi=load("app/api/trade-centre/route.ts",{
 "@/app/lib/ws2/signal-entry":entryGate,
 "@/app/server/owner-auth":{getOwnerUser:async()=>user},
 "@/app/server/ws2-trade-monitor":server,"@/app/server/ws2-paper-trades":paperServer,
 "@/app/server/ws2/store":{ws2Log:async()=>[{id:"saved-signal",symbol:"SOLUSDT",side:"LONG",status:"AWAITING PULLBACK",plan:{entry:100,stop:90,targets:[110]}}],ws2Board:async()=>({})},
 "@/app/server/cron-schedule":{ensureSchedule:async()=>({ok:true})},
});
test("Paper API persists an isolated, idempotent virtual trade and protects list/actions",async()=>{
 const signal={...plan,at:Date.now(),levels:plan.plans},id=await server.registerTradePlan(signal);
 const before=(await server.allEnteredTrades()).length;
 const created=await centreApi.POST(request({action:"paper-start",id,kind:"pullback"}));assert.equal(created.status,200);
 const trade=(await created.json()).trade;assert.equal(trade.status,"WAITING");
 await centreApi.POST(request({action:"paper-start",id,kind:"pullback"}));assert.equal((await paperServer.paperTrades()).length,1);
 assert.equal((await server.allEnteredTrades()).length,before);
 const lists=await (await centreApi.GET()).json();assert.ok(lists.signals.length);assert.equal(lists.paper.length,1);
 assert.equal((await centreApi.POST(request({action:"paper-start",id,kind:"pullback"},"https://foreign.local"))).status,403);
 assert.equal((await centreApi.POST(request({action:"paper-close",id:trade.id}))).status,200);
 assert.equal((await paperServer.paperTrades())[0].status,"CANCELLED");
 user=null;assert.equal((await centreApi.GET()).status,401);assert.equal((await centreApi.POST(request({action:"paper-close",id:trade.id}))).status,401);user={userId:"owner"};
});

test.after(async()=>pg.close());

