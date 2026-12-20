import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import Module, { createRequire } from "node:module";
import ts from "typescript";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const cache = new Map();

function loadTs(relPath) {
  const full = path.resolve(ROOT, relPath);
  if (cache.has(full)) return cache.get(full).exports;
  if (full.endsWith(".json")) {
    const data = JSON.parse(readFileSync(full, "utf8"));
    cache.set(full, { exports: data });
    return data;
  }
  const mod = new Module(full);
  cache.set(full, mod);
  mod.require = (id) => {
    if (id.startsWith("@/")) {
      const target = id.slice(2);
      for (const ext of ["", ".ts", ".tsx", ".json"]) {
        try {
          const p = path.resolve(ROOT, target + ext);
          readFileSync(p);
          return loadTs(target + ext);
        } catch {
          // try next extension
        }
      }
    }
    return require(id);
  };
  const code = ts.transpileModule(readFileSync(full, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, resolveJsonModule: true, esModuleInterop: true },
  }).outputText;
  mod._compile(code, full);
  return mod.exports;
}

const filter = loadTs("app/lib/ws2/rating-filter.ts");
const plans = loadTs("app/lib/ws2/entry-plan-lines.ts");
const report = loadTs("app/lib/ws2/telegram-report.ts");
const delivery = loadTs("app/server/ws2-telegram.ts");
const calibrated = loadTs("app/lib/ws2/calibrated.ts");

function reading(overrides = {}) {
  return {
    version: "WS2-0.3",
    coin: "SOL",
    symbol: "SOLUSDT",
    at: 1,
    price: 100,
    status: "AWAITING PULLBACK",
    side: "LONG",
    headline: "Wait for a pullback.",
    scores: { bullishBias: 50, bearishBias: 20, longEntry: 40, shortEntry: 10, longSqueeze: 10, shortSqueeze: 20, exhaustion: 20, reliability: 80, opportunity: 40 },
    whales: { verdict: "UNAVAILABLE", lines: [] },
    institutions: { verdict: "UNAVAILABLE", lines: [] },
    retail: { verdict: "UNAVAILABLE", lines: [] },
    fundingRead: { verdict: "ORDINARY", lines: [] },
    oi: { read: "UNAVAILABLE" },
    btc: { verdict: "BTC mixed" },
    squeeze: { long: { stage: "LOW" }, short: { stage: "LOW" } },
    missing: ["Whale positions (no history)"],
    scoreNote: "CALIBRATED on test readings. Use this system to avoid bad trades.",
    sizing: "NOT AUTHORISED. No position size is approved until the status is ENTRY READY.",
    activate: ["Wait for the zone"],
    invalidate: ["Stop trades first"],
    explain: [],
    calibration: {
      lead: { rating: 6, avgNetR: -0.1, n: 10, won: 0.4, se: 0.1, p: 0.4 },
      leadPlain: "Lead rating 6/10.",
      lowRating: false,
      weekday: null,
      flags: ["Target ladder changed"],
      pair: null,
      ratings: {
        LONG: { pullback: { rating: 8 }, market: { rating: 5 } },
        SHORT: { pullback: { rating: 4 }, market: { rating: 3 } },
      },
    },
    plans: {
      LONG: {
        pullback: { entryLow: 99, entryHigh: 101, entry: 100, stop: 95, stopAtr: 1, targets: [{ price: 107.5, r: 1.5, source: "1.5R · close half, then stop to entry", exitPct: 50 }, { price: 110, r: 2, source: "2R · close remainder", exitPct: 50 }], weightedR: 1.75, size: { riskUsd: 40, qty: 8, notional: 800, margin: 160, estLiquidation: 80, liquidationSafe: true } },
        market: { entryLow: 100, entryHigh: 100, entry: 100, stop: 96, stopAtr: 1, targets: [{ price: 106, r: 1.5, source: "1.5R · close half, then stop to entry", exitPct: 50 }, { price: 108, r: 2, source: "2R · close remainder", exitPct: 50 }], weightedR: 1.75, size: { riskUsd: 40, qty: 10, notional: 1000, margin: 200, estLiquidation: 80, liquidationSafe: true } },
      },
      SHORT: { pullback: null, market: null },
    },
    levels: { pullback: null, market: null },
    ...overrides,
  };
}

