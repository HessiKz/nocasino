# Deployment, migrations, remote runs, and webhooks

Verified 2026-09-08 against https://core.telegram.org/bots/serverless and the
`@tgcloud/cli` 0.1.2 source. **[Official]** documented, **[Observed]** read from the CLI,
**[Recommended]** this skill's guidance.

## Command map **[Official + Observed]**

| Command | Purpose | Network | Notes |
|---|---|---|---|
| `npx tgcloud init [--no-git]` | Scaffold in the current folder | no (refreshes templates if online) | Never overwrites; refuses to nest |
| `npx tgcloud add handlers/<type>` / `add lib/<name>` | Scaffold a module | best-effort | Validates handler names against the platform; never overwrites |
| `npx tgcloud login` | Save the CLI access token | yes | Interactive only |
| `npx tgcloud status` | Local vs snapshot | offline (+ one best-effort webhook line) | Not proof of auth or deploy |
| `npx tgcloud diff` | Content diff vs snapshot | offline | |
| `npx tgcloud push [files...] [--force]` | Atomic deploy, full manifest | yes | Conflict-checked by revision |
| `npx tgcloud migrate [--dry-run \| --safe \| --yes] [--local]` | Apply schema changes | yes | Interactive by default |
| `npx tgcloud run <module> [json5] [--ctx json5]` | Execute a handler remotely with local sources | yes | Real `api`, real database |
| `npx tgcloud fetch` | Refresh the reference snapshot | yes | Leaves working files alone |
| `npx tgcloud pull` | Snapshot + working files from the cloud | yes | Overwrites local files |
| `npx tgcloud reset` | Discard local changes to match the snapshot | offline | Destructive locally |
| `npx tgcloud webhook` | Show the managed webhook and sync verdict | yes | |
| `npx tgcloud webhook sync [--drop-pending]` | Re-assert the webhook from deployed handlers | yes | `--drop-pending` discards queued updates |
| `npx tgcloud completion <shell>` | Shell completion | no | |

Global options: `--debug` (redacted HTTP traces; the bearer token is masked) and
`--no-pager` **[Observed]**. All commands exit non-zero on failure.

Token resolution order **[Official + Observed]**: `TGCLOUD_TOKEN` env var, then
`.tgcloud/credentials`, else an error pointing at `tgcloud login`. No command other than
`login` ever prompts for a token.

## What `status` and `diff` do and do not prove

- They compare the working directory with `.tgcloud/` snapshot files. If the snapshot is
  missing, `status` warns and asks for `fetch` or `pull` **[Observed]**.
- `Linked to app<id>` means a token string exists locally. It has not been checked.
- Neither command confirms a deployment happened. The proof is `push` exiting zero followed
  by `npx tgcloud webhook` reporting in sync, or a `run` returning the expected result.

## `push` **[Official + Observed]**

- Uploads every changed module in one atomic batch and sends the full manifest, so the cloud
  mirrors the local folder exactly, including deletions.
- Each deploy bumps a monotonically increasing revision. `push` sends the last-known
  revision; a mismatch is rejected with three options: `fetch`, `pull`, or `push --force`.
- First push with no snapshot: if the bot already has modules in the cloud, `push` refuses
  unless `--force`, to avoid silently overwriting a project started in @BotFather or on
  another machine **[Observed]**. Run `fetch` and review instead.
- In an interactive terminal, `push` asks for confirmation when it is about to delete cloud
  modules. In a non-TTY shell (CI, some agent environments) it proceeds **without** that
  prompt **[Observed]**. Check `status` for a `Deleted locally` section before pushing from
  such a shell.
- `push` reports pending database changes but applies none.
- `push --force` skips the concurrency check and overwrites whatever is in the cloud. Use it
  only when the user has explicitly decided to discard the cloud revision.

## `migrate` **[Official + Observed]**

Change classes:

| Class | Meaning | Behaviour |
|---|---|---|
| safe | Additive: new table, column, index | Applied together after one confirmation |
| warning | Potentially destructive or slow: drops, index on a large table | One at a time, each confirmed separately |
| manual | Cannot be automated, for example a type change | Shown with a suggested action; you run it with `db.run` |
| undocumented | Exists in the database but not in the schema | Shown for awareness, never applied |

Flags:

- `--dry-run`: show everything, apply nothing. Use in pull-request checks and before any
  deploy you have not reviewed.
