import { NextRequest, NextResponse } from "next/server";
import { cronAuthorized } from "@/app/server/cron-auth";
import { telegramConfig } from "@/app/server/telegram-delivery";
import { pollTelegram } from "@/app/server/telegram-poll";
import { OWNER_ID } from "@/app/server/owner-auth";
import { drainScannerWhaleQueue } from "@/app/server/scanner-whale-handoff";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Lightweight scheduled Telegram command poller (replaces the removed old scanner
 * monitor and Whale System 1 alerts). Trade signals are now produced by /api/cron/scan
 * (ChatGPT v1.5 scanner -> Whale System 2) and Whale System 2's own /api/cron/ws2.
 */
export async function GET(request: NextRequest) {
  if (!(await cronAuthorized(request))) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  const whaleQueue = await drainScannerWhaleQueue(request.nextUrl.origin, 25_000).catch((error) => ({
    pending: -1,
    errors: [error instanceof Error ? error.message : "whale queue failed"],
  }));
  const config = await telegramConfig();
  if (!config?.enabled) {
    return NextResponse.json({ skipped: "Telegram not connected", whaleQueue }, { headers: { "Cache-Control": "no-store" } });
  }
  const polled = await pollTelegram(OWNER_ID, config.chatId, request.nextUrl.origin).catch((error) => ({
    processed: 0,
    error: error instanceof Error ? error.message : "poll failed",
  }));
  return NextResponse.json({ ok: true, polled, whaleQueue }, { headers: { "Cache-Control": "no-store" } });
}
