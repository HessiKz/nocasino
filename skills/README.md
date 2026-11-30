# Vendored Skills

This directory contains MIT-licensed reference skill suites vendored into `nocasino` for agent workflows, Telegram serverless bot architecture, Telegram HTML widgets, Telegram Bot API messaging/ops patterns, and software engineering process skills.

## Skill Suites

| Directory | Upstream Repository | License | Copyright |
| :--- | :--- | :--- | :--- |
| `skills/telegram-serverless/` | https://github.com/yousifraad01/Telegram-Serverless-Skill | MIT ([`LICENSE`](telegram-serverless/LICENSE)) | Copyright (c) 2026 yousifraad01 |
| `skills/telegram-widget/` | https://github.com/HappySean2845/telegram-widget-skill | MIT ([`LICENSE`](telegram-widget/LICENSE)) | Copyright (c) 2026 HappySean2845 |
| `skills/telegram-skills/` | https://github.com/serejaris/telegram-skills | MIT ([`LICENSE`](telegram-skills/LICENSE)) | Copyright (c) 2026 serejaris |
| `skills/telegram-bot-ui/` | https://github.com/hlibsuslov/telegram-bot-ui | MIT ([`LICENSE`](telegram-bot-ui/LICENSE)) | Copyright (c) 2026 telegram-bot-ui contributors |
| `skills/superpowers/` | https://github.com/obra/superpowers | MIT ([`LICENSE`](superpowers/LICENSE)) | Copyright (c) 2025 Jesse Vincent |

---

## 1. `skills/telegram-serverless/`

Serverless Telegram bot development skill (Telegram Cloud / `tgcloud` patterns, schema, handlers, deployment, and project linting).

- **Entry skill**: [`SKILL.md`](telegram-serverless/SKILL.md)
- **Script to run**:
  - `node skills/telegram-serverless/scripts/lint-project.mjs [project-dir]` — Lints a `tgcloud` project (`schema.js`, `handlers/`, `lib/`, `.tgcloud/`) and validates handler names against the live capabilities descriptor.
- **References**:
  - [`references/setup.md`](telegram-serverless/references/setup.md)
  - [`references/runtime.md`](telegram-serverless/references/runtime.md)
  - [`references/patterns.md`](telegram-serverless/references/patterns.md)
  - [`references/deployment.md`](telegram-serverless/references/deployment.md)
  - [`references/troubleshooting.md`](telegram-serverless/references/troubleshooting.md)
  - [`references/sources.md`](telegram-serverless/references/sources.md)
- **Assets / Examples**: [`assets/examples/starter-bot/`](telegram-serverless/assets/examples/starter-bot/) and [`assets/examples/ci/deploy.example.yml`](telegram-serverless/assets/examples/ci/deploy.example.yml)

---

## 2. `skills/telegram-widget/`

Telegram HTML widget validation, headless rendering, sending, and state editing (`tgwidget` CLI).

- **Entry skill**: [`SKILL.md`](telegram-widget/SKILL.md)
- **Script to run**:
  - `python3 skills/telegram-widget/scripts/widget.py {check,render,send,edit}` — Checks HTML/CSS/JS constraints before sending, renders in headless Chromium for screenshot verification, sends via `sendWidget`, or updates an existing widget's state/caption. Run with `--help` for subcommand flags.
- **References**:
  - [`references/widget-rules.md`](telegram-widget/references/widget-rules.md) — Rules and constraints enforced for Telegram HTML widgets.
- **Examples**: [`examples/`](telegram-widget/examples/) (`bar-chart.html`, `checklist.html`, `countdown.json`, `poll-results.html`, etc.)

---

## 3. `skills/telegram-skills/`

Selected Telegram Bot API skills from `serejaris/telegram-skills`:

- [`tg-widgets/`](telegram-skills/tg-widgets/SKILL.md) — Measuring and sending single-POST Telegram widgets.
  - **Script to run**: `python3 skills/telegram-skills/tg-widgets/scripts/widget_tool.py {check,send}` — Measures a widget like the Telegram server does (`check`, offline) and sends once without blind retries (`send`).
  - **Examples**: [`tg-widgets/examples/`](telegram-skills/tg-widgets/examples/)
