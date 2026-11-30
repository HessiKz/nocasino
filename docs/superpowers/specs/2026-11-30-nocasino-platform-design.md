# nocasino Platform Foundation — Design Specification

**Date:** 2026-11-30  
**Repository:** `HessiKz/nocasino`  
**Status:** Design spec for v1 platform foundation (no player-facing games yet; Builder-Check verified)

---

## 1. Intent & Why

`nocasino` is a Telegram social-casino "superapp" platform built for ordinary Telegram players and hosted entirely on Telegram's first-party Serverless platform (`cloud.telegram.org` / `@tgcloud/cli`).

This v1 milestone builds **only the reusable platform foundation**—accounts, money-grade credit bookkeeping, a private-chat Home widget, a universal group-lobby + synced-widget room system, a strict game plug-in contract, leaderboards, admin tools, and build/test/deploy tooling—so individual games (`🎲` dice, `🎰` slots, Mines, Buckshot Roulette, Plinko, Crash, etc.) can be plugged in later one at a time without touching platform plumbing.

Players use **free credits** in v1, with no real money changing hands. However, because cash-out may be added in a future project, the platform enforces **money-grade double-entry bookkeeping** and **verifiable commit-reveal randomness** from day one, while structurally isolating native Telegram sticker games (`🎲`/`🎰`) as permanently fun-only.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
1. **Zero-friction onboarding:** Auto-create player accounts on first private or group interaction with a starting credit balance.
2. **Money-grade credits wallet:** Immutable append-only double-entry ledger, atomic non-negative balance updates with crash-safe recovery, daily claim, and a provably fair broke-player comeback round.
3. **Widget-first UX:** Private-chat Home HTML widget (`sendWidget`) rendered inside Telegram chat bubbles, strictly passing Bot API 10.4 size and QuickJS sandbox validation.
4. **Universal group multiplayer:** Group chats act as a live lobby/scoreboard; non-sticker games run in synchronized private-chat HTML widgets per player (ready to move directly into groups once Telegram enables production group widgets), while future `🎲`/`🎰` sticker games play directly inside groups.
5. **Clean `GamePlugin` contract:** Future games supply only their rules and widget/sticker UI; the platform handles wagers, payouts, rooms, turns, AFK timeouts, and verifiable randomness. Proven end-to-end in v1 by one hidden internal test plugin (`_selftest_flip`).
6. **Social & operational essentials:** Global and per-group leaderboards plus audited admin tools.
7. **Self-contained handoff & verification:** Automated widget build + sandbox validation, Telegram Serverless static linting, and a local Node test harness backed by real SQLite (`node:sqlite`).

### Non-Goals (Explicitly Out of v1)
- **Player-facing casino games** (Dice, Slots, Mines, Buckshot, Crash, Plinko, Blackjack, etc.) — built individually after v1.
- **Real-money deposits, withdrawals, Telegram Stars purchases, or TON wallets** — deferred to a separate regulated project (requires gambling licensing, 18+/21+ age checks, KYC/AML, geo-blocking, and an external server holding keys/webhooks).
- **Player-to-player transfers, tipping, or group "rain" drops** — deferred until any future cash-out project (primary vector for collusion/abuse).
- **Referral bonuses** — deferred to prevent fake-account farming before games exist.
- **External servers, cron workers, or external databases** — v1 runs 100% on Telegram Serverless + its built-in SQLite.

### Anti-Goals (Failure Even If Code Runs)
- Any path that can drive a user's balance below `0`, double-spend credits under duplicate/concurrent updates, charge a player for a failed/invisible lobby, or leave a mutated `users.balance` without a corresponding immutable `ledger_entries` row.
- Allowing fun-only sticker games (`🎲`/`🎰`) to be marked `cashoutEligible: true` or conflated with provably fair widget games.
- Shipping an HTML widget that exceeds `4,096` bytes zlib-compressed, overflows `320×600 px`, leaks raw user URLs into `chat_data`, or fails `skills/telegram-widget/scripts/widget.py check`.
- Group lobbies hitting HTTP `429` flood loops or stalling permanently when a host or player goes AFK.
- Leaking hidden per-player state or unrevealed `serverSeed` into group messages or shared `chat_data`.
- Violating Telegram Serverless runtime rules (relative imports, `.js` extensions, `.references()` foreign keys, `process.env`, runtime npm packages, stray root `.js` files, or calling `setWebhook`).

---

## 3. Platform Constraints (Verified)

All constraints below are enforced by the vendored skills in `skills/` and MUST be preserved across every module:

### Telegram Serverless (`skills/telegram-serverless/`)
- **Deployable files ONLY:** `schema.js` (root), `lib/**/*.js` (nested allowed), `handlers/<update_type>.js` (flat directory ONLY). Keep local tooling in `scripts/*.mjs` and `tests/**/*.mjs` (never stray `.js` files in project root).
- **Module rules:** ES modules (`"type": "module"`). **Bare imports ONLY:** `'sdk'`, `'sdk/db'`, `'schema'`, `'lib/<path>'`. Relative imports (`./`, `../`), `.js` extensions, CommonJS `require()`, runtime npm packages, Node built-ins (`fs`, `path`, `crypto`), `Buffer`, and `process.env` are forbidden at runtime.
- **No background execution:** No inbound HTTP endpoints, no cron, no queues, no background workers; `setTimeout`/`setInterval` are undocumented and MUST NOT be used in server handlers.
- **No reliance on undocumented WebCrypto hashing or `db.transaction()`:**
  - `skills/telegram-serverless/references/runtime.md` does not guarantee `crypto.subtle`; therefore `lib/fairness.js` implements a pure-JS FIPS 180-4 **SHA-256** function (`sha256Hex`) directly (zero runtime dependencies, 100% deterministic across runtimes) and uses `globalThis.crypto.getRandomValues` for CSPRNG entropy, failing closed (never falling back to `Math.random()`).
  - `db.transaction()` is undocumented; all wallet and room mutations use crash-safe, single-statement atomic SQL with explicit compensation/reconciliation rather than assuming multi-statement transactions.
