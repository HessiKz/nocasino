# Patterns

Verified 2026-09-08 against the Serverless page, the shipped `docs/tgcloud-sdk.md`, and
Bot API 10.3. **[Official]** documented, **[Observed]** from the CLI or capabilities
descriptor, **[Recommended]** this skill's guidance, **[Undocumented]** not stated
officially. Full runnable versions of the core patterns live in
[../assets/examples/starter-bot/](../assets/examples/starter-bot/).

## Handler shape **[Recommended]**

- Keep handlers thin; put logic in `lib/`.
- Guard optional fields. `message.from` is absent for channel posts and for minimal `run`
  payloads; `message.text` is absent for media.
- Filter early by `message.chat.type` (`private`, `group`, `supergroup`, `channel`).
- Strip the `@botname` suffix from commands in groups: `cmd.replace(/@\w+$/, '')`.

## Commands and keyboards **[Official, Bot API]**

- Commands are `/` plus up to 32 characters of `[a-z0-9_]`; `/start`, `/help`, `/settings`
  are the conventional globals. Register with `api.setMyCommands`.
- Deep links: `https://t.me/<bot>?start=<param>` (`[A-Za-z0-9_-]`, up to 64 chars). The
  parameter arrives as `message.text === '/start <param>'`.
- Inline keyboard buttons carry `callback_data` (1–64 bytes). Encode small tokens such as
  `lang:de`, never whole payloads; store state in the database keyed by user or message.

## Callback queries: answer first **[Recommended]**

```js
// handlers/callback_query.js
import { api } from 'sdk';
import { safe } from 'lib/telegram';

export default async function (cq, ctx) {
  await safe(() => api.answerCallbackQuery({ callback_query_id: cq.id }));
  const [action, value] = (cq.data ?? '').split(':');
  const chatId = cq.message?.chat?.id;
  const messageId = cq.message?.message_id;
  if (!chatId || !messageId) return;
  // ... do the work, then edit the original message
}
```

Answering promptly clears the client's loading state. Answering an old query returns a 400
`query is too old`; treat it as benign.

## Idempotency on `update_id` **[Recommended]**

Delivery is at-least-once **[Official]**. Deduplicate state-changing handlers on
`ctx.update.update_id`, but do not let a failed attempt block a retry:

```js
// lib/idempotency.js (see the starter example for the full file)
export async function withUpdateClaim(ctx, work) {
  const updateId = ctx?.update?.update_id;
  if (!(await claimUpdate(updateId))) return;      // duplicate delivery: skip
  try {
    return await work();
  } catch (e) {
    await releaseUpdate(updateId);                   // let a redelivery retry
    throw e;
  }
}
```

What this gives you: a second delivery of an update that already completed is a no-op.
What it does not give you: exactly-once external side effects. If the handler crashes after
`api.sendMessage` but before returning, a redelivery sends again. Keep side effects late in
the handler and make them tolerant (edit instead of send where possible). Concurrent
duplicate deliveries inside the processing window are also not excluded by this pattern.

Prune the table occasionally from an admin command; there is no cron.

## Bot API error handling **[Recommended]**

| Error | Detect | Response |
|---|---|---|
| 400 `message is not modified`, `message to delete not found`, `message to edit not found`, `query is too old` | `e.code === 400` and description match | Ignore |
| 403 (bot blocked, kicked) | `e.code === 403` | Record `blocked_at`, stop messaging that chat |
| 429 | `e.code === 429`, `e.parameters.retry_after` | Do not busy-retry inside the handler; timers are undocumented. Log and return, or persist a pending send for an admin or backend to drain. |
| Chat migrated | `e.parameters.migrate_to_chat_id` | Update the stored chat id, retry once |
| `fetch` non-2xx | `res.ok === false` | Handle explicitly; it does not throw |

Wrap calls in a helper like `safe()` in the starter example so benign 400s do not abort a
handler halfway.

## Long text **[Official limit, Recommended pattern]**

`sendMessage` text is 1–4096 characters after entity parsing. Split at paragraph boundaries
and send sequentially; see `chunkText` in the starter example.

## Persistence **[Official API, Recommended modelling]**

- Key users by Telegram user id in an `integer()` column (SQLite INTEGER is 64-bit; ids
  exceed 32 bits). Never coerce ids through 32-bit integer conversions.
- Prefer single-statement upserts (`onConflictDoUpdate`) to read-modify-write.
- Store Telegram `file_id` values, not bytes. `file_unique_id` deduplicates.
- Model conversation state as a `state` column plus a `json()` payload column.
- No foreign keys: insert parents first, delete children first, and provide an admin
  command that sweeps orphans with `LEFT JOIN ... WHERE parent.id IS NULL`.
- Index the columns used in `WHERE` and `ORDER BY` in the table's extras callback.

## Groups versus private chats **[Official]**

- Privacy mode (default on) limits what a bot sees in groups to commands addressed to it,
  replies to it, and service messages.
- Rate limits differ: about 20 messages per minute per group.
- `sendMessageDraft` is private-chat only. In groups use one final message or occasional
  `editMessageText`; each edit is a rate-limited call.
- Use `message.from.id` for identity in groups; `chat.id` identifies the group.

## AI streaming replies (optional branch) **[Official + Recommended]**

