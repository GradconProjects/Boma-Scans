import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module, { createRequire } from "node:module";
import ts from "typescript";
const require = createRequire(import.meta.url);
const file = fileURLToPath(new URL("../app/lib/telegram-policy.ts", import.meta.url)); const mod = new Module(file); mod.require = require;
mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, file);
const { telegramDecision } = mod.exports;
const quiet = { mode: "ENTRIES_ONLY", enteredCoins: [] }, inSol = { mode: "ENTRIES_ONLY", enteredCoins: ["SOL"] }, loud = { mode: "EVERYTHING", enteredCoins: [] };

test("Completed whale analysis reports are delivered even when they are not entry ready", () => {
  for (const key of ["ws2:analysis:manual:SOLUSDT:1", "ws2:analysis:scanner:WIFUSDT:2", "ws2:analysis:automatic:BTCUSDT:3", "ws2:analysis:SOLUSDT:41612", "ws2:analysis:button:SOLUSDT:1"]) {
    const decision = telegramDecision(key, quiet);
    assert.equal(decision.send, true, key);
  }
});

test("Automatic non-report messages are not sent", () => {
  for (const key of ["signal:BTCUSDT:LONG:1", "whale:signal:ZEC:SHORT:83106", "ws2:ready:BTC:SHORT:20785", "ws2:scanner:SOLUSDT:LONG:40000", "whale:event:0xceec…a7ce:BTC:OPEN:1795887906078", "whale:exit:BTC:LONG:166285", "whale:watch:abc", "whale:checkin:CRV:SHORT:83101", "monitor:digest:499000", "forming:XRPUSDT:LONG:1:2:3", "exit:BTCUSDT:plan:TP1", "monitor:BTCUSDT:plan:STOP HIT", "something:else"]) {
    const d = telegramDecision(key, quiet); assert.equal(d.send, false, key); assert.ok(d.reason.length > 0);
  }
  assert.equal(telegramDecision("whale:exit:SOL:LONG:1", inSol).send, false);
  assert.equal(telegramDecision("monitor:digest:1", loud).send, false);
});


test("Explicit entered WS2 trade alerts are permitted without re-enabling old monitors", () => {
  assert.equal(telegramDecision("ws2:trade:" + "a".repeat(24) + "p:mid-0", quiet).send, true);
  assert.equal(telegramDecision("ws2:trade:unregistered:mid-0", quiet).send, false);
});