test("default minimum is 7/10 and All ratings is an explicit choice", () => {
  assert.equal(filter.DEFAULT_RATING_FILTER.rating, 7);
  assert.equal(filter.normalizeRatingFilter({}).rating, 7);
  assert.equal(filter.parseRatingChoice("ALL"), "ALL");
  assert.equal(filter.parseRatingChoice("7"), 7);
  assert.equal(filter.parseRatingChoice("11"), null);
});

test("pullback and market ratings are judged separately against the minimum", () => {
  const row = reading();
  assert.equal(filter.calibratedRatingOf(row, "pullback"), 8);
  assert.equal(filter.calibratedRatingOf(row, "market"), 5);
  assert.equal(filter.matchesRatingFilter(row, { rating: 7, plan: "either" }), true, "pullback 8 keeps the analysis");
  assert.equal(filter.matchesRatingFilter(row, { rating: 7, plan: "pullback" }), true);
  assert.equal(filter.matchesRatingFilter(row, { rating: 7, plan: "market" }), false, "market 5 does not meet 7");
  assert.equal(filter.matchesRatingFilter(row, { rating: 9, plan: "either" }), false);
  const missing = reading({ calibration: { ...reading().calibration, ratings: { LONG: { pullback: null, market: null }, SHORT: { pullback: null, market: null } } } });
  assert.equal(filter.matchesRatingFilter(missing, { rating: 7, plan: "either" }), false, "a missing rating is not treated as 7");
  assert.equal(filter.matchesRatingFilter(missing, { rating: "ALL", plan: "either" }), true);
  assert.equal(filter.matchesRatingFilter(null, { rating: 7, plan: "either" }), false);
});

test("choosing a minimum filters lists, and All ratings restores unrated results", () => {
  const rows = [
    { symbol: "AAAUSDT", pullbackRating: 8, marketRating: 4 },
    { symbol: "BBBUSDT", pullbackRating: 6, marketRating: 9 },
    { symbol: "CCCUSDT", pullbackRating: null, marketRating: null },
  ];
  assert.deepEqual(filter.filterByRating(rows, row => row, { rating: 7, plan: "either" }).map(row => row.symbol), ["AAAUSDT", "BBBUSDT"]);
  assert.deepEqual(filter.filterByRating(rows, row => row, { rating: 7, plan: "pullback" }).map(row => row.symbol), ["AAAUSDT"]);
  assert.deepEqual(filter.filterByRating(rows, row => row, { rating: 7, plan: "market" }).map(row => row.symbol), ["BBBUSDT"]);
  assert.equal(filter.filterByRating(rows, row => row, { rating: "ALL", plan: "either" }).length, 3);
});

test("Telegram keyboard offers every minimum, All ratings, and separate plan choices", () => {
  const keyboard = filter.ratingKeyboard({ rating: 7, plan: "either" });
  const data = keyboard.inline_keyboard.flat().map(button => button.callback_data);
  assert.ok(data.includes("rating:ALL"));
  assert.ok(data.includes("rating:7"));
  assert.ok(data.includes("rating:10"));
  assert.ok(data.includes("rplan:pullback"));
  assert.ok(data.includes("rplan:market"));
  assert.match(filter.ratingFilterSummary({ rating: 7, plan: "either" }), /minimum 7\/10/);
  assert.match(filter.ratingFilterSummary({ rating: "ALL", plan: "either" }), /regardless of calibrated rating/);
  assert.equal(filter.shouldDeliverRatedReport(reading({ side: null }), "scanner", { rating: 7, plan: "either" }), false);
});

