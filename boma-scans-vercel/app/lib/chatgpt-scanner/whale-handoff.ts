import type { ScannerRow } from "@/app/lib/chatgpt-scanner/market";
import { scannerSignalCandidates } from "@/app/lib/chatgpt-scanner/recommendations";
export type WhaleCandidate = { symbol: string; side: "LONG" | "SHORT" };
export type WhaleHandoffResult = { analysed: number; approved: number; excluded: number; sent: number; pending: number; errors: string[] };

/** Only scanner signals — qualified entry-ready long and short setups — are handed to Whale System 2. */
export function scannerPairsForWhales(rows: ScannerRow[], accountEquity: number, live: boolean, now = Date.now()): WhaleCandidate[] {
  return scannerSignalCandidates(rows, accountEquity, live, now);
}

async function readResult(response: Response): Promise<WhaleHandoffResult & { error?: string }> {
  const result = await response.json() as { analysed?: unknown[]; approved?: number; excluded?: number; sent?: number; pending?: number; errors?: string[]; error?: string };
  return {
    analysed: Array.isArray(result.analysed) ? result.analysed.length : 0,
    approved: result.approved ?? 0,
    excluded: result.excluded ?? 0,
    sent: result.sent ?? 0,
    pending: result.pending ?? 0,
    errors: result.errors ?? (result.error ? [result.error] : []),
    error: result.error,
  };
}

/** Queue scanner signals on the server, then keep asking the server to finish. Closing the page does not drop the queue. */
export async function submitScannerPairs(candidates: WhaleCandidate[], post: typeof fetch = fetch,
  options: { onProgress?: (result: WhaleHandoffResult) => void; isCurrent?: () => boolean } = {}): Promise<WhaleHandoffResult> {
  const total: WhaleHandoffResult = { analysed: 0, approved: 0, excluded: 0, sent: 0, pending: candidates.length, errors: [] };
  const unique = [...new Map(candidates.map(candidate => [candidate.symbol, candidate])).values()];
  if (!unique.length) return total;
  try {
    const enqueue = await post("/api/ws2/scanner", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "enqueue", signalsOnly: true, candidates: unique }),
    });
    const queued = await readResult(enqueue);
    if (!enqueue.ok) {
      total.errors.push(queued.error || "Whale hand-off failed (" + enqueue.status + ").");
      options.onProgress?.({ ...total, errors: [...total.errors] });
      return total;
    }
    Object.assign(total, queued, { errors: [...queued.errors] });
    options.onProgress?.({ ...total, errors: [...total.errors] });
    while (total.pending > 0) {
      if (options.isCurrent && !options.isCurrent()) break;
      const response = await post("/api/ws2/scanner", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "process" }),
      });
      const result = await readResult(response);
      if (!response.ok) {
        total.errors.push(result.error || "Whale hand-off failed (" + response.status + ").");
        if (response.status === 401 || response.status === 403) break;
        break;
      }
      Object.assign(total, result, { errors: [...new Set([...total.errors, ...result.errors])] });
      options.onProgress?.({ ...total, errors: [...total.errors] });
    }
  } catch { total.errors.push("Could not confirm whale analysis or Telegram delivery. The server queue continues if the pairs were accepted."); }
  finally { options.onProgress?.({ ...total, errors: [...total.errors] }); }
  return total;
}
