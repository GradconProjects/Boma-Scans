import { NextRequest, NextResponse } from "next/server";
import { getOwnerUser } from "@/app/server/owner-auth";
import { drainScannerWhaleQueue, enqueueScannerPairs, parseScannerWhaleCandidates, processScannerWhaleQueue, readScannerWhaleQueue, sendScannerSignalToWhale } from "@/app/server/scanner-whale-handoff";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

function originAllowed(request: NextRequest) {
  const origin = request.headers.get("origin");
  return origin === request.nextUrl.origin;
}

export async function GET() {
  if (!(await getOwnerUser())) return reply({ error: "Sign in at /login." }, 401);
  const queue = await readScannerWhaleQueue();
  if (!queue) return reply({ analysed: [], approved: 0, excluded: 0, sent: 0, pending: 0, requested: [], errors: [], holds: [] });
  return reply({ analysed: queue.analysed, approved: queue.analysed.length, excluded: 0, sent: queue.sent, pending: queue.pending.length, requested: queue.requested.map(candidate => candidate.symbol), errors: queue.errors, holds: queue.holds ?? [] });
}

export async function POST(request: NextRequest) {
  if (!(await getOwnerUser())) return reply({ error: "Sign in at /login." }, 401);
  if (!originAllowed(request)) return reply({ error: "Origin rejected." }, 403);
  const raw = await request.text();
  if (raw.length > 65_536) return reply({ error: "Request too large." }, 413);
  let body: { action?: string; candidates?: unknown; signalsOnly?: unknown } = {};
  try { body = raw ? JSON.parse(raw) : {}; } catch { return reply({ error: "Invalid request." }, 400); }
  const action = body.action ?? (body.candidates ? "enqueue" : "process");
  try {
    if (action === "process") return reply(await drainScannerWhaleQueue(request.nextUrl.origin));
    if (body.signalsOnly !== true) return reply({ error: "Old scanner pages cannot queue pairs. Reload the app so only scanner signals are handed off.", sent: 0, pending: 0, analysed: [], requested: [] }, 409);
    const candidates = parseScannerWhaleCandidates(body?.candidates);
    if (!candidates) return reply({ error: "Supply the scanner signals and directions." }, 400);
    if (action === "send") {
      if (candidates.length !== 1) return reply({ error: "Send one scanner signal at a time.", sent: 0 }, 400);
      return reply(await sendScannerSignalToWhale(candidates[0], request.nextUrl.origin));
    }
    await enqueueScannerPairs(candidates, request.nextUrl.origin, { source: "browser" });
    return reply(await processScannerWhaleQueue(request.nextUrl.origin));
  } catch { return reply({ error: "Whale hand-off failed. No Telegram delivery was confirmed." }, 502); }
}
