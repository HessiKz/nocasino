# Sources and verification log

This skill was distilled from an internal engineering study of Telegram Serverless dated
2026-09-06 and re-verified against the sources below on 2026-09-08. Treat every claim as
dated. Before relying on a changing detail (handler list, CLI flags, limits), re-check the
primary source; the CLI itself refreshes the platform descriptor on every online command.

## Primary sources

| Source | URL | What was verified | Date checked | Version |
|---|---|---|---|---|
| Telegram Serverless page | https://core.telegram.org/bots/serverless | Setup flow, BotFather path, handler contract, import rules, SDK surface, limits (50/10/20/30 MB), migrate classes and flags, push and revision behaviour, webhook sync, `run` semantics, Node 18+, AGENTS.md and docs scaffold | 2026-09-08 | live page |
| Public capabilities descriptor | https://cloud.telegram.org/capabilities | 26 allowed handler names, `lib` nested/not runnable, `handlers` flat/runnable, scaffold list, templates | 2026-09-08 | `project_schema_version` 1 |
| `@tgcloud/cli` on npm | https://www.npmjs.com/package/@tgcloud/cli | Version, `engines.node >= 18`, commands and flags (from source), token resolution, TTY behaviour of `login`, `push`, `migrate`, non-TTY deletion behaviour, masking of tokens in output | 2026-09-08 | 0.1.2 (published 2026-07-13) |
| `@tgcloud/create-bot` on npm | https://www.npmjs.com/package/@tgcloud/create-bot | `npm create @tgcloud/bot <dir>` semantics: directory argument, `--` for flags, delegation to `tgcloud init`, optional `login` prompt, never overwrites | 2026-09-08 | 0.1.1 (published 2026-07-12) |
| Scaffolded `docs/tgcloud-sdk.md` and `AGENTS.md` | served by `/capabilities` (preferred by `tgcloud init`) and bundled inside `@tgcloud/cli` 0.1.2 | Query builder, schema DSL, `BotApiError` fields, `fetch` behaviour, console tagging, `InputFile` and file download. The served SDK doc is newer than the bundled one: plain writes return `{ rowsAffected, lastInsertRowid, rows }`, `db.values` exists, `db.raw.*` is gone. A fresh `npm create @tgcloud/bot` run on 2026-09-08 produced the served versions. | 2026-09-08 | served template vs CLI 0.1.2 |
| Bot API reference | https://core.telegram.org/bots/api | `sendMessageDraft` wording (private chat, ephemeral 30-second preview, non-zero `draft_id`, empty text placeholder, `sendMessage` required), `MessageGenerationStopped`, `stopped_message_generation`, `sendChatAction` 5 seconds, `sendMessage` 4096 characters | 2026-09-08 | Bot API 10.3 |
| Bot API changelog | https://core.telegram.org/bots/api-changelog | `sendMessageDraft` added in 9.3 (2025-12-31), opened to all bots in 9.5 (2026-03-01), `can_stop`/`keep_on_stop` and `stopped_message_generation` in 10.3 (2026-08-24) | 2026-09-08 | 10.3 |
| Mini Apps reference | https://core.telegram.org/bots/webapps | `initData` HMAC-SHA-256 validation (key `WebAppData`), Ed25519 third-party validation and public keys, `sendData` 4096 bytes and keyboard-button launch, which launches carry user data | 2026-09-08 | live page |
| Bot FAQ | https://core.telegram.org/bots/faq | Rate-limit guidance (about 1 msg/s per chat, 20/min per group, about 30/s bulk) | from the study, 2026-09-06 | live page |
| Webhook guide | https://core.telegram.org/bots/webhooks | Retry on non-2xx, 24-hour retention | from the study, 2026-09-06 | live page |
| Agent Skills specification | https://agentskills.io/specification | Frontmatter fields and constraints, directory conventions, progressive disclosure | 2026-09-08 | live page |
| Claude Code skills docs | https://code.claude.com/docs/en/skills | Install paths (`~/.claude/skills`, `.claude/skills`), invocation `/skill-name`, Agent Skills compatibility, portable frontmatter fields | 2026-09-08 | live page |
| Codex skills docs | https://learn.chatgpt.com/docs/build-skills | Install paths (`$HOME/.agents/skills`, `<repo>/.agents/skills`), `agents/openai.yaml` fields, invocation `$skill-name` and `/skills`, `$skill-installer` | 2026-09-08 | live page |
| openai/skills skill-installer | https://github.com/openai/skills | `$skill-installer install <github-url>` and its default target `$CODEX_HOME/skills` (`~/.codex/skills`); repository marked deprecated in favour of plugins | 2026-09-08 | main |

