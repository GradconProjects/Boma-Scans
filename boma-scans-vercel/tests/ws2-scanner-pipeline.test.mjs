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

const bridge = loadTs("app/lib/ws2-scanner-bridge.ts");
const pipeline = loadTs("app/server/ws2-scanner-pipeline.ts");
const policy = loadTs("app/lib/telegram-policy.ts");
const calibrated = loadTs("app/lib/ws2/calibrated.ts");

const NOW = Date.UTC(2026, 11, 19, 6, 0, 0);

function makeSignal(overrides = {}) {
  return {
    id: "DAY:STRICT:SOLUSDT:LONG:PULLBACK:" + NOW,
    key: "DAY:STRICT:SOLUSDT:LONG:PULLBACK",
    scope: "DAY:STRICT",
    createdAt: NOW,
    expiresAt: NOW + 15 * 60_000,
    readAt: null,
    withdrawnAt: null,
    symbol: "SOLUSDT",
    side: "LONG",
    style: "DAY",
    flexibility: "STRICT",
    setupType: "PULLBACK",
    regime: "TRENDING",
    rating: 82,
    grade: "A",
    score: 79,
    entryQuality: 81,
    entryGrade: "A",
    riskBand: "MEDIUM",
    entry: 182.5,
    stop: 176.2,
    targets: [
      { level: 1, price: 188.8, rewardR: 1.0, exitPct: 30, source: "swing", sources: ["swing"], available: true },
      { level: 2, price: 192.0, rewardR: 1.51, exitPct: 25, source: "vwap", sources: ["vwap"], available: true },
      { level: 3, price: 195.1, rewardR: 2.0, exitPct: 20, source: "fib", sources: ["fib"], available: true },
      { level: 4, price: 201.4, rewardR: 3.0, exitPct: 15, source: "range", sources: ["range"], available: true },
      { level: 5, price: 207.7, rewardR: 4.0, exitPct: 10, source: "macro", sources: ["macro"], available: true },
    ],
    rewardR: 3.0,
    netRewardR: 2.86,
    leverage: 7,
    riskPct: 0.4,
    riskAmount: 40,
    quantity: 6.3,
    margin: 164,
    btcVerdict: "ALIGNED",
    btcRelationship: "Positive correlation; BTC trend supports LONG",
    btcExplanation: "BTC 1h and 4h aligned",
    needsAcknowledgement: false,
    proof: ["1h EMA20 pullback held", "4h uptrend aligned"],
    ...overrides,
  };
}

function makeWs2(overrides = {}) {
  return {
    version: "ws2-calibrated",
    coin: "SOL",
    symbol: "SOLUSDT",
    at: NOW,
    price: 182.5,
    status: "ENTRY READY",
    side: "LONG",
    headline: "Entry ready: LONG SOL. Check the levels and the risk first.",
    scores: {
      bullishBias: 74,
      bearishBias: 21,
      longEntry: 78,
      shortEntry: 24,
      longSqueeze: 15,
      shortSqueeze: 58,
      exhaustion: 22,
      reliability: 86,
      opportunity: 71,
    },
    whales: { verdict: "Ranked whales net LONG with fresh opens", lines: ["2 ranked whales opened LONG"] },
    institutions: { verdict: "Binance & OKX top traders lean LONG", lines: [] },
    retail: { verdict: "Retail crowd mildly short (contrarian bullish)", lines: [] },
    fundingRead: { verdict: "Neutral funding (+0.008%)", lines: [] },
    oi: { read: "Coin-unit OI rising +4.2% with price" },
    btc: { verdict: "BTC structure supportive" },
    squeeze: { long: { stage: "LOW" }, short: { stage: "BUILDING" } },
    calibration: {
      lead: { rating: 8, avgNetR: 0.42, n: 120 },
      leadPlain: "High historical expectancy in unseen data (+0.42R avg).",
      lowRating: false,
      weekday: null,
      flags: [],
      pair: null,
      ratings: {
        LONG: { pullback: { rating: 8 }, market: { rating: 8 } },
        SHORT: { pullback: { rating: 8 }, market: { rating: 8 } },
      },
    },
    plans: { LONG: {pullback:{entryLow:99,entryHigh:101,entry:100,stop:90,targets:[{price:110}],size:{riskUsd:40,qty:1,notional:100,margin:20,estLiquidation:80,liquidationSafe:true}},market:null}, SHORT:{pullback:{entryLow:99,entryHigh:101,entry:100,stop:110,targets:[{price:90}],size:{riskUsd:40,qty:1,notional:100,margin:20,estLiquidation:120,liquidationSafe:true}},market:null} },
    levels: { pullback: null, market: null },
    components: [],
    sizing: "Risk 0.5% of equity",
    activate: [],
    invalidate: [],
    explain: [],
    ...overrides,
  };
}

test("telegram policy does not send scanner entry pushes", () => {
  const decision = policy.telegramDecision("ws2:scanner:SOLUSDT:LONG:40000", {
    mode: "ENTRIES_ONLY",
    enteredCoins: [],
  });
  assert.equal(decision.send, false);
});

function makeScannerRow(overrides = {}) {
  const at = overrides.analyzedAt ?? NOW;
  return {
    analyzedAt: at,
    flexibility: "STRICT",
    style: "DAY",
    symbol: "SOLUSDT",
    bias: "LONG",
    direction: "LONG",
    decision: "SETUP",
    entryReady: true,
    setupType: "BREAKOUT",
    setupThreshold: 70,
    score: 90,
    entryQuality: 90,
    ratingScore: 90,
    riskBand: "MEDIUM",
    regime: "TRENDING",
    trendFrames: 3,
    rr: 3,
    netRewardR: 2.99,
    targetReliability: 75,
    structuralTargets: 3,
    executionCostR: 0.01,
    spreadCostLimitR: 0.2,
    turnover: 500_000_000,
    exchangeMaxLeverage: 10,
    quantityStep: 0.001,
    minOrderQty: 0.001,
    minNotionalValue: 5,
    riskMultiplier: 0.5,
    atrPct: 1.2,
    adx: 28,
    entry: 100,
    stop: 99,
    price: 100,
    demo: false,
    entryChecks: [{ id: "structure", label: "Structure", required: true, status: "PASS", weight: 1, detail: "Confirmed" }],
    btcRelationship: { divergenceVerdict: "ACCEPT" },
    takeProfits: [1, 2, 3, 4, 5].map(level => ({ level, price: 100 + level, available: true, rewardR: level, exitPct: 20 })),
    ...overrides,
  };
}

