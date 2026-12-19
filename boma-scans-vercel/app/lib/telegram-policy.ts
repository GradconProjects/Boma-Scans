/**
 * Automatic Telegram pushes are Whale System 2 reports and explicitly opted-in entered-trade updates.
 * Replies to the owner's own commands and button taps are sent separately and do not use this rule.
 */
export type TelegramMode = "ENTRIES_ONLY" | "EVERYTHING";
export type PolicyContext = { mode: TelegramMode; /** Coins the owner marked as entered in the whale section. */ enteredCoins: string[] };
export type PolicyDecision = { send: boolean; kind: string; reason: string };

export function telegramDecision(key: string, _context: PolicyContext): PolicyDecision {
  if (/^ws2:trade:[a-f0-9]{24}[pm]:/.test(key)) return { send: true, kind: "Entered whale trade monitor", reason: "owner explicitly marked this exact whale plan as entered" };
  if (/^ws2:analysis:/.test(key)) return { send: true, kind: "Whale System 2 analysis report", reason: "completed whale analysis report" };
  return { send: false, kind: "other", reason: "automatic Telegram sends only Whale System 2 screenshot reports" };
}

