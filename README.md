# nocasino

A Telegram social-casino superapp platform built for **Telegram Serverless** (`cloud.telegram.org`) using **Bot API 10.4 HTML Widgets** (`sendWidget`) and designed to host plug-in games (both provably fair HTML widget games and fun-only native `🎲`/`🎰` sticker games).

> **Current status:** Architecture, design specification, TDD implementation plan, and vendored reference skills are ready for implementation. **No production bot code has been written yet**—start from [`AGENTS.md`](AGENTS.md).

## Repository Layout

- [`AGENTS.md`](AGENTS.md) — Entry point & non-negotiable platform rules for coding agents.
- [`docs/superpowers/specs/2026-11-30-nocasino-platform-design.md`](docs/superpowers/specs/2026-11-30-nocasino-platform-design.md) — Complete v1 platform foundation specification (Builder-Check verified).
- [`docs/superpowers/plans/2026-11-30-nocasino-platform.md`](docs/superpowers/plans/2026-11-30-nocasino-platform.md) — 10-task TDD implementation plan ready for execution.
- [`skills/`](skills/README.md) — Vendored MIT-licensed reference skills & automated validators:
  - [`skills/telegram-serverless/`](skills/telegram-serverless/SKILL.md) — Telegram Serverless runtime, SQLite SDK, deployment rules, and `lint-project.mjs` ([upstream](https://github.com/yousifraad01/Telegram-Serverless-Skill)).
  - [`skills/telegram-widget/`](skills/telegram-widget/SKILL.md) — Bot API 10.4 HTML Widget sandbox constraints and `widget.py` checker ([upstream](https://github.com/HappySean2845/telegram-widget-skill)).
  - [`skills/telegram-skills/`](skills/telegram-skills/tg-widgets/SKILL.md) — Bot API 10.3/10.4 widgets, rich messages, operator cards, polls, and rate-limit ops ([upstream](https://github.com/serejaris/telegram-skills)).
  - [`skills/superpowers/`](skills/superpowers/README.md) — Superpowers engineering skills suite ([upstream](https://github.com/obra/superpowers)).

## v1 Scope (Platform Foundation Only)

1. Auto-created player accounts (`1,000` starting credits, `200`/day UTC claim, provably fair broke comeback round).
2. Crash-safe, append-only double-entry credit ledger (`CHECK (balance >= 0)`, idempotency ops, `eligibility` tags for future cash-out separation).
3. Private-chat Home HTML widget (`<= 3,800` B zlib, native Telegram light/dark theme).
4. Universal Group Lobby + synced private-chat widget room engine + native `sendDice` sticker hook.
5. `GamePlugin` registry proven end-to-end by a hidden `_selftest_flip` plugin (no player-facing games in v1).
6. Global & per-group leaderboards and audited admin commands (`/admin`).
7. Automated build (`scripts/build-widgets.mjs`), linter (`lint-project.mjs`), and real-SQLite (`node:sqlite`) local test harness.
