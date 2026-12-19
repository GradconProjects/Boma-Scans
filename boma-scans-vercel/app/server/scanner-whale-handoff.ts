import { writeOwnerRecord, readOwnerRecord } from "@/app/server/telegram-delivery";
import { readWs2, saveBoardRows, logWs2, ws2Settings } from "@/app/server/ws2/store";
import { sendWs2Analyses } from "@/app/server/ws2-telegram";
import type { Ws2Rated } from "@/app/lib/ws2/rating";
import type { ScannerRow } from "@/app/lib/chatgpt-scanner/market";
import { scannerSignalCandidates } from "@/app/lib/chatgpt-scanner/recommendations";

export type ScannerWhaleCandidate = { symbol: string; side: "LONG" | "SHORT" };
export type ScannerWhaleQueue = {
  at: number;
  source: "browser" | "server" | "scanner";
  origin: string;
  signalOnly?: boolean;
  requested: ScannerWhaleCandidate[];
  pending: ScannerWhaleCandidate[];
  analysed: Array<{ symbol: string; side: string | null; status: string }>;
  sent: number;
  errors: string[];
  holds: string[];
};

export const SCANNER_WHALE_QUEUE_KEY = "scanner-whale-queue";
export const SCANNER_WHALE_LAST_RUN_KEY = "scanner-whale-last-run";
export const SCANNER_SIGNAL_SET_KEY = "scanner-signal-set";
export const SCANNER_SIGNAL_SET_MAX_AGE_MS = 20 * 60_000;
const MAX_CANDIDATES = 400;

export type ScannerSignalSet = { at: number; signals: ScannerWhaleCandidate[] };

export function parseScannerWhaleCandidates(value: unknown): ScannerWhaleCandidate[] | null {
  if (!Array.isArray(value) || !value.length || value.length > MAX_CANDIDATES) return null;
  const unique = new Map<string, ScannerWhaleCandidate>();
  for (const item of value) {
    if (!item || typeof item !== "object") return null;
    const { symbol, side } = item as Record<string, unknown>;
    if (typeof symbol !== "string" || !/^[A-Z0-9]{2,24}USDT$/.test(symbol) || (side !== "LONG" && side !== "SHORT")) return null;
    unique.set(symbol, { symbol, side });
  }
  return [...unique.values()];
}

/** Keep the old name for callers, but only scanner signals are returned. */
export function scannerPairsFromRows(rows: ScannerRow[], equity = 10_000, live = true, now = Date.now()): ScannerWhaleCandidate[] {
  return scannerSignalCandidates(rows, equity, live, now);
}

export function scannerSignalsFromRows(rows: ScannerRow[], equity: number, live: boolean, now = Date.now()): ScannerWhaleCandidate[] {
  return scannerSignalCandidates(rows, equity, live, now);
}

type HandoffDeps = {
  readWs2: typeof readWs2;
  saveBoardRows: typeof saveBoardRows;
  logWs2: typeof logWs2;
  ws2Settings: typeof ws2Settings;
  sendWs2Analyses: typeof sendWs2Analyses;
  writeOwnerRecord: typeof writeOwnerRecord;
  readOwnerRecord: typeof readOwnerRecord;
};

const DEFAULT_DEPS: HandoffDeps = { readWs2, saveBoardRows, logWs2, ws2Settings, sendWs2Analyses, writeOwnerRecord, readOwnerRecord };

function emptyReport(requested: ScannerWhaleCandidate[] = []) {
  return {
    analysed: [] as Array<{ symbol: string; side: string | null; status: string }>,
    approved: 0,
    excluded: 0,
    sent: 0,
    pending: requested.length,
    requested: requested.map(candidate => candidate.symbol),
    errors: [] as string[],
    holds: [] as string[],
  };
}

export async function readScannerWhaleQueue(deps: Pick<HandoffDeps, "readOwnerRecord"> = DEFAULT_DEPS): Promise<ScannerWhaleQueue | null> {
  try { return JSON.parse((await deps.readOwnerRecord(SCANNER_WHALE_QUEUE_KEY)) ?? "null") as ScannerWhaleQueue | null; }
  catch { return null; }
}

export async function readScannerSignalSet(deps: Pick<HandoffDeps, "readOwnerRecord"> = DEFAULT_DEPS): Promise<ScannerSignalSet | null> {
  try {
    const parsed = JSON.parse((await deps.readOwnerRecord(SCANNER_SIGNAL_SET_KEY)) ?? "null") as ScannerSignalSet | null;
    if (!parsed || !Number.isFinite(parsed.at) || !Array.isArray(parsed.signals)) return null;
    return parsed;
  } catch { return null; }
}

export async function writeScannerSignalSet(signals: ScannerWhaleCandidate[], at: number, deps: Pick<HandoffDeps, "writeOwnerRecord"> = DEFAULT_DEPS) {
  await deps.writeOwnerRecord(SCANNER_SIGNAL_SET_KEY, JSON.stringify({ at, signals } satisfies ScannerSignalSet));
}

