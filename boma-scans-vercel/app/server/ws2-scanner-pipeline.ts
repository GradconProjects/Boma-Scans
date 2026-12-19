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
import type { Ws2Rated } from "@/app/lib/ws2/rating";
import { ws2RatedLines } from "@/app/lib/ws2/calibrated";
import { bars, marketRead } from "@/app/server/market-analysis";
import {
  readOwnerRecord,
  telegramConfig,
  writeOwnerRecord,
  type TelegramConfig,
} from "@/app/server/telegram-delivery";
import { logWs2, readWs2, saveBoardRows, ws2Settings } from "@/app/server/ws2/store";
import type { Ws2Settings } from "@/app/server/ws2/gather";
import { sendWs2Analyses } from "@/app/server/ws2-telegram";
import { enqueueScannerPairs, processScannerWhaleQueue, scannerSignalsFromRows, writeScannerSignalSet, type ScannerWhaleCandidate } from "@/app/server/scanner-whale-handoff";

export type PipelineSignalReport = {
  symbol: string;
  side: "LONG" | "SHORT" | null;
  status: string;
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
  pending: number;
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
    signals: ScannerRow[];
    errors: string[];
  }>;
  analyseWithWs2: (symbol: string, settings: Ws2Settings, now: number) => Promise<Ws2Rated>;
  saveWs2Readings: (readings: Ws2Rated[], settings: Ws2Settings, now: number) => Promise<void>;
  loadWs2Settings: () => Promise<Ws2Settings>;
  loadTelegramConfig: () => Promise<TelegramConfig | null>;
  sendAnalyses: typeof sendWs2Analyses;
  deliver?: (
    config: TelegramConfig,
    events: Array<{ key: string; symbol: string; lines: string[] }>,
    origin: string,
  ) => Promise<{ sent: number; errors: string[]; filtered: number }>;
  readRecord: (key: string) => Promise<string | null>;
  writeRecord: (key: string, payload: string) => Promise<void>;
};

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

  return {
    universe: tickers.length,
    scanned,
    skippedForTime,
    signals: rows,
    errors,
  };
}

function reportLines(reading: Ws2Rated): string[] {
  try {
    return [`Whale analysis report (scanner) — ${reading.symbol}: ${reading.status}`, "", ...ws2RatedLines(reading)];
  } catch {
    return [`Whale analysis report (scanner) — ${reading.symbol}: ${reading.status}`, reading.headline ?? reading.status];
  }
}

/** Run the server scanner and persist the recorded signal set. Used when a browser posts before any recent server scan. */
export async function refreshServerScannerSignals(
  options: { style?: TradingStyle; flexibility?: FlexibilityMode; now?: number; budgetMs?: number } = {},
  deps: Partial<PipelineDeps> = {},
) {
  const d: PipelineDeps = { ...DEFAULT_DEPS, ...deps };
  const now = options.now ?? Date.now();
  const settings = await d.loadWs2Settings();
  const scan = await d.scanSignals({
    style: options.style ?? "DAY",
    flexibility: options.flexibility ?? "STRICT",
    equity: settings.equity,
    maxPairs: 200,
    maxSignals: 400,
    now,
    deadlineMs: Date.now() + (options.budgetMs ?? 30_000),
  });
  const signals = scannerSignalsFromRows(scan.signals, settings.equity, true, now);
  const at = Date.now();
  await writeScannerSignalSet(signals, at, { writeOwnerRecord: d.writeRecord });
  return { at, signals, errors: scan.errors };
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
  sendAnalyses: sendWs2Analyses,
  readRecord: (key) => readOwnerRecord(key),
  writeRecord: (key, payload) => writeOwnerRecord(key, payload),
};

