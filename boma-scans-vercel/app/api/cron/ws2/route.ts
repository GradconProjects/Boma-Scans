import { NextRequest, NextResponse } from "next/server";
import { cronAuthorized } from "@/app/server/cron-auth";
import { logWs2, nextUniverseSlice, readWs2, saveBoardRows, scoreWs2Log, symbolFor, ws2Settings } from "@/app/server/ws2/store";
import { sendWs2Analyses } from "@/app/server/ws2-telegram";
import { drainScannerWhaleQueue } from "@/app/server/scanner-whale-handoff";
import type { Ws2Rated as Ws2Result } from "@/app/lib/ws2/rating";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Whale System 2 shadow scan, every 15 minutes. Each run reads the watchlist plus the next slice of the most-traded
 * Bybit pairs (the whole universe is covered about once an hour), updates the market board, logs changed signals,
 * scores old ones, and sends every completed analysis when Telegram alerts are enabled.
 */
export async function GET(request: NextRequest) {
  if (!(await cronAuthorized(request))) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const started = Date.now(); const settings = await ws2Settings();
  const scannerQueue = await drainScannerWhaleQueue(request.nextUrl.origin, 20_000).catch(() => null);
  const watch = (await Promise.all(settings.watch.map(c => symbolFor(c).catch(() => null)))).filter((s): s is string => !!s);
  const take = Math.min(80, Math.max(0, Number(request.nextUrl.searchParams.get("take")) || 10));
  const slice = await nextUniverseSlice(settings.universe, take, new Set(watch)).catch(() => [] as string[]);
  const queue = Array.from(new Set([...watch, ...slice])); const results: Ws2Result[] = []; const errors: Array<{ symbol: string; error: string }> = [];
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let symbol = queue.shift(); symbol; symbol = queue.shift()) {
      if (Date.now() - started > 42_000) { errors.push({ symbol, error: "skipped: out of time" }); continue; }
      try { results.push(await readWs2(symbol, settings)); } catch (error) { errors.push({ symbol, error: error instanceof Error ? error.message.slice(0, 100) : "failed" }); }
    }
  }));
  await saveBoardRows(results).catch(() => undefined);
  await logWs2(results, settings).catch(() => undefined);
  const telegram = settings.alerts
    ? await sendWs2Analyses(results, request.nextUrl.origin, "automatic")
    : { sent: 0, filtered: 0, errors: ["Automatic whale Telegram reports are disabled."] };
  const scored = await scoreWs2Log(4).catch(() => 0);
  return NextResponse.json({ ok: true, analysed: results.map(r => ({ coin: r.coin, status: r.status, side: r.side, opportunity: r.scores.opportunity, rating: r.calibration.lead?.rating ?? null })), errors, alerts: telegram.sent, telegram, scored, scannerQueue, ms: Date.now() - started }, { headers: { "Cache-Control": "no-store" } });
}
