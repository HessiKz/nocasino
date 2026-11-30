# Runtime reference

Verified 2026-09-08 against https://core.telegram.org/bots/serverless, the
`docs/tgcloud-sdk.md` template served by https://cloud.telegram.org/capabilities (which
`tgcloud init` prefers over the copy bundled in `@tgcloud/cli` 0.1.2), and that CLI's
source. The generated `docs/tgcloud-sdk.md` inside a project is the fuller API reference
for that project; read it for query-builder and file-upload detail.

Labels: **[Official]** Telegram documentation, **[Observed]** shipped CLI or the public
capabilities endpoint, **[Undocumented]** not stated anywhere official, **[Recommended]**
this skill's guidance.

## Project layout **[Official]**

```text
my_bot/
├─ handlers/            # one file per update type, flat, deployed
│  ├─ message.js
│  └─ callback_query.js
├─ lib/                 # shared modules, nesting allowed, deployed
├─ schema.js            # database schema, single file at root, deployed
├─ docs/tgcloud-sdk.md  # generated reference, not deployed
├─ AGENTS.md            # generated orientation, not deployed
├─ package.json         # devDependency @tgcloud/cli, not deployed
└─ .tgcloud/            # CLI state, git-ignored, never deployed
```

Only `schema.js` and `.js` files under `lib/` and `handlers/` are deployed. The capabilities
descriptor marks `handlers` as flat and runnable and `lib` as nestable and not runnable
**[Observed]**.

## Module system **[Official]**

Modules are addressed by name (path from the project root without `.js`):

```js
import { users } from 'schema';
import { addItem } from 'lib/cart';
import { format } from 'lib/internal/fmt';
import { db, api, fetch, InputFile, FormData, BotApiError } from 'sdk';
import { table, integer, text, eq, sql } from 'sdk/db';
```

These do not compile: `'./schema'`, `'../schema'`, `'lib/cart.js'`. Nothing else resolves:
no npm packages, no filesystem, no Node built-ins. Node globals such as `Buffer` and
`process.env` are not documented; use `Uint8Array`, `TextEncoder`, and `TextDecoder`.
Timers (`setTimeout`) are **[Undocumented]**; verify with `tgcloud run` before relying on them.

## Handler contract **[Official]**

```js
// handlers/message.js
import { api } from 'sdk';

export default async function (message, ctx) {
  // message: the unwrapped Message; ctx.update: the raw Update (update_id, ...)
  await api.sendMessage({ chat_id: message.chat.id, text: 'hi' });
}
```

- File name = Bot API update type. The default export is invoked with the unwrapped payload
  and a context whose `ctx.update` is the raw `Update`.
- An update type is handled only if its file exists and is non-empty. Missing or empty means
  the platform runs nothing for that type and the webhook does not subscribe to it.
- Each handler you add is another update type the bot wakes up for. Keep only what you use.

### Allowed handler names **[Observed 2026-09-08]**

```text
message, edited_message, channel_post, edited_channel_post,
inline_query, chosen_inline_result, callback_query, guest_message,
business_connection, business_message, edited_business_message, deleted_business_messages,
shipping_query, pre_checkout_query, purchased_paid_media, subscription,
message_reaction, message_reaction_count, poll, poll_answer,
my_chat_member, chat_member, chat_join_request, chat_boost, removed_chat_boost,
managed_bot
```

26 names. Bot API 10.3 also defines `stopped_message_generation`, which was **not** in the
list on that date. The CLI refreshes this list from the platform on every online command and
caches it in `.tgcloud/capabilities.json`. Run `npx tgcloud add handlers` (no name) to see
the accepted names that the project does not have yet; do not hard-code the list.

## SDK

### `db` **[Official]**

SQLite per bot, persisted between invocations, Drizzle-style surface.

- Schema in `schema.js` as named exports: `table(name, columns, extras?)`. Column factories
  `text() integer() real() numeric() blob() boolean() json()`; modes `boolean json timestamp
  timestamp_ms bytes`; modifiers `.primaryKey({ autoIncrement }) .notNull() .unique()
  .default() .generatedAlwaysAs() .constraint() .deprecated('reason')` (terminal).
- Extras callback: `primaryKey({ columns }) unique().on() check() index().on()
  uniqueIndex().on()`, expression and partial indexes.
