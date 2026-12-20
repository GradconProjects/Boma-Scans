# Boma Scans: instructions for coding tools

The shared source of truth is https://github.com/GradconProjects/Boma-Scans. The Next.js application is in boma-scans-vercel/.

## Editing and delivery

Claude Code, Codex and other coding environments, including any Grok-based agent, must use their own authorised GitHub connection with Contents read/write and Pull requests read/write access to this repository. This document does not grant credentials or permissions. A chat interface with read-only GitHub access cannot push code.

Start new work from current main. If a task depends on an unmerged pull request, explicitly name that dependency and use a separate feature branch. Read existing changes before editing. Do not overwrite another tool's uncommitted work, force-push, or rewrite existing commits. Push commits to a feature branch and open a pull request. Do not use ZIPs or patches for routine handovers when direct GitHub writing is available. Merge or deploy only when the user authorises it.

## Validation

From boma-scans-vercel run npm ci, npm run typecheck and npm test. Use fileURLToPath for filesystem paths derived from import.meta.url so tests work on Windows and Linux. Report exact results and any checks not completed.

## Signals and secrets

Never expose or commit tokens, passwords, cron keys, chat IDs or environment files. Do not change secrets or account permissions without explicit authorisation. Keep dry runs free of Telegram sends and persisted state changes. Do not send live test messages without authorisation.

Whale Telegram signal reports require a directional, usable entry zone, stop and target levels. Exclude no-direction/no-plan, NO TRADE and DATA UNAVAILABLE readings from signal delivery and signal lists. Valid waiting pullback setups still qualify; do not turn this into an ENTRY READY-only gate. Raw analysis history and existing entered/monitored/paper records are preserved. State the signal type conspicuously from the engine's actual closed-candle evidence (BOS/breakout, CHoCH, sweep or pullback), label unknown types honestly, and show the entry trigger and plan-specific instructions. Preserve the true verdict, missing-data warnings and inactive-plan labels; an analysis report is not an instruction to enter. Keep pullback and market entry ranges, stops, targets and sizing separate. Do not invent profit targets to fill five slots. Preserve saved legacy exit allocations, and label historical calibration limits when the target policy changes.

Owner-entered WS2 monitoring is a separate opt-in from analysis delivery. Preserve the exact saved pullback/market plan and actual recorded fill, original stop, targets and allocations. Never turn every analysis into an entered trade or place exchange orders. Keep midpoint/target/stop notifications deduplicated, owner authenticated, database persisted and distinct from exchange fill confirmations. Use revision guards so scheduled checks cannot revive a closed monitor. Preserve missing-history and unconfirmed-delivery warnings.