- `--safe`: apply safe changes only; warnings and manual are left for a human.
- `--yes`: apply safe **and** warning changes without prompting. This is the destructive
  option; never use it as a default or in CI without an explicit decision.
- `--local`: diff against the local `schema.js` instead of the deployed one. Useful before
  `push` to preview what the schema change will mean. The server does not store the local
  schema; you still `push` afterwards.
- `--yes` and `--safe` are mutually exclusive; `--dry-run` cannot combine with either.
- Without a TTY and without one of these flags, `migrate` exits with
  `non-interactive session — specify --safe, --yes, or --dry-run` **[Observed]**.

Behaviour to remember:

- Deleting a declaration from `schema.js` drops nothing. Mark it
  `.deprecated('reason')`, push, then confirm the warning-class drop in `migrate`, then
  remove the declaration.
- `migrate` without `--local` diffs the **deployed** schema against the database. If the
  local `schema.js` differs from the deployed one, the CLI prints a warning; push first or
  use `--local`.
- Exit code is non-zero when the server rejected an attempted change **[Observed]**.

## `run` **[Official + Observed]**

```bash
npx tgcloud run handlers/message '{ message_id: 1, date: 1725600000, chat: { id: 123456789, type: "private" }, from: { id: 123456789, is_bot: false, first_name: "Test" }, text: "/start" }' --ctx '{ update: { update_id: 990001 } }'
```

- Only modules under `handlers/` are runnable. Arguments are JSON5 (unquoted keys allowed).
- The CLI sends the **entire local module space**; the server resolves imports against it
  and ignores the deployed state. Syntax errors are reported server-side as
  `Module error: ... [module:line:col]`.
- Execution is remote, with the real `api` and the bot's database. There is no documented
  sandbox database. `api.sendMessage` inside a `run` sends a real message. Use a test chat
  id (typically the developer's own user id) and non-destructive payloads.
- Output: console lines with `[file:line]`, the return value, and elapsed time. A thrown
  handler makes the command exit non-zero.
- Without `--ctx`, `ctx.update` is absent; write handlers that tolerate
  `ctx?.update?.update_id` being undefined.

## Webhooks **[Official + Observed]**

- The platform sets the bot's webhook to itself and derives `allowed_updates` from the
  deployed handler set. "In sync" means both match.
- Adding or removing a handler and pushing normally refreshes the webhook. If
  `npx tgcloud webhook` shows `OUT OF SYNC`, run `npx tgcloud webhook sync`.
- `webhook` shows `url`, `allowed updates`, `pending updates`, and the last error. These are
  the only delivery-health signals available; check them after every deploy.
- `webhook sync --drop-pending` discards updates queued at Telegram. Offer it only when the
  user wants to abandon a backlog (for example after a broken deploy flooded errors), never
  as a routine step.
- Because the platform owns the webhook, the user's own backend cannot also receive updates
  for the same bot. Calling `setWebhook` elsewhere with the raw bot token breaks delivery
  until `webhook sync`.

## Recommended release sequence **[Recommended]**

```bash
node <skill-dir>/scripts/lint-project.mjs .   # no credentials
npx tgcloud status                            # review local changes and deletions
npx tgcloud migrate --local --dry-run         # preview schema impact of local schema.js
npx tgcloud run handlers/message '<payload>' --ctx '{ update: { update_id: 1 } }'
npx tgcloud push
npx tgcloud migrate --safe                    # or interactive `migrate` for warnings
npx tgcloud webhook                           # expect: in sync, no last error
```

Then verify the requested behaviour in a real chat, or with `run` using a realistic payload.

## Environments and CI **[Recommended, on Official behaviour]**

- One project maps to one bot. Use separate bots for staging and production, each with its
  own CLI access token, and select with `TGCLOUD_TOKEN`.
- CI uses `TGCLOUD_TOKEN` from the secret store. `login` is never run in CI.
- Pull requests: `npx tgcloud migrate --dry-run` (or `--local --dry-run`) to surface schema
  changes without applying them.
- Main branch: `push`, then `migrate --safe`, then `webhook`, then a `run` smoke test whose
  payload matches a command the handlers actually implement.
- Never `push --force` or `migrate --yes` in CI.
- A worked workflow is in [../assets/examples/ci/deploy.example.yml](../assets/examples/ci/deploy.example.yml).
