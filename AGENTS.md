# Agent Instructions (`nocasino`)

`nocasino` is a Telegram social-casino superapp hosted on **Telegram Serverless** (`cloud.telegram.org`) using **Bot API 10.4+ interactive HTML Widgets** (`sendWidget`, `editMessageWidgetData`, `widget_query` / `answerWidgetQuery`), with **12 playable games** (`10` provably fair HTML widget games + `2` fun-only native `🎲`/`🎰` sticker games), a provably fair commit-reveal engine, an append-only double-entry SQLite ledger, group multiplayer lobbies, and a zero-eval standalone HTML widget simulator.

## Fast Onboarding Reading Order (Before Writing Code)

1. **System Architecture & Module Map:** [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — start here to locate every handler, action prefix, schema table, room lifecycle hook, game plugin, and simulator script without scanning the repo.
2. **Adding / Modifying Games & Widgets:** [`docs/ADDING_GAMES.md`](docs/ADDING_GAMES.md) — exact `GamePlugin` contract, in-UI `TelegramWidget.request()` rules, sandbox bans, and deployment checklist.
3. **Vendored Skills & Validators Index:** [`skills/README.md`](skills/README.md)
   - Telegram Serverless runtime & linter: `skills/telegram-serverless/SKILL.md` + `references/runtime.md`
   - Telegram HTML Widgets validator & rules: `skills/telegram-widget/SKILL.md` + `scripts/widget.py`
   - Telegram Bot API 10.3/10.4 widgets & rich messages: `skills/telegram-skills/tg-widgets/SKILL.md` + `tg-rich-messages/SKILL.md`
   - Telegram Bot UI patterns & Bot API 10.5 lookup: `skills/telegram-bot-ui/SKILL.md`
4. **Original v1 Platform Spec (Historical Context):** [`docs/superpowers/specs/2026-11-30-nocasino-platform-design.md`](docs/superpowers/specs/2026-11-30-nocasino-platform-design.md)

## Non-Negotiable Platform & UX Rules

1. **Deployable paths only:** `schema.js`, `lib/**/*.js`, flat `handlers/<update_type>.js` (`message.js`, `callback_query.js`, `widget_query.js`). Keep build, simulator, and test scripts in `scripts/*.mjs` and `tests/**/*.mjs` (never leave stray `.js` files in root).
2. **Bare imports only in deployed code:** `'sdk'`, `'sdk/db'`, `'schema'`, `'lib/<path>'`. Never use `./`, `../`, `.js` extensions, `require()`, runtime npm packages, Node built-ins, `Buffer`, `process.env`, or `setTimeout`/`setInterval`.
3. **SQLite rules (`schema.js`):** All `db` calls are `async`; never use `.references()` or `foreignKey()`; use 64-bit integer IDs and plain numeric timestamps; never rely on undocumented `db.transaction()`.
4. **Strict In-UI Gameplay Rule (Bot API 10.4 `widget_query`):**
   - **All in-game actions MUST happen inside the HTML widget UI** via `TelegramWidget.request('g:' + rid + ':' + act)` (and `sendWidget` must pass `allow_queries: true`).
   - **Inline buttons below a game widget (`getActionButtons`) MUST ONLY configure setup/mode/quantity/risk/leverage, buy chips (`extraWager`), or offer post-round `🔄 Retry (<bet>)`** — NEVER play the game itself (`getActionButtons` returns `[]` during active play for Mines, Treasure Hunt, Crack the Safe, Chicken Road, Crash post-mode, Higher or Lower, Plinko, and Texas Hold'em; Roulette returns only chip buy-in buttons `+25 Chips` / `+50 Chips`).
   - **Home menu (`lib/home.js` + `widgets-src/home.html`):** All games launch directly via clickable buttons **inside** the Home widget (`TelegramWidget.request('p:<gameId>:<bet>')`). Never put game-launch buttons underneath the Home widget (only utility buttons like Daily, Comeback, Leaderboard, Refresh belong below).
5. **Widget sandbox & budgets:** Every widget in `widgets-src/*.html` must compile to **`<= 3,800` B zlib** (`4,096` B hard max), render cleanly at **`320×560` px** without scrolling (`overflow: hidden`), keep **`chat_data <= 1,024` B** (URL-sanitized via `sanitizeWidgetText`), avoid banned QuickJS/CSS patterns (`innerHTML`, `const D=document`, dynamic `obj[k]`, `'a'+'b'` string splice, 3D transforms, `<input>`/`<form>`, unsupported `T.HapticFeedback` members), and pass `python3 -B skills/telegram-widget/scripts/widget.py check` (`ok: true`, zero errors, zero warnings other than `js-requests`).
6. **Inline button styles:** Only `'primary'`, `'success'`, `'danger'`, or omitted — never `style: 'disabled'`.
7. **Fun-only sticker isolation:** Native `🎲`/`🎰` sticker plugins (`kind: 'sticker'`) must enforce `cashoutEligible: false` and `widgetHtml: null` (`eligibility: 'fun_only'`).
8. **Provably fair secrecy:** Never expose `room.serverSeed` in `formatWidgetData()` or `formatGroupSummary()` while a room is active. Always use `fair.nextInt(max)` (never `Math.random()`).
9. **Secrets safety:** Never commit `.tgcloud/` credentials or bot tokens. (`.tgcloud/capabilities.json` is gitignored and only caches Telegram's public handler capabilities list for offline linting.)
10. **Simulator sync & mandatory UI screenshots:** Whenever any widget or game logic changes:
    - Rebuild widgets (`npm run build:widgets`) and sync the standalone simulator (`npm run simulator:html <out.html>`).
    - Verify visually in headless Playwright or `python3 -B skills/telegram-widget/scripts/widget.py render` (assert `0` console/page errors, `0` truncated buttons), inspect every PNG with `view_file`, and embed fresh screenshots in your response.

## Verification Gate

Before claiming any task complete, run:

```bash
npm run check
```

(`node scripts/build-widgets.mjs` → `node skills/telegram-serverless/scripts/lint-project.mjs . --offline` → `node --test --import ./tests/helpers/loader.mjs tests/*.test.mjs`). Must exit `0` with `0` lint errors/warnings and `100%` passing tests.

To build only specific widgets during iteration:

```bash
node scripts/build-widgets.mjs roulette poker
```