- [`tg-rich-messages/`](telegram-skills/tg-rich-messages/SKILL.md) — Rich Telegram message formatting, helper library, and consumer integration.
  - **Script / Library**: `skills/telegram-skills/tg-rich-messages/scripts/rich_ui.py` (importable helper module; see [`tg-rich-messages/consumer-integration.md`](telegram-skills/tg-rich-messages/consumer-integration.md) and [`tg-rich-messages/examples.md`](telegram-skills/tg-rich-messages/examples.md)).
- [`tg-classic-messages/`](telegram-skills/tg-classic-messages/SKILL.md) — Classic HTML/MarkdownV2 Telegram messaging patterns and [`examples/same-post.md`](telegram-skills/tg-classic-messages/examples/same-post.md).
- [`tg-operator-cards/`](telegram-skills/tg-operator-cards/SKILL.md) — Structured operator alert/status card formatting for Telegram chats.
- [`tg-bot-ops/`](telegram-skills/tg-bot-ops/SKILL.md) — Operational reliability and Bot API retry/idempotency policies.
  - **Script / Library**: `skills/telegram-skills/tg-bot-ops/scripts/retry_policy.py` (retry policy helpers with unit tests in [`tg-bot-ops/tests/test_retry_policy.py`](telegram-skills/tg-bot-ops/tests/test_retry_policy.py)).
- [`tg-polls/`](telegram-skills/tg-polls/SKILL.md) — Telegram native polls and quiz workflows.

---

## 4. `skills/telegram-bot-ui/`

Comprehensive Telegram Bot UI design, auditing, and Bot API 10.5 lookup skill (`v3.3.0`, vendored from `hlibsuslov/telegram-bot-ui` at commit `b27db2868b01998b65b117cbbe43cbe27ded4fc4`). Teaches Telegram message/screen design, inline & reply keyboards, button styles, microcopy, navigation flows, ephemeral/personal group replies, Rich Messages, HTML widget design systems & state patterns, Mini App guidelines, and offline Bot API / WebApp catalog lookups.

- **Entry skill**: [`SKILL.md`](telegram-bot-ui/SKILL.md)
- **Script to run**:
  - `python3 -B skills/telegram-bot-ui/scripts/tgui.py <group> ...` — Offline stdlib CLI (`lookup`, `check`, `widget`, `examples`, `patterns`, `profile`, `map`, `doctor`, etc.).
- **Command Playbooks & Core References**:
  - [`commands/`](telegram-bot-ui/commands/) — Playbooks for `start`, `audit`, `improve`, `fix`, `build`, `post`, `widget`, `mini-app`, `emoji`, `agent-bot`, `map`, `lookup`.
  - [`references/INDEX.md`](telegram-bot-ui/references/INDEX.md) — Index of all UI design references.
  - [`references/floor.md`](telegram-bot-ui/references/floor.md) — Mandatory per-surface UI invariants and definition of done.
  - [`references/widget-design-system.md`](telegram-bot-ui/references/widget-design-system.md), [`references/widget-patterns.md`](telegram-bot-ui/references/widget-patterns.md), [`references/widgets.md`](telegram-bot-ui/references/widgets.md) — HTML widget tokens, typography, state revisions, and patterns.
  - [`references/buttons-and-styles.md`](telegram-bot-ui/references/buttons-and-styles.md), [`references/inline-keyboards.md`](telegram-bot-ui/references/inline-keyboards.md), [`references/navigation-and-flows.md`](telegram-bot-ui/references/navigation-and-flows.md), [`references/message-patterns.md`](telegram-bot-ui/references/message-patterns.md) — Screen anatomy, button coloring, flows, and copy patterns.
- **Recipes / Examples / Offline Data**: [`recipes/`](telegram-bot-ui/recipes/), [`examples/`](telegram-bot-ui/examples/), and [`data/`](telegram-bot-ui/data/) (Bot API 10.5 & `Telegram.WebApp` catalogs).

---

## 5. `skills/superpowers/`

Engineering workflow and discipline skills from `obra/superpowers` (`README.md` and `skills/`).

- **Overview**: [`superpowers/README.md`](superpowers/README.md)
- **Included skills** (under [`superpowers/skills/`](superpowers/skills/)):
  - `brainstorming`
  - `diagnosing-superpowers`
  - `dispatching-parallel-agents`
  - `executing-plans`
  - `finishing-a-development-branch`
  - `receiving-code-review`
  - `requesting-code-review`
  - `subagent-driven-development`
  - `systematic-debugging`
  - `test-driven-development`
  - `using-git-worktrees`
  - `using-superpowers`
  - `verification-before-completion`
  - `writing-plans`
  - `writing-skills`
