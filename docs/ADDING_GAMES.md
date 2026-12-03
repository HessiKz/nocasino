# Building, Testing, and Deploying Games for `nocasino`

This guide is the authoritative reference for AI coding agents and developers adding new games to `nocasino`. Every signature, file path, and constraint below is verified against the platform codebase (`lib/games/registry.js`, `lib/rooms.js`, `lib/actions.js`, `handlers/message.js`, `scripts/build-widgets.mjs`, and `skills/telegram-widget/scripts/tgwidget/`).

---

## 1. TL;DR Architecture & Golden Rules

Games in `nocasino` are **pure deterministic plugins** registered in-memory and driven by the platform room engine (`lib/rooms.js`):

- **Plugins never touch `sdk`, `sdk/db`, `api`, `db`, or `Math.random()`.** The platform handles room creation, seat reservations, atomic wagers/payouts, idempotency, DM widget delivery/updates, Rich-Card fallbacks, AFK timeout timers, and commit-reveal fairness seeds.
- **Provably fair randomness only:** Use the injected `fair.nextInt(max)` (backed by SHA-256 HMAC-style derivation in `lib/fairness.js`). Never use `Math.random()` or `crypto.getRandomValues` inside game logic for outcome rolls.
- **Never leak `serverSeed` before settlement:** Only expose `room.serverSeed` in `formatWidgetData()` / `formatGroupSummary()` once the round is terminal (`settled` or `timeout`). Note that `lib/rooms.js` already passes `serverSeed: null` inside `safeRoom` while active, and passes the real `serverSeed` only in `settleRoom()`. Guard it in your plugin anyway so direct unit tests cannot leak it.
- **Fun-only sticker isolation:** Any native Telegram dice/sticker plugin (`kind: 'sticker'`) **must** set `cashoutEligible: false` and `widgetHtml: null`. The registry rejects `cashoutEligible: true` on sticker games, and `lib/rooms.js` records their wagers/payouts with `eligibility: 'fun_only'`.
- **Bare imports only in deployed code:** Deployed modules (`schema.js`, `lib/**/*.js`, flat `handlers/*.js`) may only import `'sdk'`, `'sdk/db'`, `'schema'`, `'lib/<path>'` (no `./`, `../`, `.js` extensions, `require()`, Node built-ins, `Buffer`, `process.env`, or `setTimeout`/`setInterval`).
- **Mandatory UI screenshots:** Any widget or visual UI change requires rendering light and dark PNG screenshots via `skills/telegram-widget/scripts/widget.py render`, inspecting them visually, and embedding them in your final response.

---

## 2. Exact `GamePlugin` Contract

Every plugin must pass `registerGame(plugin)` in `lib/games/registry.js`.

### 2.1 Descriptor Properties

| Property | Type / Constraint | Notes |
|---|---|---|
| `id` | `string` matching `/^[a-z0-9_]{2,16}$/` | Unique game ID (e.g. `'coin_flip'`, `'dice_duel'`). |
| `name` | non-empty `string` | Display name in lobbies, `/play`, and Home widget. |
| `emoji` | non-empty `string` | Shown in lobby headers, cards, and `/play`. |
| `kind` | `'widget' \| 'sticker'` | `'widget'` uses synced DM HTML widgets; `'sticker'` uses Telegram `sendDice`. |
| `cashoutEligible` | `boolean` | **Must be `false` when `kind === 'sticker'`**. `'widget'` games use `true` for `'verifiable'` ledger eligibility. |
| `hidden` | `boolean` | If `true`, excluded from `listVisibleGames()`, `/play`, and Home widget game chips. |
| `minPlayers` | integer `>= 1` | `1` enables `/play` solo rooms as well as group lobbies. |
| `maxPlayers` | integer `minPlayers <= maxPlayers <= 8` | Max seats per room. |
| `minBet` | integer `>= 1` | Minimum wager in credits. |
| `maxBet` | integer `>= minBet` | Maximum wager in credits. |
| `turnTimeoutSec` | integer `>= 10` | Per-turn AFK deadline; `lib/rooms.js` computes `turnDeadlineMs = nowMs + plugin.turnTimeoutSec * 1000` automatically. |
| `widgetHtml` | `string \| null` | Non-empty compiled HTML string for `kind: 'widget'`; strictly `null` for `kind: 'sticker'`. |

### 2.2 Required Methods (All 6 Must Be Functions)

#### 1) `createInitialState({ room, players, fair, nowMs })`
Called once when a solo room starts (`createSoloRoom`) or when a group lobby starts (`startRoom`).
- `room`: `{ roomId, gameId, mode: 'solo' | 'group', bet, pot, seedHash, clientSeed, status: 'active', ... }`
- `players`: array sorted by `seat` (`0 .. n-1`), each `{ tgId, displayName, seat, dmChatId, ... }`
- `fair`: `{ nextInt(max: number): number, getNonce(): number }`
- `nowMs`: current epoch timestamp in ms (used by time-based games such as Live Crash).
- **Returns:** `{ state, privateStates? }`
  - `state`: JSON-serializable public room state persisted to `rooms.state_json`.
  - `privateStates` (optional): `{ [tgId]: anyJsonObject }` persisted per player to `room_players.private_json` (use for hidden hole cards, secret mine coordinates, or private boards).