function seedSignalSet(records, signals, at = Date.now()) {
  records.set(scannerHandoff.SCANNER_SIGNAL_SET_KEY, JSON.stringify({ at, signals }));
}

test("bridge formats WS2 agreement, scanner entry/stop/targets, and WS2 link", () => {
  const sig = makeSignal();
  const ws2 = makeWs2({plans:undefined});
  const event = bridge.buildWs2ScannerEvent(sig, ws2, "https://boma-scans.vercel.app", NOW);
  const text = event.lines.join("\n");

  assert.ok(event.key.startsWith("ws2:scanner:SOLUSDT:LONG:"));
  assert.match(text, /WHALE SYSTEM 2 × BOMA SCANNER/);
  assert.match(text, /SOL · SOLUSDT/);
  assert.match(text, /🟢 LONG/);
  assert.match(text, /WS2 VERDICT: AGREES · ENTRY READY/);
  assert.match(text, /Calibrated rating: 8\/10/);
  assert.match(text, /Entry: .*182.5/);
  assert.match(text, /Stop: .*176.2/);
  assert.match(text, /TP1: .*188.8/);
  assert.match(text, /TP5: .*207.7/);
  assert.match(text, /https:\/\/boma-scans\.vercel\.app\/whales-2\?coin=SOL/);
  assert.match(text, /No order is placed. Signals only./);
});

