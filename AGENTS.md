# Agent Handoff Instructions (`nocasino`)

This repository contains the complete design specification, TDD implementation plan, and vendored reference skills for building the **`nocasino` v1 platform foundation** (a Telegram social-casino superapp hosted on Telegram Serverless with Bot API 10.4 HTML widgets).

## Mandatory Reading Order (Before Writing Any Code)

1. **Design Specification:** [`docs/superpowers/specs/2026-11-30-nocasino-platform-design.md`](docs/superpowers/specs/2026-11-30-nocasino-platform-design.md)
2. **Implementation Plan (10 TDD Tasks):** [`docs/superpowers/plans/2026-11-30-nocasino-platform.md`](docs/superpowers/plans/2026-11-30-nocasino-platform.md)
3. **Vendored Skills & Validators Index:** [`skills/README.md`](skills/README.md)
   - Telegram Serverless runtime & linter: `skills/telegram-serverless/SKILL.md` + `references/runtime.md`
   - Telegram HTML Widgets validator & rules: `skills/telegram-widget/SKILL.md` + `scripts/widget.py`
   - Telegram Bot API 10.3/10.4 widgets & rich messages: `skills/telegram-skills/tg-widgets/SKILL.md` + `tg-rich-messages/SKILL.md` + `tg-bot-ops/SKILL.md`
   - Telegram Bot UI design, screens, keyboards, widget design system & Bot API 10.5 lookup: `skills/telegram-bot-ui/SKILL.md` + `references/floor.md` + `references/widget-design-system.md`
   - Superpowers workflow: `skills/superpowers/skills/`
4. **Adding New Games (`GamePlugin` & Widget Guide):** [`docs/ADDING_GAMES.md`](docs/ADDING_GAMES.md)
5. **Interactive Widget Simulator:** [`docs/widget-simulator.html`](docs/widget-simulator.html)

## Required Execution Workflow

Execute [`docs/superpowers/plans/2026-11-30-nocasino-platform.md`](docs/superpowers/plans/2026-11-30-nocasino-platform.md) task-by-task using:
- **`skills/superpowers/skills/subagent-driven-development/SKILL.md`** (recommended when subagents are available), OR
- **`skills/superpowers/skills/executing-plans/SKILL.md`** (inline execution).

Follow `test-driven-development` (red -> green -> commit per task) and `verification-before-completion` (evidence from running commands before claiming success).

## Non-Negotiable Platform Rules

1. **Deployable paths only:** `schema.js`, `lib/**/*.js`, flat `handlers/<update_type>.js`. Keep build/test scripts in `scripts/*.mjs` and `tests/**/*.mjs` (no stray `.js` files in root).
2. **Bare imports only in deployed code:** `'sdk'`, `'sdk/db'`, `'schema'`, `'lib/<path>'`. Never use `./`, `../`, `.js` extensions, `require()`, runtime npm packages, Node built-ins, `Buffer`, `process.env`, or `setTimeout`/`setInterval`.
3. **SQLite rules (`schema.js`):** All `db` calls are `async`; never use `.references()` or `foreignKey()`; use 64-bit integer IDs and plain numeric timestamps; never rely on undocumented `db.transaction()`.
4. **Widget sandbox & budgets:** Every widget in `widgets-src/*.html` must compile to `<= 3,800` B zlib (`4,096` B hard max), render cleanly at `320×560 px` without scrolling, keep `chat_data <= 1,024` B (sanitized against URLs), and exit `0` under `python3 -B skills/telegram-widget/scripts/widget.py check`.
5. **Inline button styles:** Only `'primary'`, `'success'`, `'danger'`, or omitted — never `style: 'disabled'`.
6. **Fun-only sticker isolation:** Future `🎲`/`🎰` sticker plugins (`kind: 'sticker'`) must always enforce `cashoutEligible: false`.
7. **Secrets safety:** Never commit `.tgcloud/` credentials or bot tokens.
8. **Mandatory UI screenshots:** On every UI change or feature added (HTML widgets, game views, cards, or interactive previews), render fresh PNG screenshots of the working UI across key states (e.g. via `python3 -B skills/telegram-widget/scripts/widget.py render` in light & dark themes, or headless browser for web UIs), visually verify them, and embed the screenshots directly in your response to the user.
9. **Keep the interactive simulator in sync:** After any game or widget change (`widgets-src/*.html`, `lib/games/*.js`, `lib/home.js`, or `handlers/message.js` `/play` layout):
   - Run `npm run build:widgets` and copy the exact compiled `HTML` and `ZLIB_BYTES` from `lib/widgets/<name>.js` into `docs/widget-simulator.html` (`*_HTML` constants & header subtitle).
   - Sync Home `GAMES` pills and 2-per-row `homeButtons` layout to match `lib/home.js` / `lib/actions.js`.
   - Add or update game tabs, toolbars, rules, `chatDataChanged` transitions, Retry buttons, and fairness/sticker-isolation proof panels in `docs/widget-simulator.html`.
   - Verify `docs/widget-simulator.html` in headless Chromium (`0` console/page errors, `full_page=True` screenshots).

## Verification Gate

Once Tasks 1–10 are complete, this single command must pass with exit code `0` and zero errors:

```bash
npm run check
```

(`build:widgets` -> `node skills/telegram-serverless/scripts/lint-project.mjs . --offline` -> `node --test --import ./tests/helpers/loader.mjs tests/*.test.mjs`)