Bot API facts: `sendMessageDraft` streams a partial message in a **private chat**; the draft
is ephemeral, "a temporary 30-second preview"; `draft_id` must be non-zero, same id animates,
different id replaces; empty `text` shows a "Thinking…" placeholder; after generation you
**must** `sendMessage` the final text. Bot API 10.3 added `can_stop` and `keep_on_stop` and
the `stopped_message_generation` update, but the platform's handler list did not include
that update on 2026-09-08 **[Observed]**, so a stop button's press cannot be received here.
Do not set `can_stop` until `npx tgcloud add handlers` lists `stopped_message_generation`.

Constraints to design around:

- Execution time is **[Undocumented]**: bound generation with `max_tokens` and a wall-clock
  budget measured from the handler start.
- A stalled upstream that sends no chunks would never hit a budget check placed inside the
  chunk loop. Guard the wait for each chunk as well as the total time.
- Draft frames are Bot API calls; throttle to a few per second and back off on 429.
- Timers are **[Undocumented]**. The idle-guard below uses `setTimeout`; confirm it works
  with `npx tgcloud run` on the real platform before depending on it. If timers are
  unavailable, rely on `max_tokens` and the provider's own timeout.

```js
// lib/stream.js
import { fetch } from 'sdk';

// Race each chunk against an idle timeout so a silent upstream cannot hang the handler.
async function* withIdleTimeout(iterable, idleMs) {
  const it = iterable[Symbol.asyncIterator]();
  for (;;) {
    let timer;
    const idle = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('upstream idle timeout')), idleMs);
    });
    try {
      const next = await Promise.race([it.next(), idle]);
      if (next.done) return;
      yield next.value;
    } finally {
      clearTimeout(timer);
    }
  }
}

// Yields text deltas from an OpenAI-compatible SSE stream. Never logs the body or headers.
export async function* streamCompletion({ baseUrl, apiKey, model, messages, maxTokens = 600, idleMs = 8000 }) {
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: fetch.body.json({ model, messages, max_tokens: maxTokens, stream: true }),
  });
  if (!res.ok) throw new Error(`LLM request failed with status ${res.status}`);

  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of withIdleTimeout(res.body, idleMs)) {
    buffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      try {
        const delta = JSON.parse(data).choices?.[0]?.delta?.content;
        if (delta) yield delta;
      } catch {
        // partial line or keep-alive
      }
    }
  }
}
```

Handler sketch for a private chat:

```js
const draftId = (ctx?.update?.update_id ?? Date.now()) % 2_000_000_000 || 1; // per-update, non-zero
await safe(() => api.sendMessageDraft({ chat_id, draft_id: draftId, text: '' }));
let full = '';
let lastFrame = 0;
const started = Date.now();
for await (const delta of streamCompletion({ /* ... */ })) {
  full += delta;
  if (Date.now() - started > WALL_BUDGET_MS) { truncated = true; break; }
  if (Date.now() - lastFrame >= 600) {
    lastFrame = Date.now();
    await safe(() => api.sendMessageDraft({ chat_id, draft_id: draftId, text: full.slice(-4096) }));
  }
}
await reply(chat_id, full || '(empty response)');   // persists; the draft disappears
```

Isolation: key conversation history by `chat.id` and, when topics are used, by
`message_thread_id`; derive `draft_id` from the update so two concurrent generations in one
chat do not overwrite each other's draft. Store the user turn before generating and the
assistant turn after `sendMessage` succeeds.

## External services and secrets **[Recommended]**

There is no documented secrets store or runtime environment. Options, best first:

1. A backend you host holds provider keys; the bot calls it over `fetch` with a per-bot
   bearer token, and the backend authorises by that token.
2. A `settings` table populated through an admin-only command (`message.from.id` in an
   allow-list). Keys live in the database, not in source.
3. A `lib/secrets.js` that is git-ignored and deployed only from a trusted machine. Any
   `push` uploads it to the platform; never commit it and never print it in `run` output.

Never log request headers, provider response bodies, or the values you fetched.

## Mini Apps (optional branch) **[Official]**

- The platform exposes no inbound HTTP. A Mini App reaches the bot only through Telegram:
  `Telegram.WebApp.sendData(data)` (up to 4096 bytes, keyboard-button launches only) arrives
  as `message.web_app_data.data`; treat it as untrusted input and validate size and shape.
  `message.from` is authenticated by Telegram and is the trustworthy principal.
- Inline-button and menu-button launches include `query_id`; answering it requires
  `answerWebAppQuery` from a server that received the `query_id` over HTTP, which means a
  backend the user hosts.
- Validating `initData` on that backend: HMAC-SHA-256 where the secret key is
  `HMAC_SHA256(key = "WebAppData", message = bot_token)`, the data-check-string is all
  received fields except `hash` (and `signature`), sorted, joined with `\n`; compare in
  constant time and reject stale `auth_date`. Third-party validation uses Ed25519 over
  `"<bot_id>:WebAppData\n" + sorted fields (excluding hash and signature)` with Telegram's
  published public keys (test `40055058a4ee38156a06562e52eece92a771bcd8346a8c4615cb7376eddf72ec`,
  production `e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d`).
  Neither can run on the platform: HMAC needs the bot token, which the platform never
  exposes, and there is no HTTP endpoint to receive `initData`.

## Scheduled and heavy work (optional branch) **[Recommended]**

No cron, queues, or workers exist on the platform. Two workable shapes:

- Piggyback maintenance (pruning, orphan sweeps) on admin commands or low-traffic handlers.
- Hybrid: the handler records the request and calls a backend the user hosts
  (`fetch` with a bearer token and an idempotency key such as `update_id`); the backend's
  workers do the long job and reply through the Bot API with the bot token. This is also
  where broadcasts and fan-out belong, because rate limits are per bot.