export function recentScannerSignalSet(set: ScannerSignalSet | null, now = Date.now()) {
  if (!set || now - set.at > SCANNER_SIGNAL_SET_MAX_AGE_MS || set.at > now + 60_000) return null;
  return set;
}

export function intersectScannerSignals(posted: ScannerWhaleCandidate[], allowed: ScannerWhaleCandidate[]) {
  const allowedKeys = new Set(allowed.map(candidate => candidate.symbol + ":" + candidate.side));
  return posted.filter(candidate => allowedKeys.has(candidate.symbol + ":" + candidate.side));
}

async function writeQueue(queue: ScannerWhaleQueue, deps: HandoffDeps, persist: boolean) {
  if (!persist) return;
  await deps.writeOwnerRecord(SCANNER_WHALE_QUEUE_KEY, JSON.stringify(queue)).catch(() => undefined);
  await deps.writeOwnerRecord(SCANNER_WHALE_LAST_RUN_KEY, JSON.stringify({
    at: Date.now(),
    requested: queue.requested.map(candidate => candidate.symbol),
    analysed: queue.analysed,
    approved: queue.analysed.length,
    excluded: 0,
    sent: queue.sent,
    pending: queue.pending.length,
    errors: queue.errors,
    holds: queue.holds ?? [],
  })).catch(() => undefined);
}

function mergeCandidates(existing: ScannerWhaleCandidate[], incoming: ScannerWhaleCandidate[]) {
  const merged = new Map<string, ScannerWhaleCandidate>();
  for (const candidate of existing) merged.set(candidate.symbol, candidate);
  for (const candidate of incoming) merged.set(candidate.symbol, candidate);
  return [...merged.values()];
}

export async function enqueueScannerPairs(
  candidates: ScannerWhaleCandidate[],
  origin: string,
  options: { source?: ScannerWhaleQueue["source"]; persist?: boolean } = {},
  deps: HandoffDeps = DEFAULT_DEPS,
): Promise<ScannerWhaleQueue> {
  const persist = options.persist !== false;
  const previous = persist ? await readScannerWhaleQueue(deps) : null;
  const current = previous?.signalOnly === true ? previous : null;
  const unfinished = (current?.pending.length ?? 0) > 0;
  const analysedSymbols = new Set((current?.analysed ?? []).map(item => item.symbol));
  const pending = unfinished
    ? mergeCandidates(current?.pending ?? [], candidates.filter(candidate => !analysedSymbols.has(candidate.symbol)))
    : [...candidates];
  const requested = unfinished
    ? mergeCandidates(current?.requested ?? [], candidates)
    : [...candidates];
  const queue: ScannerWhaleQueue = {
    at: Date.now(),
    source: options.source ?? "scanner",
    origin,
    signalOnly: true,
    requested,
    pending,
    analysed: unfinished ? current?.analysed ?? [] : [],
    sent: unfinished ? current?.sent ?? 0 : 0,
    errors: unfinished ? current?.errors ?? [] : [],
    holds: unfinished ? current?.holds ?? [] : [],
  };
  await writeQueue(queue, deps, persist);
  return queue;
}