test("scanner Telegram delivery sends analysed reports even when the saved minimum is 7/10", async () => {
  const events = [];
  const kept = reading();
  const dropped = reading({
    symbol: "WIFUSDT",
    coin: "WIF",
    calibration: { ...reading().calibration, ratings: { LONG: { pullback: { rating: 6 }, market: { rating: 4 } }, SHORT: { pullback: null, market: null } } },
  });
  const unrated = reading({
    symbol: "BTCUSDT",
    coin: "BTC",
    side: null,
    calibration: { ...reading().calibration, lead: null, ratings: { LONG: { pullback: null, market: null }, SHORT: { pullback: null, market: null } } },
  });
  const result = await delivery.sendWs2Analyses([kept, dropped, unrated], "https://example.com", "scanner", {
    telegramConfig: async () => ({ enabled: true, chatId: "12345" }),
    loadRatingFilter: async () => ({ rating: 7, plan: "either" }),
    loadCooldown: async () => ({}),
    saveCooldown: async () => {},
    ws2RatedLines: (item, chosen) => report.formatWs2TelegramReport(item, "scanner", chosen),
    deliverEvents: async (_config, batch) => {
      events.push(...batch);
      return { sent: batch.length, errors: [], filtered: 0 };
    },
  });
  assert.equal(result.sent, 2);
  assert.equal(result.skipped, 1);
  assert.deepEqual(events.map(event => event.symbol), ["SOLUSDT", "WIFUSDT"]);
  const text = events[0].lines.join("\n");
  assert.match(text, /📍 PULLBACK ENTRY/);
  assert.match(text, /📍 MARKET ENTRY/);
  assert.doesNotMatch(text, /Calibrated rating/);
  assert.match(text, /AWAITING PULLBACK/);
  assert.match(events[1].lines.join("\n"), /WIF · WIFUSDT/);
  assert.match(text, /⚠️ Missing data:/);
  assert.doesNotMatch(text, /WAIT FOR|MISSING DATA|Open in app|Whale analysis report/);
});

test("All ratings does not bypass missing signal entries", async () => {
  const events = [];
  const unrated = reading({ side: null, calibration: { ...reading().calibration, lead: null, ratings: { LONG: { pullback: null, market: null }, SHORT: { pullback: null, market: null } } } });
  const result = await delivery.sendWs2Analyses([unrated], "https://example.com", "scanner", {
    telegramConfig: async () => ({ enabled: true, chatId: "12345" }),
    loadRatingFilter: async () => ({ rating: "ALL", plan: "either" }),
    loadCooldown: async () => ({}),
    saveCooldown: async () => {},
    ws2RatedLines: item => [item.status],
    deliverEvents: async (_config, batch) => {
      events.push(...batch);
      return { sent: batch.length, errors: [], filtered: 0 };
    },
  });
  assert.equal(result.sent, 0);
  assert.equal(events.length, 0);
});