test("bridge handles WS2 disagreement and low rating by still sending with clear warnings", () => {
  const sig = makeSignal({ symbol: "WIFUSDT", side: "SHORT", entry: 1.42, stop: 1.49 });
  const ws2 = makeWs2({
    coin: "WIF",
    symbol: "WIFUSDT",
    status: "AWAITING PULLBACK",
    side: "LONG",
    calibration: {
      lead: { rating: 2, avgNetR: -0.18, n: 45 },
      leadPlain: "Weak historical expectancy.",
      lowRating: true,
      weekday: null,
      flags: ["High crowd leverage"],
      pair: null,
    },
  });
  const assessment = bridge.assessWs2ForSignal(sig, ws2);
  assert.equal(assessment.verdict, "DISAGREES");
  assert.equal(assessment.agrees, false);
  assert.equal(assessment.lowRating, true);

  const event = bridge.buildWs2ScannerEvent(sig, ws2, "https://boma-scans.vercel.app", NOW);
  const text = event.lines.join("\n");
  assert.match(text, /DISAGREES · WS2 BIAS LONG/);
  assert.match(text, /Calibrated rating: 2\/10 · LOW/);
  assert.match(text, /CAUTIONS \(signal sent with analysis — nothing blocked\)/);
  assert.match(text, /Whale System 2 disagrees with the scanner's SHORT/);
});

test("pipeline analyses only scanner signals and sends LONG and SHORT reports equally", async () => {
  const records = new Map();
  const delivered = [];
  const ws2Order = [];

  const longSig = makeScannerRow({ symbol: "SOLUSDT", direction: "LONG", bias: "LONG" });
  const shortSig = makeScannerRow({ symbol: "WIFUSDT", direction: "SHORT", bias: "SHORT", entry: 1.42, stop: 1.49 });
  const watching = makeScannerRow({ symbol: "BTCUSDT", direction: "LONG", bias: "LONG", decision: "WATCH", entryReady: false });

  const makeDeps = (signals) => ({
    scanSignals: async () => ({ universe: 60, scanned: 60, skippedForTime: 0, signals, errors: [] }),
    analyseWithWs2: async (symbol) => {
      ws2Order.push("ws2:" + symbol);
      const signal = signals.find(item => item.symbol === symbol);
      return makeWs2({ coin: symbol.replace("USDT", ""), symbol, side: signal.direction, status: "ENTRY READY", at: NOW + ws2Order.length });
    },
    saveWs2Readings: async () => undefined,
    loadWs2Settings: async () => ({ watch: [], alerts: true, universe: 40, equity: 10000, riskPct: 0.5, leverage: 5, feePct: 0.055, slippagePct: 0.02 }),
    loadTelegramConfig: async () => ({ chatId: "12345", enabled: true }),
    deliver: async (_cfg, events) => {
      ws2Order.push("deliver:" + events.map((e) => e.symbol).join(","));
      delivered.push(...events);
      return { sent: events.length, errors: [], filtered: 0 };
    },
    readRecord: async (k) => records.get(k) ?? null,
    writeRecord: async (k, val) => { records.set(k, val); },
  });

  const run1 = await pipeline.runWs2ScannerPipeline({ origin: "https://boma-scans.vercel.app", now: NOW }, makeDeps([longSig, shortSig, watching]));
  assert.equal(run1.sent, 2);
  assert.equal(run1.analysed.length, 2);
  assert.equal(run1.qualified, 2);
  assert.deepEqual(ws2Order.filter(item => item.startsWith("ws2:")).sort(), ["ws2:SOLUSDT", "ws2:WIFUSDT"]);
  assert.ok(!delivered.some(event => event.symbol === "BTCUSDT"));
  assert.ok(delivered.every(event => policy.telegramDecision(event.key, { mode: "ENTRIES_ONLY", enteredCoins: [] }).send));
});

test("dryRun analyses with WS2 and produces Telegram message without sending or mutating state", async () => {
  let deliverCalled = false;
  let writeCalled = false;
  const H = 3_600_000;
  const series = (closes, stepMs) => closes.map((close, i) => {
    const open = i ? closes[i - 1] : close;
    return { time: NOW - (closes.length - i) * stepMs, open, high: Math.max(open, close) * 1.003, low: Math.min(open, close) * 0.997, close, volume: 2000 };
  });
  const h1 = series(Array.from({ length: 120 }, (_, i) => 170 + i * 0.1 + Math.sin(i / 4) * 0.4), H);
  const m15 = series(Array.from({ length: 96 }, (_, i) => 180 + i * 0.025), H / 4);
  const h4 = series(Array.from({ length: 120 }, (_, i) => 155 + i * 0.23), 4 * H);
  const d1 = series(Array.from({ length: 90 }, (_, i) => 140 + i * 0.47), 24 * H);

  const realWs2 = calibrated.runWs2Calibrated({
    coin: "SOL",
    symbol: "SOLUSDT",
    at: NOW,
    price: 182.5,
    candles: { m15, h1, h4, d1 },
    btc: null,
    chart: { bias: "LONG", regime: "TRENDING", trendFrames: 3, planStatus: "READY", bos: "BULLISH", choch: "NONE", sweep: "NONE", btcCorrelation: 0.72, btcBeta: 1.3 },
    oi: { series: Array.from({ length: 100 }, (_, i) => ({ t: NOW - (100 - i) * H, coins: 5_000_000 + i * 8_000 })) },
    funding: { current: 0.0001, intervalHours: 8, history: Array.from({ length: 60 }, () => 0.0001), at: NOW - 600_000, other: [] },
    taker: null,
    bybitAccounts: { series: Array.from({ length: 120 }, (_, i) => ({ t: NOW - (120 - i) * H, longShare: 0.48 })) },
    venues: { binanceTopPositions: 0.64, okxTopPositions: 0.61, binanceAccounts: 0.49, okxAccounts: 0.51 },
    whales: null,
    liquidations: null,
    settings: { equity: 10000, riskPct: 0.5, leverage: 5, feePct: 0.055, slippagePct: 0.02 },
  });

  const res = await pipeline.runWs2ScannerPipeline(
    { origin: "https://boma-scans.vercel.app", dryRun: true, now: NOW },
    {
      scanSignals: async () => ({ universe: 60, scanned: 60, skippedForTime: 0, signals: [makeScannerRow()], errors: [] }),
      analyseWithWs2: async () => realWs2,
      saveWs2Readings: async () => { writeCalled = true; },
      loadWs2Settings: async () => ({ watch: [], alerts: true, universe: 40, equity: 10000, riskPct: 0.5, leverage: 5, feePct: 0.055, slippagePct: 0.02 }),
      loadTelegramConfig: async () => ({ chatId: "12345", enabled: true }),
      deliver: async () => { deliverCalled = true; return { sent: 1, errors: [], filtered: 0 }; },
      sendAnalyses: async () => { deliverCalled = true; return { sent: 1, errors: [], filtered: 0 }; },
      readRecord: async () => null,
      writeRecord: async () => { writeCalled = true; },
    },
  );

  assert.equal(res.dryRun, true);
  assert.equal(res.sent, 0);
  assert.equal(deliverCalled, false);
  assert.equal(writeCalled, false);
  assert.equal(res.analysed.length, 1);
  assert.ok(res.analysed[0].lines.length > 10);
});


const whaleDelivery = loadTs("app/server/ws2-telegram.ts");

test("automatic universe whale analysis is not sent to Telegram", async () => {
  let delivered = 0;
  const result = await whaleDelivery.sendWs2Analyses([makeWs2()], "https://example.com", "automatic", {
    telegramConfig: async () => ({ enabled: true, chatId: "12345" }),
    loadRatingFilter: async () => ({ rating: "ALL", plan: "either" }),
    ws2RatedLines: reading => [reading.headline],
    deliverEvents: async (_config, batch) => { delivered += batch.length; return { sent: batch.length, errors: [], filtered: 0 }; },
  });
  assert.equal(result.sent, 0);
  assert.equal(delivered, 0);
});

for (const source of ["manual", "scanner"]) {
  test(source + " whale analysis sends usable entries including waiting setups and excludes no-entry readings", async () => {
    const events = [];
    const result = await whaleDelivery.sendWs2Analyses([
      makeWs2({ symbol: "AAAUSDT", coin: "AAA" }),
      makeWs2({ symbol: "WIFUSDT", coin: "WIF", side: "SHORT" }),
      ...["WATCHING", "NO TRADE", "AWAITING PULLBACK", "DATA UNAVAILABLE"].map((status, index) => makeWs2({ status, symbol: "COIN" + index + "USDT", coin: "COIN" + index })),
      makeWs2({ side: null, symbol: "NILUSDT", coin: "NIL" }),
    ], "https://boma-scans.vercel.app", source, {
      telegramConfig: async () => ({ enabled: true, chatId: "12345" }),
      loadRatingFilter: async () => ({ rating: "ALL", plan: "either" }),
      loadCooldown: async () => ({}),
      saveCooldown: async () => {},
      ws2RatedLines: reading => [reading.headline],
      deliverEvents: async (_config, batch) => {
        events.push(...batch);
        return { sent: batch.length, errors: [], filtered: 0 };
      },
    });
    assert.equal(result.sent, 3);
    assert.equal(result.skipped, 4);
    assert.equal(events.length, 3);
    for (const event of events) {
      assert.equal(policy.telegramDecision(event.key, { mode: "ENTRIES_ONLY", enteredCoins: [] }).send, true);
      assert.equal(event.buttons[0].data, "tradecentre");
    }
  });
}

test("no-entry whale readings are excluded even from manual delivery", async () => {
  const result = await whaleDelivery.sendWs2Analyses([makeWs2({ status: "NO TRADE" })], "https://example.com", "manual", {
    telegramConfig: async () => ({ enabled: true, chatId: "12345" }),
    loadRatingFilter: async () => ({ rating: "ALL", plan: "either" }),
    ws2RatedLines: reading => [reading.status],
    deliverEvents: async (_config, events) => { assert.match(events[0].lines.join("\n"), /NO TRADE/); return { sent: 1, filtered: 0, errors: [] }; },
  });
  assert.equal(result.sent, 0); assert.equal(result.skipped, 1); assert.deepEqual(result.errors, []);
});

test("disabled Telegram and delivery errors are reported without losing the analysis", async () => {
  const disabled = await whaleDelivery.sendWs2Analyses([makeWs2()], "https://example.com", "manual", {
    telegramConfig: async () => ({ enabled: false, chatId: "12345" }),
    loadRatingFilter: async () => ({ rating: "ALL", plan: "either" }),
  });
  assert.equal(disabled.sent, 0);
  assert.match(disabled.errors[0], /disabled/);
  const failed = await whaleDelivery.sendWs2Analyses([makeWs2()], "https://example.com", "manual", {
    telegramConfig: async () => { throw new Error("private-token-must-not-leak"); },
    loadRatingFilter: async () => ({ rating: "ALL", plan: "either" }),
  });
  assert.equal(failed.sent, 0);
  assert.ok(failed.errors.length);
  assert.doesNotMatch(failed.errors.join(" "), /private-token/);
});

test("scanner pipeline reports completed non-entry and opposing analyses but not failed analysis", async () => {
  const readings = [makeWs2({ status: "NO TRADE" }), makeWs2({ side: "SHORT" }), null];
  for (const reading of readings) {
    let deliveries = 0;
    const at = Date.now();
    const records = new Map();
    const result = await pipeline.runWs2ScannerPipeline({ origin: "https://example.com", now: at }, {
      scanSignals: async () => ({ universe: 1, scanned: 1, skippedForTime: 0, signals: [makeScannerRow({ analyzedAt: at })], errors: [] }),
      analyseWithWs2: async () => { if (!reading) throw new Error("unavailable"); return reading; },
      saveWs2Readings: async () => {},
      loadWs2Settings: async () => ({ equity: 10000 }),
      loadTelegramConfig: async () => ({ enabled: true, chatId: "12345" }),
      deliver: async (_cfg, events) => { deliveries += events.length; return { sent: events.length, filtered: 0, errors: [] }; },
      readRecord: async key => records.get(key) ?? null,
      writeRecord: async (key, value) => { records.set(key, value); },
    });
    assert.equal(result.analysed.length, reading ? 1 : 0);
    assert.equal(result.sent, reading ? 1 : 0);
    assert.equal(deliveries, reading ? 1 : 0);
  }
});


test("whale pullback and market Telegram plans keep their own levels and risk figures", () => {
  const formatter = loadTs("app/lib/ws2/entry-plan-lines.ts");
  const plan = (entry, stop, target) => ({ entryLow: entry - 0.01, entryHigh: entry + 0.01, entry, stop, stopAtr: 1,
    targets: [{ price: target, r: 1, source: "1h swing", exitPct: 100 }], weightedR: 1,
    size: { riskUsd: 1.5, qty: entry, notional: entry * 2, margin: entry / 2, estLiquidation: stop - 0.01, liquidationSafe: false } });
  const reading = makeWs2({ plans: { LONG: { pullback: plan(0.26, 0.24, 0.28), market: plan(0.30, 0.27, 0.33) } } });
  const text = formatter.ws2EntryPlanLines(reading, reading.side, undefined, false).join("\n");
  const [pullback, market] = text.split("📍 MARKET ENTRY NOW (LONG)");
  assert.match(pullback, /📍 PULLBACK ENTRY \(LONG\)/);
  assert.match(pullback, /0\.24/);
  assert.doesNotMatch(pullback, /0\.33/);
  assert.match(market, /0\.27/);
  assert.match(market, /0\.33/);
  assert.doesNotMatch(market, /0\.28/);
  const details = formatter.ws2EntryPlanDetailsLines(reading).join("\n");
  assert.match(details, /liquidation may occur before the stop/);
  assert.match(details, /🎓 Calibrated rating \(pullback\)/);
  assert.match(details, /🎓 Calibrated rating \(market\)/);
  assert.doesNotMatch(text, /Model rating/);
  reading.plans.LONG.market = null;
  const missing = formatter.ws2EntryPlanLines(reading, reading.side, undefined, false).join("\n").split("📍 MARKET ENTRY NOW (LONG)")[1];
  assert.match(missing, /No supported plan/);
  assert.doesNotMatch(missing, /0\.24/);
});

test("legacy R-ladder helper retains its saved 1.5R and 2R allocations", () => {
  const { strategyTargets } = loadTs("app/lib/ws2/engine.ts");
  for (const side of ["LONG", "SHORT"]) {
    const sign = side === "LONG" ? 1 : -1;
    const targets = strategyTargets(side, 100, 10);
    assert.equal(targets.length, 2);
    assert.deepEqual(targets.map(t => t.r), [1.5, 2]);
    assert.deepEqual(targets.map(t => t.exitPct), [50, 50]);
    assert.equal(targets[0].price, 100 + sign * 15);
    assert.equal(targets[1].price, 100 + sign * 20);
  }
  assert.deepEqual(strategyTargets("LONG", 100, 0), []);
});


const scannerHandoff = loadTs("app/server/scanner-whale-handoff.ts");
const browserHandoff = loadTs("app/lib/chatgpt-scanner/whale-handoff.ts");

test("browser hand-off queues every discovered pair in one request and keeps processing until the queue is empty", async () => {
  const requests = [];
  const pairs = Array.from({ length: 13 }, (_, i) => ({ symbol: "COIN" + i + "USDT", side: "LONG" }));
  let pending = 13;
  const result = await browserHandoff.submitScannerPairs([...pairs, pairs[0]], async (url, options) => {
    assert.equal(url, "/api/ws2/scanner");
    const body = JSON.parse(options.body); requests.push(body);
    if (body.action === "enqueue") {
      assert.equal(body.signalsOnly, true);
      assert.equal(body.candidates.length, 13);
      pending = 7;
      return Response.json({ analysed: pairs.slice(0, 6), approved: 6, excluded: 0, sent: 6, pending, errors: [] });
    }
    pending = 0;
    return Response.json({ analysed: pairs, approved: 13, excluded: 0, sent: 13, pending, errors: [] });
  });
  assert.equal(requests[0].action, "enqueue");
  assert.equal(requests[0].candidates.length, 13);
  assert.equal(result.analysed, 13); assert.equal(result.sent, 13); assert.equal(result.pending, 0);
  const rejected = await browserHandoff.submitScannerPairs([pairs[0]], async () => Response.json({ error: "Sign in" }, { status: 401 }));
  assert.equal(rejected.sent, 0); assert.match(rejected.errors[0], /Sign in/);
  const button = await browserHandoff.sendSignalToWhale({ symbol: "SOLUSDT", side: "LONG" }, async (url, options) => {
    assert.equal(url, "/api/ws2/scanner");
    const body = JSON.parse(options.body);
    assert.equal(body.action, "send");
    assert.equal(body.signalsOnly, true);
    assert.deepEqual(body.candidates, [{ symbol: "SOLUSDT", side: "LONG" }]);
    return Response.json({ sent: 0, analysed: 1, errors: [], holds: ["SOLUSDT: 12-hour same-pair cooldown is active"], reason: "SOLUSDT: 12-hour same-pair cooldown is active" });
  });
  assert.equal(button.sent, 0);
  assert.match(button.reason, /cooldown/);
});

test("scanner-discovered symbols populate the whale board and every completed analysis is delivered", async () => {
  const analysed = [], saved = [], sent = [];
  const candidates = [{ symbol: "SOLUSDT", side: "LONG" }, { symbol: "WIFUSDT", side: "SHORT" }, { symbol: "BTCUSDT", side: "LONG" }];
  const records = new Map();
  seedSignalSet(records, candidates);
  const result = await scannerHandoff.handoffScannerPairs(candidates, "https://example.com", {
    ws2Settings: async () => ({}),
    readOwnerRecord: async key => records.get(key) ?? null,
    writeOwnerRecord: async (key, value) => { records.set(key, value); },
    readWs2: async symbol => {
      analysed.push(symbol);
      return makeWs2({ symbol, side: symbol === "SOLUSDT" ? "LONG" : "SHORT", status: symbol === "WIFUSDT" ? "WATCHING" : "ENTRY READY" });
    },
    saveBoardRows: async results => saved.push(...results),
    logWs2: async () => {},
    sendWs2Analyses: async results => { assert.equal(saved.length, 3); sent.push(...results); return { sent: results.length, errors: [], filtered: 0 }; },
  });
  assert.deepEqual(analysed.sort(), candidates.map(c => c.symbol).sort());
  assert.equal(result.analysed.length, 3); assert.equal(result.excluded, 0);
  assert.deepEqual(sent.map(r => r.symbol).sort(), ["BTCUSDT", "SOLUSDT", "WIFUSDT"]); assert.equal(result.sent, 3);
  assert.equal(scannerHandoff.parseScannerWhaleCandidates([{ symbol: "bad", side: "LONG" }]), null);
  assert.equal(scannerHandoff.parseScannerWhaleCandidates(Array(7).fill(candidates[0])).length, 1);
  assert.equal(scannerHandoff.parseScannerWhaleCandidates(Array(401).fill({ symbol: "SOLUSDT", side: "LONG" })), null);
});

function scannerRoute(owner, run) {
  const file = path.resolve(ROOT, "app/api/ws2/scanner/route.ts");
  const mod = new Module(file);
  mod.require = id => {
    if (id === "next/server") return { NextResponse: { json: (...args) => Response.json(...args) } };
    if (id.endsWith("/owner-auth")) return { getOwnerUser: async () => owner };
    if (id.endsWith("/scanner-whale-handoff")) return {
      parseScannerWhaleCandidates: scannerHandoff.parseScannerWhaleCandidates,
      enqueueScannerPairs: async () => undefined,
      processScannerWhaleQueue: run,
      drainScannerWhaleQueue: run,
      readScannerWhaleQueue: async () => null,
      sendScannerSignalToWhale: async candidate => ({ symbol: candidate.symbol, side: candidate.side, sent: 1, analysed: 1, errors: [], holds: [], reason: candidate.symbol + " whale report sent to Telegram." }),
    };
    throw new Error("Unexpected route dependency: " + id);
  };
  mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, file);
  return mod.exports;
}

