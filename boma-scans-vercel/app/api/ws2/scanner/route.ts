import { NextRequest, NextResponse } from "next/server";
import { getOwnerUser } from "@/app/server/owner-auth";
import { handoffScannerPairs, parseScannerWhaleCandidates } from "@/app/server/scanner-whale-handoff";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: NextRequest) {
  if (!(await getOwnerUser())) return reply({ error: "Sign in at /login." }, 401);
  if (request.headers.get("origin") !== request.nextUrl.origin) return reply({ error: "Origin rejected." }, 403);
  const raw = await request.text();
  if (raw.length > 4096) return reply({ error: "Request too large." }, 413);
  let body;
  try { body = JSON.parse(raw); } catch { return reply({ error: "Invalid request." }, 400); }
  const candidates = parseScannerWhaleCandidates(body?.candidates);
  if (!candidates) return reply({ error: "Supply one to six valid scanner pairs and directions." }, 400);
  try { return reply(await handoffScannerPairs(candidates, request.nextUrl.origin)); }
  catch { return reply({ error: "Whale hand-off failed. No Telegram delivery was confirmed." }, 502); }
}
