import { env } from "@/app/server/env";
import { cronKey } from "@/app/server/cron-auth";
import { readOwnerRecord, writeOwnerRecord } from "@/app/server/telegram-delivery";

export type ScheduleState = { ok: boolean; at: number; error?: string; origin?: string };

/**
 * Registers the scheduler inside the owner's own Postgres (Supabase ships
 * pg_cron and pg_net): the database calls /api/cron/scan every 15 minutes
 * (ChatGPT v1.5 scanner -> Whale System 2 -> Telegram) and /api/cron/monitor
 * every 5 minutes (Telegram commands and owner-entered WS2 trade monitoring). Whale System 2 keeps its own
 * independent 15-minute schedule in app/server/ws2/schedule.ts.
 */
export async function ensureSchedule(origin: string, force = false): Promise<ScheduleState | null> {
  if (!env.DB || !/^https:\/\//.test(origin) || !process.env.POSTGRES_URL) return null;
  const key = await cronKey();
  if (!key) return null;
  let previous: ScheduleState | null = null;
  try { previous = JSON.parse((await readOwnerRecord("cron-schedule")) ?? "null"); } catch { /* none */ }
  const stamp = origin + "#" + key.slice(0, 8) + "#ws2-scanner-15m";
  if (!force && previous && previous.origin === stamp && (previous.ok ? Date.now() - previous.at < 7 * 86_400_000 : Date.now() - previous.at < 3_600_000)) return previous;

  const state: ScheduleState = { ok: false, at: Date.now(), origin: stamp };
  try {
    const job = (name: string, expr: string, path: string) =>
      "SELECT cron.schedule('" + name + "', '" + expr + "', $job$SELECT net.http_get(url := '" + origin + path + "' || chr(63) || 'key=" + key + "', timeout_milliseconds := 55000)$job$)";
    await env.DB.prepare(job("boma-monitor", "*/5 * * * *", "/api/cron/monitor")).run();
    await env.DB.prepare(job("boma-scan", "*/15 * * * *", "/api/cron/scan")).run();
    state.ok = true;
  } catch (error) {
    state.error = error instanceof Error ? error.message.slice(0, 200) : "schedule failed";
  }
  try { await writeOwnerRecord("cron-schedule", JSON.stringify(state)); } catch { /* best effort */ }
  return state;
}
