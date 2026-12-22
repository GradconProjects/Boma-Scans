import { ensureSchedule } from "@/app/server/cron-schedule";
import { NextRequest, NextResponse } from "next/server";
import { getOwnerUser } from "@/app/server/owner-auth";
import { startTrade, closeTrade, monitoredTrades, allEnteredTrades, setTradeMonitoring } from "@/app/server/ws2-trade-monitor";
export const dynamic = "force-dynamic";
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
export async function GET() {
  if (!await getOwnerUser()) return reply({ error: "Sign in at /login." }, 401);
  return reply({ trades: await monitoredTrades(), entered: await allEnteredTrades() });
}
export async function POST(request: NextRequest) {
  if (!await getOwnerUser()) return reply({ error: "Sign in at /login." }, 401);
  if (request.headers.get("origin") !== request.nextUrl.origin) return reply({ error: "Origin rejected." }, 403);
  if (Number(request.headers.get("content-length")) > 2048) return reply({ error: "Request too large." }, 413);
  const text = await request.text();
  if (text.length > 2048) return reply({ error: "Request too large." }, 413);
  try {
    const body = JSON.parse(text) as { action?: string; id?: string; kind?: string; fill?: unknown };
    if (body.action === "pause" || body.action === "resume") {
      const trade = await setTradeMonitoring(String(body.id ?? ""), body.action === "resume");
      const schedule = body.action === "resume" ? await ensureSchedule(request.nextUrl.origin).catch(() => null) : null;
      return reply({ trade, schedule });
    }
    if (body.action === "close") { await closeTrade(String(body.id ?? "")); return reply({ ok: true }); }
    if (body.action !== "enter" || !["pullback", "market"].includes(body.kind ?? "")) return reply({ error: "Choose a saved pullback or market plan." }, 400);
    if (body.fill !== undefined && (typeof body.fill !== "number" || !Number.isFinite(body.fill))) return reply({ error: "Enter a valid fill price." }, 400);
    const trade = await startTrade(String(body.id ?? ""), body.kind as "pullback" | "market", body.fill as number | undefined);
    const schedule = await ensureSchedule(request.nextUrl.origin).catch(() => null);
    return reply({ trade, schedule });
  } catch (error) { return reply({ error: error instanceof Error ? error.message : "Monitoring could not be updated." }, 400); }
}

