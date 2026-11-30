# Troubleshooting

Messages quoted below come from `@tgcloud/cli` 0.1.2 source or from
https://core.telegram.org/bots/serverless, checked 2026-09-08. Fixes marked **[Recommended]**
are this skill's guidance.

## Authentication and linking

| Symptom | Cause | Fix |
|---|---|---|
| `No CLI access token found for this project. Run "tgcloud login" to link a bot, or set TGCLOUD_TOKEN (for CI).` | Not linked | Show the CLI ACCESS block; user runs `npx tgcloud login` in their terminal. |
| `"tgcloud login" requires an interactive terminal.` | Agent shell has no TTY | Ask the user to run `npx tgcloud login` locally. Do not pipe tokens. |
| `Token format looks wrong. Expected "app<id>:<secret>".` | Bot API token or a partial paste | The Serverless CLI access token is a different token: @BotFather → bot → Serverless → CLI Access → Access token. |
| `Saved token for app<id> rejected: ...` / `Token invalid or expired.` | Rotated or revoked token | The CLI deletes the stale file; run `npx tgcloud login` again. |
| Description mentions the cloud not being enabled for this bot | Serverless is off in @BotFather | Enable Serverless for that bot, then obtain a token. |
| `TGCLOUD_TOKEN is set and takes priority` on `login` | Env var overrides the file | Unset it or accept that commands use the env token. |
| `status` says `Linked to app<id>` but `push` fails with auth error | A token string exists but is invalid | `status` is offline; re-link with `login`. |

## Project and module errors

| Symptom | Cause | Fix |
|---|---|---|
| Import "won't compile" / `Module error: ... [module:line:col]` mentioning a relative path | `./schema`, `../lib/x`, or a `.js` extension | Use bare names: `'schema'`, `'lib/x'`. |
| Handler never runs; `webhook` shows the type missing from `allowed updates` | Handler file empty, misnamed, or webhook out of sync | File must be non-empty with `export default`; name must be in the allowed list; run `npx tgcloud webhook sync`. |
| `"<name>" is not a valid handlers/ module name. Allowed: ...` | Not an accepted update type | Use one from the list; `stopped_message_generation` was not accepted on 2026-09-08. |
| `handlers/ is flat — use a single name, not a nested path.` | Nested handler path | Move shared code to `lib/`. |
| Warning about a stray `.js` at the project root | A module outside `schema.js`, `lib/`, `handlers/` | Move it into `lib/` or delete it; it is not deployed. |
| `<path> is not runnable. Only modules in handlers/ can be run.` | `run` aimed at `lib/` | Call the handler that imports it, or add a temporary test handler and remove it before pushing. |
| Schema fails to deploy mentioning references or foreign keys | `.references()` / `foreignKey()` | Remove them; use plain columns and enforce integrity in code. |
| Query returns a builder object instead of rows | Missing `await` | Await every `db` call. |
| Raw `db.all` returns 0/1, JSON strings, numbers for dates | Raw queries are unconverted | Use the table-bound builder, or convert manually. |
| Duplicate column names collapse in `db.all` joins | Rows keyed by column name | Use `db.values` or aliases in the projection. |
| `TypeError: body used already` | `fetch` body read twice | Read once; branch on `res.ok` first, then read. |
| `Buffer is not defined` or similar | Node globals absent | Use `Uint8Array`, `TextEncoder`, `TextDecoder`. |

## Deploy and migrate

| Symptom | Cause | Fix |
|---|---|---|
| Revision conflict on `push` (cloud moved ahead) | Someone else deployed or the bot was edited in @BotFather | `npx tgcloud fetch`, review `diff`, merge, push again. `push --force` only if the user explicitly decides to discard the cloud revision. |
| First `push` refuses because the bot already has modules | No local snapshot yet and the cloud is not empty | `npx tgcloud fetch` (or `pull` into an empty folder) and review before pushing. |
| `push` deleted modules without asking | Non-TTY shell skips the deletion confirmation | Check `status` for `Deleted locally` before pushing from CI or an agent shell. |
| `non-interactive session — specify --safe, --yes, or --dry-run.` | `migrate` without a TTY | Use `--dry-run` to review, `--safe` to apply additive changes. Leave warnings for a human. |
| `--yes and --safe are mutually exclusive.` / `--dry-run cannot be combined with --yes/--safe` | Conflicting flags | Pick one mode. |
| Deleted a table or column but nothing dropped | Deleting a declaration never drops | Mark `.deprecated('reason')`, push, confirm the warning in `migrate`, then remove. |
| `migrate` warns the local schema differs from the deployed one | Diff is computed against the deployed `schema.js` | `push` first, or use `--local` to preview. |
| Migration exits non-zero | The server rejected an attempted change | Read the printed reason; manual-class changes need `db.run` by hand. |

## Runtime and Bot API

| Symptom | Cause | Fix |
|---|---|---|
| 400 `message is not modified` | Editing with identical content | Treat as benign; skip. |
| 400 `query is too old` on `answerCallbackQuery` | Answered late | Answer first thing in the handler; ignore the error. |
| 403 when sending | User blocked the bot or bot removed from chat | Record `blocked_at`; stop sending to that chat. |
| 429 with `parameters.retry_after` | Flood control | Reduce calls per chat; do not spin-wait inside the handler. |
| Messages truncated or rejected for length | Over 4096 characters | Chunk text. |
| Draft preview vanished or never persisted | `sendMessageDraft` is ephemeral | Always finish with `sendMessage`. |
| `sendMessageDraft` fails in a group | Private chats only | Use `sendMessage` or periodic `editMessageText`. |
| Stop button pressed, nothing happens | `stopped_message_generation` not deliverable on the platform (2026-09-08) | Omit `can_stop`; bound generation instead. |
| Callback button shows a spinner for a long time | `answerCallbackQuery` not called | Call it first. |
| Handler seems to run twice | At-least-once delivery | Dedupe on `update_id`; make side effects tolerant. |
| `pending updates` climbing in `npx tgcloud webhook`, `last error` set | Handler throwing or platform issue | Fix the handler, push, re-check. Offer `webhook sync --drop-pending` only if the user wants to discard the backlog. |
| `run` payload crashes on `message.from.id` | Minimal payload without `from` | Use a realistic payload or guard optional fields. |

## Windows and shells

| Symptom | Cause | Fix |
|---|---|---|
| JSON5 argument mangled in PowerShell | Quoting | Wrap the whole payload in single quotes; use double quotes inside. |
| `npm create @tgcloud/bot my_bot --no-git` still initialises git | npm swallows flags before `--` | `npm create @tgcloud/bot my_bot -- --no-git`. |
| Pager hides output in scripts | Default pager | Add `--no-pager`. |
| Need to see HTTP traffic | Debugging | `npx tgcloud --debug <command>`; the bearer token is masked in traces. |