test("scanner hand-off route requires owner authentication, same origin and valid pairs", async () => {
  let runs = 0;
  const request = (origin, candidates, signalsOnly = true) => ({ headers: new Headers(origin ? { origin } : {}), nextUrl: new URL("https://example.com/api/ws2/scanner"), text: async () => JSON.stringify({ action: "enqueue", signalsOnly, candidates }) });
  const run = async () => { runs++; return { sent: 1 }; };
  const pairs = [{ symbol: "SOLUSDT", side: "LONG" }];
  assert.equal((await scannerRoute(null, run).POST(request("https://example.com", pairs))).status, 401);
  const route = scannerRoute({ userId: "owner" }, run);
  assert.equal((await route.POST(request("https://foreign.example", pairs))).status, 403);
  assert.equal((await route.POST(request(null, pairs))).status, 403);
  assert.equal((await route.POST(request("https://example.com", []))).status, 400);
  assert.equal(runs, 0);
  const response = await route.POST(request("https://example.com", pairs));
  assert.equal(response.status, 200); assert.equal((await response.json()).sent, 1); assert.equal(runs, 1);
  const unmarked = await route.POST(request("https://example.com", pairs, false));
  assert.equal(unmarked.status, 409);
  assert.equal(runs, 1);
  const button = await route.POST({ headers: new Headers({ origin: "https://example.com" }), nextUrl: new URL("https://example.com/api/ws2/scanner"), text: async () => JSON.stringify({ action: "send", signalsOnly: true, candidates: pairs }) });
  assert.equal(button.status, 200);
  assert.equal((await button.json()).sent, 1);
  assert.equal(runs, 1);
});