test("formatted whale report keeps both plans, missing ratings, and emoji block headings", () => {
  const lines = plans.ws2EntryPlanLines(reading(), "LONG", { rating: 7, plan: "either" });
  const text = lines.join("\n");
  assert.match(text, /📍 PULLBACK ENTRY \(LONG\)/);
  assert.match(text, /👉 Entry /);
  assert.match(text, /❌ Stop /);
  assert.match(text, /🎯 TP1 /);
  assert.match(text, /🎯 TP2 /);
  assert.match(text, /💰 If it activates \(LONG\): risk \$40.00/);
  assert.match(text, /🎯 TP1 107\.500/);
  assert.match(text, /🎯 TP2 110\.000/);
  assert.doesNotMatch(text, /1\.5R · 1\.5R/);
  assert.doesNotMatch(text, /2R · 2R/);
  assert.match(text, /TP1: \+7\.50% · 1\.50R · close 50\.0%/);
  assert.ok(Math.abs(plans.targetMovePct("SHORT", 100, 94) - 6) < 1e-10);
  assert.ok(Math.abs(plans.targetMovePct("LONG", 100, 107) - 7) < 1e-10);
  assert.match(text, /below minimum 7\/10/);
  const missing = plans.ws2EntryPlanLines(reading({
    calibration: { ...reading().calibration, ratings: { LONG: { pullback: null, market: { rating: 9 } }, SHORT: { pullback: null, market: null } } },
  }), "LONG", { rating: 7, plan: "either" }).join("\n");
  assert.match(missing, /Calibrated rating \(pullback\): missing/);
  assert.doesNotMatch(missing, /Model rating/);
  const full = report.formatWs2TelegramReport(reading(), "manual", { rating: 7, plan: "either" }).join("\n");
  assert.match(full, /AWAITING PULLBACK · LONG/);
  assert.match(full, /📝 Wait for a pullback/);




  assert.match(full, /👉 Entry /);
  assert.match(full, /❌ Stop /);
  assert.match(full, /🎯 TP1 /);

  assert.doesNotMatch(full, /1\.5R · 1\.5R/);
  assert.doesNotMatch(full, /2R · 2R/);
  assert.match(full, /🎯 TP1 107\.500/);
  assert.match(full, /🎯 TP1 106\.000/);
  assert.match(full, /SOL · SOLUSDT/);
  assert.ok(full.length < 3500, "compact signal stays within one Telegram-sized message");
  assert.doesNotMatch(full,/Historical win rate|INDEPENDENT SCORES|Quantity:|Notional:/);

  for (const banned of ["WAIT FOR", "INVALID IF", "WHALES", "EXCHANGE TOP TRADERS", "RETAIL CROWD", "FUNDING", "OPEN INTEREST", "SQUEEZE", "BITCOIN", "IN PLAIN WORDS", "MISSING DATA", "Shadow mode", "Whale analysis report", "Both sides, for comparison", "Open in app"]) {
    assert.equal(full.includes(banned), false, banned);
  }
});

test("the same scanner pair is not resent during the 12 hour cooldown", async () => {
  const cooldown = {};
  const events = [];
  const deps = {
    telegramConfig: async () => ({ enabled: true, chatId: "12345" }),
    loadRatingFilter: async () => ({ rating: "ALL", plan: "either" }),
    loadCooldown: async () => ({ ...cooldown }),
    saveCooldown: async value => { Object.assign(cooldown, value); },
    now: () => 1_000,
    ws2RatedLines: item => [item.symbol],
    deliverEvents: async (_config, batch) => { events.push(...batch); return { sent: batch.length, errors: [], filtered: 0 }; },
  };
  const first = await delivery.sendWs2Analyses([reading()], "https://example.com", "scanner", deps);
  const second = await delivery.sendWs2Analyses([reading({ at: 2 })], "https://example.com", "scanner", deps);
  assert.equal(first.sent, 1);
  assert.equal(second.sent, 0);
  assert.equal(events.length, 1);
  assert.match(second.holds[0], /12-hour same-pair cooldown/);
  const forced = await delivery.sendWs2Analyses([reading({ at: 3 })], "https://example.com", "scanner", deps, { force: true });
  assert.equal(forced.sent, 1);
  assert.equal(events.length, 2);
  assert.match(events[1].key, /^ws2:analysis:button:SOLUSDT:/);
});

