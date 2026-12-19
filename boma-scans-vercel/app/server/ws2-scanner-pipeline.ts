import {
  STYLE_CONFIG,
  STYLE_LIQUIDITY_FLOOR,
  analyzeBtcRelationship,
  analyzeMarket,
  contextIntervals,
  normalizeInstrument,
  normalizeTicker,
  scannerRowFromAnalysis,
  type Candle,
  type MarketInstrument,
  type MarketTicker,
  type ScannerRow,
  type TradingStyle,
} from "@/app/lib/chatgpt-scanner/market";
import type { FlexibilityMode } from "@/app/lib/chatgpt-scanner/entry-policy";
import { getMediumRiskShortlist, isMediumRiskTake } from "@/app/lib/chatgpt-scanner/recommendations";
import { snapshotSignal, type SignalSnapshot } from "@/app/lib/chatgpt-scanner/signal-alerts";
import {
  WS2_SCANNER_COOLDOWN_MS,
  assessWs2ForSignal,
  buildWs2ScannerEvent,
  filterCooldownSignals,
  recordCooldowns,
  type Ws2Assessment,
} from "@/app/lib/ws2-scanner-bridge";
import type { TelegramEvent } from "@/app/lib/telegram-events";
import type { Ws2Rated } from "@/app/lib/ws2/rating";
import { bars, marketRead } from "@/app/server/market-analysis";
import {
  deliverEvents,
  readOwnerRecord,
  telegramConfig,
  writeOwnerRecord,
  type TelegramConfig,
} from "@/app/server/telegram-delivery";
import { logWs2, readWs2, saveBoardRows, ws2Settings } from "@/app/server/ws2/store";
import type { Ws2Settings } from "@/app/server/ws2/gather";

export type PipelineSignalReport = {
  symbol: string;
  side: "LONG" | "SHORT";
  entry: number;
  stop: number;
  targets: number[];
  ws2Verdict: Ws2Assessment["verdict"];
  ws2Label: string;
  ws2Status: string;
  ws2Rating: number | null;
  eventKey: string;
  lines: string[];
};

export type PipelineResult = {
  ok: boolean;
  dryRun: boolean;
  style: TradingStyle;
  flexibility: FlexibilityMode;
  universe: number;
  scanned: number;
  skippedForTime: number;
  qualified: number;
  skippedCooldown: Array<{ symbol: string; side: "LONG" | "SHORT"; until: number }>;
  analysed: PipelineSignalReport[];
  sent: number;
  filtered: number;
  errors: string[];
  ms: number;
};

export type PipelineDeps = {
  scanSignals: (opts: {
    style: TradingStyle;
    flexibility: FlexibilityMode;
    equity: number;
    maxPairs: number;
    maxSignals: number;
    now: number;
    deadlineMs: number;
  }) => Promise<{
    universe: number;
    scanned: number;
    skippedForTime: number;
    signals: SignalSnapshot[];
    errors: string[];
  }>;
  analyseWithWs2: (symbol: string, settings: Ws2Settings, now: number) => Promise<Ws2Rated>;
  saveWs2Readings: (readings: Ws2Rated[], settings: Ws2Settings, now: number) => Promise<void>;
  loadWs2Settings: () => Promise<Ws2Settings>;
  loadTelegramConfig: () => Promise<TelegramConfig | null>;
  deliver: (
    config: TelegramConfig,
    events: TelegramEvent[],
    origin: string,
  ) => Promise<{ sent: number; errors: string[]; filtered: number }>;
  readRecord: (key: string) => Promise<string | null>;
  writeRecord: (key: string, payload: string) => Promise<void>;
};

const COOLDOWN_RECORD_KEY = "ws2-scanner-cooldown";

async function scanPairWithChatGptScanner(
  symbol: string,
  ticker: MarketTicker,
  instrument: MarketInstrument | undefined,
  btcCandles: Candle[],
  style: TradingStyle,
  flexibility: FlexibilityMode,
  fee: number,
  slippage: number,
): Promise<ScannerRow | null> {
  const interval = STYLE_CONFIG[style].interval;
  const [context, macro] = contextIntervals(interval);
  const [fast, mid, slow] = await Promise.all([
    bars(symbol, interval, 260),
    bars(symbol, context, 240),
    bars(symbol, macro, 220),
  ]);
  if (fast.length < 31 || mid.length < 31 || slow.length < 31) return null;
  const analysis = analyzeMarket(fast, mid, slow, ticker, style, {
    flexibility,
    takerFeePct: fee,
    slippagePct: slippage,
  });
  const btcRelationship = analyzeBtcRelationship(symbol, fast, btcCandles, analysis);
  return scannerRowFromAnalysis(ticker, analysis, false, instrument, style, btcRelationship);
}