- Queries: `db.select(proj?).from(t).where().orderBy().limit().offset().groupBy().having()`
  with `.all()`, `.get()` (first row or null), `.values()`; builders are awaitable without
  a terminal. `db.$count(t, where?)`. `insert().values().onConflictDoUpdate()/
  onConflictDoNothing().returning().run()`, `update().set().where().run()`,
  `delete().where().run()`. A plain write resolves to a run result
  `{ rowsAffected, lastInsertRowid, rows: [] }` per the SDK doc served by the platform on
  2026-09-08; the copy bundled inside CLI 0.1.2 still said `[]`. With `.returning()` the
  result is the converted row array in both versions, so prefer `.returning()` when you
  need the outcome and check the project's own `docs/tgcloud-sdk.md` for its version.
- Raw: `db.run / db.all / db.get / db.values` with `` sql`...` `` or
  `(string, { ':name': value })`. Raw rows are not type-converted (booleans 0/1, JSON
  strings, unix seconds). `db.all` keys rows by column name, so joins with duplicate names
  need `db.values`.
- Operators from `sdk/db`: `eq ne gt gte lt lte like notLike isNull isNotNull and or not
  between notBetween inArray notInArray count sum avg min max asc desc`.
- **No foreign keys.** `PRAGMA foreign_keys` is off; `.references()` and `foreignKey()` throw
  at declaration. Model relations with plain columns and enforce integrity in code.
- Batch inserts are a single statement bound by SQLite's variable limit; chunk large batches.
- Migrations are separate from deploys. See [deployment.md](deployment.md).

### `api` **[Official]**

- `api.<method>(params)` for every current and future Bot API method (a Proxy).
- Parameters are one object with snake_case names. Result envelope is unwrapped.
- Failures throw `BotApiError` with `.code`, `.description`, `.method`, `.parameters`
  (`retry_after`, `migrate_to_chat_id`).
- Files: `new InputFile(bytes, 'name.ext', { type })` anywhere a file is expected;
  `api.getFileContent(file_id)` returns `Uint8Array`; `api.getFileStream(file_id)` returns
  `{ file, body }`.
- `setWebhook`, `deleteWebhook`, `getWebhookInfo` are restricted; the platform owns the
  webhook **[Observed]**.

### `fetch` **[Official]**

- Web-like: `status statusText ok url headers json() text()`; stream with
  `for await (const chunk of res.body)`; body readable once (`res.bodyUsed`).
- Helpers: `fetch.body.json()`, `.form()`, `.text()`; request bodies may be `Uint8Array`,
  `InputFile`, or `FormData`.
- Non-2xx resolves with `ok: false`; only network errors reject.
- Total response capped at 30 MB; streaming does not raise it.
- Outbound timeout, concurrency, and allow-lists are **[Undocumented]**.

### `console` **[Official]**

Output appears in `npx tgcloud run` and in @BotFather's in-chat runner, tagged
`[file:line]`; `console.error` and `console.trace` include stacks. Production log retention,
search, and alerting are **[Undocumented]**. Never log tokens, headers, or response bodies.

## Limits

| Limit | Value | Label |
|---|---|---|
| Upload per file | 50 MB (10 MB for photos) | Official |
| Download via `getFile` | 20 MB | Official |
| `fetch` response | 30 MB total | Official |
| `sendMessage` text | 1–4096 characters after entity parsing | Official (Bot API) |
| `sendChatAction` | status shown for 5 s or less | Official (Bot API) |
| `sendMessageDraft` | private chats only; ephemeral 30-second preview; must be followed by `sendMessage` | Official (Bot API) |
| Bot API rate limits | roughly 1 msg/s per chat, 20 msg/min per group, about 30 msg/s bulk | Official (Bot FAQ) |
| Update retention at Telegram | 24 hours | Official (Bot API) |

**[Undocumented]**, so assume they are tight and never state numbers: execution time per
invocation, memory, CPU, concurrency per bot, isolate reuse, DB size quota, SQLite busy
behaviour, outbound `fetch` timeout, pricing or quotas, retry behaviour when a handler throws.

## Not available on the platform

- Inbound HTTP endpoints (for Mini Apps or third-party webhooks).
- Scheduled or cron triggers, delayed jobs, queues, background workers.
- A secrets manager or runtime environment variables.
- npm packages, filesystem access, binary response body readers beyond streaming chunks.
- External access to the SQLite database.
- Shared databases across bots.
- Receiving `stopped_message_generation` (as of 2026-09-08).

When a request needs one of these, say so and use the hybrid shape in
[patterns.md](patterns.md).

## Delivery semantics **[Official, Bot API]**

- Webhook delivery is at-least-once: non-2xx responses are retried, updates are kept for up
  to 24 hours, and `update_id` is sequential but parallel deliveries may arrive out of order.
- Whether an exception thrown by a handler produces a retry on this platform is
  **[Undocumented]**. Make state-changing handlers idempotent on `ctx.update.update_id`.
