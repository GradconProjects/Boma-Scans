import { hasSignalEntry, hasLoggedSignalEntry } from "@/app/lib/ws2/signal-entry";
import { registerTradePlan } from "@/app/server/ws2-trade-monitor";
import { readOwnerRecord } from "@/app/server/telegram-delivery";
import { sendWs2Analyses } from "@/app/server/ws2-telegram";
import { NextRequest, NextResponse } from "next/server";
import { getOwnerUser } from "@/app/server/owner-auth";
import { analyseWs2, saveWs2Settings, scoreWs2Log, ws2Board, ws2Log, ws2Settings } from "@/app/server/ws2/store";
import { ensureWs2Schedule } from "@/app/server/ws2/schedule";
import { summarise } from "@/app/lib/ws2/outcomes";
import { WS2_SOURCES } from "@/app/lib/ws2/registry";
import { WS2_THRESHOLDS, WS2_WEIGHTS } from "@/app/lib/ws2/engine";
import { WS2_CALIBRATION, WS2_COMPARISON } from "@/app/lib/ws2/calibrated";
import type { RatingChoice, RatingPlan } from "@/app/lib/ws2/rating-filter";
import type { Ws2Settings } from "@/app/server/ws2/gather";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Whale System 2. GET: settings, signal log, performance, method. POST: analyse a coin or change settings. */
export async function GET(request: NextRequest) {
  const user = await getOwnerUser(); if (!user) return reply({ error: "Sign in at /login." }, 401);
  const schedule = await ensureWs2Schedule(request.nextUrl.origin).catch(() => null);
  await scoreWs2Log(3).catch(() => 0);
  let scannerHandoff = null;
  try { scannerHandoff = JSON.parse((await readOwnerRecord("scanner-whale-last-run")) ?? "null"); } catch { /* diagnostics only */ }
  const log = await ws2Log(); const now = Date.now();
  const { pairStats: _pairs, ...calibration } = WS2_CALIBRATION; void _pairs;
  return reply({ version: WS2_CALIBRATION.version, calibration, comparison: WS2_COMPARISON, settings: await ws2Settings(), log: log.filter(hasLoggedSignalEntry).slice(-120).reverse(), board: Object.values(await ws2Board()).filter(row => row.hasSignalEntry === true).sort((a, b) => (b.scores.opportunity ?? 0) - (a.scores.opportunity ?? 0)), performance: [7, 30, 90].map(d => summarise(log.filter(hasLoggedSignalEntry), d, now)), sources: WS2_SOURCES, weights: WS2_WEIGHTS, thresholds: WS2_THRESHOLDS, schedule, scannerHandoff });
}
export async function POST(request: NextRequest) {
  const user = await getOwnerUser(); if (!user) return reply({ error: "Sign in at /login." }, 401);
  if (request.headers.get("origin") && request.headers.get("origin") !== request.nextUrl.origin) return reply({ error: "Origin rejected." }, 403);
  const body = await request.json().catch(() => ({})) as { action?: string; coin?: string; watch?: string[]; alerts?: boolean; universe?: number; equity?: number; riskPct?: number; leverage?: number; ratingFilter?: string | number; ratingPlan?: string; limitTelegramByRating?: boolean };
  if (body.action === "analyse") {
    const coin = String(body.coin ?? "").replace(/[^A-Za-z0-9]/g, ""); if (!coin) return reply({ error: "Which coin?" }, 400);
    try { const { result } = await analyseWs2(coin); const telegram = await sendWs2Analyses([result], request.nextUrl.origin, "manual"); const eligible = hasSignalEntry(result); const monitorErrors: string[] = [];
      const savePlan = async (signal: typeof result) => {
        try { return await registerTradePlan(signal); }
        catch { monitorErrors.push("Could not save the " + signal.side + " monitor plan. Check the database connection and analyse again; no monitor has been started."); return null; }
      };
      const monitorId = eligible ? await savePlan(result) : null;
      const monitorIds: Record<string, string | null> = {};
      for (const side of (eligible ? ["LONG", "SHORT"] as const : [])) monitorIds[side] = side === result.side ? monitorId : await savePlan({ ...result, side, levels: result.plans[side] });
      return reply({ result, telegram, monitorId, monitorIds, monitorErrors }); } catch (error) { return reply({ error: error instanceof Error ? error.message : "Analysis failed." }, 502); }
  }
  if (body.action === "settings") return reply({ settings: await saveWs2Settings({ ...body, ratingFilter: body.ratingFilter as RatingChoice | undefined, ratingPlan: body.ratingPlan as RatingPlan | undefined } as Partial<Ws2Settings>) });
  return reply({ error: "Unknown action." }, 400);
}