async function defaultScanSignals(opts: {
  style: TradingStyle;
  flexibility: FlexibilityMode;
  equity: number;
  maxPairs: number;
  maxSignals: number;
  now: number;
  deadlineMs: number;
}) {
  const errors: string[] = [];
  const interval = STYLE_CONFIG[opts.style].interval;
  const floor = STYLE_LIQUIDITY_FLOOR[opts.style];

  const [tickersPayload, instrumentsPayload, btcCandles] = await Promise.all([
    marketRead({ kind: "tickers" }),
    marketRead({ kind: "instruments" }).catch(() => ({ result: { list: [] as unknown[] } })),
    bars("BTCUSDT", interval, 260),
  ]);

  const instruments = new Map<string, MarketInstrument>();
  for (const raw of (instrumentsPayload.result?.list ?? []) as Record<string, unknown>[]) {
    const inst = normalizeInstrument(raw);
    if (inst.symbol) instruments.set(inst.symbol, inst);
  }

  const tickers = ((tickersPayload.result?.list ?? []) as Record<string, unknown>[])
    .map(normalizeTicker)
    .filter((t) => /^[A-Z0-9]{2,24}USDT$/.test(t.symbol) && t.turnover24h >= floor)
    .sort((a, b) => b.turnover24h - a.turnover24h)
    .slice(0, opts.maxPairs);

  const queue = [...tickers];
  const rows: ScannerRow[] = [];
  let scanned = 0;
  let skippedForTime = 0;

  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let ticker = queue.shift(); ticker; ticker = queue.shift()) {
        if (Date.now() > opts.deadlineMs) {
          skippedForTime++;
          continue;
        }
        try {
          const row = await scanPairWithChatGptScanner(
            ticker.symbol,
            ticker,
            instruments.get(ticker.symbol),
            btcCandles,
            opts.style,
            opts.flexibility,
            0.055,
            0.02,
          );
          scanned++;
          if (row) rows.push(row);
        } catch (error) {
          errors.push(
            ticker.symbol + ": " + (error instanceof Error ? error.message.slice(0, 80) : "scan failed"),
          );
        }
      }
    }),
  );

  // ChatGPT v1.5 shortlist treats LONG and SHORT equally.
  const picks = getMediumRiskShortlist(rows, opts.equity, true, opts.maxSignals, opts.now).filter(
    (pick) =>
      isMediumRiskTake(pick.row, true, opts.now) &&
      pick.quantity > 0 &&
      pick.leverage > 0 &&
      pick.row.takeProfits.length === 5 &&
      pick.row.takeProfits.every((tp) => tp.available),
  );

  return {
    universe: tickers.length,
    scanned,
    skippedForTime,
    signals: picks.map(snapshotSignal),
    errors,
  };
}

const DEFAULT_DEPS: PipelineDeps = {
  scanSignals: defaultScanSignals,
  analyseWithWs2: (symbol, settings, now) => readWs2(symbol, settings, now),
  saveWs2Readings: async (readings, settings, now) => {
    if (!readings.length) return;
    await saveBoardRows(readings, now).catch(() => undefined);
    await logWs2(readings, settings, now).catch(() => undefined);
  },
  loadWs2Settings: () => ws2Settings(),
  loadTelegramConfig: () => telegramConfig(),
  deliver: (config, events, origin) => deliverEvents(config, events, origin),
  readRecord: (key) => readOwnerRecord(key),
  writeRecord: (key, payload) => writeOwnerRecord(key, payload),
};

/**
 * Unified server-side pipeline:
 * 1. ChatGPT v1.5 scanner scans Bybit USDT perpetuals for qualified LONG and SHORT setups.
 * 2. Deduplicates against a 12-hour per-(symbol, side) cooldown.
 * 3. Runs Whale System 2 analysis FIRST on each qualified trade (without modifying Whale System 2).
 * 4. Builds a Telegram signal containing both Whale System 2's analysis and the scanner's setup,
 *    and sends it via existing Telegram delivery (unless dryRun is true).
 * Signals only: never places, amends, or cancels exchange orders.
 */