test("only scanner signals reach whales, including qualified longs and shorts", async () => {
  const rows = [
    makeScannerRow({ symbol: "SOLUSDT", direction: "LONG", bias: "LONG" }),
    makeScannerRow({ symbol: "WIFUSDT", direction: "SHORT", bias: "SHORT", entry: 1.42, stop: 1.49 }),
    makeScannerRow({ symbol: "BTCUSDT", direction: "LONG", bias: "LONG", decision: "WATCH", entryReady: false }),
    makeScannerRow({ symbol: "ETHUSDT", demo: true }),
  ];
  const pairs = browserHandoff.scannerPairsForWhales(rows, 10_000, true, NOW);
  assert.deepEqual(pairs, [{ symbol: "SOLUSDT", side: "LONG" }, { symbol: "WIFUSDT", side: "SHORT" }]);
  const progress = [];
  const result = await browserHandoff.submitScannerPairs(pairs, async (_url, options) => {
    const body = JSON.parse(options.body);
    const candidates = body.candidates ?? pairs;
    return Response.json({ analysed: candidates, approved: 0, excluded: candidates.length, sent: 0, pending: 0, errors: [] });
  }, { onProgress: p => progress.push(p) });
  assert.equal(result.analysed, 2); assert.equal(result.sent, 0); assert.ok(progress.length >= 1);
  let calls = 0;
  const cancelled = await browserHandoff.submitScannerPairs(pairs, async () => { calls++; return Response.json({ analysed: pairs, approved: 0, excluded: 0, sent: 0, pending: 2, errors: [] }); }, { isCurrent: () => false });
  assert.equal(calls, 1); assert.equal(cancelled.pending, 2);
});

