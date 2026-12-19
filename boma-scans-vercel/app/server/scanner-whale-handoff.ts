import { writeOwnerRecord, readOwnerRecord } from "@/app/server/telegram-delivery";
import { readWs2, saveBoardRows, logWs2, ws2Settings } from "@/app/server/ws2/store";
import { sendWs2Analyses } from "@/app/server/ws2-telegram";
import type { Ws2Rated } from "@/app/lib/ws2/rating";

export type ScannerWhaleCandidate = { symbol: string; side: "LONG" | "SHORT" };
export type ScannerWhaleQueue = {
  at: number;
  source: "browser" | "server" | "scanner";
  origin: string;
  requested: ScannerWhaleCandidate[];
  pending: ScannerWhaleCandidate[];
  analysed: Array<{ symbol: string; side: string | null; status: string }>;
  sent: number;
  errors: string[];
};

export const SCANNER_WHALE_QUEUE_KEY = "scanner-whale-queue";
export const SCANNER_WHALE_LAST_RUN_KEY = "scanner-whale-last-run";
const MAX_CANDIDATES = 400;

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

export function scannerPairsFromRows(rows: Array<{ symbol?: string; bias?: string; side?: string; demo?: boolean }>): ScannerWhaleCandidate[] {
  const unique = new Map<string, ScannerWhaleCandidate>();
  for (const row of rows) {
    if (row.demo) continue;
    const symbol = String(row.symbol ?? "");
    const side = row.side === "SHORT" || row.bias === "SHORT" ? "SHORT" : row.side === "LONG" || row.bias === "LONG" ? "LONG" : null;
    if (!side || !/^[A-Z0-9]{2,24}USDT$/.test(symbol) || unique.has(symbol)) continue;
    unique.set(symbol, { symbol, side });
  }
  return [...unique.values()];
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
  };
}

export async function readScannerWhaleQueue(deps: Pick<HandoffDeps, "readOwnerRecord"> = DEFAULT_DEPS): Promise<ScannerWhaleQueue | null> {
  try { return JSON.parse((await deps.readOwnerRecord(SCANNER_WHALE_QUEUE_KEY)) ?? "null") as ScannerWhaleQueue | null; }
  catch { return null; }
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
  const pending = mergeCandidates(previous?.pending ?? [], candidates);
  const requested = mergeCandidates(previous?.requested ?? previous?.pending ?? [], candidates);
  const queue: ScannerWhaleQueue = {
    at: Date.now(),
    source: options.source ?? "scanner",
    origin,
    requested,
    pending,
    analysed: previous?.analysed ?? [],
    sent: previous?.sent ?? 0,
    errors: previous?.errors ?? [],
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
  const settings = await deps.ws2Settings();
  const analysedNow: Ws2Rated[] = [];
  const errors: string[] = [];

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
    analysedNow.push(...completed);
    for (const result of completed) queue.analysed.push({ symbol: result.symbol, side: result.side, status: result.status });
    if (completed.length) {
      await deps.saveBoardRows(completed).catch(() => errors.push("Whale board could not be saved."));
      await deps.logWs2(completed, settings).catch(() => errors.push("Whale log could not be saved."));
    }
    if (send && completed.length) {
      const telegram = await deps.sendWs2Analyses(completed, origin || queue.origin, "scanner");
      queue.sent += telegram.sent;
      errors.push(...telegram.errors);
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
    readings: analysedNow,
  };
  console.info("[scanner-whale] requested=%d analysed=%d pending=%d sent=%d errors=%d", queue.requested.length, queue.analysed.length, queue.pending.length, queue.sent, queue.errors.length);
  return report;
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