export async function runWs2ScannerPipeline(
  options: {
    origin: string;
    style?: TradingStyle;
    flexibility?: FlexibilityMode;
    maxPairs?: number;
    maxSignals?: number;
    cooldownMs?: number;
    dryRun?: boolean;
    now?: number;
    budgetMs?: number;
  },
  deps: Partial<PipelineDeps> = {},
): Promise<PipelineResult> {
  const d: PipelineDeps = { ...DEFAULT_DEPS, ...deps };
  const started = Date.now();
  const now = options.now ?? started;
  const style: TradingStyle = options.style ?? "DAY";
  const flexibility: FlexibilityMode = options.flexibility ?? "STRICT";
  const maxPairs = Math.max(1, Math.min(200, options.maxPairs ?? 200));
  const maxSignals = Math.max(1, options.maxSignals ?? 100);
  const cooldownMs = options.cooldownMs ?? WS2_SCANNER_COOLDOWN_MS;
  const dryRun = Boolean(options.dryRun);
  const budgetMs = options.budgetMs ?? 42_000;

  const settings = await d.loadWs2Settings();
  const scan = await d.scanSignals({
    style,
    flexibility,
    equity: settings.equity,
    maxPairs,
    maxSignals,
    now,
    deadlineMs: started + Math.round(budgetMs * 0.65),
  });

  let cooldowns: Record<string, number> = {};
  try {
    const raw = await d.readRecord(COOLDOWN_RECORD_KEY);
    if (raw) cooldowns = JSON.parse(raw) as Record<string, number>;
  } catch {
    cooldowns = {};
  }

  const { due, skipped } = filterCooldownSignals(scan.signals, cooldowns, now, cooldownMs);
  const errors = [...scan.errors];
  const ws2Readings: Ws2Rated[] = [];
  const events: TelegramEvent[] = [];
  const analysed: PipelineSignalReport[] = [];

  for (const signal of due) {
    let ws2: Ws2Rated | null = null;
    let ws2Error: string | undefined;
    try {
      ws2 = await d.analyseWithWs2(signal.symbol, settings, now);
      ws2Readings.push(ws2);
    } catch (error) {
      ws2Error = error instanceof Error ? error.message.slice(0, 120) : "WS2 analysis failed";
      errors.push(signal.symbol + " WS2: " + ws2Error);
    }

    const assessment = assessWs2ForSignal(signal, ws2, ws2Error);
    const event = buildWs2ScannerEvent(signal, ws2, options.origin, now, ws2Error, cooldownMs);
    if (assessment.verdict === "AGREES_READY") events.push(event);
    analysed.push({
      symbol: signal.symbol,
      side: signal.side,
      entry: signal.entry,
      stop: signal.stop,
      targets: signal.targets.map((tp) => tp.price),
      ws2Verdict: assessment.verdict,
      ws2Label: assessment.label,
      ws2Status: assessment.status,
      ws2Rating: assessment.rating,
      eventKey: event.key,
      lines: event.lines,
    });
  }

  if (!dryRun && ws2Readings.length) {
    await d.saveWs2Readings(ws2Readings, settings, now).catch(() => undefined);
  }

  let sent = 0;
  let filtered = 0;
  if (!dryRun && events.length) {
    const config = await d.loadTelegramConfig().catch(() => null);
    if (config && config.enabled) {
      const delivery = await d.deliver(config, events, options.origin);
      sent = delivery.sent;
      filtered = delivery.filtered;
      errors.push(...delivery.errors);
      if (sent > 0) {
        const nextCooldowns = recordCooldowns(
          cooldowns,
          due.filter((s) => analysed.some((a) => a.symbol === s.symbol && a.side === s.side && a.ws2Verdict === "AGREES_READY")).map((s) => ({ symbol: s.symbol, side: s.side })),
          now,
          cooldownMs,
        );
        await d.writeRecord(COOLDOWN_RECORD_KEY, JSON.stringify(nextCooldowns)).catch(() => undefined);
      }
    } else {
      errors.push("Telegram not connected or disabled");
    }
  }

  const ms = Date.now() - started;
  if (!dryRun) {
    await d
      .writeRecord(
        "scan-last-run",
        JSON.stringify({
          at: now,
          ms,
          scanned: scan.scanned,
          universe: scan.universe,
          skipped: scan.skippedForTime,
          qualified: scan.signals.map((s) => s.symbol),
          held: [],
          sent,
          problems: errors.length,
        }),
      )
      .catch(() => undefined);
  }

  return {
    ok: true,
    dryRun,
    style,
    flexibility,
    universe: scan.universe,
    scanned: scan.scanned,
    skippedForTime: scan.skippedForTime,
    qualified: scan.signals.length,
    skippedCooldown: skipped,
    analysed,
    sent,
    filtered,
    errors: errors.slice(0, 15),
    ms,
  };
}