test("authentication failures stop scanner hand-off rather than silently retrying every batch", async () => {
  let calls = 0;
  const pairs = Array.from({ length: 12 }, (_, i) => ({ symbol: "COIN" + i + "USDT", side: "LONG" }));
  const result = await browserHandoff.submitScannerPairs(pairs, async () => { calls++; return Response.json({ error: "Sign in" }, { status: 401 }); });
  assert.equal(calls, 1); assert.equal(result.analysed, 0); assert.match(result.errors[0], /Sign in/);
});

test("automatic hand-off queues only scanner signals and leaves watching rows out", async () => {
  const rows = [
    makeScannerRow({ symbol: "SOLUSDT", direction: "LONG", bias: "LONG" }),
    makeScannerRow({ symbol: "WIFUSDT", direction: "SHORT", bias: "SHORT", entry: 1.42, stop: 1.49 }),
    makeScannerRow({ symbol: "BTCUSDT", decision: "WATCH", entryReady: false }),
    makeScannerRow({ symbol: "ETHUSDT", demo: true }),
  ];
  assert.deepEqual(scannerHandoff.scannerPairsFromRows(rows, 10_000, true, NOW).map(pair => pair.symbol), ["SOLUSDT", "WIFUSDT"]);
  const analysed = [];
  const sent = [];
  const selected = scannerHandoff.scannerPairsFromRows(rows, 10_000, true, NOW);
  const records = new Map();
  seedSignalSet(records, selected);
  const result = await scannerHandoff.handoffScannerPairs(selected, "https://example.com", {
    ws2Settings: async () => ({}),
    readOwnerRecord: async key => records.get(key) ?? null,
    writeOwnerRecord: async (key, value) => { records.set(key, value); },
    readWs2: async symbol => { analysed.push(symbol); return makeWs2({ symbol, status: "ENTRY READY", side: symbol === "WIFUSDT" ? "SHORT" : "LONG" }); },
    saveBoardRows: async () => {},
    logWs2: async () => {},
    sendWs2Analyses: async results => { sent.push(...results); return { sent: results.length, errors: [], filtered: 0 }; },
  });
  assert.deepEqual(analysed.sort(), ["SOLUSDT", "WIFUSDT"]);
  assert.equal(result.analysed.length, 2);
  assert.equal(sent.length, 2);
  assert.ok(!analysed.includes("BTCUSDT"));
});

test("a later scan keeps earlier pending pairs queued without duplicating symbols", async () => {
  const records = new Map();
  const deps = {
    ws2Settings: async () => ({}),
    readWs2: async symbol => makeWs2({ symbol, status: "WATCHING" }),
    saveBoardRows: async () => {},
    logWs2: async () => {},
    sendWs2Analyses: async results => ({ sent: results.length, errors: [], filtered: 0 }),
    readOwnerRecord: async key => records.get(key) ?? null,
    writeOwnerRecord: async (key, value) => { records.set(key, value); },
  };
  const firstScan = [
    { symbol: "AAAUSDT", side: "LONG" },
    { symbol: "BBBUSDT", side: "SHORT" },
    { symbol: "CCCUSDT", side: "LONG" },
    { symbol: "DDDUSDT", side: "SHORT" },
  ];
  seedSignalSet(records, firstScan);
  await scannerHandoff.enqueueScannerPairs(firstScan, "https://example.com", { persist: true, source: "browser" }, deps);
  const partial = await scannerHandoff.processScannerWhaleQueue("https://example.com", { budgetMs: 0, persist: true, send: true }, deps);
  assert.equal(partial.pending, 4);
  const savedAfterFirst = JSON.parse(records.get(scannerHandoff.SCANNER_WHALE_QUEUE_KEY));
  savedAfterFirst.pending = firstScan.slice(2);
  savedAfterFirst.analysed = firstScan.slice(0, 2).map(pair => ({ symbol: pair.symbol, side: pair.side, status: "WATCHING" }));
  records.set(scannerHandoff.SCANNER_WHALE_QUEUE_KEY, JSON.stringify(savedAfterFirst));

  const laterScan = [
    { symbol: "CCCUSDT", side: "SHORT" },
    { symbol: "EEEUSDT", side: "LONG" },
  ];
  seedSignalSet(records, laterScan);
  const merged = await scannerHandoff.enqueueScannerPairs(laterScan, "https://example.com", { persist: true, source: "server" }, deps);
  assert.deepEqual(merged.pending.map(pair => pair.symbol), ["CCCUSDT", "DDDUSDT", "EEEUSDT"]);
  assert.equal(merged.pending.find(pair => pair.symbol === "CCCUSDT").side, "SHORT");
  assert.equal(merged.pending.filter(pair => pair.symbol === "CCCUSDT").length, 1);
  const stored = JSON.parse(records.get(scannerHandoff.SCANNER_WHALE_QUEUE_KEY));
  assert.deepEqual(stored.pending.map(pair => pair.symbol), ["CCCUSDT", "DDDUSDT", "EEEUSDT"]);
});

