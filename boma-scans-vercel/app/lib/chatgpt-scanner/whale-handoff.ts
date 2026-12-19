import type { ScannerRow } from "@/app/lib/chatgpt-scanner/market";
export type WhaleCandidate = { symbol: string; side: "LONG" | "SHORT" };
export type WhaleHandoffResult = { analysed: number; approved: number; excluded: number; sent: number; errors: string[] };

/** All successfully scanned live rows reach the whale board; shortlist and entry-ready filters do not control the hand-off. */
export function scannerPairsForWhales(rows: Array<Pick<ScannerRow, "symbol" | "bias" | "demo">>): WhaleCandidate[] {
  return rows.filter(row => !row.demo && /^[A-Z0-9]{2,24}USDT$/.test(row.symbol)).map(row => ({ symbol: row.symbol, side: row.bias }));
}

export async function submitScannerPairs(candidates: WhaleCandidate[], post: typeof fetch = fetch,
  options: { onProgress?: (result: WhaleHandoffResult) => void; isCurrent?: () => boolean } = {}): Promise<WhaleHandoffResult> {
  const total: WhaleHandoffResult = { analysed: 0, approved: 0, excluded: 0, sent: 0, errors: [] };
  const unique = [...new Map(candidates.map(candidate => [candidate.symbol + ":" + candidate.side, candidate])).values()];
  for (let i = 0; i < unique.length; i += 6) {
    if (options.isCurrent && !options.isCurrent()) break;
    try {
      const response = await post("/api/ws2/scanner", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ candidates: unique.slice(i, i + 6) }),
      });
      const result = await response.json();
      if (!response.ok) { total.errors.push(result.error || "Whale hand-off failed (" + response.status + ")."); if (response.status === 401 || response.status === 403) break; continue; }
      total.analysed += result.analysed.length;
      total.approved += result.approved;
      total.excluded += result.excluded;
      total.sent += result.sent;
      total.errors.push(...result.errors);
    } catch { total.errors.push("Could not confirm whale analysis or Telegram delivery. Check the whale board before retrying."); }
    finally { options.onProgress?.({ ...total, errors: [...total.errors] }); }
  }
  return total;
}
