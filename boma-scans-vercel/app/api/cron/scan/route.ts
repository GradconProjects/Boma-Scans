import { NextRequest, NextResponse } from "next/server";
import { cronAuthorized } from "@/app/server/cron-auth";
import { runWs2ScannerPipeline } from "@/app/server/ws2-scanner-pipeline";
import type { TradingStyle } from "@/app/lib/chatgpt-scanner/market";
import type { FlexibilityMode } from "@/app/lib/chatgpt-scanner/entry-policy";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Scheduled pipeline (server-side, no browser needed):
 * ChatGPT v1.5 scanner finds qualified LONG/SHORT trades -> Whale System 2 analyses
 * each trade first -> sends Telegram signal reflecting WS2's analysis and scanner levels.
 */
export async function GET(request: NextRequest) {
  if (!(await cronAuthorized(request))) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  const params = request.nextUrl.searchParams;
  const styleParam = (params.get("style") ?? "DAY").toUpperCase();
  const flexParam = (params.get("flexibility") ?? "STRICT").toUpperCase();
  const style: TradingStyle =
    styleParam === "SCALP" || styleParam === "DAY" || styleParam === "SWING" || styleParam === "POSITION"
      ? styleParam
      : "DAY";
  const flexibility: FlexibilityMode =
    flexParam === "STRICT" || flexParam === "BALANCED" || flexParam === "FLEXIBLE"
      ? flexParam
      : "STRICT";
  const dryRun = params.get("dryRun") === "1" || params.get("dryRun") === "true";
  const maxPairs = Number(params.get("maxPairs")) || 200;

  const result = await runWs2ScannerPipeline({
    origin: request.nextUrl.origin,
    style,
    flexibility,
    maxPairs,
    dryRun,
  });

  return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
}