test("queued pairs that are not scanner signals are dropped and not sent", async () => {
  const records = new Map();
  const analysed = [];
  let sends = 0;
  const deps = {
    ws2Settings: async () => ({}),
    readWs2: async symbol => { analysed.push(symbol); return makeWs2({ symbol }); },
    saveBoardRows: async () => {},
    logWs2: async () => {},
    sendWs2Analyses: async results => { sends += results.length; return { sent: results.length, errors: [], filtered: 0 }; },
    readOwnerRecord: async key => records.get(key) ?? null,
    writeOwnerRecord: async (key, value) => { records.set(key, value); },
  };
  records.set(scannerHandoff.SCANNER_WHALE_QUEUE_KEY, JSON.stringify({
    at: NOW, source: "browser", origin: "https://example.com",
    requested: [{ symbol: "BTCUSDT", side: "LONG" }, { symbol: "ETHUSDT", side: "SHORT" }],
    pending: [{ symbol: "BTCUSDT", side: "LONG" }, { symbol: "ETHUSDT", side: "SHORT" }],
    analysed: [], sent: 0, errors: [],
  }));
  const dropped = await scannerHandoff.processScannerWhaleQueue("https://example.com", { persist: true, send: true }, deps);
  assert.equal(dropped.pending, 0);
  assert.equal(analysed.length, 0);
  assert.equal(sends, 0);
  const stored = JSON.parse(records.get(scannerHandoff.SCANNER_WHALE_QUEUE_KEY));
  assert.equal(stored.pending.length, 0);
  assert.equal(stored.signalOnly, true);
});

test("scanner page renders the calibrated rating filter outside the collapsed opportunities section", () => {
  const page = readFileSync(path.resolve(ROOT, "app/page.tsx"), "utf8");
  const filterAt = page.indexOf("<RatingFilterButtons");
  const collapsedAt = page.indexOf('id="opportunities"');
  assert.ok(filterAt > 0 && collapsedAt > filterAt);
  assert.match(page, /scannerPairsForWhales\(rows, Math\.max\(0, Number\(accountEquity\) \|\| 0\), live\)/);
  assert.match(page, /Not sent:/);
  const card = readFileSync(path.resolve(ROOT, "app/components/chatgpt-scanner/signal-center.tsx"), "utf8");
  assert.match(card, /Send to whale/);
  assert.match(card, /Whale report not sent:/);
});

test("ws2 cron source does not send universe analyses to Telegram", () => {
  const cron = readFileSync(path.resolve(ROOT, "app/api/cron/ws2/route.ts"), "utf8");
  assert.equal(cron.includes("sendWs2Analyses"), false);
  assert.match(cron, /sent: 0/);
});

test("queued scanner pairs continue on the server after the browser stops, and dry runs neither persist nor send", async () => {
  const records = new Map();
  const analysed = [];
  let sends = 0;
  const deps = {
    ws2Settings: async () => ({}),
    readWs2: async symbol => { analysed.push(symbol); return makeWs2({ symbol, status: "NO TRADE", side: null }); },
    saveBoardRows: async () => {},
    logWs2: async () => {},
    sendWs2Analyses: async results => { sends += results.length; return { sent: results.length, errors: [], filtered: 0 }; },
    readOwnerRecord: async key => records.get(key) ?? null,
    writeOwnerRecord: async (key, value) => { records.set(key, value); },
  };
  const pairs = Array.from({ length: 5 }, (_, i) => ({ symbol: "COIN" + i + "USDT", side: "LONG" }));
  seedSignalSet(records, pairs);
  await scannerHandoff.enqueueScannerPairs(pairs, "https://example.com", { persist: true }, deps);
  const first = await scannerHandoff.processScannerWhaleQueue("https://example.com", { budgetMs: 0, persist: true, send: true }, deps);
  assert.equal(first.pending, 5);
  const rest = await scannerHandoff.drainScannerWhaleQueue("https://example.com", 42_000, deps);
  assert.equal(rest.pending, 0);
  assert.equal(analysed.length, 5);
  assert.equal(sends, 5);
  const dryRecords = new Map();
  let drySends = 0;
  seedSignalSet(dryRecords, pairs.slice(0, 1));
  const dry = await scannerHandoff.handoffScannerPairs(pairs.slice(0, 1), "https://example.com", {
    ...deps,
    sendWs2Analyses: async () => { drySends++; return { sent: 1, errors: [], filtered: 0 }; },
    readOwnerRecord: async key => dryRecords.get(key) ?? null,
    writeOwnerRecord: async (key, value) => { dryRecords.set(key, value); },
  }, { persist: false, send: false });
  assert.equal(dry.analysed.length, 1);
  assert.equal(drySends, 0);
  assert.equal(dryRecords.size, 1);
});

test("recorded scanner signals require five available targets, and longs and shorts both qualify", () => {
  const recommendations = loadTs("app/lib/chatgpt-scanner/recommendations.ts");
  const legacy = loadTs("app/lib/recommendations.ts");
  const longRow = makeScannerRow({ symbol: "SOLUSDT", direction: "LONG", bias: "LONG" });
  const shortRow = makeScannerRow({ symbol: "WIFUSDT", direction: "SHORT", bias: "SHORT", entry: 1.42, stop: 1.49 });
  const missingTarget = makeScannerRow({ symbol: "BTCUSDT", takeProfits: [1, 2, 3, 4, 5].map(level => ({ level, price: 100 + level, available: level !== 5 })) });
  const shortLadder = makeScannerRow({ symbol: "ETHUSDT", takeProfits: [1, 2, 3].map(level => ({ level, price: 100 + level, available: true })) });
  assert.deepEqual(recommendations.scannerSignalCandidates([longRow, shortRow, missingTarget, shortLadder], 10_000, true, NOW), [
    { symbol: "SOLUSDT", side: "LONG" },
    { symbol: "WIFUSDT", side: "SHORT" },
  ]);
  const plan = { status: "READY", timingReady: true, expiresAt: NOW + 600_000, confirmationTime: NOW - 60_000, trigger: 100, entryLow: 99, entryHigh: 101 };
  const legacyRows = [longRow, shortRow, missingTarget, shortLadder].map(row => ({ ...row, trendFrames: 3, executionPlan: { ...plan, trigger: row.entry } }));
  assert.deepEqual(legacy.scannerSignalCandidates(legacyRows, 10_000, true, NOW), [
    { symbol: "SOLUSDT", side: "LONG" },
    { symbol: "WIFUSDT", side: "SHORT" },
  ]);
});

