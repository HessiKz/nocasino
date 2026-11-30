# Starter bot: `/start` plus a callback button

A minimal Telegram Serverless project showing the patterns the skill recommends:

- `handlers/message.js`: `/start` sends an inline keyboard, `/lang` and `/help` reply, plain
  text is echoed in private chats only.
- `handlers/callback_query.js`: answers the callback first, stores the chosen language, edits
  the original message.
- `lib/idempotency.js`: claims `update_id`, releases the claim on failure.
- `lib/telegram.js`: tolerates benign Bot API 400s, chunks long text.
- `schema.js`: `users` and `processed_updates` tables.

The files mirror the layout `npm create @tgcloud/bot` produces. The `package.json` and
`.gitignore` are included so the example is a complete project shape; the real scaffold
also writes `AGENTS.md` and `docs/tgcloud-sdk.md`, which you should keep.

## Use it

```bash
npm create @tgcloud/bot my_bot        # scaffold and install the CLI
cd my_bot
# copy schema.js, handlers/, lib/ from this folder over the scaffold's echo handler
npx tgcloud login                     # CLI ACCESS token from @BotFather (typed locally)
node <skill-dir>/scripts/lint-project.mjs .
npx tgcloud push
npx tgcloud migrate                   # creates the two tables (safe changes)
npx tgcloud webhook                   # expect: in sync
```

## Smoke tests with `run`

`run` executes remotely with the real Bot API and the bot's database. Replace
`123456789` with your own Telegram user id so the messages go to you.

```bash
npx tgcloud run handlers/message '{ message_id: 1, date: 1725600000, chat: { id: 123456789, type: "private" }, from: { id: 123456789, is_bot: false, first_name: "Test" }, text: "/start" }' --ctx '{ update: { update_id: 990001 } }'

npx tgcloud run handlers/callback_query '{ id: "1", from: { id: 123456789, is_bot: false, first_name: "Test" }, chat_instance: "1", data: "lang:de", message: { message_id: 10, date: 1725600000, chat: { id: 123456789, type: "private" } } }' --ctx '{ update: { update_id: 990002 } }'
```

The second command edits message 10 in that chat; if it does not exist the 400 is treated
as benign and the run still succeeds. Re-running with the same `update_id` is skipped by
the idempotency claim; use a new id to run again.

This example has been lint-checked and syntax-checked. It has not been deployed to a live
bot by the skill's authors; verify on your own bot before relying on it.