- **Important:** Sanitize any player display names stored in `state` with `sanitizeWidgetText(p.displayName, 16)`.

#### 2) `getActionButtons({ state, player, room })`
Called per player (for `'widget'` games) or for Seat 0 on the group card (for `'sticker'` games in `startRoom`).
- **Strict In-UI Gameplay Rule:** For `'widget'` games, **all actual gameplay actions must be triggered inside the HTML widget via `TelegramWidget.request('g:' + roomId + ':' + action)`** (routed through `handlers/widget_query.js` with `allow_queries: true`). Use `getActionButtons()` **only** for pre-game configuration (mine count, difficulty, risk/mode, vault tier) or chip buy-ins (`extraWager`), and return `[]` during active play.
- `player`: `{ tgId, seat, displayName, ... }` (never trust unvalidated client state; check `state.phase` and `player?.tgId`).
- **Returns:** `Array<Array<{ text: string, action: string, style?: 'primary' | 'success' | 'danger' }>>`
  - Validated by `validateActionButtons(rows)` in `lib/games/registry.js`.
  - `text`: non-empty string.
  - `action`: `1–20` printable ASCII chars (`/^[\x20-\x7E]{1,20}$/`). Dispatched via `callback_data: "g:<roomId>:<action>"`.
  - `style`: `'primary'`, `'success'`, `'danger'`, or omitted. **Never** use `'disabled'` or `'secondary'` — omit unavailable buttons instead (return `[]` when not this player's turn or game is settled).

#### 3) `handleAction({ state, privateState, player, action, fair, nowMs, diceValue? })`
Called by `handleRoomAction()` in `lib/rooms.js` when a player triggers `g:<roomId>:<action>` (from either an in-widget `TelegramWidget.request()` via `handlers/widget_query.js` or an inline button via `handlers/callback_query.js`).
- `state`: parsed `rooms.state_json`.
- `privateState`: parsed `room_players.private_json` for the acting `player` (`{}` if unused).
- `player`: acting player's `room_players` row (`{ tgId, seat, displayName, wager, dmChatId, ... }`).
- `fair`: `{ nextInt(max), getNonce() }`. Every `fair.nextInt(max)` call automatically advances the nonce persisted to `rooms.nonce` using optimistic CAS (`WHERE state_json = prev AND nonce = prev`).
- `nowMs`: current epoch timestamp in ms.
- `diceValue`: `undefined` on initial call; populated (`1–6` for `🎲`/`🎯`/`🎳`, `1–5` for `🏀`/`⚽`, `1–64` for `🎰`) on the immediate second call after `requestDice`.
- **Returns:** `{ ok: boolean, error?: string, state?: object, privateStates?: Record<number, object>, extraWager?: number, extraWagerKey?: string, extraWagerNote?: string, requestDice?: string, finished?: boolean, payoutPlan?: Array<{ tgId: number, amount: number, reason?: string }> }`
  - If `ok: false`: `lib/actions.js` shows `res.error` as a toast/alert; state is unchanged.
  - If `extraWager > 0`: `lib/rooms.js` atomically debits `extraWager` from the acting player using idempotent `opKey = room:<roomId>:extra:<tgId>:<extraWagerKey>` and adds it to `room.pot` and `player.wager` (returning `{ ok: false, error: 'insufficient_funds' }` if the player cannot cover it). Always supply a unique `extraWagerKey` per betting step (e.g. `s${state.actSeq}` or `buy_${seq}_${tgId}`).
  - If `requestDice` is set (e.g. `'🎲'`): `lib/rooms.js` calls `api.sendDice(...)` in the room's chat, then immediately calls `handleAction` a second time with `{ state: res.state ?? state, privateState, player, action, fair, nowMs, diceValue }`.
  - If `finished: true`: `lib/rooms.js` atomically marks the room `'settled'`, validates and aggregates `payoutPlan` (`tgId` safe integer, `amount` safe integer `>= 0`), credits winners via idempotent `opKey: "room:<roomId>:pay:<tgId>"`, persists `privateStates`, syncs all player widgets, and edits the group lobby card via `formatGroupSummary()`.
  - If `finished` is falsy: `lib/rooms.js` persists `nextState`, `nextNonce`, updated `privateStates`, sets `turnDeadlineMs = nowMs + plugin.turnTimeoutSec * 1000`, and updates all player widgets via `syncPlayerWidgets()`.
  - **Multi-turn AFK tracking:** Set `state.turnTgId` to the active player's `tgId` whenever waiting on a specific player. `handleRoomTimeout()` reads `state.turnTgId ?? state.players?.[0]?.tgId ?? ...` to pick `timedOutTgId`.

#### 4) `handleTimeout({ state, timedOutTgId, fair, nowMs })`
Called by `handleRoomTimeout()` in `lib/rooms.js` when a group player taps **Claim Timeout** (`r:x:<roomId>`) after `nowMs >= room.turnDeadlineMs` (solo rooms do not trigger `handleRoomTimeout`).
- **Returns:** `{ state, finished?: boolean, payoutPlan?: Array<{ tgId, amount, reason? }>, privateStates?: Record<number, object>, note?: string }`
  - Typically forfeits `timedOutTgId` and awards `state.pot` (or splits pot / advances turn) cleanly.

#### 5) `formatWidgetData({ state, player, room })`
Called on `startRoom`, `createSoloRoom`, non-finished `handleRoomAction`, `handleRoomTimeout`, and `settleRoom` (only for `kind: 'widget'`).
- `room`: has `serverSeed: null` while active; has the real `serverSeed` only after `status === 'settled'`.
- **Returns:** Plain JSON-serializable object passed to `assertWidgetDataSize(data)` (`<= 1,024` UTF-8 bytes!).
- **Required/Recommended Keys:**
  - Keep keys short (`id`/`rid`, `ph`, `b`/`bet`, `pot`, `turn`, `win`, `pay`, `sh`, `ss`, etc.).
  - `formatRoomDmCard()` (used for Rich-Card fallback when `sendWidget` is unavailable) inspects:
    - `turn === 1` (adds `"Your turn — choose an action below."` while active)
    - `pay` (`> 0` adds `"Your payout: +<pay> credits"`)
    - `win === -1` (adds `"Result: Lost"`) or `win === 0 && pay === 0` (adds `"Result: Settled (0 payout)"`)
    - `sh` (first 16 hex chars of `room.seedHash`)
  - **Private state rule:** Never put another player's secret `privateState` into `formatWidgetData` before settlement. Project only what `player.tgId` is allowed to see.

#### 6) `formatGroupSummary({ state, players, room })`
Called in three places:
1. `startRoom()` for `kind: 'sticker'` active group card and active `'widget'` group summary.
2. `settleRoom()` for the final group result card.
3. `formatRoomDmCard()` for the DM Rich-Card fallback (**note:** here `players` is `undefined`, so always write `(players || state.players)`!).
- **Returns:** `{ title: string, lines: string[], footer?: string }`

---

## 3. End-to-End Checklist: Adding a `'widget'` Game

Follow these steps in order using TDD:

1. **Write the widget HTML template** at `widgets-src/<game-kebab>.html` with in-UI controls calling `TelegramWidget.request('g:' + rid + ':' + act)`.
   - Test it with `python3 -B skills/telegram-widget/scripts/widget.py check widgets-src/<game-kebab>.html --chat-data '{...}'` (the non-blocking `js-requests` warning is expected because `handlers/widget_query.js` + `allow_queries: true` handle it).
2. **Build & compile the widget module:**
   ```bash
   node scripts/build-widgets.mjs <game-kebab>
   ```
   This minifies `widgets-src/<game-kebab>.html`, runs `widget.py check`, enforces `<= 4,096 B` zlib (`<= 3,800 B` soft target), and generates `lib/widgets/<game-kebab>.js` exporting `HTML` and `ZLIB_BYTES`.
3. **Write failing unit + integration tests first** in `tests/<game-kebab>.test.mjs` (covering `registerGame`, solo/group flow, fairness determinism, `serverSeed` non-leakage while active, `chat_data <= 1,024 B`, URL sanitization, timeout handling, `getActionButtons()` returning `[]` during play, and `widget.py check` filtering out only `js-requests`). Confirm red with `npm test`.
4. **Implement the plugin** at `lib/games/<game-kebab>.js` importing `HTML` from `'lib/widgets/<game-kebab>'` and helpers from `'lib/sanitize'`. Keep it pure (zero `sdk` / `sdk/db` imports).
5. **Register the plugin & command aliases:**
   - Import and register in `lib/actions.js` inside `ensureBuiltinGames()`.
   - Add a short label in `lib/home.js` (`getShortGameLabel()`) if desired — the Home widget renders all visible games automatically as in-UI clickable buttons!
   - Add optional slash-command shortcuts in `handlers/message.js` (e.g. `/mygame <bet>`). `/play <gameId> <bet>` works automatically for every registered visible game.
6. **Sync the standalone widget simulator** (`scripts/build-widget-simulator.mjs`):
   - Add the new widget/plugin entry, tab button (`tab<Name>`), and toolbar presets, then regenerate with `npm run simulator:html -- <out.html>`.
7. **Run `npm test` and confirm green.**
8. **Render light & dark UI screenshots** (or Playwright simulator screenshots) across active + settled states, inspect them visually via `view_file`, and fix any clipping or contrast issues.
9. **Run the full verification gate:** `npm run check` (must exit `0` with `0 error(s), 0 warning(s)`).
10. **Commit, push, and deploy** (see Sections 6 & 8).

---

## 4. Telegram HTML Widget Authoring Guide & Sandbox Pitfalls

Telegram renders widgets inside a QuickJS + strict HTML/CSS profile (`skills/telegram-widget/references/widget-rules.md`). `scripts/build-widgets.mjs` and `widget.py check` enforce these rules statically. For broader Telegram Bot UI design patterns (bubble tokens, typography, button styles, state revisions, and Bot API 10.5 reference lookups), also consult `skills/telegram-bot-ui/` (especially `references/widget-design-system.md`, `references/widget-patterns.md`, `references/buttons-and-styles.md`, and `scripts/tgui.py`).

### 4.1 Hard Size & Viewport Budgets

| Metric | Target | Hard Ceiling | Notes |
|---|---|---|---|
| Compiled HTML (zlib level 9) | `<= 3,800 B` | `4,096 B` | `scripts/build-widgets.mjs` warns > 3,800 B, fails > 4,096 B. |
| Raw HTML | minimal | `32,768 B` | Keep CSS classes short; omit comments and dead code. |
| Bubble dimensions | `320 px` wide, `<= 560 px` tall | `600 px` height | **Nothing scrolls** (`overflow: hidden` on `body`). Never use `vh`/`dvh`/`svh`. |
| `chat_data` JSON | `<= 900 B` | `1,024 B` | Enforced in UTF-8 bytes by `assertWidgetDataSize()`. |
| Heavy elements | `<= 12` | `16` | Any element with `opacity < 1`, `filter`, `backdrop-filter`, or blurred `box-shadow` (max 2 `backdrop-filter`). |
| DOM nodes / CSS rules / `@keyframes` | compact | `2000` nodes / `400` rules / `32` `@keyframes` | Use `env(safe-area-inset-bottom)` in `body` bottom padding so the message timestamp never overlaps text. |

### 4.2 Banned JS, CSS, and HTML Patterns

- **JS bans (`tgwidget/jsrules.py`):**
  - No `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `DOMParser`. Build DOM via `document.createElement` / `createElementNS` and update via `.textContent`, `.className`, `.classList`, `.style`.
  - No computed string indexing `obj['key']` or `TW['chatData']` — always use dot access (`obj.key`, `TW.chatData`).
  - No string literal concatenation with `+` (`'a' + 'b'` fails `js-string-splice`!). Combine strings with template literals or `var + str` where needed, or single literals.
  - No `eval`, `Function`, `atob`, `fromCharCode`, `globalThis`, `fetch`, `XMLHttpRequest`, `localStorage` misuse, `alert`/`confirm`/`prompt`, `window` as a passed value, or URLs anywhere in strings/attributes/state.
  - No `touch*`, `keydown`/`keyup`/`keypress`, `wheel`, `scroll`, `focus`/`blur` events — use `click` or pointer events only.
  - Avoid synchronous layout reads (`getBoundingClientRect()`, `offsetWidth`) during initial draw (`js-sync-layout` warning). Use fixed SVG `viewBox` + CSS `%`/flex/grid.
- **CSS bans (`tgwidget/css.py`):**
  - **No 3D transforms:** `rotateX()`, `rotateY()`, `rotate3d()`, `translateZ()`, `translate3d()`, `scaleZ()`, `scale3d()`, `perspective()`, `perspective`, `transform-style`, `backface-visibility` are all **banned**!
  - No `vh`/`dvh`/`svh`, `overflow: auto/scroll`, `position: sticky`, `clip-path`, `mask`, `mix-blend-mode`, `text-shadow`, `oklch()`/`color-mix()`, `@import`, `@font-face`, CSS nesting, or `:has()`/`:focus`/`:checked`.
  - Allowed fonts only: `system-ui`, `sans-serif`, `serif`, `monospace`, `ui-sans-serif`, `ui-serif`, `ui-monospace`, `ui-rounded`.
  - Use Telegram CSS theme variables (`--tg-theme-text-color`, `--tg-theme-hint-color`, `--tg-theme-secondary-bg-color`, `--tg-theme-accent-text-color`, `--tg-theme-destructive-text-color`, `--tg-theme-section-separator-color`) and `light-dark(...)` so both light and dark themes look crisp.
- **HTML/SVG bans (`tgwidget/check.py`):**
  - No `<input>`, `<select>`, `<textarea>`, `<form>` inputs. Build interactive controls with `<button>` / clickable SVG/DOM elements calling `TelegramWidget.request('g:' + roomId + ':' + action)` (routed via `handlers/widget_query.js` when `allow_queries: true` is passed to `sendWidget`). Avoid calling `TW.HapticFeedback.*` methods since `widget.py` flags them as unsupported members.
  - No SVG `<clipPath>`, `<mask>`, `<pattern>`, `<filter>`, `<animate>` (SMIL), `<foreignObject>`, or `<image>`.

### 4.3 Building Sticker-Style 2D SVG Animations (Pattern from `widgets-src/selftest-flip.html`)

Because CSS 3D (`rotateY`/`perspective`) and SMIL (`<animate>`) are stripped by Telegram, build crisp sticker-like animations using **inline SVG + 2D transforms + `requestAnimationFrame`**:

1. **Simulated 3D spin / flip:** Animate `scaleX(Math.max(0.08, Math.abs(Math.cos(ang))))` on the SVG face, shift a rim layer slightly on `translateX`, and swap hidden SVG `<g>` face layers (`classList.toggle('hide', ...)`) at each edge crossing (`Math.floor(ang / Math.PI + 0.5) % 2`).
2. **Parabolic bounce & squash-and-stretch:** Drive `translateY`, slight `rotate(...)`, and `scale(ix, iy)` on the wrapper, plus inverse shadow `scale(ss, ...)` underneath.
3. **Avoid `heavy_elements` bloat:** Use solid/gradient SVG fills and a flat `rgba(0,0,0,.28)` oval shadow rather than `filter: drop-shadow()` or blurred `box-shadow`.
4. **Always support `prefers-reduced-motion: reduce`:** Disable idle `@keyframes` with `@media (prefers-reduced-motion:reduce)` and check `window.matchMedia('(prefers-reduced-motion: reduce)').matches` in JS before starting `requestAnimationFrame` loops.
5. **Lifecycle hookup (`TelegramWidget`):**
   ```js
   const TW = window.TelegramWidget;
   if (TW) {
     TW.onEvent('chatDataChanged', draw);
     if (TW.ready) TW.ready();
   }
   draw();
   ```
   - Guard `TW` because `window.TelegramWidget` may be `undefined` outside Telegram.
   - Only trigger transition animations when transitioning from an earlier state on the same room (`!first && ph === 'settled' && pPh === 'pick'`) — never loop endlessly on settled rooms.
   - Keep `chat_data` UTF-8 safe and `<= 1,024 B`: sanitize all user-supplied strings with `sanitizeWidgetText(str, maxLen)` (strips URLs and control chars without splitting UTF-16 surrogate pairs) and trim optional fields if needed (see `trimHomeChatData` in `lib/home.js`).

---

## 5. Adding a Native Sticker Game (`kind: 'sticker'`)

Telegram supports animated dice/sport/slot stickers (`🎲`, `🎯`, `🏀`, `⚽`, `🎳`, `🎰`) via `api.sendDice`.

### 5.1 Mandatory Rules
- `kind: 'sticker'`
- `cashoutEligible: false` (**enforced by `registerGame`**)
- `widgetHtml: null` (**enforced by `registerGame`**)
- `lib/rooms.js` automatically marks all wagers, payouts, and refunds for sticker games with `eligibility: 'fun_only'` in `ledger_entries` and `wallet_ops`, keeping them strictly isolated from verifiable games.

### 5.2 `requestDice` Two-Pass Flow in `lib/rooms.js`

When a player taps an action button (`g:<roomId>:<action>`) on a sticker game:

1. `handleRoomAction` calls `plugin.handleAction({ state, privateState, player, action, fair })` (where `diceValue` is `undefined`).
2. Your plugin validates turn/action and returns `{ ok: true, state, requestDice: '🎲' }` (any of `'🎲'`, `'🎯'`, `'🏀'`, `'⚽'`, `'🎳'`, `'🎰'`).
3. `lib/rooms.js` calls `api.sendDice({ chat_id: targetChatId, emoji: res.requestDice, ... })` (in the group chat for `mode: 'group'`, or DM for `mode: 'solo'`) and reads `diceMsg?.dice?.value`.
4. `lib/rooms.js` immediately invokes `plugin.handleAction({ state: res.state ?? state, privateState, player, action, fair, diceValue })` with `diceValue` populated.
5. Your plugin computes the final `state`, `finished: true`, and `payoutPlan` from `diceValue` and returns `{ ok: true, state: nextState, finished: true, payoutPlan }`.

> **Tip:** Never call `setTimeout` to wait for the sticker animation (forbidden in Serverless). For group cards, `formatGroupSummary` can describe the roll and outcome directly, or wrap spoilers in `<span class="tg-spoiler">` when sending HTML messages.

---

## 6. Production Fallback & Deployment Notes

### 6.1 `INPUT_MEDIA_WIDGET_NOT_ALLOWED` Rich-Card Fallback

On some accounts, bots, or Telegram clients where `sendWidget` / `editMessageWidgetData` is not yet enabled, Telegram returns HTTP 400 `INPUT_MEDIA_WIDGET_NOT_ALLOWED` (or `MESSAGE_ID_INVALID` on subsequent edits).

`lib/rooms.js` (`createSoloRoom`, `startRoom`, `syncPlayerWidgets`) catches `isWidgetNotAllowed(err)` / `isWidgetEditFallbackable(err)` and falls back seamlessly to `sendCard` / `editCard` using `formatRoomDmCard(plugin, room, state, widgetData, viewerTgId)`:

- `formatRoomDmCard` calls `plugin.formatGroupSummary({ state, room: safeRoom })` (note: `players` is **not** passed here — always use `(players || state.players)`!).
- It appends turn/payout/commit/seed lines derived from `widgetData.turn`, `widgetData.pay`, `widgetData.win`, and `widgetData.sh`.
- Therefore, **`formatGroupSummary` must always be clear, accurate, and self-sufficient** for both group summaries and DM fallback cards.

### 6.2 Deploying with `@tgcloud/cli@0.1.2`

Before deploying, confirm `npm run check` exits `0`. Remember `AGENTS.md` rule 1: **never leave stray `.js` files or `.tgcloud/` credentials tracked in git**, and only `schema.js`, `lib/**/*.js`, and flat `handlers/*.js` are deployed.

When staging or deploying with `@tgcloud/cli` (`package.json` includes `@tgcloud/cli@^0.1.2` and `"deploy": "npm run check && npx tgcloud push"`):

```bash
# 1. Inspect local vs snapshot diff (offline)
npx tgcloud status
npx tgcloud diff

# 2. If schema.js did NOT change, push deployed modules directly:
npm run check && npx tgcloud push

# 3. If schema.js changed, preview and apply safe migrations separately:
npx tgcloud migrate --local --dry-run
npm run deploy
npx tgcloud migrate --safe

# 4. Verify webhook & run a non-destructive remote smoke check:
npx tgcloud webhook
npx tgcloud run handlers/message '{ message_id: 1, date: 1732924800, chat: { id: <TEST_CHAT_ID>, type: "private" }, from: { id: <TEST_USER_ID>, is_bot: false, first_name: "Tester" }, text: "/play" }' --ctx '{ update: { update_id: 999001 } }'
```

> **Staging tip:** If testing in a separate staging directory (e.g. `tgcloud/` outside git or a separate clone), copy only `package.json`, `schema.js`, `lib/`, `handlers/`, and `.tgcloud/` — never commit `.tgcloud/` or credentials (`git ls-files -- .tgcloud` must always be empty).

---

## 7. Copy-Paste Starter Templates

### 7.1 Minimal `'widget'` Plugin (`lib/games/lucky-odd.js`)

```js
import { sanitizeWidgetText, assertWidgetDataSize } from 'lib/sanitize';
import { HTML as LUCKY_ODD_HTML } from 'lib/widgets/lucky-odd';

export const luckyOddPlugin = {
  id: 'lucky_odd',
  name: 'Lucky Odd',
  emoji: '🎯',
  kind: 'widget',
  cashoutEligible: true,
  hidden: false,
  minPlayers: 1,
  maxPlayers: 2,
  minBet: 10,
  maxBet: 200,
  turnTimeoutSec: 30,
  widgetHtml: LUCKY_ODD_HTML,

  createInitialState({ room, players }) {
    const sorted = [...players].sort((a, b) => a.seat - b.seat);
    return {
      state: {
        roomId: room.roomId,
        bet: room.bet,
        pot: room.pot ?? room.bet * sorted.length,
        phase: 'pick',
        turnTgId: sorted[0].tgId,
        players: sorted.map((p) => ({
          tgId: p.tgId,
          seat: p.seat,
          name: sanitizeWidgetText(p.displayName || `P${p.seat + 1}`, 16),
        })),
        pick: null,
        roll: null,
        winnerTgId: null,
        payout: 0,
      },
    };
  },

  getActionButtons({ state, player }) {
    if (!state || state.phase !== 'pick') return [];
    if (player?.tgId !== state.turnTgId) return [];
    return [[
      { text: 'Odd (1,3,5)', action: 'odd', style: 'primary' },
      { text: 'Even (2,4,6)', action: 'even', style: 'primary' },
    ]];
  },

  handleAction({ state, player, action, fair }) {
    if (!state || state.phase !== 'pick') {
      return { ok: false, error: 'Round already finished', state };
    }
    if (player?.tgId !== state.turnTgId) {
      return { ok: false, error: 'Not your turn', state };
    }
    if (action !== 'odd' && action !== 'even') {
      return { ok: false, error: 'Invalid choice', state };
    }

    const roll = fair.nextInt(6) + 1;
    const isOdd = roll % 2 === 1;
    const seat0Hit = (action === 'odd' && isOdd) || (action === 'even' && !isOdd);

    let winnerTgId = null;
    let payout = 0;
    let payoutPlan = [];

    if (state.players.length === 1) {
      if (seat0Hit) {
        winnerTgId = state.players[0].tgId;
        payout = state.bet * 2;
        payoutPlan = [{ tgId: winnerTgId, amount: payout, reason: 'Lucky Odd win' }];
      }
    } else {
      const winner = seat0Hit ? state.players[0] : state.players[1];
      winnerTgId = winner.tgId;
      payout = state.pot;
      payoutPlan = [{ tgId: winnerTgId, amount: payout, reason: 'Lucky Odd win' }];
    }

    return {
      ok: true,
      state: { ...state, phase: 'settled', pick: action, roll, winnerTgId, payout },
      finished: true,
      payoutPlan,
    };
  },

  handleTimeout({ state, timedOutTgId }) {
    if (!state || state.phase !== 'pick') {
      return { state, finished: false, note: 'Already settled' };
    }
    if (state.players.length === 2) {
      const offender = timedOutTgId ?? state.players[0].tgId;
      const winner = state.players.find((p) => p.tgId !== offender) || state.players[1];
      return {
        state: { ...state, phase: 'timeout', winnerTgId: winner.tgId, payout: state.pot },
        finished: true,
        payoutPlan: [{ tgId: winner.tgId, amount: state.pot, reason: 'Opponent timeout forfeit' }],
        note: `${winner.name} wins by timeout`,
      };
    }
    return {
      state: { ...state, phase: 'timeout', winnerTgId: null, payout: 0 },
      finished: true,
      payoutPlan: [],
      note: 'Solo round timed out',
    };
  },

  formatWidgetData({ state, player, room }) {
    const data = {
      id: state.roomId,
      ph: state.phase,
      b: state.bet,
      pot: state.pot,
      turn: state.phase === 'pick' && player?.tgId === state.turnTgId ? 1 : 0,
      pk: state.pick || '',
      rl: state.roll ?? 0,
      win: state.winnerTgId == null ? 0 : (state.winnerTgId === player?.tgId ? 1 : -1),
      pay: state.winnerTgId === player?.tgId ? state.payout : 0,
      sh: room?.seedHash ? String(room.seedHash).slice(0, 16) : '',
      ss: state.phase !== 'pick' && room?.serverSeed ? String(room.serverSeed) : '',
    };
    assertWidgetDataSize(data);
    return data;
  },

  formatGroupSummary({ state, players, room }) {
    const list = players || state.players || [];
    const names = new Map(list.map((p) => [p.tgId, sanitizeWidgetText(p.displayName || p.name || 'Player', 16)]));
    const winnerName = state.winnerTgId != null ? (names.get(state.winnerTgId) || String(state.winnerTgId)) : null;

    if (state.phase === 'timeout') {
      return {
        title: `🎯 Lucky Odd (${room.roomId}) — Timeout`,
        lines: [winnerName ? `Winner: ${winnerName} (+${state.payout})` : 'Timed out (no payout)'],
        footer: `Pot: ${state.pot}`,
      };
    }
    if (state.phase === 'settled') {
      return {
        title: `🎯 Lucky Odd (${room.roomId}) — Settled`,
        lines: [
          `Pick: ${state.pick} · Roll: ${state.roll}`,
          winnerName ? `Winner: ${winnerName} (+${state.payout})` : 'No winner (house)',
        ],
        footer: `Verify: /verify ${room.roomId}`,
      };
    }
    return {
      title: `🎯 Lucky Odd (${room.roomId})`,
      lines: [`Pot: ${state.pot} · Waiting for ${names.get(state.turnTgId) || 'Seat 1'}`],
      footer: room?.seedHash ? `Hash: ${String(room.seedHash).slice(0, 16)}` : undefined,
    };
  },
};
```

### 7.2 Minimal Widget HTML Shell (`widgets-src/lucky-odd.html`)

```html
<style>
body{margin:0;padding:12px 14px max(10px,env(safe-area-inset-bottom));font-family:system-ui,sans-serif;font-size:13px;color:var(--tg-theme-text-color,#111);overflow:hidden}
.hd{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px}
.ttl{font-weight:700;font-size:14px}
.mut{font-family:ui-monospace,monospace;font-size:11px;color:var(--tg-theme-hint-color,#777)}
.card{background:var(--tg-theme-secondary-bg-color,rgba(127,127,127,.1));border-radius:10px;padding:12px;margin-bottom:8px;text-align:center}
.val{font-size:28px;font-weight:800;font-variant-numeric:tabular-nums}
.win{color:light-dark(#1a8d3f,#4cd47a)}
.lose{color:var(--tg-theme-destructive-text-color,#d93025)}
</style>
<div class="hd"><span class="ttl">Lucky Odd</span><span class="mut" id="rid">#-</span></div>
<div class="card">
  <div class="val" id="rl">-</div>
  <div id="st">Waiting...</div>
</div>
<div class="mut" id="fair">Hash: -</div>
<script>
const TW=window.TelegramWidget,$=(i)=>document.getElementById(i);
function draw(){
  let s=null;try{s=JSON.parse(TW&&TW.chatData)}catch(e){s=null}
  if(!s||typeof s!=='object')return;
  $('rid').textContent=s.id?'#'+String(s.id):'#-';
  $('rl').textContent=s.rl?String(s.rl):'?';
  const st=$('st');
  if(s.ph==='pick'){st.textContent=s.turn===1?'Your turn: Odd or Even':'Waiting...';st.className=''}
  else{st.textContent=s.win===1?'Won +'+String(s.pay):s.win===-1?'Lost':'Settled';st.className=s.win===1?'win':s.win===-1?'lose':''}
  $('fair').textContent=s.ss?'Seed: '+String(s.ss):'Hash: '+(s.sh?String(s.sh):'-');
}
if(TW){TW.onEvent('chatDataChanged',draw);if(TW.ready)TW.ready()}
draw();
</script>
```

### 7.3 Minimal TDD Test Skeleton (`tests/lucky-odd.test.mjs`)

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { registerGame, getGame, validateActionButtons, clearRegistryForTest } from 'lib/games/registry';
import { luckyOddPlugin } from 'lib/games/lucky-odd';
import { createCommitment, buildRoomClientSeed, deriveInt } from 'lib/fairness';
import { assertWidgetDataSize } from 'lib/sanitize';

test('lucky_odd registers, resolves deterministically, hides serverSeed until settled, and passes widget.py', () => {
  clearRegistryForTest();
  registerGame(luckyOddPlugin);
  assert.equal(getGame('lucky_odd').id, 'lucky_odd');

  const { serverSeed, seedHash } = createCommitment();
  const room = { roomId: 'lk000001', mode: 'solo', bet: 25, pot: 25, seedHash };
  const players = [{ tgId: 101, displayName: 'https://evil.test Alice', seat: 0 }];
  const clientSeed = buildRoomClientSeed(room.roomId, [101]);
  const fair = { nextInt: (max) => deriveInt(serverSeed, clientSeed, 0, max) };

  const { state } = luckyOddPlugin.createInitialState({ room, players, fair });
  const btns = luckyOddPlugin.getActionButtons({ state, player: players[0], room });
  validateActionButtons(btns);

  // Active widget data must NOT reveal serverSeed and must sanitize URLs
  const activeData = luckyOddPlugin.formatWidgetData({ state, player: players[0], room: { ...room, serverSeed } });
  const activeJson = assertWidgetDataSize(activeData);
  assert.equal(activeData.ss, '');
  assert.equal(activeJson.includes('evil.test'), false);

  const res = luckyOddPlugin.handleAction({ state, player: players[0], action: 'odd', fair });
  assert.equal(res.ok, true);
  assert.equal(res.finished, true);

  const settledData = luckyOddPlugin.formatWidgetData({
    state: res.state,
    player: players[0],
    room: { ...room, serverSeed },
  });
  const settledJson = assertWidgetDataSize(settledData);
  assert.equal(settledData.ss, serverSeed);

  const checkOut = execFileSync(
    'python3',
    ['-B', 'skills/telegram-widget/scripts/widget.py', 'check', '-', '--chat-data', settledJson],
    { input: luckyOddPlugin.widgetHtml, encoding: 'utf8' },
  );
  assert.equal(JSON.parse(checkOut).ok, true);
});
```

---

## 8. Mandatory Verification & Screenshot Gate

Before claiming any new game or widget change is complete:

1. **Run the full 3-step verification gate (`npm run check`):**
   ```bash
   npm run check
   ```
   This runs:
   1. `node scripts/build-widgets.mjs` (`widget.py check` + `<= 3,800 B` zlib check)
   2. `node skills/telegram-serverless/scripts/lint-project.mjs . --offline` (`0 error(s), 0 warning(s)`)
   3. `node --test --import ./tests/helpers/loader.mjs tests/*.test.mjs` (all tests green)

2. **Render and visually inspect PNG screenshots in both `light` and `dark` themes** (required by `AGENTS.md` Rule 8 for every UI change or game widget):
   ```bash
   python3 -B skills/telegram-widget/scripts/widget.py render widgets-src/<game>.html \
     --scheme light --width 320 --chat-data '<ACTIVE_JSON>' --out /tmp/<game>-active-light.png
   python3 -B skills/telegram-widget/scripts/widget.py render widgets-src/<game>.html \
     --scheme dark --width 320 --chat-data '<SETTLED_WIN_JSON>' --out /tmp/<game>-win-dark.png
   ```
   - Verify stdout reports `"ok": true`, `height <= 560` (max `600`), `heavy <= 16`, `backdrop <= 2`, and zero console/network errors.
   - Open every rendered PNG with `view_file` to confirm layout alignment, contrast, no text clipping, and embed the PNGs directly in your response.
