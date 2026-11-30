# nocasino Platform Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the reusable `nocasino` Telegram social-casino superapp foundation—accounts, crash-safe double-entry credit wallet, Home HTML widget, group lobby + synced DM room engine, `GamePlugin` registry with hidden `_selftest_flip` verifier, leaderboards, audited admin tools, and local build/lint/test tooling—deployed on Telegram Serverless.

**Architecture:** All runtime code runs as plain ES modules on Telegram Serverless (`schema.js`, `lib/**/*.js`, flat `handlers/*.js`) backed by its built-in SQLite database, with zero runtime npm packages and zero external servers. Local Node scripts minify and validate Bot API 10.4 HTML widgets (`skills/telegram-widget/scripts/widget.py check`) into `lib/widgets/*.js` string modules, and a Node 22 `node:sqlite` + ESM loader harness exercises every module locally with real SQLite constraints.

**Tech Stack:** Plain JavaScript (ESM, Node >= 22 locally), Telegram Serverless SDK (`'sdk'`, `'sdk/db'`, `@tgcloud/cli ^0.1.2`), Bot API 10.3/10.4 (`sendWidget`, `editMessageWidgetData`, `sendRichMessage`, `sendDice`), Python 3 stdlib (`widget.py`), Node built-in test runner (`node:test`) & `node:sqlite`.

**Spec:** `docs/superpowers/specs/2026-11-30-nocasino-platform-design.md`

## Global Constraints

- Deployable files ONLY: `schema.js`, `lib/**/*.js`, flat `handlers/<update_type>.js`. Keep tooling in `scripts/*.mjs` and `tests/**/*.mjs`; never place stray `.js` files in repo root.
- Bare imports ONLY in deployed code (`'sdk'`, `'sdk/db'`, `'schema'`, `'lib/<path>'`); no `./`, `../`, `.js` extensions, `require()`, runtime npm packages, Node built-ins, `Buffer`, `process.env`, or `setTimeout`/`setInterval`.
- SQLite (`schema.js`): all `db` calls `async`; NO `.references()` or `foreignKey()`; 64-bit integer Telegram IDs; plain numeric integer timestamps (`*At` unix seconds, `*Ms` unix milliseconds); no reliance on undocumented `db.transaction()`.
- Webhook is platform-owned: never call `api.setWebhook`, `api.deleteWebhook`, or `api.getWebhookInfo`.
- HTML widgets: raw `<= 32,768` B, `zlib.compress(html, 9) <= 4,096` B (target `<= 3,800` B), `chat_data <= 1,024` B, `320 px` width, `<= 560 px` height, no scrolling, zero errors from `python3 -B skills/telegram-widget/scripts/widget.py check`.
- Inline button `style` allows ONLY `'primary' | 'success' | 'danger'` (or omitted)—NEVER `'disabled'`. All `callback_data` ASCII `<= 64` bytes (target `<= 32` B).
- Native sticker plugins (`kind: 'sticker'`) MUST enforce `cashoutEligible: false`.
- `node skills/telegram-serverless/scripts/lint-project.mjs . --offline` MUST exit `0` with zero errors; `.gitignore` MUST ignore `.tgcloud/` and `node_modules/`.

## Review Focus

1. **URL/HTML injection in user names or admin notes into `chat_data` / HTML cards:** A user with `firstName = "Play at t.me/scam <b>x</b>"` must have URLs stripped in `chat_data` (preserving Telegram widget URL policy) and HTML escaped in message cards -> tested in **Task 2**.
2. **Duplicate `opKey` retries and crash recovery between balance debit and ledger insert:** Replaying an `opKey` or recovering a `wallet_ops` row stuck in `status = 'applied'` must never double-debit, go below `0`, or lose its `ledger_entries` row -> tested in **Task 4**.
3. **Concurrent last-seat lobby race, unstarted-DM host/joiner, and non-host Start:** Two joins racing for the final seat, a player with `hasStartedDm = false` creating/joining a `'widget'` lobby, or a non-host tapping Start must never overfill `playerCount`, debit an unseated user, or crash on `sendWidget` -> tested in **Task 8**.
4. **64-bit Telegram user IDs (`> 2^31 - 1`) and negative supergroup chat IDs (`-100...`):** IDs such as `7512345678` and `-1001987654321` must round-trip intact through SQLite, `buildRoomClientSeed`, `group_members`, and callbacks -> tested in **Task 1** and **Task 8**.
5. **Banned user or stale widget callback replay:** A banned user tapping an older Home/Lobby button or a player tapping an already-settled room button must fail safely with zero credit changes and zero unhandled exceptions -> tested in **Task 9**.

---

## File Structure Map

| File | Responsibility |
|---|---|
| `package.json` | `"type": "module"`, `@tgcloud/cli` devDependency, `build:widgets`, `lint:serverless`, `test`, `check`, `deploy` scripts |
| `.gitignore` | Ignores `.tgcloud/`, `node_modules/`, `__pycache__/`, `*.pyc` |
| `schema.js` | All 9 SQLite tables (`processed_updates`, `bot_meta`, `users`, `wallet_ops`, `ledger_entries`, `admins`, `group_members`, `rooms`, `room_players`) |
| `lib/config.js` | Tunable credit constants, cooldowns, room limits, `BOOTSTRAP_ADMIN_IDS` |
| `lib/sanitize.js` | Widget text URL/control-char sanitizer, HTML escaper, `chat_data` 1,024-byte enforcer |
| `lib/telegram.js` | `safe()`, `isBlocked()`, `getBotUsername()`, `sendCard()`, `editCard()`, `stripReplyMarkup()` |
| `lib/idempotency.js` | `claimUpdate()`, `releaseUpdate()`, `withUpdateClaim()`, `pruneProcessed()` |
| `lib/fairness.js` | Pure-JS FIPS 180-4 `sha256Hex()`, CSPRNG `generateServerSeed()`, commit/derive/verify helpers |
| `lib/wallet.js` | `ensureUser()`, `applyCreditOp()`, `reconcileAppliedOps()`, `claimDaily()`, `prepareComeback()`, `playComeback()`, `getRecentLedger()`, `hasOpenRoom()` |
| `lib/games/registry.js` | `registerGame()`, `getGame()`, `listVisibleGames()`, `listAllGames()` + schema/style/sticker invariants |
| `lib/games/selftest-flip.js` | Hidden `_selftest_flip` 1–2P provably fair widget plugin verifying the full contract |
| `widgets-src/home.html` | Source HTML widget for player Home screen (balance, daily/comeback, empty games shelf, recent tx, top 5) |
| `widgets-src/selftest-flip.html` | Source HTML widget for hidden `_selftest_flip` plugin |
| `scripts/build-widgets.mjs` | Local build: minify `widgets-src/*.html` -> run `widget.py check` -> emit `lib/widgets/*.js` |
| `lib/widgets/home.js` | Generated ES module (`HTML`, `ZLIB_BYTES`) from `widgets-src/home.html` |
| `lib/widgets/selftest-flip.js` | Generated ES module (`HTML`, `ZLIB_BYTES`) from `widgets-src/selftest-flip.html` |
| `lib/leaderboard.js` | `touchGroupMember()`, `getGlobalLeaderboard()`, `getGroupLeaderboard()`, `formatLeaderboardCard()` |
| `lib/home.js` | `buildHomePayload()`, `sendHomeWidget()`, `refreshHomeWidget()`, `handleHomeAction()` |
| `lib/admin.js` | `ensureBootstrapAdmins()`, `isAdmin()`, `handleAdminCommand()` |
| `lib/rooms.js` | Full room lifecycle: `createSoloRoom()`, `createGroupLobby()`, `joinLobby()`, `leaveLobby()`, `cancelExpiredLobby()`, `startRoom()`, `handleRoomAction()`, `handleRoomTimeout()`, `verifyRoom()` |
| `lib/actions.js` | Transport-agnostic router for `h:*`, `r:*`, `g:*` actions (used by `callback_query` now and `widget_query` later) |
| `handlers/message.js` | Serverless `message` handler (`/start`, `/home`, `/top`, `/verify`, `/play`, `/admin`) |
| `handlers/callback_query.js` | Serverless `callback_query` handler (answers query immediately, tracks group member, delegates to `lib/actions`) |
| `scripts/check-all.mjs` | Unified verification runner: `build:widgets` -> `lint-project.mjs --offline` -> `node --test` |
| `tests/helpers/sdk-mock.mjs` | Node 22 `node:sqlite` implementation of `'sdk'` (`db`, `api` spy, `BotApiError`) and `'sdk/db'` DSL |
| `tests/helpers/loader.mjs` | Node `registerHooks` ESM resolver mapping `'sdk'`, `'sdk/db'`, `'schema'`, `'lib/*'`, `'handlers/*'` |