- **Per-bot SQLite (`db` from `'sdk'`, DSL from `'sdk/db'`):**
  - Every `db` query is `async` (`await`).
  - **No foreign keys:** `PRAGMA foreign_keys` is off; `.references()` and `foreignKey()` throw at declaration. Enforce referential integrity in code.
  - Telegram user/chat IDs are 64-bit integers (`integer(...)`); never coerce through 32-bit bitwise ops.
  - All timestamps are stored as plain numeric `integer()` values (unix seconds for `*At` columns, unix milliseconds for `*Ms` columns—no `{ mode: 'timestamp' }` `Date` coercion) so runtime and test mocks behave identically.
  - Migrations are separate from code deploy (`npx tgcloud migrate` vs `npx tgcloud push`); column/table deletions require `.deprecated('reason')` first.
- **Webhooks & Handlers:** Platform owns the webhook (`api.setWebhook`/`deleteWebhook`/`getWebhookInfo` forbidden). Delivery is at-least-once and may arrive out of order. Allowed handler filenames come from `https://cloud.telegram.org/capabilities` (26 handler types including `message` and `callback_query`; `widget_query` is not in the Sept 2026 list—check via `npx tgcloud add handlers` at deploy time).

### Bot API 10.4+ HTML Widgets (`skills/telegram-widget/`, `skills/telegram-skills/tg-widgets/`)
- **Production availability:** `sendWidget` works in **private chats only** in production (`INPUT_MEDIA_WIDGET_NOT_ALLOWED` in groups, channels, and inline mode as of Bot API 10.5, Nov 2026). Sent widgets enforce `protect_content` (cannot be forwarded or copied).
- **Strict budgets:** Raw HTML `<= 32,768` bytes; `zlib.compress(html, 9)` `<= 4,096` bytes (**target `<= 3,800` bytes**); `chat_data` / `public_data` `<= 1,024` bytes; `caption` `<= 1,024` chars; `TW.request(data)` `1–64` bytes → `answerWidgetQuery` `<= 1,024` bytes.
- **Viewport:** Design for **`320 px`** width (`200–600 px` supported), height **`<= 560 px`** (`50–600 px` max), **no scrolling** (overflow clips).
- **QuickJS sandbox:** Zero network (`fetch`/`XHR`/`WebSocket` blocked); no `<input>`, `<select>`, `<textarea>`, `<audio>`, `<video>`, `<iframe>`; no `innerHTML`, `eval`, `Function`, `atob`, computed string indexing `obj['k']`, or string-literal splicing `'a' + 'b'`; max `2,000` DOM nodes, `400` CSS rules, `32` `@keyframes`, `16` heavy paint elements, `2` `backdrop-filter`.
- **HTML is immutable after send:** Live updates push JSON state (`<= 1,024` B) via `api.editMessageWidgetData` and re-render in `TelegramWidget.onEvent('chatDataChanged', fn)`.
- **No raw URLs in `chat_data`:** All user-supplied strings (`firstName`, ledger `note`) are sanitized by `lib/sanitize.js` before entering `chat_data`.

### Telegram Group Chats & Stickers (`skills/telegram-skills/`)
- **Rate limits:** ~`20` messages/edits per minute per group, ~`1` msg/sec per private chat, ~`30` req/sec global. `answerCallbackQuery` has no flood limit.
- **`callback_data`:** `1–64` UTF-8 bytes (ASCII-only compact keys).
- **Inline keyboard button styles (Bot API 9.4–10.3):** `InlineKeyboardButton.style` accepts **only** `'primary'`, `'success'`, or `'danger'` (or omitted for default). Never pass `style: 'disabled'` (rejected with HTTP 400). Unavailable actions are omitted from `reply_markup` (or rendered unstyled with an informational `answerCallbackQuery` toast).
- **Group UI:** Bot API 10.3 `sendRichMessage` and `editMessageText` work in groups, supergroups, and forum topics (`message_thread_id`).
- **Native stickers (`sendDice`):** `🎲` (`1–6`) and `🎰` (`1–64`, three 2-bit reels: `BAR`, `grape`, `lemon`, `seven`) work in both DMs and groups, return values immediately before the ~3s client animation completes, and provide no verifiable/certifiable RNG.

---

## 4. Architectural Approaches Considered

### Approach 1 (Selected): Pure Telegram Serverless + Adaptive Dual-Input Widgets + Group Lobby / Synced Private-Chat Widgets
- **How it works:** Everything runs on Telegram Serverless (`schema.js`, `lib/`, `handlers/`) with built-in SQLite. A local Node build script (`scripts/build-widgets.mjs`) minifies `widgets-src/*.html`, validates each with `skills/telegram-widget/scripts/widget.py check`, and emits ES modules in `lib/widgets/*.js` so runtime code needs zero filesystem access or npm packages.
- **Widget input (adaptive):** Widgets render rich UI from `chat_data` (`<= 1,024` B) and accept player actions through Bot API 9.4–10.4 styled `reply_markup` inline buttons attached directly to `sendWidget` (`handlers/callback_query.js`, guaranteed on `cloud.telegram.org` today). All action routing goes through a transport-agnostic `lib/actions.js` dispatcher so adding `handlers/widget_query.js` (`TW.request`) later—once verified live via `npx tgcloud add handlers`—requires zero plugin changes. All `editMessageReplyMarkup` calls on widget messages are wrapped in `safe()` so benign no-op/unsupported errors never break widget data updates.
- **Group multiplayer:** Groups receive a single Lobby Card (`sendRichMessage` with HTML `sendMessage` fallback + colored buttons + `t.me/<botUsername>?start=j_<roomId>` deep link). When a `'widget'` game starts, the bot sends/updates each player's synced private-chat widget (`editMessageWidgetData`) and edits the group Lobby Card on start and settlement (plus throttled lobby join updates `>= 3s` apart). When Telegram enables production group widgets, only `lib/rooms.js`'s delivery target changes from N private widgets to 1 group widget. Future `'sticker'` games (`🎲`/`🎰`) execute directly in groups via `sendDice`.
- **Tradeoffs:** Non-sticker multiplayer action renders in players' private chats rather than inside the group feed until Telegram enables production group widgets, and widget action controls sit on `reply_markup` below the bubble until Telegram Serverless adds `widget_query`. Zero external infra, single codebase per game, deployable today.