test("a saved 7/10 minimum does not hold back scanner or button whale reports", async () => {
  const events = [];
  const below = reading({
    calibration: { ...reading().calibration, ratings: { LONG: { pullback: { rating: 6 }, market: { rating: 4 } }, SHORT: { pullback: null, market: null } } },
  });
  const deps = {
    telegramConfig: async () => ({ enabled: true, chatId: "12345" }),
    loadRatingFilter: async () => ({ rating: 10, plan: "either" }),
    loadCooldown: async () => ({}),
    saveCooldown: async () => {},
    ws2RatedLines: item => [item.symbol, "📍 PULLBACK ENTRY", "📍 MARKET ENTRY"],
    deliverEvents: async (_config, batch) => { events.push(...batch); return { sent: batch.length, errors: [], filtered: 0 }; },
  };
  const automatic = await delivery.sendWs2Analyses([below], "https://example.com", "scanner", deps);
  assert.equal(automatic.sent, 1);
  const forced = await delivery.sendWs2Analyses([below], "https://example.com", "scanner", deps, { force: true });
  assert.equal(forced.sent, 1);
  assert.equal(events.length, 2);
  assert.match(events[0].lines.join("\n"), /PULLBACK ENTRY/);
});

test("an already claimed delivery key is reported instead of looking like a silent miss", async () => {
  const result = await delivery.sendWs2Analyses([reading()], "https://example.com", "scanner", {
    telegramConfig: async () => ({ enabled: true, chatId: "12345" }),
    loadRatingFilter: async () => ({ rating: "ALL", plan: "either" }),
    loadCooldown: async () => ({}),
    saveCooldown: async () => {},
    ws2RatedLines: item => [item.symbol],
    deliverEvents: async () => ({ sent: 0, errors: [], filtered: 0, duplicates: ["SOLUSDT"] }),
  });
  assert.equal(result.sent, 0);
  assert.equal(result.errors.length, 0);
  assert.match(result.holds[0], /delivery key was already claimed/);
});



test("Telegram HTML separates entry cards and keeps price and sizing values readable", () => {
  const { renderTelegramHtml } = loadTs("app/lib/signal-alerts.ts");
  const html = renderTelegramHtml(report.formatWs2TelegramReport(reading(), "manual", { rating: 7, plan: "either" }));
  assert.match(html, /<b>📍 PULLBACK ENTRY \(LONG\)<\/b>/);
  assert.match(html, /<b>📍 MARKET ENTRY/);
  assert.match(html, /<b>🎯 TAKE-PROFIT LADDER<\/b>/);
  assert.match(html, /<code>107\.500<\/code>/);
  assert.ok(html.includes("\n\n"));
  assert.ok(html.indexOf("PULLBACK ENTRY") < html.indexOf("MARKET ENTRY"));
  assert.ok(html.indexOf("MARKET ENTRY") < html.indexOf("PLAN DETAILS"));
  assert.doesNotMatch(html, /SUPPORTING ANALYSIS|Historical win rate|INDEPENDENT SCORES/);
});


test("Force send never bypasses the absence of a signal entry",async()=>{
 let calls=0;
 const result=await delivery.sendWs2Analyses([reading({side:null})],"https://example.com","manual",{
  telegramConfig:async()=>({enabled:true,chatId:"TEST_ONLY"}),ws2RatedLines:()=>[],
  deliverEvents:async()=>{calls++;return {sent:1,filtered:0,errors:[]};},
 },{force:true});
 assert.equal(calls,0);assert.equal(result.sent,0);assert.equal(result.skipped,1);assert.match(result.holds[0],/no usable signal entry/);
});
test("Signal type and how-to-enter are prominent before the two distinct plans",()=>{
 const full=report.formatWs2TelegramReport(reading({setup:{type:"CHoCH REVERSAL",source:"Closed 1h structure",trigger:"A closed 15m candle above EMA20 with a higher/equal low."}})).join("\n");
 assert.ok(full.indexOf("SIGNAL TYPE: CHoCH REVERSAL")<full.indexOf("PULLBACK ENTRY"));
 assert.ok(full.indexOf("HOW TO ENTER")<full.indexOf("PULLBACK ENTRY"));
 assert.match(full,/Market: only when ENTRY READY/);assert.match(full,/Cancel if its stop trades first/);assert.ok(full.length<3500);
});