---

### Task 1: Project Config, `schema.js`, & Real-SQLite SDK Test Harness

**Files:**
- Create: `package.json`
- Verify: `.gitignore` (already committed at repo root; ensure `.tgcloud/` and `node_modules/` remain ignored)
- Create: `lib/config.js`
- Create: `schema.js`
- Create: `tests/helpers/sdk-mock.mjs`
- Create: `tests/helpers/loader.mjs`
- Test: `tests/schema.test.mjs`

**Interfaces:**
- Consumes: `'sdk/db'` (mocked locally via `tests/helpers/sdk-mock.mjs` backed by `node:sqlite`)
- Produces:
  - `schema.js`: exports `processedUpdates`, `botMeta`, `users`, `walletOps`, `ledgerEntries`, `admins`, `groupMembers`, `rooms`, `roomPlayers`
  - `lib/config.js`: exports `START_BALANCE` (`1000`), `DAILY_AMOUNT` (`200`), `COMEBACK_WIN_AMOUNT` (`150`), `COMEBACK_CONSOLATION_AMOUNT` (`50`), `COMEBACK_COOLDOWN_SEC` (`21600`), `LOBBY_TTL_MS` (`600000`), `LOBBY_EDIT_THROTTLE_MS` (`3000`), `WIDGET_DATA_MAX_BYTES` (`1024`), `BOOTSTRAP_ADMIN_IDS` (`[]`)
  - `tests/helpers/sdk-mock.mjs`: exports `resetTestEnv()`, `apiCalls`, `setApiMock(method, fn)`, `setNowMs(ms)` (or real clock), plus `'sdk'` (`db`, `api`, `BotApiError`, `fetch`) and `'sdk/db'` DSL

- [ ] **Step 1: Write the failing test (`tests/schema.test.mjs`)**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { db } from 'sdk';
import { eq } from 'sdk/db';
import { users, ledgerEntries, groupMembers, rooms } from 'schema';
import { START_BALANCE, DAILY_AMOUNT, COMEBACK_COOLDOWN_SEC } from 'lib/config';
import { resetTestEnv } from './helpers/sdk-mock.mjs';

test('config constants match spec', () => {
  assert.equal(START_BALANCE, 1000);
  assert.equal(DAILY_AMOUNT, 200);
  assert.equal(COMEBACK_COOLDOWN_SEC, 21600);
});