### Approach 2 (Rejected): Pure `widget_query` + Wait for Production Group Widgets
- **How it works:** In-bubble `TW.request()` controls only and direct `sendWidget` in groups (developed on Telegram's test server).
- **Why rejected:** Blocked in production today—groups return `INPUT_MEDIA_WIDGET_NOT_ALLOWED`, Telegram Serverless test-server support is unconfirmed, and `widget_query` is not in Telegram Serverless's documented 26-handler allowlist.

### Approach 3 (Rejected): Hybrid Serverless + External Backend + Separate Button-Only Group Games
- **How it works:** Run a secondary Node/Cloudflare worker for cron/timers and build button-only clones of every widget game for group chats.
- **Why rejected:** Violates the single-platform Telegram Serverless hosting choice, forces maintaining two UIs per game, and adds unnecessary external secrets/hosting complexity for v1.

---

## 5. Decisions Matrix (User-Decided vs. Architect Calls)

### Decided by Human Partner
- **Audience & model:** Ordinary Telegram players; social casino with free credits in v1, real-money cash-out kept possible as a future separate project.
- **Sticker games (`🎲`, `🎰`):** Telegram's native stickers decide their outcomes; those games stay fun-only forever (never eligible for cash-out).
- **Widget-only games + group flow:** All other games run as HTML widgets; in groups, the bot posts a lobby/join card and players receive synced private-chat widgets (`🎲`/`🎰` play directly inside groups when built later).
- **v1 scope:** Platform foundation ("superapp") only—no player-facing games yet.
- **Included extras:** Global & per-group leaderboards, admin tools.
- **Excluded extras:** Player-to-player transfers/rain, referral bonuses.
- **Hosting:** Telegram Serverless (`yousifraad01/Telegram-Serverless-Skill`).

### Architect Calls (Explicit Defaults — Tunable in `lib/config.js`)
1. **Single v1 display balance + ledger `eligibility` tag:** Players see one clean `balance` integer in v1, while every `ledger_entries` row permanently records `eligibility: 'verifiable' | 'fun_only' | 'promo'` and every plugin enforces `cashoutEligible: boolean`. If v2 adds real-money cash-out, v2 adds a separate `cashable_balance` column starting at `0` so free v1 credits and `fun_only` sticker credits can never leak into withdrawable funds.
2. **Credit numbers (`lib/config.js`):** Starting balance `1,000` credits; daily claim `200` credits once per UTC day (`YYYY-MM-DD`); broke comeback round eligible when `balance === 0`, zero open rooms, and `>= 6 hours` (`21,600` s) since `comebackAt`. Comeback round pre-commits a `comebackSeedHash` on the Home Widget *before* the player picks Heads/Tails, then pays `150` on win or `50` consolation on loss.
3. **Admin bootstrapping (`lib/config.js`):** `export const BOOTSTRAP_ADMIN_IDS = [];` holds public integer Telegram user IDs (no secrets / no `process.env`). Whenever `/admin` is invoked and `admins` table is empty, `ensureBootstrapAdmins()` seeds `BOOTSTRAP_ADMIN_IDS` into `admins`. Non-admins receive `"Unauthorized."` with no command help exposed.
4. **Bot username discovery (`bot_meta` table):** `getBotUsername()` reads cached `'bot_username'` from `bot_meta` SQLite table; on cache miss, calls `api.getMe()` once and persists `me.username` so `https://t.me/<botUsername>?start=j_<roomId>` works across staging and production bots with zero config edits.
5. **Hidden internal test game (`_selftest_flip`):** A minimal provably fair 1–2 player coin-flip widget plugin marked `hidden: true` (never rendered on player game shelves) so unit/integration tests and `/admin selftest` prove the full `GamePlugin` + room + wallet + fairness + widget pipeline end-to-end.
6. **Concurrency & room lifecycle rules:** Each player may be in **at most 1 open (`'lobby'` or `'active'`) room at a time**. Creating a group `'widget'` lobby requires `host.hasStartedDm === true` (prevents `403` when starting). Unstarted lobbies expire after **10 minutes** (`600,000` ms), after which any seated player or admin can trigger `Cancel Expired Lobby` to refund everyone. Active multiplayer rooms expose `Claim Timeout` once `turnDeadlineMs` passes; solo active rooms omit `Claim Timeout` and provide `Cancel & Refund` only before first action (or play-to-finish).
7. **Re-sending `/start` or `/home`:** Always sends a fresh Home Widget at the bottom of the private chat, updates `homeWidgetChatId`/`homeWidgetMsgId`, and strips `reply_markup` from the previous Home Widget via `safe(api.editMessageReplyMarkup)` so stale cards cannot be clicked.
8. **Client-side `sendDice` suspense sync (for future sticker plugins):** Sticker plugins push `revealAt = Date.now() + 3200` to DM widget `chat_data` or wrap group payouts in `<span class="tg-spoiler">`—never calling `setTimeout` inside serverless handlers.

---

## 6. Detailed System Design

### 6.1 Database Schema (`schema.js`)

All tables use `sdk/db` (`table`, `integer`, `text`, `index`, `primaryKey`, `check`, `sql`) with **no foreign keys** and plain numeric integer timestamps (`*At` = unix seconds, `*Ms` = unix milliseconds):

1. **`processed_updates`**
   - `updateId` (`integer('update_id').primaryKey()`), `seenAt` (`integer('seen_at').notNull()`).
   - Index: `idx_processed_updates_seen(seen_at)`.
2. **`bot_meta`**
   - `key` (`text('key').primaryKey()`), `value` (`text('value').notNull()`), `updatedAt` (`integer('updated_at').notNull()`).
3. **`users`**
   - `tgId` (`integer('tg_id').primaryKey()` — 64-bit), `firstName` (`text('first_name').notNull()`), `username` (`text('username')`), `balance` (`integer('balance').notNull().default(0)`), `hasStartedDm` (`integer('has_started_dm', { mode: 'boolean' }).notNull().default(false)`), `homeWidgetChatId` (`integer('home_widget_chat_id')`), `homeWidgetMsgId` (`integer('home_widget_msg_id')`), `isBanned` (`integer('is_banned', { mode: 'boolean' }).notNull().default(false)`), `banReason` (`text('ban_reason')`), `dailyClaimDay` (`text('daily_claim_day')` — `'YYYY-MM-DD'` UTC), `comebackAt` (`integer('comeback_at')`), `comebackSeed` (`text('comeback_seed')`), `comebackSeedHash` (`text('comeback_seed_hash')`), `createdAt` (`integer('created_at').notNull()`), `updatedAt` (`integer('updated_at').notNull()`).
   - Table constraint: `check('chk_users_balance_nonneg', sql\`balance >= 0\`)`.
   - Index: `idx_users_leaderboard(is_banned, balance, tg_id)`.
4. **`wallet_ops`** (crash-safe atomic idempotency & audit recovery journal)
   - `opKey` (`text('op_key').primaryKey()`), `tgId` (`integer('tg_id').notNull()`), `delta` (`integer('delta').notNull()`), `kind` (`text('kind').notNull()`), `eligibility` (`text('eligibility').notNull()`), `refType` (`text('ref_type').notNull()`), `refId` (`text('ref_id').notNull()`), `actorId` (`integer('actor_id')`), `note` (`text('note')`), `status` (`text('status').notNull()` — `'pending' | 'applied' | 'committed' | 'failed'`), `balanceAfter` (`integer('balance_after')`), `createdAt` (`integer('created_at').notNull()`).
   - Index: `idx_wallet_ops_user_status(tg_id, status)`.
5. **`ledger_entries`** (strictly append-only, never updated or deleted)
   - `id` (`integer('id').primaryKey({ autoIncrement: true })`), `opKey` (`text('op_key').notNull().unique()`), `tgId` (`integer('tg_id').notNull()`), `delta` (`integer('delta').notNull()`), `balanceAfter` (`integer('balance_after').notNull()`), `kind` (`text('kind').notNull()` — `'signup' | 'daily' | 'comeback' | 'wager' | 'payout' | 'refund' | 'admin_credit' | 'admin_debit'`), `eligibility` (`text('eligibility').notNull()` — `'verifiable' | 'fun_only' | 'promo'`), `refType` (`text('ref_type').notNull()`), `refId` (`text('ref_id').notNull()`), `actorId` (`integer('actor_id')`), `note` (`text('note')`), `createdAt` (`integer('created_at').notNull()`).
   - Constraints: `check('chk_ledger_delta_nonzero', sql\`delta != 0\`)`, `check('chk_ledger_bal_nonneg', sql\`balance_after >= 0\`)`.
   - Index: `idx_ledger_user_recent(tg_id, id)`.
6. **`admins`**
   - `tgId` (`integer('tg_id').primaryKey()`), `addedBy` (`integer('added_by').notNull()`), `createdAt` (`integer('created_at').notNull()`).
7. **`group_members`** (powers per-group leaderboards)
   - `chatId` (`integer('chat_id').notNull()`), `tgId` (`integer('tg_id').notNull()`), `lastSeenAt` (`integer('last_seen_at').notNull()`).
   - Composite PK: `primaryKey({ columns: [t.chatId, t.tgId] })`.
   - Index: `idx_group_members_chat(chat_id, last_seen_at)`.
8. **`rooms`**
   - `roomId` (`text('room_id').primaryKey()` — 8-char alphanumeric ID), `gameId` (`text('game_id').notNull()`), `mode` (`text('mode').notNull()` — `'solo' | 'group'`), `hostTgId` (`integer('host_tg_id').notNull()`), `lobbyChatId` (`integer('lobby_chat_id').notNull()`), `lobbyThreadId` (`integer('lobby_thread_id')`), `lobbyMsgId` (`integer('lobby_msg_id')`), `bet` (`integer('bet').notNull()`), `pot` (`integer('pot').notNull().default(0)`), `playerCount` (`integer('player_count').notNull().default(0)`), `status` (`text('status').notNull()` — `'creating' | 'lobby' | 'active' | 'settled' | 'cancelled'`), `serverSeed` (`text('server_seed')`), `seedHash` (`text('seed_hash')`), `clientSeed` (`text('client_seed')`), `nonce` (`integer('nonce').notNull().default(0)`), `stateJson` (`text('state_json').notNull().default('{}')`), `lobbyExpiresAtMs` (`integer('lobby_expires_at_ms')`), `turnDeadlineMs` (`integer('turn_deadline_ms')`), `lastLobbyEditMs` (`integer('last_lobby_edit_ms').notNull().default(0)`), `createdAt` (`integer('created_at').notNull()`), `updatedAt` (`integer('updated_at').notNull()`).
   - Index: `idx_rooms_status_chat(lobby_chat_id, status)`.
9. **`room_players`**
   - `roomId` (`text('room_id').notNull()`), `tgId` (`integer('tg_id').notNull()`), `displayName` (`text('display_name').notNull()`), `seat` (`integer('seat').notNull()`), `seatStatus` (`text('seat_status').notNull()` — `'pending' | 'joined'`), `wager` (`integer('wager').notNull()`), `payout` (`integer('payout').notNull().default(0)`), `dmChatId` (`integer('dm_chat_id')`), `dmWidgetMsgId` (`integer('dm_widget_msg_id')`), `privateJson` (`text('private_json').notNull().default('{}')`), `joinedAt` (`integer('joined_at').notNull()`).
   - Composite PK: `primaryKey({ columns: [t.roomId, t.tgId] })`.
   - Index: `idx_room_players_user(tg_id, room_id)`.

### 6.2 Crash-Safe Atomic Wallet Protocol (`lib/wallet.js`)

All balance mutations go through `applyCreditOp({ opKey, tgId, delta, kind, eligibility, refType, refId, actorId = null, note = '', allowBanned = false })`:
1. Validate `Number.isSafeInteger(delta) && delta !== 0` and allowed `kind`/`eligibility`.
2. **Claim operation:** `INSERT INTO wallet_ops (op_key, tg_id, delta, kind, eligibility, ref_type, ref_id, actor_id, note, status, created_at) VALUES (...) ON CONFLICT DO NOTHING RETURNING op_key`.
   - If 0 rows returned: read existing `wallet_ops` row:
     - If `'committed'`: return existing `ledger_entries` row (`{ ok: true, idempotent: true, entry, balance: entry.balanceAfter }`).
     - If `'applied'`: finish Step 4 (`reconcileAppliedOp`) so any prior mid-flight crash self-heals into `ledger_entries` and returns `{ ok: true, idempotent: true, entry, balance }`.
     - If `'pending'`: return `{ ok: false, reason: 'op_in_progress' }`.
     - If `'failed'`: return `{ ok: false, reason: 'op_previously_failed' }`.
3. **Atomic guarded balance update:**
   - Debit (`delta < 0`): `UPDATE users SET balance = balance + :delta, updated_at = :now WHERE tg_id = :tgId AND balance + :delta >= 0 [AND is_banned = 0] RETURNING balance`.
   - Credit (`delta > 0`): `UPDATE users SET balance = balance + :delta, updated_at = :now WHERE tg_id = :tgId [AND is_banned = 0] RETURNING balance`.
   - If 0 rows returned: update `wallet_ops.status = 'failed'`, inspect `users` row, and return `{ ok: false, reason: 'user_not_found' | 'banned' | 'insufficient_funds' }`.
4. **Durable ledger append:**
   - Update `wallet_ops` to `status = 'applied', balance_after = newBalance`.
   - `INSERT INTO ledger_entries (...) VALUES (...) ON CONFLICT(op_key) DO NOTHING RETURNING *` (if conflict, select existing).
   - Update `wallet_ops` to `status = 'committed'`.
   - Return `{ ok: true, idempotent: false, entry, balance: newBalance }`.

`reconcileAppliedOps(tgId)` repairs any orphaned `status = 'applied'` ops into `ledger_entries` (called automatically in `/admin history` and `getRecentLedger`).

**Account Onboarding (`ensureUser`):**
- Upserts `users` (`balance = 0` on insert, updates `firstName`/`username` and sets `hasStartedDm = true` when called from private chat without ever resetting `true` back to `false`).
- Calls `applyCreditOp({ opKey: 'signup:' + tgId, delta: 1000, kind: 'signup', eligibility: 'promo', refType: 'system', refId: 'welcome', note: 'Welcome bonus' })`. Idempotent — granted once ever and recorded in `ledger_entries`.

**Daily Claim (`claimDaily`):**
- `day = new Date(nowMs).toISOString().slice(0, 10)` (UTC `YYYY-MM-DD`).
- Calls `applyCreditOp({ opKey: 'daily:' + tgId + ':' + day, delta: 200, kind: 'daily', eligibility: 'promo', refType: 'system', refId: day, note: 'Daily bonus' })`. If `idempotent: true`, returns `{ ok: false, reason: 'already_claimed', day }`. Otherwise sets `users.dailyClaimDay = day` and returns `{ ok: true, amount: 200, balance }`.

**Provably Fair Comeback Round (`prepareComeback` & `playComeback`):**
- Eligibility: `user.balance === 0`, `!user.isBanned`, zero open (`'lobby' | 'active'`) rooms for `tgId`, and `(nowSec - (user.comebackAt || 0)) >= 21600`.
- **Pre-commit (`prepareComeback`):** Called whenever rendering the Home Widget for an eligible broke user. If `user.comebackSeed` is null, generates `{ serverSeed, seedHash }` via `lib/fairness.js` and persists them to `users.comebackSeed` / `users.comebackSeedHash` so the Home Widget displays `seedHash` **before** the user picks Heads or Tails.
- **Resolve (`playComeback(tgId, pick)` where `pick` is `'h' | 't'`):** Re-checks eligibility and requires existing `comebackSeed` (calling `prepareComeback` only if invoked directly in tests). Computes `bucket = Math.floor(nowSec / 21600)`, `clientSeed = `${tgId}:${pick}:${bucket}``, `outcome = deriveInt(comebackSeed, clientSeed, 0, 2) === 0 ? 'h' : 't'`, `won = outcome === pick`, `reward = won ? 150 : 50`. Calls `applyCreditOp({ opKey: `comeback:${tgId}:${bucket}`, delta: reward, kind: 'comeback', eligibility: 'promo', refType: 'system', refId: String(bucket), note: won ? 'Comeback win' : 'Comeback bonus' })`, clears `comebackSeed`/`comebackSeedHash` to `null`, sets `comebackAt = nowSec`, and returns `{ ok: true, won, pick, outcome, reward, serverSeed, seedHash, clientSeed, balance }`.

### 6.3 Provably Fair Commit-Reveal Engine (`lib/fairness.js`)

- **Pure-JS SHA-256 (`sha256Hex(str)`):** Zero-dependency FIPS 180-4 SHA-256 operating on `TextEncoder` UTF-8 bytes — guaranteed to run identically on Telegram Serverless and Node 22 without `crypto.subtle` or `node:crypto`.
- **CSPRNG (`generateServerSeed()`):** Calls `globalThis.crypto.getRandomValues(new Uint8Array(32))` and hex-encodes to 64 lowercase hex chars. Throws explicitly if `globalThis.crypto?.getRandomValues` is unavailable (never falls back to `Math.random()`).
- **Commitment & Canonical Derivation:**
  - `createCommitment()` → `{ serverSeed, seedHash: sha256Hex(serverSeed) }`.
  - `buildRoomClientSeed(roomId, playerTgIds)` → `${roomId}:${[...playerTgIds].sort((a, b) => a - b).join(',')}`.
  - `deriveUnitFloat(serverSeed, clientSeed, nonce)` → `parseInt(sha256Hex(`${serverSeed}:${clientSeed}:${nonce}`).slice(0, 13), 16) / 0x10000000000000` (`[0, 1)`).
  - `deriveInt(serverSeed, clientSeed, nonce, max)` → validates integer `max >= 1`, returns `Math.floor(deriveUnitFloat(...) * max)`.
  - `verifyCommitment({ serverSeed, seedHash, clientSeed, nonce, max })` → returns `{ valid: sha256Hex(serverSeed) === seedHash, value: deriveInt(serverSeed, clientSeed, nonce, max) }`.

### 6.4 `GamePlugin` Contract & Registry (`lib/games/registry.js`)

```js
// Required plugin descriptor fields validated by registerGame(plugin):
// id: string (/^[a-z0-9_]{2,16}$/)
// name: string
// emoji: string
// kind: 'widget' | 'sticker'
// cashoutEligible: boolean  (MUST be false when kind === 'sticker' — enforced!)
// hidden: boolean
// minPlayers: integer >= 1
// maxPlayers: integer >= minPlayers && <= 8
// minBet: integer >= 1
// maxBet: integer >= minBet
// turnTimeoutSec: integer >= 10
// widgetHtml: string | null (required non-empty for 'widget', null for 'sticker')
// createInitialState({ room, players, fair }) -> { state, privateStates? }
// getActionButtons({ state, player, room }) -> Array<Array<{ text, action, style? }>>
//   (style MUST be 'primary' | 'success' | 'danger' | undefined; omit unavailable buttons)
// handleAction({ state, privateState, player, action, fair, diceValue? })
//   -> { ok, error?, state, privateStates?, requestDice?, finished?, payoutPlan? }
// handleTimeout({ state, timedOutTgId, fair })
//   -> { state, finished?, payoutPlan?, note }
// formatWidgetData({ state, player, room }) -> plain JSON object (serialized <= 1024 UTF-8 bytes)
// formatGroupSummary({ state, players, room }) -> { title, lines: string[], footer? }
```

- **Strict isolation:** Plugins are pure modules and NEVER call `db` or `api`. When `finished: true`, `payoutPlan: Array<{ tgId, amount, reason }>` is validated (`amount` safe integer `>= 0`) and paid atomically by `lib/rooms.js` via `lib/wallet.js` with `eligibility = plugin.cashoutEligible ? 'verifiable' : 'fun_only'`.
- **Hidden Self-Test Plugin (`lib/games/selftest-flip.js`):**
  - `id: '_selftest_flip'`, `kind: 'widget'`, `cashoutEligible: true`, `hidden: true`, `minPlayers: 1`, `maxPlayers: 2`, `minBet: 10`, `maxBet: 100`, `turnTimeoutSec: 30`.
  - Solo: Seat 0 chooses `h` (Heads) or `t` (Tails); flip pays `2 * bet` on match (`0` on miss).
  - 2-player group: Seat 0 chooses `h` or `t`, Seat 1 gets the opposite side, flip settles immediately paying `pot` (`2 * bet`) to winner. In 2-player mode, `handleTimeout` forfeits inactive Seat 0 and awards `pot` to Seat 1.

### 6.5 Sanitization & Widget Safety (`lib/sanitize.js`)

- `sanitizeWidgetText(str, maxLen)`: strips control chars, replaces URL-like tokens (`https?://...`, `t.me/...`, `telegram.me/...`, `www....`, bare `domain.tld/path` patterns) with `"[link]"`, collapses whitespace, and truncates to `maxLen`. Used on every `firstName`, `username`, `note`, and status message before serialization into `chat_data`.
- `escapeHtml(str)`: escapes `&`, `<`, `>`, `"` for Telegram `parse_mode: 'HTML'` messages and fallbacks.
- `assertWidgetDataSize(obj)`: serializes `JSON.stringify(obj)` and throws if `new TextEncoder().encode(json).length > 1024`.

### 6.6 Home Widget (`widgets-src/home.html`)

- **Size target:** `<= 3,500` bytes zlib (`<= 4,096` hard ceiling), `320 px` wide, `<= 480 px` tall, zero scrolling, passes `python3 skills/telegram-widget/scripts/widget.py check`.
- **State (`chat_data` JSON, strictly `<= 1,024` bytes):**
  ```json
  {
    "n": "Alex",
    "b": 1000,
    "d": 1,
    "cb": 0,
    "csh": "",
    "tab": "h",
    "g": [],
    "tx": [["+1000", "Welcome bonus"]],
    "top": [["Alex", 1000, 1]],
    "rk": 1,
    "msg": ""
  }
  ```
  - `d`: `1` = daily claim ready, `0` = claimed today.
  - `cb`: `1` = comeback ready (`balance === 0`, no open rooms, off 6h cooldown), `0` = unavailable.
  - `csh`: first 16 hex chars of pre-committed `comebackSeedHash` when `cb === 1` (proves pre-commit before player picks!).
  - `tab`: `'h'` (Home: balance, Games Shelf, last 5 transactions) or `'t'` (Global Top 5 + user rank).
  - `g`: visible game names from `listVisibleGames()` (`[]` in v1 → `"Games — Coming Soon"`).
- **Buttons (`reply_markup` below widget, valid styles only):**
  - Row 1 (conditional): `[🎁 Claim +200]` (`success`, `h:daily`) if `d === 1`; if `cb === 1`, `[🪙 Comeback: Heads]` (`primary`, `h:cb:h`) and `[🪙 Comeback: Tails]` (`primary`, `h:cb:t`).
  - Row 2: `[🏆 Leaderboard]` (`primary`, `h:tab:t`) or `[🏠 Home]` (`primary`, `h:tab:h`) + `[🔄 Refresh]` (`h:ref`).

### 6.7 Group Lobby & Synced Room Flow (`lib/rooms.js`)

1. **Create Group Lobby (`createGroupLobby`):**
   - Validates game exists (respecting `hidden` unless called via admin selftest), `bet` in `[minBet, maxBet]`, host not banned, host has **0 open rooms**, and if `plugin.kind === 'widget'`, **`host.hasStartedDm === true`** (if false, replies with `[Open Bot DM]` URL button without creating a room or charging credits!).
   - Checks host balance `>= bet` before creating `rooms` row in `status = 'creating'` (`lobbyExpiresAtMs = nowMs + 600_000`).
   - Posts Group Lobby Card FIRST (`sendRichMessage` with HTML `sendMessage` fallback) including `[Join (<bet>)]` (`primary`, `r:j:<roomId>`), `[Start]` (`success`, `r:s:<roomId>`), `[Leave]` (`danger`, `r:l:<roomId>`), and `[Open Bot DM]` (`url: https://t.me/<botUsername>?start=j_<roomId>`). If sending the Lobby Card fails, deletes the `'creating'` row and aborts — host is never charged for an invisible lobby!
   - Once `lobbyMsgId` exists: inserts host into `room_players` (`seat = 0`, `seatStatus = 'pending'`), debits host (`wager:<roomId>:<hostTgId>`), flips `room_players.seatStatus = 'joined'`, and transitions `rooms` to `status = 'lobby', playerCount = 1, pot = bet`. (If debit fails, deletes the lobby message via `safe()` and marks room `'cancelled'`.)
2. **Join Lobby (`joinLobby`):**
   - Validates room is `'lobby'`, not expired, player not banned, player has **0 open rooms**, and if `plugin.kind === 'widget'`, `user.hasStartedDm === true` (if false, `answerCallbackQuery(..., show_alert: true)` pointing them to `Open Bot DM` without debiting).
   - **Seat-first race protection:**
     1. Atomic seat slot increment: `UPDATE rooms SET player_count = player_count + 1 WHERE room_id = :id AND status = 'lobby' AND player_count < :maxPlayers RETURNING player_count`. If 0 rows → `'room_full_or_closed'`.
     2. `INSERT INTO room_players (..., seat = newCount - 1, seat_status = 'pending') ON CONFLICT DO NOTHING RETURNING tg_id`. If 0 rows → decrement `player_count`, return `'already_joined'`.
     3. Debit wager via `applyCreditOp({ opKey: 'wager:' + roomId + ':' + tgId, ... })`. If debit fails → delete pending `room_players` row, decrement `player_count`, return error.
     4. Mark `seat_status = 'joined'` and `UPDATE rooms SET pot = pot + :bet`.
   - **Throttled Lobby Edit:** Only edits group Lobby Card if `nowMs - room.lastLobbyEditMs >= 3000` (updates `lastLobbyEditMs`); always answers `callback_query` toast immediately.
3. **Deep-Link Auto-Join (`/start j_<roomId>`):**
   - Marks `hasStartedDm = true`, runs `joinLobby(roomId, user)`. Replies with clear join confirmation or explicit reason (`"Room already started"`, `"Room full"`, `"Insufficient credits"`, `"Already in another room"`) followed by a fresh Home Widget.
4. **Leave / Cancel / Expire (`leaveLobby`, `cancelExpiredLobby`):**
   - Only valid while `status === 'lobby'`.
   - If non-host leaves: deletes `room_players` row, decrements `player_count` & `pot`, refunds via `refund:<roomId>:<tgId>`.
   - If host leaves OR (`nowMs >= lobbyExpiresAtMs` and any seated player/admin triggers cancel): atomically flips `status = 'cancelled' WHERE status = 'lobby' RETURNING room_id`, refunds every `'joined'` player (`refund:<roomId>:<tgId>`), and edits the group Lobby Card to `"Cancelled — wagers refunded"` with buttons removed.
5. **Start Room (`startRoom`):**
   - Host-only; requires `playerCount >= plugin.minPlayers` and all seats `'joined'`.
   - Atomic status flip `UPDATE rooms SET status = 'active' ... WHERE room_id = :id AND status = 'lobby' RETURNING room_id`.
   - For `'widget'` games: creates `{ serverSeed, seedHash }` via `lib/fairness.js`, computes canonical `clientSeed = buildRoomClientSeed(roomId, joinedTgIds)`, runs `plugin.createInitialState(...)`, persists `stateJson` & `privateJson` & `turnDeadlineMs = nowMs + plugin.turnTimeoutSec * 1000`.
   - Sends each player `api.sendWidget` in their private DM (`tgId`) with `chat_data` (`assertWidgetDataSize`) and `reply_markup` (`g:<roomId>:<action>`), records `dmWidgetMsgId`, and edits group Lobby Card to `"In Progress — check your DM"` + `seedHash.slice(0, 16)`.
6. **In-Game Action & Timeout (`handleRoomAction`, `handleRoomTimeout`):**
   - Validates `status === 'active'`, actor is seated in room, and for timeout: `mode === 'group'` AND `nowMs >= turnDeadlineMs`.
   - Runs `plugin.handleAction(...)` (or `plugin.handleTimeout(...)`), persists updated `stateJson` & `privateJson` & refreshed `turnDeadlineMs`.
   - For future `'sticker'` plugins returning `requestDice`: calls `api.sendDice` and passes `dice.value` back into `plugin.handleAction`.
   - Fans out `safe(api.editMessageWidgetData)` + `safe(api.editMessageReplyMarkup)` to each player's DM widget.
   - When `finished: true`: atomically flips `UPDATE rooms SET status = 'settled' WHERE room_id = :id AND status = 'active' RETURNING room_id` (prevents double payout!), pays each `payoutPlan` entry via `payout:<roomId>:<tgId>`, updates every DM widget with final state + revealed `serverSeed`, and edits the group Lobby Card once with final winners, payouts, and `/verify <roomId>` hint.
7. **Solo Room (`createSoloRoom`):**
   - Same `rooms` + `room_players` + `lib/wallet.js` + `lib/fairness.js` pipeline with `mode = 'solo'`, skipping group lobby card and sending the widget directly into the player's DM.

### 6.8 Leaderboards (`lib/leaderboard.js`)

- **Global Top 10:** `SELECT tg_id, first_name, username, balance FROM users WHERE is_banned = 0 ORDER BY balance DESC, tg_id ASC LIMIT 10`, plus exact caller rank `1 + COUNT(*) WHERE is_banned = 0 AND (balance > :b OR (balance = :b AND tg_id < :id))`.
- **Per-Group Top 10:** Upsert `(chat_id, tg_id, nowSec)` into `group_members` on every group `message` or `callback_query`. Query `users` joined/filtered by `group_members.chat_id = :chatId AND is_banned = 0 ORDER BY balance DESC, tg_id ASC LIMIT 10`.
- Rendered via Bot API 10.3 `sendRichMessage` table with HTML `<pre>` fallback.

### 6.9 Admin Tools (`lib/admin.js`)

- **Bootstrap:** `BOOTSTRAP_ADMIN_IDS` in `lib/config.js` (public integer IDs). `ensureBootstrapAdmins()` seeds `admins` if empty.
- **Guard:** Every `/admin ...` command checks `isAdmin(tgId)`. Non-admins receive `"Unauthorized."`. All admin commands except `/admin selftest` require `chat.type === 'private'`.
- **Commands:**
  - `/admin credit <tg_id> <amount> <reason>` — `applyCreditOp(..., kind: 'admin_credit', eligibility: 'promo', actorId, allowBanned: true)`.
  - `/admin debit <tg_id> <amount> <reason>` — `applyCreditOp(..., kind: 'admin_debit', eligibility: 'promo', actorId, allowBanned: true)` (refuses dropping below 0).
  - `/admin ban <tg_id> <reason>` / `/admin unban <tg_id>` — sets `isBanned` & `banReason`.
  - `/admin history <tg_id> [limit=10]` — runs `reconcileAppliedOps(tg_id)` then displays balance, ban status, and last `limit` ledger entries (`max 25`).
  - `/admin add <tg_id>` / `/admin remove <tg_id>` — refuses removing the last remaining admin.
  - `/admin selftest [bet=10]` — runs hidden `_selftest_flip` (solo in DM, group lobby in group).

### 6.10 Commands, Callbacks & Update Idempotency

- Every `handlers/message.js` and `handlers/callback_query.js` wraps logic in `withUpdateClaim(ctx, work)`.
- **Retry safety rule:** `withUpdateClaim` only releases `processed_updates` if no financial write was committed; all post-DB Telegram UI calls are wrapped in `safe()` so benign Telegram errors (`message is not modified`, `query is too old`, `403` blocked) never throw and trigger duplicate re-execution.
- All `callback_data` keys are ASCII and `<= 32` bytes (`h:*`, `r:j:<id>`, `r:s:<id>`, `r:l:<id>`, `r:x:<id>`, `g:<id>:<act>`).

---

## 7. Build, Validation & Testing Tooling

1. **`scripts/build-widgets.mjs`** (local Node script, not deployed):
   - Minifies every `widgets-src/*.html` conservatively (never introducing QuickJS-banned syntax).
   - Runs `python3 -B skills/telegram-widget/scripts/widget.py check <builtFile>` and fails build on any error or `zlib > 4,096` bytes (warns `> 3,800` bytes).
   - Emits `lib/widgets/<name>.js` exporting `HTML` and `ZLIB_BYTES`.
2. **Serverless static lint:** `node skills/telegram-serverless/scripts/lint-project.mjs . --offline` MUST exit `0` with zero errors.
3. **Local TDD test harness (`tests/helpers/loader.mjs` + `tests/helpers/sdk-mock.mjs`):**
   - Uses Node 22 built-in `node:sqlite` (`DatabaseSync`) + `node:module` `registerHooks` to resolve bare imports (`'sdk'`, `'sdk/db'`, `'schema'`, `'lib/...'`, `'handlers/...'`) against an in-memory real SQLite database enforcing `CHECK`, `PRIMARY KEY`, and `UNIQUE` constraints, with a deterministic `api` spy recording every Bot API call.
   - Runs via `node --test --import ./tests/helpers/loader.mjs tests/**/*.test.mjs`.
4. **All-in-one check:** `npm run check` runs `build:widgets` → `lint:serverless` → `test`.
5. **First cloud deploy verification:** On first live deploy, verify `globalThis.crypto.getRandomValues` via `npx tgcloud run` on a test chat, run `npx tgcloud add handlers` to check if `widget_query` is live, and verify `npx tgcloud migrate --dry-run` before `--safe` + `npx tgcloud push`.

---

## 8. What's Left to the Builder

- Visual styling inside `widgets-src/home.html` and `widgets-src/selftest-flip.html`, provided both stay `<= 3,800` bytes zlib, `<= 560 px` tall at `320 px` width, respect `--tg-theme-*` light/dark CSS variables, and pass `widget.py check` with zero errors.
- Exact copy/emoji formatting of bot messages and rich cards, provided all user-supplied text is HTML-escaped and group cards clearly explain `Open Bot DM`.
- Internal SQL generation inside `tests/helpers/sdk-mock.mjs`, provided it faithfully supports the `sdk/db` subset used by `schema.js` and `lib/`.
- Populating `BOOTSTRAP_ADMIN_IDS` in `lib/config.js` and executing `npx tgcloud login`, `npx tgcloud migrate --safe`, and `npx tgcloud push` at deployment time.