## Claim status

Documented behaviour (**Official**): everything in the Serverless page and Bot API columns
above.

Observed behaviour (**Observed**, true for the versions listed, not a contract): the
handler name list, the `lib`/`handlers` directory flags, `TGCLOUD_TOKEN` priority, TTY
checks, non-TTY `push` proceeding without the deletion prompt, first-push refusal when the
cloud already has modules, `--debug` masking, `setWebhook` restriction inside `api`.

Recommendations (**Recommended**): idempotency claim with release on failure, `safe()`
wrapper, chunking, hybrid architecture for cron/queues/secrets, test chat id for `run`,
never `--force`/`--yes`/`--drop-pending` by default.

Unknown (**Undocumented**): execution time, memory, concurrency, timer availability,
isolate reuse, DB quotas, `fetch` timeouts, log retention, retry behaviour when a handler
throws, pricing.

## Corrections made to the study during the audit

- The study's idempotency helper recorded `update_id` before processing and never removed
  it, so a handler that failed after the claim would swallow every redelivery. The pattern
  now releases the claim on failure.
- The study titled the helper "exactly-once side effects". Delivery is at-least-once and
  the claim cannot make external calls exactly-once; the wording now says so.
- The study's 429 handling used `setTimeout` inside the isolate. Timer availability is
  undocumented, so the starter example does not busy-wait and the streaming idle guard is
  flagged for verification with `tgcloud run`.
- The study's streaming loop checked its wall-clock budget only when a chunk arrived; a
  silent upstream would never trigger it. The pattern now races each chunk read against an
  idle timeout.
- The study's CI smoke test sent `/ping`, a command its example handlers did not implement.
  The example workflow sends `/start`, which the starter bot handles.
- The study's message handler dereferenced `message.from.id` unguarded, which crashes on
  channel posts and on the official minimal `run` payload. The starter guards it.
- The study's LLM helper logged the caught error, which can include a response body; the
  guidance now logs status codes only.
- The study's `and(cond, threadId ? cond : undefined)` relied on undefined being ignored,
  which the shipped SDK documentation does not promise. The pattern builds the condition
  list explicitly.
- Mini App `initData` validation (HMAC) and third-party validation (Ed25519) were confirmed
  against the Mini Apps reference; the skill states explicitly that neither can run on the
  platform.
- The study reported the platform's handler list as 26 names without
  `stopped_message_generation`; re-verified unchanged on 2026-09-08.
- The study stated that a plain insert/update/delete resolves to `[]`, quoting the SDK doc
  bundled in CLI 0.1.2. The doc served by the platform on 2026-09-08 (and written by a fresh
  scaffold) says it resolves to `{ rowsAffected, lastInsertRowid, rows }`. The skill now
  states both, recommends `.returning()` when the outcome matters, and points agents to the
  project's own `docs/tgcloud-sdk.md`.

## Checks executed while building this skill (2026-09-08, Windows 11, Node 24.18)

- `npm create @tgcloud/bot scaffold-test -- --no-git` in a scratch directory with stdin
  closed: installed `@tgcloud/cli` 0.1.2, scaffolded the listed files, skipped the login
  prompt, printed the next steps. No token was involved.
- On that scaffold: `tgcloud status` printed `Not linked to a bot yet.`; `tgcloud login`
  with no TTY exited 1 with the interactive-terminal error; `tgcloud push` without a token
  exited 1 with the `No CLI access token found` error; `tgcloud migrate` without a TTY
  exited 1 asking for `--safe`, `--yes`, or `--dry-run`; `tgcloud add handlers` listed the
  25 accepted names not yet present.
- Not executed: `login` with a real token, `push`, `migrate` against a database, `run`,
  `webhook`, or any message to a real chat.