test('schema enforces CHECK(balance >= 0), 64-bit IDs, and negative supergroup IDs', async () => {
  resetTestEnv();
  const bigUser = 7512345678;
  const supergroup = -1001987654321;
  await db.insert(users).values({
    tgId: bigUser, firstName: 'Big', balance: 100, hasStartedDm: true,
    isBanned: false, createdAt: 1, updatedAt: 1,
  }).run();
  const row = await db.select().from(users).where(eq(users.tgId, bigUser)).get();
  assert.equal(row.tgId, bigUser);
  assert.equal(row.hasStartedDm, true);

  await assert.rejects(
    () => db.update(users).set({ balance: -1 }).where(eq(users.tgId, bigUser)).run(),
  );

  await db.insert(groupMembers).values({ chatId: supergroup, tgId: bigUser, lastSeenAt: 10 }).run();
  const gm = await db.select().from(groupMembers).where(eq(groupMembers.chatId, supergroup)).get();
  assert.equal(gm.chatId, supergroup);

  await assert.rejects(
    () => db.insert(ledgerEntries).values({
      opKey: 'bad', tgId: bigUser, delta: 0, balanceAfter: 100,
      kind: 'signup', eligibility: 'promo', refType: 'system', refId: 'x', createdAt: 1,
    }).run(),
  );
  assert.ok(rooms);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --import ./tests/helpers/loader.mjs tests/schema.test.mjs`
Expected: FAIL (missing `loader.mjs` / `schema.js`)

- [ ] **Step 3: Create `package.json`, `.gitignore`, `lib/config.js`, `schema.js`, `tests/helpers/sdk-mock.mjs`, and `tests/helpers/loader.mjs`**

  - `package.json`: `"type": "module"`, `devDependencies: { "@tgcloud/cli": "^0.1.2" }`, scripts `build:widgets`, `lint:serverless`, `test`, `check`, `deploy`.
  - `.gitignore`: `.tgcloud/`, `node_modules/`, `__pycache__/`, `*.pyc`.
  - `schema.js`: exact 9 tables from Spec §6.1 with `check()` constraints, composite `primaryKey()`, indexes, plain numeric integer timestamps, zero `.references()` or `foreignKey()`.
  - `tests/helpers/sdk-mock.mjs`: uses `node:sqlite` (`DatabaseSync(':memory:')`), auto-creates tables/indexes/checks from `schema.js` metadata, implements the `sdk/db` builder subset (`select`, `insert`, `update`, `delete`, `onConflictDoNothing`, `onConflictDoUpdate`, `.returning()`, `.get()`, `.all()`, `.run()`, `$count`, `sql`, `eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `and`, `or`, `inArray`, `asc`, `desc`), and exposes `api` Proxy recording calls into `apiCalls` plus `BotApiError`.
  - `tests/helpers/loader.mjs`: uses `node:module` `registerHooks` to map `'sdk'` and `'sdk/db'` to `sdk-mock.mjs`, `'schema'` to `schema.js`, `'lib/*'` to `lib/*.js`, and `'handlers/*'` to `handlers/*.js`.

- [ ] **Step 4: Run test and verify it passes**

Run: `node --test --import ./tests/helpers/loader.mjs tests/schema.test.mjs`
Expected: PASS (2 tests passing)

- [ ] **Step 5: Commit**

```bash
git add package.json .gitignore lib/config.js schema.js tests/helpers/sdk-mock.mjs tests/helpers/loader.mjs tests/schema.test.mjs
git commit -m "feat: scaffold schema, config, and real-sqlite sdk test harness"
```

---

### Task 2: Sanitization, Safe Telegram Wrapper, Bot Meta & Update Idempotency

**Files:**
- Create: `lib/sanitize.js`
- Create: `lib/telegram.js`
- Create: `lib/idempotency.js`
- Test: `tests/core.test.mjs`

**Interfaces:**
- Consumes: `schema.js` (`processedUpdates`, `botMeta`), `lib/config.js` (`WIDGET_DATA_MAX_BYTES`), `'sdk'` (`db`, `api`, `BotApiError`), `'sdk/db'` (`eq`, `lt`)
- Produces:
  - `lib/sanitize.js`: `sanitizeWidgetText(input, maxLen = 24) -> string`, `escapeHtml(input) -> string`, `assertWidgetDataSize(obj) -> string` (returns JSON string, throws if UTF-8 bytes `> 1024`)
  - `lib/telegram.js`: `safe(fn) -> Promise<T | null>`, `isBlocked(err) -> boolean`, `getBotUsername() -> Promise<string>`, `sendCard(chatId, { title, lines, footer, threadId, replyMarkup }) -> Promise<Message>`, `editCard(chatId, messageId, { title, lines, footer, replyMarkup }) -> Promise<Message | null>`, `stripReplyMarkup(chatId, messageId) -> Promise<void>`
  - `lib/idempotency.js`: `claimUpdate(updateId, nowSec?) -> Promise<boolean>`, `releaseUpdate(updateId) -> Promise<void>`, `withUpdateClaim(ctx, work, opts?) -> Promise<any>`, `pruneProcessed(olderThanSec?, nowSec?) -> Promise<void>`

- [ ] **Step 1: Write the failing test (`tests/core.test.mjs`)**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { BotApiError } from 'sdk';
import { sanitizeWidgetText, escapeHtml, assertWidgetDataSize } from 'lib/sanitize';
import { safe, getBotUsername, sendCard } from 'lib/telegram';
import { withUpdateClaim } from 'lib/idempotency';
import { resetTestEnv, apiCalls, setApiMock } from './helpers/sdk-mock.mjs';

test('sanitizeWidgetText strips URLs/control chars and escapeHtml escapes markup (Review Focus #1)', () => {
  const dirty = 'Play at https://evil.io/x t.me/scam www.bad.com <b>hi</b>\n\t!';
  const clean = sanitizeWidgetText(dirty, 40);
  assert.equal(/https?:|t\.me|www\./i.test(clean), false);
  assert.equal(clean.length <= 40, true);
  assert.equal(escapeHtml('<a & "b">'), '&lt;a &amp; &quot;b&quot;&gt;');
  assert.throws(() => assertWidgetDataSize({ x: 'a'.repeat(1025) }));
});

test('getBotUsername caches api.getMe in bot_meta; safe swallows benign 400 only', async () => {
  resetTestEnv();
  setApiMock('getMe', async () => ({ id: 99, username: 'nocasino_bot' }));
  assert.equal(await getBotUsername(), 'nocasino_bot');
  assert.equal(await getBotUsername(), 'nocasino_bot');
  assert.equal(apiCalls.filter((c) => c.method === 'getMe').length, 1);

  const benign = new BotApiError({ error_code: 400, description: 'Bad Request: message is not modified' }, 'editMessageText');
  assert.equal(await safe(async () => { throw benign; }), null);
  const rateErr = new BotApiError({ error_code: 429, description: 'Too Many Requests' }, 'sendMessage');
  await assert.rejects(() => safe(async () => { throw rateErr; }));
});

test('sendCard falls back to HTML sendMessage if sendRichMessage fails', async () => {
  resetTestEnv();
  setApiMock('sendRichMessage', async () => { throw new BotApiError({ error_code: 400, description: 'unsupported' }, 'sendRichMessage'); });
  setApiMock('sendMessage', async () => ({ message_id: 77 }));
  const msg = await sendCard(-1001, { title: '<b>Lobby</b>', lines: ['Pot: 100'] });
  assert.equal(msg.message_id, 77);
  const call = apiCalls.find((c) => c.method === 'sendMessage');
  assert.equal(call.params.parse_mode, 'HTML');
  assert.equal(call.params.text.includes('&lt;b&gt;Lobby&lt;/b&gt;'), true);
});

test('withUpdateClaim deduplicates update_id and honors commit guard on errors', async () => {
  resetTestEnv();
  let runs = 0;
  await withUpdateClaim({ update: { update_id: 500 } }, async () => { runs++; });
  await withUpdateClaim({ update: { update_id: 500 } }, async () => { runs++; });
  assert.equal(runs, 1);

  await assert.rejects(() =>
    withUpdateClaim({ update: { update_id: 501 } }, async (markCommitted) => {
      markCommitted();
      throw new Error('post-commit ui failure');
    }),
  );
  // Must NOT re-run because financial work was marked committed
  await withUpdateClaim({ update: { update_id: 501 } }, async () => { runs += 10; });
  assert.equal(runs, 1);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --import ./tests/helpers/loader.mjs tests/core.test.mjs`
Expected: FAIL (missing `lib/sanitize`, `lib/telegram`, `lib/idempotency`)

- [ ] **Step 3: Implement `lib/sanitize.js`, `lib/telegram.js`, and `lib/idempotency.js`**

  - `lib/sanitize.js`: regex strips `https?://\S+`, `(?:t\.me|telegram\.me|telegram\.dog)/\S+`, `www\.\S+`, and bare domain-path tokens (`[a-z0-9-]+\.[a-z]{2,}/\S+`) before collapsing whitespace and slicing to `maxLen`. Use `new TextEncoder().encode(json).length` in `assertWidgetDataSize`.
  - `lib/telegram.js`: `safe()` swallows the 5 benign 400 strings from `skills/telegram-serverless/assets/examples/starter-bot/lib/telegram.js` plus `'message can\'t be edited'`; `sendCard`/`editCard` try `api.sendRichMessage` / `api.editMessageText({ rich_message })` first and fall back to escaped HTML `sendMessage`/`editMessageText`.
  - `lib/idempotency.js`: pass a `markCommitted` callback into `work(markCommitted)`; only call `releaseUpdate(updateId)` on throw if `markCommitted` was never called.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test --import ./tests/helpers/loader.mjs tests/core.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/sanitize.js lib/telegram.js lib/idempotency.js tests/core.test.mjs
git commit -m "feat: add widget sanitizer, telegram wrappers, and commit-aware idempotency"
```

---

### Task 3: Pure-JS Provably Fair Commit-Reveal Engine

**Files:**
- Create: `lib/fairness.js`
- Test: `tests/fairness.test.mjs`

**Interfaces:**
- Consumes: standard `TextEncoder`, `Uint8Array`, `globalThis.crypto.getRandomValues`
- Produces:
  - `lib/fairness.js`: `sha256Hex(input: string) -> string`, `generateServerSeed() -> string`, `createCommitment() -> { serverSeed: string, seedHash: string }`, `buildRoomClientSeed(roomId: string, playerTgIds: number[]) -> string`, `deriveUnitFloat(serverSeed: string, clientSeed: string, nonce: number) -> number`, `deriveInt(serverSeed: string, clientSeed: string, nonce: number, max: number) -> number`, `verifyCommitment({ serverSeed, seedHash, clientSeed, nonce, max }) -> { valid: boolean, value: number }`

- [ ] **Step 1: Write the failing test (`tests/fairness.test.mjs`)**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sha256Hex, generateServerSeed, createCommitment,
  buildRoomClientSeed, deriveUnitFloat, deriveInt, verifyCommitment,
} from 'lib/fairness';

test('pure-JS sha256Hex matches NIST FIPS 180-4 test vectors', () => {
  assert.equal(sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(sha256Hex('nocasino:test:0'), sha256Hex('nocasino:test:0'));
});

test('commitment, canonical clientSeed, deterministic derivation, and verification', () => {
  const { serverSeed, seedHash } = createCommitment();
  assert.equal(serverSeed.length, 64);
  assert.equal(seedHash, sha256Hex(serverSeed));
  assert.notEqual(generateServerSeed(), serverSeed);

  assert.equal(buildRoomClientSeed('ab12cd34', [7512345678, 42]), 'ab12cd34:42,7512345678');

  const f = deriveUnitFloat(serverSeed, 'ab12cd34:42', 0);
  assert.equal(f >= 0 && f < 1, true);
  const val = deriveInt(serverSeed, 'ab12cd34:42', 0, 2);
  assert.equal(val === 0 || val === 1, true);

  assert.deepEqual(
    verifyCommitment({ serverSeed, seedHash, clientSeed: 'ab12cd34:42', nonce: 0, max: 2 }),
    { valid: true, value: val },
  );
  assert.equal(
    verifyCommitment({ serverSeed: '0'.repeat(64), seedHash, clientSeed: 'ab12cd34:42', nonce: 0, max: 2 }).valid,
    false,
  );
  assert.throws(() => deriveInt(serverSeed, 'c', 0, 0));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --import ./tests/helpers/loader.mjs tests/fairness.test.mjs`
Expected: FAIL (missing `lib/fairness`)

- [ ] **Step 3: Implement `lib/fairness.js`**

  - Implement standard FIPS 180-4 SHA-256 directly over `TextEncoder` UTF-8 bytes (zero dependencies, zero `crypto.subtle`).
  - `generateServerSeed()` MUST call `globalThis.crypto.getRandomValues(new Uint8Array(32))` and throw `new Error('CSPRNG unavailable')` if absent (never `Math.random()`).
  - `deriveUnitFloat` slices first 13 hex chars (`52` bits) divided by `0x10000000000000`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test --import ./tests/helpers/loader.mjs tests/fairness.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/fairness.js tests/fairness.test.mjs
git commit -m "feat: add pure-JS FIPS 180-4 provably fair commit-reveal engine"
```

---

### Task 4: Crash-Safe Atomic Credits Wallet, Daily Claim & Comeback Round

**Files:**
- Create: `lib/wallet.js`
- Test: `tests/wallet.test.mjs`

**Interfaces:**
- Consumes: `schema.js` (`users`, `walletOps`, `ledgerEntries`, `rooms`, `roomPlayers`), `lib/config.js`, `lib/fairness.js` (`createCommitment`, `deriveInt`), `'sdk'` (`db`), `'sdk/db'` (`eq`, `and`, `inArray`, `desc`, `sql`)
- Produces:
  - `lib/wallet.js`:
    - `ensureUser({ tgId, firstName, username?, startedDm? }) -> Promise<{ user, created: boolean }>`
    - `getUser(tgId) -> Promise<User | null>`
    - `applyCreditOp({ opKey, tgId, delta, kind, eligibility, refType, refId, actorId?, note?, allowBanned? }) -> Promise<{ ok: boolean, idempotent?: boolean, balance?: number, entry?: LedgerEntry, reason?: string }>`
    - `reconcileAppliedOps(tgId) -> Promise<number>`
    - `getRecentLedger(tgId, limit?) -> Promise<LedgerEntry[]>`
    - `hasOpenRoom(tgId) -> Promise<boolean>`
    - `claimDaily(tgId, nowMs?) -> Promise<{ ok: boolean, amount?: number, balance?: number, reason?: string, day?: string }>`
    - `isComebackEligible(user, nowSec?) -> Promise<boolean>`
    - `prepareComeback(tgId, nowSec?) -> Promise<{ eligible: boolean, seedHash?: string }>`
    - `playComeback(tgId, pick: 'h' | 't', nowSec?) -> Promise<{ ok: boolean, won?: boolean, pick?: string, outcome?: string, reward?: number, serverSeed?: string, seedHash?: string, clientSeed?: string, balance?: number, reason?: string }>`

- [ ] **Step 1: Write the failing test (`tests/wallet.test.mjs`)**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { db } from 'sdk';
import { eq } from 'sdk/db';
import { users, walletOps, ledgerEntries } from 'schema';
import {
  ensureUser, applyCreditOp, reconcileAppliedOps, getRecentLedger,
  claimDaily, prepareComeback, playComeback,
} from 'lib/wallet';
import { verifyCommitment } from 'lib/fairness';
import { resetTestEnv } from './helpers/sdk-mock.mjs';

test('ensureUser grants 1000 credits once and records signup ledger row', async () => {
  resetTestEnv();
  const r1 = await ensureUser({ tgId: 10, firstName: 'Alice', startedDm: true });
  assert.equal(r1.user.balance, 1000);
  const r2 = await ensureUser({ tgId: 10, firstName: 'Alice2', startedDm: false });
  assert.equal(r2.user.balance, 1000);
  assert.equal(r2.user.hasStartedDm, true); // never downgraded
  const rows = await getRecentLedger(10, 5);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, 'signup');
});

test('applyCreditOp prevents negative balance, deduplicates opKey, and reconciles applied crash (Review Focus #2)', async () => {
  resetTestEnv();
  await ensureUser({ tgId: 11, firstName: 'Bob', startedDm: true });

  const over = await applyCreditOp({
    opKey: 'wager:r1:11', tgId: 11, delta: -1500, kind: 'wager',
    eligibility: 'verifiable', refType: 'room', refId: 'r1',
  });
  assert.equal(over.ok, false);
  assert.equal(over.reason, 'insufficient_funds');

  const d1 = await applyCreditOp({
    opKey: 'wager:r2:11', tgId: 11, delta: -400, kind: 'wager',
    eligibility: 'verifiable', refType: 'room', refId: 'r2',
  });
  const d2 = await applyCreditOp({
    opKey: 'wager:r2:11', tgId: 11, delta: -400, kind: 'wager',
    eligibility: 'verifiable', refType: 'room', refId: 'r2',
  });
  assert.equal(d1.balance, 600);
  assert.equal(d2.ok, true);
  assert.equal(d2.idempotent, true);
  assert.equal(d2.balance, 600);

  // Simulate mid-flight crash: wallet_ops stuck at status='applied' without ledger_entries row
  await db.insert(walletOps).values({
    opKey: 'crash:op:11', tgId: 11, delta: -100, kind: 'wager', eligibility: 'verifiable',
    refType: 'room', refId: 'r3', status: 'applied', balanceAfter: 500, createdAt: 100,
  }).run();
  const healed = await reconcileAppliedOps(11);
  assert.equal(healed, 1);
  const ledger = await db.select().from(ledgerEntries).where(eq(ledgerEntries.opKey, 'crash:op:11')).get();
  assert.equal(ledger.balanceAfter, 500);
});

test('claimDaily once per UTC day and comeback pre-commits seedHash before pick', async () => {
  resetTestEnv();
  await ensureUser({ tgId: 12, firstName: 'Cara', startedDm: true });
  const day1 = Date.UTC(2026, 10, 30, 10, 0, 0);
  const c1 = await claimDaily(12, day1);
  assert.equal(c1.ok, true);
  assert.equal(c1.balance, 1200);
  const c2 = await claimDaily(12, day1 + 60_000);
  assert.equal(c2.ok, false);
  assert.equal(c2.reason, 'already_claimed');

  // Drain to 0 to test comeback pre-commit & resolve
  await applyCreditOp({
    opKey: 'drain:12', tgId: 12, delta: -1200, kind: 'wager',
    eligibility: 'verifiable', refType: 'room', refId: 'd',
  });
  const nowSec = 1_796_000_000;
  const prep = await prepareComeback(12, nowSec);
  assert.equal(prep.eligible, true);
  assert.equal(prep.seedHash.length, 64);

  const res = await playComeback(12, 'h', nowSec + 5);
  assert.equal(res.ok, true);
  assert.equal(res.seedHash, prep.seedHash);
  const verified = verifyCommitment({
    serverSeed: res.serverSeed, seedHash: res.seedHash,
    clientSeed: res.clientSeed, nonce: 0, max: 2,
  });
  assert.equal(verified.valid, true);
  assert.equal(res.reward, res.won ? 150 : 50);

  // Cooldown blocks immediate second comeback even if drained again
  await applyCreditOp({
    opKey: 'drain2:12', tgId: 12, delta: -res.reward, kind: 'wager',
    eligibility: 'verifiable', refType: 'room', refId: 'd2',
  });
  const blocked = await playComeback(12, 't', nowSec + 60);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'cooldown');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --import ./tests/helpers/loader.mjs tests/wallet.test.mjs`
Expected: FAIL (missing `lib/wallet`)

- [ ] **Step 3: Implement `lib/wallet.js`**

  Follow Spec §6.2 strictly: claim `wallet_ops` -> atomic `UPDATE users ... WHERE balance + delta >= 0 RETURNING balance` -> mark `wallet_ops` `'applied'` -> append `ledger_entries` (`ON CONFLICT(op_key) DO NOTHING`) -> mark `wallet_ops` `'committed'`. Never modify `ledger_entries` rows.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test --import ./tests/helpers/loader.mjs tests/wallet.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/wallet.js tests/wallet.test.mjs
git commit -m "feat: add crash-safe atomic wallet, ledger, daily claim, and comeback round"
```

---

### Task 5: `GamePlugin` Registry & Hidden `_selftest_flip` Plugin

**Files:**
- Create: `lib/games/registry.js`
- Create: `lib/games/selftest-flip.js`
- Test: `tests/plugins.test.mjs`

**Interfaces:**
- Consumes: `lib/sanitize.js` (`sanitizeWidgetText`, `assertWidgetDataSize`), `lib/widgets/selftest-flip` (or injected `widgetHtml` getter so Task 5 tests pass cleanly before Task 6 generates `lib/widgets/selftest-flip.js`—Task 6 wires the compiled HTML directly!)
- Produces:
  - `lib/games/registry.js`: `registerGame(plugin)`, `getGame(id)`, `listVisibleGames()`, `listAllGames()`, `validateActionButtons(rows)`, `clearRegistryForTest()`
  - `lib/games/selftest-flip.js`: exports `selftestFlipPlugin` (`id: '_selftest_flip'`, `kind: 'widget'`, `cashoutEligible: true`, `hidden: true`, `minPlayers: 1`, `maxPlayers: 2`, `minBet: 10`, `maxBet: 100`, `turnTimeoutSec: 30`)

- [ ] **Step 1: Write the failing test (`tests/plugins.test.mjs`)**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerGame, getGame, listVisibleGames, validateActionButtons, clearRegistryForTest } from 'lib/games/registry';
import { selftestFlipPlugin } from 'lib/games/selftest-flip';
import { createCommitment, buildRoomClientSeed, deriveInt } from 'lib/fairness';

test('registry rejects sticker plugin with cashoutEligible=true and rejects style="disabled"', () => {
  clearRegistryForTest();
  assert.throws(() => registerGame({
    ...selftestFlipPlugin, id: 'bad_slot', kind: 'sticker', cashoutEligible: true, widgetHtml: null,
  }), /cashoutEligible/);

  assert.throws(() => validateActionButtons([[{ text: 'X', action: 'x', style: 'disabled' }]]), /style/);
  assert.doesNotThrow(() => validateActionButtons([[{ text: 'Heads', action: 'h', style: 'primary' }]]));
});

test('hidden _selftest_flip is excluded from listVisibleGames and resolves solo, 2P, and timeout', () => {
  clearRegistryForTest();
  registerGame(selftestFlipPlugin);
  assert.equal(listVisibleGames().length, 0);
  assert.equal(getGame('_selftest_flip').hidden, true);

  const { serverSeed, seedHash } = createCommitment();
  const room = { roomId: 'rm000001', mode: 'group', bet: 50, pot: 100, seedHash };
  const players = [
    { tgId: 1, displayName: 'A', seat: 0 },
    { tgId: 2, displayName: 'B', seat: 1 },
  ];
  const fair = {
    nextInt: (max) => deriveInt(serverSeed, buildRoomClientSeed(room.roomId, [1, 2]), 0, max),
  };

  const { state } = selftestFlipPlugin.createInitialState({ room, players, fair });
  const btnsP1 = selftestFlipPlugin.getActionButtons({ state, player: players[0], room });
  const btnsP2 = selftestFlipPlugin.getActionButtons({ state, player: players[1], room });
  assert.equal(btnsP1[0].length, 2);
  assert.equal(btnsP2.length, 0);

  const wrong = selftestFlipPlugin.handleAction({ state, player: players[1], action: 'h', fair });
  assert.equal(wrong.ok, false);

  const res = selftestFlipPlugin.handleAction({ state, player: players[0], action: 'h', fair });
  assert.equal(res.ok, true);
  assert.equal(res.finished, true);
  assert.equal(res.payoutPlan.length, 1);
  assert.equal(res.payoutPlan[0].amount, 100);

  const timedOut = selftestFlipPlugin.handleTimeout({ state, timedOutTgId: 1, fair });
  assert.equal(timedOut.finished, true);
  assert.equal(timedOut.payoutPlan[0].tgId, 2);
  assert.equal(timedOut.payoutPlan[0].amount, 100);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --import ./tests/helpers/loader.mjs tests/plugins.test.mjs`
Expected: FAIL (missing `lib/games/registry`)

- [ ] **Step 3: Implement `lib/games/registry.js` and `lib/games/selftest-flip.js`**

  - `registerGame(plugin)` validates all required fields in Spec §6.4, rejects `kind === 'sticker' && cashoutEligible === true`, rejects duplicate `id`, and requires non-empty string `widgetHtml` for `'widget'` kind. In Task 5, `selftestFlipPlugin` uses `'<div>selftest</div>'` as a temporary `widgetHtml` string until Task 6 replaces it with `HTML` imported from `'lib/widgets/selftest-flip'`.
  - `validateActionButtons(rows)` asserts every button `style` is in `['primary', 'success', 'danger', undefined]` and `action` is ASCII `<= 20` chars.
  - `selftestFlipPlugin.formatWidgetData` produces compact JSON verified by `assertWidgetDataSize` (`<= 1,024` B).

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test --import ./tests/helpers/loader.mjs tests/plugins.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/games/registry.js lib/games/selftest-flip.js tests/plugins.test.mjs
git commit -m "feat: add GamePlugin registry and hidden _selftest_flip plugin"
```

---

### Task 6: Widget Build Pipeline, Home Widget & Self-Test Flip Widget

**Files:**
- Create: `scripts/build-widgets.mjs`
- Create: `widgets-src/home.html`
- Create: `widgets-src/selftest-flip.html`
- Generate: `lib/widgets/home.js`
- Generate: `lib/widgets/selftest-flip.js`
- Modify: `lib/games/selftest-flip.js` (wire `HTML` from `'lib/widgets/selftest-flip'`)
- Test: `tests/widgets.test.mjs`

**Interfaces:**
- Consumes: `skills/telegram-widget/scripts/widget.py` (`check` subcommand), Node `node:zlib` (`deflateSync(..., { level: 9 })`)
- Produces:
  - `scripts/build-widgets.mjs`: CLI script building every `widgets-src/*.html` -> `lib/widgets/<name>.js`
  - `lib/widgets/home.js`: exports `HTML` (`string`), `ZLIB_BYTES` (`number`)
  - `lib/widgets/selftest-flip.js`: exports `HTML` (`string`), `ZLIB_BYTES` (`number`)

- [ ] **Step 1: Write the failing test (`tests/widgets.test.mjs`)**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { HTML as HOME_HTML, ZLIB_BYTES as HOME_ZLIB } from 'lib/widgets/home';
import { HTML as FLIP_HTML, ZLIB_BYTES as FLIP_ZLIB } from 'lib/widgets/selftest-flip';
import { selftestFlipPlugin } from 'lib/games/selftest-flip';

test('built widgets stay <= 3800B zlib and pass widget.py check with sample chat_data', () => {
  assert.equal(HOME_ZLIB > 0 && HOME_ZLIB <= 3800, true);
  assert.equal(FLIP_ZLIB > 0 && FLIP_ZLIB <= 3800, true);
  assert.equal(selftestFlipPlugin.widgetHtml, FLIP_HTML);

  const sampleHome = JSON.stringify({
    n: 'Alex', b: 1000, d: 1, cb: 0, csh: '', tab: 'h',
    g: [], tx: [['+1000', 'Welcome bonus']], top: [['Alex', 1000, 1]], rk: 1, msg: '',
  });
  execFileSync('python3', [
    '-B', 'skills/telegram-widget/scripts/widget.py', 'check', 'widgets-src/home.html',
    '--chat-data', sampleHome, '--caption', 'nocasino Home',
  ], { stdio: 'pipe' });

  const sampleFlip = JSON.stringify({
    st: 'pick', pot: 100, bet: 50, sh: '0123456789abcdef',
    me: 'Alex', turn: 1, pick: '', out: '', win: '', seed: '',
  });
  execFileSync('python3', [
    '-B', 'skills/telegram-widget/scripts/widget.py', 'check', 'widgets-src/selftest-flip.html',
    '--chat-data', sampleFlip, '--caption', 'Self-test Flip',
  ], { stdio: 'pipe' });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --import ./tests/helpers/loader.mjs tests/widgets.test.mjs`
Expected: FAIL (missing `lib/widgets/home`, `lib/widgets/selftest-flip`)

- [ ] **Step 3: Implement `scripts/build-widgets.mjs`, `widgets-src/home.html`, `widgets-src/selftest-flip.html`, and run `npm run build:widgets`**

  - Both HTML widgets MUST strictly obey `skills/telegram-widget/SKILL.md`:
    - Use `document.getElementById` + `textContent` / `createElement` (NEVER `innerHTML`, `obj['k']`, `'a' + 'b'`, `<input>`, named fonts, `vh`, `text-shadow`, CSS nesting, logical properties).
    - Render from `window.TelegramWidget.chatData` on load and on `window.TelegramWidget.onEvent('chatDataChanged', render)`, then call `window.TelegramWidget.ready()`.
    - Use `--tg-theme-*` CSS variables, `320 px` width, `<= 480 px` height, `overflow: hidden`.
  - `scripts/build-widgets.mjs` collapses safe whitespace/comments, computes `zlib.deflateSync(Buffer.from(min, 'utf8'), { level: 9 }).length`, fails if `> 4096` (warns `> 3800`), invokes `python3 -B skills/telegram-widget/scripts/widget.py check <tmpFile>` (fails on non-zero exit), and writes `lib/widgets/<name>.js`.
  - Update `lib/games/selftest-flip.js` to import `{ HTML } from 'lib/widgets/selftest-flip'`.

- [ ] **Step 4: Build widgets and run test to verify it passes**

Run: `npm run build:widgets && node --test --import ./tests/helpers/loader.mjs tests/widgets.test.mjs`
Expected: PASS (both widgets `<= 3,800` B zlib and `widget.py check` exit 0)

- [ ] **Step 5: Commit**

```bash
git add scripts/build-widgets.mjs widgets-src/ lib/widgets/ lib/games/selftest-flip.js tests/widgets.test.mjs
git commit -m "feat: add widget build/validator pipeline, Home widget, and selftest widget"
```

---

### Task 7: Leaderboards, Home Widget Controller & Admin Tools

**Files:**
- Create: `lib/leaderboard.js`
- Create: `lib/home.js`
- Create: `lib/admin.js`
- Test: `tests/home-admin.test.mjs`

**Interfaces:**
- Consumes: `schema.js`, `lib/config.js`, `lib/wallet.js`, `lib/sanitize.js`, `lib/telegram.js`, `lib/games/registry.js`, `lib/widgets/home`
- Produces:
  - `lib/leaderboard.js`: `touchGroupMember(chatId, tgId, nowSec?) -> Promise<void>`, `getGlobalLeaderboard(callerTgId, limit?) -> Promise<{ entries, callerRank }>`, `getGroupLeaderboard(chatId, callerTgId, limit?) -> Promise<{ entries, callerRank }>`, `formatLeaderboardCard(title, entries, callerRank) -> { title, lines, footer }`
  - `lib/home.js`: `buildHomePayload(tgId, { tab?, msg?, nowMs? }) -> Promise<{ chatDataJson: string, replyMarkup: object, caption: string }>`, `sendHomeWidget(chatId, tgId, opts?) -> Promise<Message>`, `refreshHomeWidget(tgId, opts?) -> Promise<void>`, `handleHomeAction({ chatId, tgId, messageId, action, replyToast, nowMs? }) -> Promise<void>`
  - `lib/admin.js`: `ensureBootstrapAdmins() -> Promise<void>`, `isAdmin(tgId) -> Promise<boolean>`, `handleAdminCommand(message, args, onSelftest) -> Promise<string>`

- [ ] **Step 1: Write the failing test (`tests/home-admin.test.mjs`)**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureUser, applyCreditOp } from 'lib/wallet';
import { touchGroupMember, getGlobalLeaderboard, getGroupLeaderboard } from 'lib/leaderboard';
import { sendHomeWidget, buildHomePayload } from 'lib/home';
import { handleAdminCommand, isAdmin } from 'lib/admin';
import { db } from 'sdk';
import { admins } from 'schema';
import { resetTestEnv, apiCalls, setApiMock } from './helpers/sdk-mock.mjs';

test('global and per-group leaderboards exclude banned users and compute exact caller rank', async () => {
  resetTestEnv();
  await ensureUser({ tgId: 1, firstName: 'A', startedDm: true });
  await ensureUser({ tgId: 2, firstName: 'B', startedDm: true });
  await ensureUser({ tgId: 3, firstName: 'C', startedDm: true });
  await applyCreditOp({ opKey: 'b:2', tgId: 2, delta: 500, kind: 'admin_credit', eligibility: 'promo', refType: 'admin', refId: '1', allowBanned: true });
  await touchGroupMember(-10055, 1, 10);
  await touchGroupMember(-10055, 2, 10);

  const glob = await getGlobalLeaderboard(3, 10);
  assert.equal(glob.entries[0].tgId, 2);
  assert.equal(glob.callerRank, 3);

  const grp = await getGroupLeaderboard(-10055, 1, 10);
  assert.deepEqual(grp.entries.map((e) => e.tgId), [2, 1]);
});

test('sendHomeWidget strips reply_markup from previous widget and fits chat_data <= 1024B', async () => {
  resetTestEnv();
  await ensureUser({ tgId: 20, firstName: 'https://t.me/spam Alex', startedDm: true });
  let msgId = 100;
  setApiMock('sendWidget', async () => ({ message_id: ++msgId }));

  await sendHomeWidget(20, 20);
  await sendHomeWidget(20, 20);
  const stripCall = apiCalls.find((c) => c.method === 'editMessageReplyMarkup' && c.params.message_id === 101);
  assert.ok(stripCall);
  const { chatDataJson } = await buildHomePayload(20, {});
  assert.equal(new TextEncoder().encode(chatDataJson).length <= 1024, true);
  assert.equal(chatDataJson.includes('t.me/spam'), false);
});

test('admin credit/debit/ban/history/remove guards non-admins and last admin', async () => {
  resetTestEnv();
  await ensureUser({ tgId: 50, firstName: 'Admin', startedDm: true });
  await ensureUser({ tgId: 51, firstName: 'Player', startedDm: true });
  await db.insert(admins).values({ tgId: 50, addedBy: 50, createdAt: 1 }).run();
  assert.equal(await isAdmin(50), true);

  const denied = await handleAdminCommand({ chat: { id: 51, type: 'private' }, from: { id: 51 } }, ['history', '51']);
  assert.equal(denied, 'Unauthorized.');

  const cr = await handleAdminCommand({ chat: { id: 50, type: 'private' }, from: { id: 50 } }, ['credit', '51', '250', 'promo', 'fix']);
  assert.equal(cr.includes('1250'), true);

  const remLast = await handleAdminCommand({ chat: { id: 50, type: 'private' }, from: { id: 50 } }, ['remove', '50']);
  assert.equal(/last admin/i.test(remLast), true);

  const ban = await handleAdminCommand({ chat: { id: 50, type: 'private' }, from: { id: 50 } }, ['ban', '51', 'abuse']);
  assert.equal(/banned/i.test(ban), true);
  const glob = await getGlobalLeaderboard(50, 10);
  assert.equal(glob.entries.some((e) => e.tgId === 51), false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --import ./tests/helpers/loader.mjs tests/home-admin.test.mjs`
Expected: FAIL (missing `lib/leaderboard`, `lib/home`, `lib/admin`)

- [ ] **Step 3: Implement `lib/leaderboard.js`, `lib/home.js`, and `lib/admin.js`**

  - `lib/home.js`: calls `prepareComeback` if user is broke & eligible, sanitizes all strings via `sanitizeWidgetText`, enforces `assertWidgetDataSize`, uses only `'primary' | 'success'` button styles, strips old `homeWidgetMsgId` markup on fresh `/start`/`/home`.
  - `lib/admin.js`: runs `ensureBootstrapAdmins()` when `admins` table is empty, blocks non-private chats for all subcommands except `selftest`, enforces `allowBanned: true` on admin credit/debit, runs `reconcileAppliedOps` before displaying `/admin history`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test --import ./tests/helpers/loader.mjs tests/home-admin.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/leaderboard.js lib/home.js lib/admin.js tests/home-admin.test.mjs
git commit -m "feat: add leaderboards, Home widget controller, and audited admin tools"
```

---

### Task 8: Universal Group Lobby, Synced DM Room Engine & Sticker Hook

**Files:**
- Create: `lib/rooms.js`
- Test: `tests/rooms.test.mjs`

**Interfaces:**
- Consumes: `schema.js`, `lib/config.js`, `lib/wallet.js`, `lib/fairness.js`, `lib/sanitize.js`, `lib/telegram.js`, `lib/games/registry.js`, `'sdk'` (`db`, `api`), `'sdk/db'`
- Produces:
  - `lib/rooms.js`:
    - `createSoloRoom({ gameId, tgId, bet, allowHidden?, nowMs? }) -> Promise<{ ok, room?, reason? }>`
    - `createGroupLobby({ gameId, hostTgId, chatId, threadId?, bet, allowHidden?, nowMs? }) -> Promise<{ ok, room?, reason?, needsDmUrl? }>`
    - `joinLobby({ roomId, tgId, nowMs? }) -> Promise<{ ok, room?, reason?, needsDmUrl? }>`
    - `leaveLobby({ roomId, tgId, nowMs? }) -> Promise<{ ok, cancelled?, reason? }>`
    - `cancelExpiredLobby({ roomId, actorTgId, isAdmin?, nowMs? }) -> Promise<{ ok, reason? }>`
    - `startRoom({ roomId, actorTgId, nowMs? }) -> Promise<{ ok, reason? }>`
    - `handleRoomAction({ roomId, tgId, action, nowMs? }) -> Promise<{ ok, finished?, error? }>`
    - `handleRoomTimeout({ roomId, actorTgId, nowMs? }) -> Promise<{ ok, finished?, reason? }>`
    - `verifyRoom(roomId) -> Promise<{ ok, summary?, reason? }>`

- [ ] **Step 1: Write the failing test (`tests/rooms.test.mjs`)**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureUser, getUser } from 'lib/wallet';
import { registerGame, clearRegistryForTest } from 'lib/games/registry';
import { selftestFlipPlugin } from 'lib/games/selftest-flip';
import {
  createSoloRoom, createGroupLobby, joinLobby, leaveLobby, startRoom,
  handleRoomAction, handleRoomTimeout, cancelExpiredLobby, verifyRoom,
} from 'lib/rooms';
import { resetTestEnv, apiCalls, setApiMock } from './helpers/sdk-mock.mjs';

test('group lobby enforces host/joiner hasStartedDm, seat limit, non-host Start, and full 2P DM widget sync (Review Focus #3 & #4)', async () => {
  resetTestEnv();
  clearRegistryForTest();
  registerGame(selftestFlipPlugin);
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 10;
  setApiMock('sendRichMessage', async () => ({ message_id: ++mid }));
  setApiMock('sendWidget', async () => ({ message_id: ++mid }));

  const hostId = 7512345678;
  const p2Id = 7512345679;
  const p3Id = 7512345680;
  const groupId = -1001987654321;

  await ensureUser({ tgId: hostId, firstName: 'Host', startedDm: false });
  const noDmHost = await createGroupLobby({ gameId: '_selftest_flip', hostTgId: hostId, chatId: groupId, bet: 50, allowHidden: true });
  assert.equal(noDmHost.ok, false);
  assert.equal(noDmHost.reason, 'dm_required');
  assert.equal((await getUser(hostId)).balance, 1000); // never debited

  await ensureUser({ tgId: hostId, firstName: 'Host', startedDm: true });
  const created = await createGroupLobby({ gameId: '_selftest_flip', hostTgId: hostId, chatId: groupId, bet: 50, allowHidden: true });
  assert.equal(created.ok, true);
  assert.equal((await getUser(hostId)).balance, 950);

  await ensureUser({ tgId: p2Id, firstName: 'P2', startedDm: false });
  const noDmP2 = await joinLobby({ roomId: created.room.roomId, tgId: p2Id });
  assert.equal(noDmP2.reason, 'dm_required');
  assert.equal((await getUser(p2Id)).balance, 1000);

  await ensureUser({ tgId: p2Id, firstName: 'P2', startedDm: true });
  assert.equal((await joinLobby({ roomId: created.room.roomId, tgId: p2Id })).ok, true);

  // Third player rejected cleanly without losing credits (maxPlayers = 2)
  await ensureUser({ tgId: p3Id, firstName: 'P3', startedDm: true });
  const full = await joinLobby({ roomId: created.room.roomId, tgId: p3Id });
  assert.equal(full.ok, false);
  assert.equal((await getUser(p3Id)).balance, 1000);

  // Non-host cannot start
  const badStart = await startRoom({ roomId: created.room.roomId, actorTgId: p2Id });
  assert.equal(badStart.ok, false);

  assert.equal((await startRoom({ roomId: created.room.roomId, actorTgId: hostId })).ok, true);
  assert.equal(apiCalls.filter((c) => c.method === 'sendWidget').length, 2);

  // Host picks Heads -> settles, reveals seed, pays 100 to winner
  const act = await handleRoomAction({ roomId: created.room.roomId, tgId: hostId, action: 'h' });
  assert.equal(act.ok, true);
  assert.equal(act.finished, true);
  const totalBal = (await getUser(hostId)).balance + (await getUser(p2Id)).balance;
  assert.equal(totalBal, 2000);

  const ver = await verifyRoom(created.room.roomId);
  assert.equal(ver.ok, true);
  assert.equal(ver.summary.includes('Verified'), true);
});

test('stale lobby expiry refunds all seated players; active timeout forfeits inactive turn player', async () => {
  resetTestEnv();
  clearRegistryForTest();
  registerGame(selftestFlipPlugin);
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  setApiMock('sendRichMessage', async () => ({ message_id: 20 }));
  setApiMock('sendWidget', async () => ({ message_id: 21 }));

  await ensureUser({ tgId: 100, firstName: 'H', startedDm: true });
  await ensureUser({ tgId: 101, firstName: 'G', startedDm: true });

  const t0 = 1_700_000_000_000;
  const r1 = await createGroupLobby({ gameId: '_selftest_flip', hostTgId: 100, chatId: -1001, bet: 40, allowHidden: true, nowMs: t0 });
  await joinLobby({ roomId: r1.room.roomId, tgId: 101, nowMs: t0 + 1000 });
  const exp = await cancelExpiredLobby({ roomId: r1.room.roomId, actorTgId: 101, nowMs: t0 + 601_000 });
  assert.equal(exp.ok, true);
  assert.equal((await getUser(100)).balance, 1000);
  assert.equal((await getUser(101)).balance, 1000);

  // Active timeout
  const r2 = await createGroupLobby({ gameId: '_selftest_flip', hostTgId: 100, chatId: -1001, bet: 40, allowHidden: true, nowMs: t0 + 700_000 });
  await joinLobby({ roomId: r2.room.roomId, tgId: 101, nowMs: t0 + 701_000 });
  await startRoom({ roomId: r2.room.roomId, actorTgId: 100, nowMs: t0 + 702_000 });
  const to = await handleRoomTimeout({ roomId: r2.room.roomId, actorTgId: 101, nowMs: t0 + 735_000 });
  assert.equal(to.ok, true);
  assert.equal(to.finished, true);
  assert.equal((await getUser(101)).balance, 1040);
});

test('createSoloRoom, leaveLobby refund/cancel, and sticker requestDice hook work end-to-end', async () => {
  resetTestEnv();
  clearRegistryForTest();
  registerGame(selftestFlipPlugin);
  registerGame({
    id: '_mock_dice', name: 'Mock Dice', emoji: '🎲', kind: 'sticker',
    cashoutEligible: false, hidden: true, minPlayers: 1, maxPlayers: 2,
    minBet: 10, maxBet: 100, turnTimeoutSec: 30, widgetHtml: null,
    createInitialState: () => ({ state: { rolled: false } }),
    getActionButtons: () => [[{ text: 'Roll', action: 'roll', style: 'primary' }]],
    handleAction: ({ state, player, diceValue }) => {
      if (diceValue == null) return { ok: true, state, requestDice: '🎲' };
      return { ok: true, state: { rolled: true, diceValue }, finished: true, payoutPlan: [{ tgId: player.tgId, amount: diceValue >= 4 ? 20 : 0, reason: 'dice' }] };
    },
    handleTimeout: ({ state }) => ({ state, finished: true, payoutPlan: [], note: 'timeout' }),
    formatWidgetData: () => ({}),
    formatGroupSummary: ({ state }) => ({ title: 'Mock Dice', lines: [`v=${state.diceValue || 0}`] }),
  });
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  setApiMock('sendRichMessage', async () => ({ message_id: 30 }));
  setApiMock('sendWidget', async () => ({ message_id: 31 }));
  setApiMock('sendDice', async () => ({ message_id: 32, dice: { emoji: '🎲', value: 6 } }));

  await ensureUser({ tgId: 200, firstName: 'Solo', startedDm: true });
  const solo = await createSoloRoom({ gameId: '_selftest_flip', tgId: 200, bet: 20, allowHidden: true });
  assert.equal(solo.ok, true);
  const soloAct = await handleRoomAction({ roomId: solo.room.roomId, tgId: 200, action: 'h' });
  assert.equal(soloAct.finished, true);

  // Host leaveLobby cancels and refunds
  const grp = await createGroupLobby({ gameId: '_mock_dice', hostTgId: 200, chatId: -1007, bet: 10, allowHidden: true });
  const balBeforeLeave = (await getUser(200)).balance;
  await leaveLobby({ roomId: grp.room.roomId, tgId: 200 });
  assert.equal((await getUser(200)).balance, balBeforeLeave + 10);

  // Sticker game calls api.sendDice and resolves fun_only payout
  const sRoom = await createGroupLobby({ gameId: '_mock_dice', hostTgId: 200, chatId: -1007, bet: 10, allowHidden: true });
  await startRoom({ roomId: sRoom.room.roomId, actorTgId: 200 });
  const sAct = await handleRoomAction({ roomId: sRoom.room.roomId, tgId: 200, action: 'roll' });
  assert.equal(sAct.finished, true);
  assert.equal(apiCalls.filter((c) => c.method === 'sendDice').length, 1);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --import ./tests/helpers/loader.mjs tests/rooms.test.mjs`
Expected: FAIL (missing `lib/rooms`)

- [ ] **Step 3: Implement `lib/rooms.js`**

  Follow Spec §6.7 strictly: post lobby card before charging host, seat-first atomic `playerCount` increment before debiting joiners, enforce max 1 open room per player, throttle group lobby edits to `>= 3,000 ms`, atomic `status = 'active'` and `status = 'settled'` transitions, sticker `requestDice` hook calling `api.sendDice`, and `verifyRoom()` refusing to reveal `serverSeed` before `status === 'settled'`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test --import ./tests/helpers/loader.mjs tests/rooms.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/rooms.js tests/rooms.test.mjs
git commit -m "feat: add universal group lobby, synced DM widget room engine, and sticker hook"
```

---

### Task 9: Transport-Agnostic Action Dispatcher & Serverless Handlers

**Files:**
- Create: `lib/actions.js`
- Create: `handlers/message.js`
- Create: `handlers/callback_query.js`
- Test: `tests/handlers.test.mjs`

**Interfaces:**
- Consumes: `lib/idempotency.js`, `lib/wallet.js`, `lib/home.js`, `lib/leaderboard.js`, `lib/admin.js`, `lib/rooms.js`, `lib/games/registry.js`, `lib/games/selftest-flip.js`, `lib/telegram.js`
- Produces:
  - `lib/actions.js`: `dispatchAction({ chat, from, messageId, data, replyToast }) -> Promise<void>` (usable from both `callback_query` now and `widget_query` later)
  - `handlers/message.js`: `export default async function (message, ctx)`
  - `handlers/callback_query.js`: `export default async function (cq, ctx)`

- [ ] **Step 1: Write the failing test (`tests/handlers.test.mjs`)**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import messageHandler from 'handlers/message';
import callbackHandler from 'handlers/callback_query';
import { db } from 'sdk';
import { admins, users } from 'schema';
import { eq } from 'sdk/db';
import { getUser } from 'lib/wallet';
import { resetTestEnv, apiCalls, setApiMock } from './helpers/sdk-mock.mjs';

test('/start sends Home Widget, /play announces no games yet, and /start j_<room> auto-joins', async () => {
  resetTestEnv();
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 1;
  setApiMock('sendWidget', async () => ({ message_id: ++mid }));
  setApiMock('sendRichMessage', async () => ({ message_id: ++mid }));
  setApiMock('sendMessage', async () => ({ message_id: ++mid }));

  await messageHandler({ chat: { id: 10, type: 'private' }, from: { id: 10, first_name: 'Ana' }, text: '/start' }, { update: { update_id: 1 } });
  assert.equal((await getUser(10)).balance, 1000);
  assert.equal(apiCalls.filter((c) => c.method === 'sendWidget').length, 1);

  await messageHandler({ chat: { id: 10, type: 'private' }, from: { id: 10, first_name: 'Ana' }, text: '/play' }, { update: { update_id: 2 } });
  assert.equal(apiCalls.some((c) => c.method === 'sendMessage' && /no games/i.test(c.params.text)), true);

  // Admin opens selftest group lobby -> second user clicks deep link /start j_<roomId>
  await db.insert(admins).values({ tgId: 10, addedBy: 10, createdAt: 1 }).run();
  await messageHandler({ chat: { id: -10099, type: 'supergroup' }, from: { id: 10, first_name: 'Ana' }, text: '/admin selftest 25' }, { update: { update_id: 3 } });
  const lobbyCall = apiCalls.find((c) => c.method === 'sendRichMessage' || (c.method === 'sendMessage' && c.params.chat_id === -10099));
  const joinBtn = JSON.stringify(lobbyCall.params).match(/start=j_([a-z0-9]+)/i);
  assert.ok(joinBtn);

  await messageHandler({ chat: { id: 20, type: 'private' }, from: { id: 20, first_name: 'Ben' }, text: `/start j_${joinBtn[1]}` }, { update: { update_id: 4 } });
  assert.equal((await getUser(20)).balance, 975);
});

test('banned user and stale callback replay are rejected with zero credit mutation (Review Focus #5)', async () => {
  resetTestEnv();
  setApiMock('sendWidget', async () => ({ message_id: 50 }));
  await messageHandler({ chat: { id: 30, type: 'private' }, from: { id: 30, first_name: 'Bad' }, text: '/start' }, { update: { update_id: 10 } });
  await db.update(users).set({ isBanned: true, banReason: 'test' }).where(eq(users.tgId, 30)).run();

  await callbackHandler({
    id: 'cq1', from: { id: 30, first_name: 'Bad' },
    message: { message_id: 50, chat: { id: 30, type: 'private' } }, data: 'h:daily',
  }, { update: { update_id: 11 } });
  assert.equal((await getUser(30)).balance, 1000);

  await callbackHandler({
    id: 'cq2', from: { id: 30, first_name: 'Bad' },
    message: { message_id: 50, chat: { id: 30, type: 'private' } }, data: 'g:missing1:h',
  }, { update: { update_id: 12 } });
  assert.equal(apiCalls.filter((c) => c.method === 'answerCallbackQuery').length >= 2, true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --import ./tests/helpers/loader.mjs tests/handlers.test.mjs`
Expected: FAIL (missing `handlers/message`, `handlers/callback_query`, `lib/actions`)

- [ ] **Step 3: Implement `lib/actions.js`, `handlers/message.js`, and `handlers/callback_query.js`**

  - Both handlers guard `!payload?.from || payload.from.is_bot`, wrap in `withUpdateClaim`, ensure built-in plugins are registered idempotently (`if (!getGame('_selftest_flip')) registerGame(selftestFlipPlugin)`), record group membership via `touchGroupMember` on group chats, and answer every `callback_query` immediately (`safe(() => api.answerCallbackQuery(...))`).
  - Handle commands with optional `@botUsername` suffix (`/top@nocasino_bot`).

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test --import ./tests/helpers/loader.mjs tests/handlers.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/actions.js handlers/message.js handlers/callback_query.js tests/handlers.test.mjs
git commit -m "feat: add action dispatcher and serverless message/callback_query handlers"
```

---

### Task 10: Unified Verification Script & End-to-End Platform Gate

**Files:**
- Create: `scripts/check-all.mjs`
- Modify: `package.json` (`check` script pointing to `node scripts/check-all.mjs`)
- Test: `tests/e2e-verification.test.mjs`

**Interfaces:**
- Consumes: `scripts/build-widgets.mjs`, `skills/telegram-serverless/scripts/lint-project.mjs`, all `tests/*.test.mjs`
- Produces: `npm run check` single command gating widget build + `widget.py check` + `lint-project.mjs --offline` + full `node --test` suite

- [ ] **Step 1: Write the failing test (`tests/e2e-verification.test.mjs`)**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

test('serverless linter passes with exit 0 and repo has required handoff files', () => {
  assert.equal(existsSync('scripts/check-all.mjs'), true);
  assert.equal(existsSync('.gitignore'), true);
  const out = execFileSync('node', ['skills/telegram-serverless/scripts/lint-project.mjs', '.', '--offline'], {
    encoding: 'utf8',
  });
  assert.equal(/ERROR/i.test(out), false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test --import ./tests/helpers/loader.mjs tests/e2e-verification.test.mjs`
Expected: FAIL (`scripts/check-all.mjs` missing)

- [ ] **Step 3: Implement `scripts/check-all.mjs` and wire `package.json`**

  `scripts/check-all.mjs` runs in sequence with `stdio: 'inherit'` (exiting non-zero on first failure):
  1. `node scripts/build-widgets.mjs`
  2. `node skills/telegram-serverless/scripts/lint-project.mjs . --offline`
  3. `node --test --import ./tests/helpers/loader.mjs tests/*.test.mjs`

- [ ] **Step 4: Run full verification gate**

Run: `npm run check`
Expected: PASS (widgets built & verified `<= 3,800` B zlib, `lint-project.mjs` exits `0` with 0 errors, all unit/integration/e2e tests pass)

- [ ] **Step 5: Commit**

```bash
git add scripts/check-all.mjs package.json tests/e2e-verification.test.mjs
git commit -m "chore: add unified check-all verification gate"
```

---

## First Cloud Deployment Checklist (After All 10 Tasks Pass Locally)

1. Add your Telegram numeric user ID to `BOOTSTRAP_ADMIN_IDS` in `lib/config.js` (public integer ID, not a secret).
2. Run `npx tgcloud login` using the Serverless CLI token from `@BotFather -> <bot> -> Serverless -> CLI Access` (never commit `.tgcloud/`).
3. Run `npx tgcloud migrate --dry-run` and inspect the SQLite migration plan, then `npx tgcloud migrate --safe`.
4. Run `npx tgcloud push` to deploy `schema.js`, `lib/**/*.js`, and `handlers/*.js`.
5. Smoke-test on a dedicated test chat (`npx tgcloud run handlers/message --chat <TEST_CHAT_ID>`), verifying `globalThis.crypto.getRandomValues` works cleanly via `/admin selftest`.
6. Check `npx tgcloud add handlers` to see if `widget_query` is now live on `cloud.telegram.org`; if so, wire a thin `handlers/widget_query.js` forwarding directly to `lib/actions.js` (`dispatchAction`).
