import { checkPaperTrades } from "@/app/server/ws2-paper-trades";
import { NextRequest, NextResponse } from "next/server";
import { cronAuthorized } from "@/app/server/cron-auth";
import { telegramConfig } from "@/app/server/telegram-delivery";
import { pollTelegram } from "@/app/server/telegram-poll";
import { OWNER_ID } from "@/app/server/owner-auth";
import { drainScannerWhaleQueue } from "@/app/server/scanner-whale-handoff";
import { checkMonitoredTrades } from "@/app/server/ws2-trade-monitor";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Owner command polling, opted-in entered-trade alerts and queued scanner/whale handoffs. */
export async function GET(request: NextRequest) {
  if (!(await cronAuthorized(request))) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const startedAt = Date.now();
  const config = await telegramConfig();
  // Process "I entered" / "I closed" before price checks in the same cycle.
  const polled = config?.enabled ? await pollTelegram(OWNER_ID, config.chatId, request.nextUrl.origin).catch(error => ({
    processed: 0, error: error instanceof Error ? error.message : "poll failed",
  })) : { processed: 0 };
  const trades = await checkMonitoredTrades(request.nextUrl.origin, 6_000).catch(error => ({
    error: error instanceof Error ? error.message : "Trade monitoring failed",
  }));
  const paper = await checkPaperTrades(6_000).catch(() => ({ error: "Paper monitoring failed" }));
  const whaleQueue = await drainScannerWhaleQueue(request.nextUrl.origin, Math.max(0, Math.min(25_000, 45_000 - (Date.now() - startedAt)))).catch(error => ({
    pending: -1, errors: [error instanceof Error ? error.message : "whale queue failed"],
  }));
  return NextResponse.json({ ok: true, polled, trades, paper, whaleQueue, ...(!config?.enabled ? { skipped: "Telegram not connected" } : {}) },
    { headers: { "Cache-Control": "no-store" } });
}