/** Analyse queued scanner pairs without a browser. Remaining pairs stay queued for the next server run. */
export async function processScannerWhaleQueue(
  origin: string,
  options: { budgetMs?: number; persist?: boolean; send?: boolean; queue?: ScannerWhaleQueue } = {},
  deps: HandoffDeps = DEFAULT_DEPS,
) {
  const persist = options.persist !== false;
  const send = options.send !== false;
  const budgetMs = options.budgetMs ?? 42_000;
  const started = Date.now();
  const queue = options.queue ?? await readScannerWhaleQueue(deps);
  if (!queue) return emptyReport();
  if (queue.signalOnly !== true) {
    queue.pending = [];
    queue.requested = [];
    queue.analysed = [];
    queue.sent = 0;
    queue.errors = ["Dropped queued pairs that were not scanner signals."];
    queue.holds = [];
    queue.signalOnly = true;
    await writeQueue(queue, deps, persist);
    return emptyReport();
  }
  const settings = await deps.ws2Settings();
  const analysedNow: Ws2Rated[] = [];
  const errors: string[] = [];
  if (!Array.isArray(queue.holds)) queue.holds = [];

  while (queue.pending.length && Date.now() - started < budgetMs) {
    const batch = queue.pending.splice(0, 3);
    const results = await Promise.all(batch.map(async candidate => {
      try { return await deps.readWs2(candidate.symbol, settings); }
      catch {
        errors.push(candidate.symbol + ": whale analysis failed; no report sent.");
        return null;
      }
    }));
    const completed = results.filter((result): result is Ws2Rated => !!result);
    const already = new Set(queue.analysed.map(item => item.symbol));
    const fresh = completed.filter(result => !already.has(result.symbol));
    analysedNow.push(...fresh);
    for (const result of fresh) queue.analysed.push({ symbol: result.symbol, side: result.side, status: result.status });
    if (fresh.length) {
      await deps.saveBoardRows(fresh).catch(() => errors.push("Whale board could not be saved."));
      await deps.logWs2(fresh, settings).catch(() => errors.push("Whale log could not be saved."));
    }
    if (send && fresh.length) {
      const telegram = await deps.sendWs2Analyses(fresh, origin || queue.origin, "scanner");
      queue.sent += telegram.sent;
      errors.push(...telegram.errors);
      const holds = telegram.holds ?? [];
      if (holds.length) queue.holds = [...queue.holds, ...holds].slice(-20);
      else if ((telegram.skipped ?? 0) > 0 && telegram.sent === 0 && !telegram.errors.length) {
        for (const result of fresh) {
          const hold = result.symbol + ": analysed, but Telegram was not sent";
          queue.holds = [...queue.holds, hold].slice(-20);
          console.info("[scanner-whale] not sent · %s", hold);
        }
      }
    }
    queue.errors = [...queue.errors, ...errors.splice(0)].slice(-20);
    await writeQueue(queue, deps, persist);
  }

  const report = {
    analysed: queue.analysed,
    approved: queue.analysed.length,
    excluded: 0,
    sent: queue.sent,
    pending: queue.pending.length,
    requested: queue.requested.map(candidate => candidate.symbol),
    errors: queue.errors,
    holds: queue.holds,
    readings: analysedNow,
  };
  console.info("[scanner-whale] requested=%d analysed=%d pending=%d sent=%d errors=%d skipped=%d", queue.requested.length, queue.analysed.length, queue.pending.length, queue.sent, queue.errors.length, queue.holds.length);
  for (const hold of queue.holds) console.info("[scanner-whale] hold · %s", hold);
  return report;
}

/** Analyse one scanner signal and push its Whale System 2 screenshot report, even if automatic delivery held it. */
export async function sendScannerSignalToWhale(
  candidate: ScannerWhaleCandidate,
  origin: string,
  deps: Partial<HandoffDeps> = {},
) {
  const d: HandoffDeps = { ...DEFAULT_DEPS, ...deps };
  const settings = await d.ws2Settings();
  let reading: Ws2Rated;
  try { reading = await d.readWs2(candidate.symbol, settings); }
  catch {
    const reason = candidate.symbol + ": whale analysis failed; no report sent.";
    console.info("[scanner-whale] button · %s", reason);
    return { symbol: candidate.symbol, side: candidate.side, sent: 0, analysed: 0, errors: [reason], holds: [reason], reason };
  }
  await d.saveBoardRows([reading]).catch(() => undefined);
  await d.logWs2([reading], settings).catch(() => undefined);
  const telegram = await d.sendWs2Analyses([reading], origin, "scanner", undefined, { force: true });
  const holds = telegram.holds ?? [];
  const reason = telegram.sent
    ? candidate.symbol + " whale report sent to Telegram."
    : (telegram.errors[0] || holds[0] || candidate.symbol + ": whale report was not sent.");
  console.info("[scanner-whale] button · %s · sent=%d · %s", candidate.symbol, telegram.sent, reason);
  return {
    symbol: candidate.symbol,
    side: candidate.side,
    analysed: 1,
    sent: telegram.sent,
    status: reading.status,
    ws2Side: reading.side,
    errors: telegram.errors,
    holds,
    reason,
  };
}

/** Analyse the actual pairs found by the scanner, without running another scanner universe. */
export async function handoffScannerPairs(
  candidates: ScannerWhaleCandidate[],
  origin: string,
  deps: Partial<HandoffDeps> = {},
  options: { persist?: boolean; send?: boolean; budgetMs?: number; source?: ScannerWhaleQueue["source"] } = {},
) {
  const custom = Object.keys(deps).length > 0;
  const d: HandoffDeps = { ...DEFAULT_DEPS, ...deps };
  const persist = options.persist ?? (!custom || typeof deps.writeOwnerRecord === "function");
  const send = options.send ?? true;
  const queue = await enqueueScannerPairs(candidates, origin, { source: options.source ?? "scanner", persist }, d);
  return processScannerWhaleQueue(origin, { persist, send, budgetMs: options.budgetMs, queue: persist ? undefined : queue }, d);
}

export async function drainScannerWhaleQueue(origin: string, budgetMs = 42_000, deps: Partial<HandoffDeps> = {}) {
  const queue = await readScannerWhaleQueue({ ...DEFAULT_DEPS, ...deps });
  if (!queue?.pending.length) return emptyReport(queue?.requested ?? []);
  return processScannerWhaleQueue(origin, { budgetMs }, { ...DEFAULT_DEPS, ...deps });
}
