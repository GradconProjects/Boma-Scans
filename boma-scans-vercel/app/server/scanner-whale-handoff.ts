import { writeOwnerRecord } from "@/app/server/telegram-delivery";
import { readWs2, saveBoardRows, logWs2, ws2Settings } from "@/app/server/ws2/store";
import { sendWs2Analyses } from "@/app/server/ws2-telegram";

export type ScannerWhaleCandidate = { symbol: string; side: "LONG" | "SHORT" };

export function parseScannerWhaleCandidates(value: unknown): ScannerWhaleCandidate[] | null {
  if (!Array.isArray(value) || !value.length || value.length > 6) return null;
  const unique = new Map<string, ScannerWhaleCandidate>();
  for (const item of value) {
    if (!item || typeof item !== "object") return null;
    const { symbol, side } = item as Record<string, unknown>;
    if (typeof symbol !== "string" || !/^[A-Z0-9]{2,24}USDT$/.test(symbol) || (side !== "LONG" && side !== "SHORT")) return null;
    unique.set(symbol + ":" + side, { symbol, side });
  }
  return [...unique.values()];
}

/** Analyse the actual pairs found by the browser, without running another scanner universe. */
export async function handoffScannerPairs(
  candidates: ScannerWhaleCandidate[],
  origin: string,
  deps = { readWs2, saveBoardRows, logWs2, ws2Settings, sendWs2Analyses, writeOwnerRecord },
) {
  const settings = await deps.ws2Settings();
  const results: Awaited<ReturnType<typeof readWs2>>[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  const started = Date.now();
  const queue = candidates.filter(candidate => { if (seen.has(candidate.symbol)) return false; seen.add(candidate.symbol); return true; });
  await Promise.all(Array.from({ length: 2 }, async () => {
    for (let candidate = queue.shift(); candidate; candidate = queue.shift()) {
      if (Date.now() - started > 40_000) { errors.push(candidate.symbol + ": analysis time budget exhausted; no signal sent."); continue; }
      try { results.push(await deps.readWs2(candidate.symbol, settings)); }
      catch { errors.push(candidate.symbol + ": whale analysis failed; no signal sent."); }
    }
  }));
  await deps.saveBoardRows(results).catch(() => errors.push("Whale board could not be saved."));
  await deps.logWs2(results, settings).catch(() => errors.push("Whale log could not be saved."));
  const reports = results;
  const telegram = await deps.sendWs2Analyses(reports, origin, "scanner");
  const report = {
    analysed: results.map(result => ({ symbol: result.symbol, side: result.side, status: result.status })),
    approved: reports.length,
    excluded: results.length - reports.length,
    sent: telegram.sent,
    errors: [...errors, ...telegram.errors],
  };
  if (deps.writeOwnerRecord) await deps.writeOwnerRecord("scanner-whale-last-run", JSON.stringify({ at: Date.now(), requested: candidates.map(candidate => candidate.symbol), ...report })).catch(() => undefined);
  console.info("[scanner-whale] requested=%d analysed=%d sent=%d excluded=%d errors=%d", candidates.length, results.length, report.sent, report.excluded, report.errors.length);
  return report;
}