/**
 * Server-side pipeline with no browser required:
 * 1. Scan every liquid pair the scanner would display.
 * 2. Queue only scanner signals for Whale System 2.
 * 3. Analyse as many as the time budget allows and send screenshot reports that meet the rating filter.
 * Remaining pairs stay queued for later cron runs. Signals only: never places orders.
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
  const maxPairs = Math.max(1, Math.min(400, options.maxPairs ?? 200));
  const maxSignals = Math.max(1, options.maxSignals ?? 400);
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
    deadlineMs: started + Math.round(budgetMs * 0.55),
  });

  const candidates: ScannerWhaleCandidate[] = scannerSignalsFromRows(scan.signals, settings.equity, true, now);
  if (!dryRun) await writeScannerSignalSet(candidates, Date.now(), { writeOwnerRecord: d.writeRecord });
  const errors = [...scan.errors];
  const analysed: PipelineSignalReport[] = [];
  let sent = 0;
  let pending = candidates.length;

  const handoffDeps = {
    readWs2: (symbol: string, wsSettings: Ws2Settings, at?: number) => d.analyseWithWs2(symbol, wsSettings, at ?? now),
    saveBoardRows: async (readings: Ws2Rated[]) => { if (!dryRun) await d.saveWs2Readings(readings, settings, now); },
    logWs2: async () => ({ added: 0, previous: {} }),
    ws2Settings: async () => settings,
    sendWs2Analyses: async (results: Ws2Rated[], origin: string, source: "manual" | "automatic" | "scanner") => {
      if (dryRun) return { sent: 0, filtered: 0, errors: [], skipped: 0 };
      const config = await d.loadTelegramConfig().catch(() => null);
      if (!config?.enabled) return { sent: 0, filtered: 0, errors: ["Telegram not connected or disabled"], skipped: 0 };
      if (d.deliver) {
        const events = results.map(result => ({
          key: `ws2:analysis:${source}:${result.symbol}:${result.at}`,
          symbol: result.symbol,
          lines: reportLines(result),
        }));
        return d.deliver(config, events, origin);
      }
      return d.sendAnalyses(results, origin, source);
    },
    writeOwnerRecord: d.writeRecord,
    readOwnerRecord: d.readRecord,
  };

  const queued = await enqueueScannerPairs(candidates, options.origin, { source: "server", persist: !dryRun }, handoffDeps);

  const remaining = Math.max(8_000, budgetMs - (Date.now() - started));
  const processed = queued.pending.length
    ? await processScannerWhaleQueue(options.origin, { persist: !dryRun, send: !dryRun, budgetMs: remaining, queue: queued }, handoffDeps)
    : { analysed: [], sent: 0, pending: 0, errors: [], readings: [] as Ws2Rated[] };

  pending = processed.pending;
  sent = processed.sent;
  errors.push(...processed.errors);
  const readings = "readings" in processed ? processed.readings ?? [] : [];
  for (const reading of readings) {
    analysed.push({
      symbol: reading.symbol,
      side: reading.side,
      status: reading.status,
      eventKey: `ws2:analysis:scanner:${reading.symbol}:${reading.at}`,
        lines: reportLines(reading),
    });
  }
  if (dryRun) {
    for (const candidate of candidates) {
      if (analysed.some(item => item.symbol === candidate.symbol)) continue;
      try {
        const reading = await d.analyseWithWs2(candidate.symbol, settings, now);
        analysed.push({
          symbol: reading.symbol,
          side: reading.side,
          status: reading.status,
          eventKey: `ws2:analysis:scanner:${reading.symbol}:${reading.at}`,
          lines: reportLines(reading),
        });
      } catch (error) {
        errors.push(candidate.symbol + " WS2: " + (error instanceof Error ? error.message.slice(0, 120) : "WS2 analysis failed"));
        analysed.push({ symbol: candidate.symbol, side: candidate.side, status: "FAILED", eventKey: "", lines: [] });
      }
    }
    pending = 0;
  }

  const ms = Date.now() - started;
  if (!dryRun) {
    await d.writeRecord("scan-last-run", JSON.stringify({
      at: now, ms, scanned: scan.scanned, universe: scan.universe, skipped: scan.skippedForTime,
      qualified: candidates.map(candidate => candidate.symbol), held: [], sent, pending, problems: errors.length,
    })).catch(() => undefined);
  }

  return {
    ok: true,
    dryRun,
    style,
    flexibility,
    universe: scan.universe,
    scanned: scan.scanned,
    skippedForTime: scan.skippedForTime,
    qualified: candidates.length,
    pending,
    skippedCooldown: [],
    analysed,
    sent,
    filtered: 0,
    errors: errors.slice(0, 15),
    ms,
  };
}