test("a browser-posted scanner signal is queued, analysed and sent when the server signal set is empty, stale or different", async () => {
  for (const set of [null, { at: Date.now() - 60 * 60_000, signals: [] }, { at: Date.now(), signals: [{ symbol: "BTCUSDT", side: "SHORT" }] }]) {
    const records = new Map();
    const analysed = [];
    const sent = [];
    if (set) records.set(scannerHandoff.SCANNER_SIGNAL_SET_KEY, JSON.stringify(set));
    const deps = {
      ws2Settings: async () => ({}),
      readWs2: async symbol => { analysed.push(symbol); return makeWs2({ symbol, status: "WAIT", side: "LONG" }); },
      saveBoardRows: async () => {},
      logWs2: async () => {},
      sendWs2Analyses: async results => { sent.push(...results); return { sent: results.length, errors: [], filtered: 0 }; },
      readOwnerRecord: async key => records.get(key) ?? null,
      writeOwnerRecord: async (key, value) => { records.set(key, value); },
    };
    const queued = await scannerHandoff.enqueueScannerPairs([{ symbol: "1000PEPEUSDT", side: "LONG" }], "https://example.com", { persist: true, source: "browser" }, deps);
    assert.deepEqual(queued.pending.map(pair => pair.symbol), ["1000PEPEUSDT"]);
    const processed = await scannerHandoff.processScannerWhaleQueue("https://example.com", { persist: true, send: true }, deps);
    assert.deepEqual(analysed, ["1000PEPEUSDT"]);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].status, "WAIT");
    assert.equal(processed.sent, 1);
  }
});

test("a later server scan does not drop scanner signals the browser already queued", async () => {
  const records = new Map();
  const deps = {
    ws2Settings: async () => ({}),
    readWs2: async symbol => makeWs2({ symbol }),
    saveBoardRows: async () => {},
    logWs2: async () => {},
    sendWs2Analyses: async results => ({ sent: results.length, errors: [], filtered: 0 }),
    readOwnerRecord: async key => records.get(key) ?? null,
    writeOwnerRecord: async (key, value) => { records.set(key, value); },
  };
  await scannerHandoff.enqueueScannerPairs([{ symbol: "1000PEPEUSDT", side: "LONG" }], "https://example.com", { persist: true, source: "browser" }, deps);
  const merged = await scannerHandoff.enqueueScannerPairs([{ symbol: "SOLUSDT", side: "SHORT" }], "https://example.com", { persist: true, source: "server" }, deps);
  assert.deepEqual(merged.pending.map(pair => pair.symbol).sort(), ["1000PEPEUSDT", "SOLUSDT"]);
});

test("automatic scanner hand-off records why Telegram held an analysed report", async () => {
  const records = new Map();
  const result = await scannerHandoff.handoffScannerPairs([{ symbol: "SOLUSDT", side: "LONG" }], "https://example.com", {
    ws2Settings: async () => ({}),
    readOwnerRecord: async key => records.get(key) ?? null,
    writeOwnerRecord: async (key, value) => { records.set(key, value); },
    readWs2: async symbol => makeWs2({ symbol, status: "WAIT", side: "LONG" }),
    saveBoardRows: async () => {},
    logWs2: async () => {},
    sendWs2Analyses: async () => ({ sent: 0, errors: [], filtered: 1, skipped: 1, holds: ["SOLUSDT: 12-hour same-pair cooldown is active"] }),
  });
  assert.equal(result.analysed.length, 1);
  assert.equal(result.sent, 0);
  assert.equal(result.errors.length, 0);
  assert.match(result.holds[0], /SOLUSDT/);
  assert.match(result.holds[0], /cooldown/);
  const last = JSON.parse(records.get(scannerHandoff.SCANNER_WHALE_LAST_RUN_KEY));
  assert.match(last.holds[0], /SOLUSDT/);
});

test("Send to whale analyses one scanner signal and force-sends the screenshot report", async () => {
  const analysed = [];
  const sends = [];
  const result = await scannerHandoff.sendScannerSignalToWhale({ symbol: "1000PEPEUSDT", side: "LONG" }, "https://example.com", {
    ws2Settings: async () => ({}),
    readWs2: async symbol => { analysed.push(symbol); return makeWs2({ symbol, coin: "1000PEPE", status: "WAIT", side: null }); },
    saveBoardRows: async () => {},
    logWs2: async () => {},
    sendWs2Analyses: async (results, _origin, source, _deps, options) => {
      sends.push({ symbol: results[0].symbol, source, force: options?.force === true, status: results[0].status });
      return { sent: 1, errors: [], filtered: 0, holds: [] };
    },
  });
  assert.deepEqual(analysed, ["1000PEPEUSDT"]);
  assert.equal(sends[0].force, true);
  assert.equal(sends[0].status, "WAIT");
  assert.equal(result.sent, 1);
  assert.match(result.reason, /sent to Telegram/);
});

test("whale status WAIT still sends the screenshot report regardless of the saved rating minimum", async () => {
  const events = [];
  const result = await whaleDelivery.sendWs2Analyses([makeWs2({ status: "WAIT", calibration: { ...makeWs2().calibration, ratings: { LONG: { pullback: { rating: 8 }, market: { rating: 8 } }, SHORT: { pullback: { rating: 8 }, market: { rating: 8 } } } } })], "https://example.com", "scanner", {
    telegramConfig: async () => ({ enabled: true, chatId: "12345" }),
    loadRatingFilter: async () => ({ rating: 7, plan: "either" }),
    loadCooldown: async () => ({}),
    saveCooldown: async () => {},
    ws2RatedLines: reading => [reading.status, "📍 PULLBACK ENTRY", "📍 MARKET ENTRY"],
    deliverEvents: async (_config, batch) => { events.push(...batch); return { sent: batch.length, errors: [], filtered: 0 }; },
  });
  assert.equal(result.sent, 1);
  assert.match(events[0].lines.join("\n"), /WAIT/);
});

