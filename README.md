# nocasino

A Telegram social-casino superapp hosted on **Telegram Serverless** (`cloud.telegram.org`) using **Bot API 10.4+ interactive HTML Widgets** (`sendWidget`, `editMessageWidgetData`, `widget_query`) with provably fair SHA-256 commit-reveal games, multiplayer group lobbies, and an append-only double-entry SQLite ledger.

## Live Games (12 Visible + 1 Hidden Self-Test)

| Game | ID | Kind | Players | Gameplay Highlights |
|---|---|---|---|---|
| **Classic European Roulette** | `roulette` | `widget` (verifiable) | 1–6 | 37-pocket numbered SVG European wheel + clickable green felt table (`0`, `1–36`, dozens, outside bets), chip rack (`5/10/25/50`), `+25/+50` chip buy-ins, in-UI `Clear` & `SPIN`. |
| **Texas Hold'em Poker** | `poker` | `widget` (verifiable) | 1–6 | Full 4-street Hold'em (`Pre-Flop → Flop → Turn → River → Showdown`), `D`/`SB`/`BB` positions, in-UI `Fold`/`Check`/`Call`/`Bet`/`Raise`/`2×`/`All-In`, solo Heads-Up vs AI & 2–6P Group tables. |
| **Plinko** | `plinko` | `widget` (verifiable) | 1 | Animated pegboard drop with in-UI Low / Med / High risk lanes (`5.5×` / `12×` / `29×`). |
| **Crash** | `crash` | `widget` (verifiable) | 1–6 | All 3 modes: Auto-Cashout Target (1–6P), Push-Your-Luck Rungs, and Live-Clock Cashout (`100×` cap). |
| **Mines** | `mines` | `widget` (verifiable) | 1 | 5×5 clickable grid inside the widget (`1`/`3`/`5`/`10` mines setup), in-UI Cash Out. |
| **Chicken Road** | `chicken` | `widget` (verifiable) | 1 | 8-lane animated highway (`Easy`/`Medium`/`Hard`/`Daredevil`), in-UI Hop & Cash Out. |
| **Treasure Hunt** | `treasure` | `widget` (verifiable) | 1 | 5-chamber sunken temple (`Scout`/`Explorer`/`Pirate King`), clickable chests & in-UI Take Loot. |
| **Crack the Safe** | `safe` | `widget` (verifiable) | 1 | 4-ring animated bank vault (`Bronze`/`Steel`/`Titanium`), clickable dial pins & in-UI Grab Loot. |
| **Higher or Lower** | `hilo` | `widget` (verifiable) | 1 | Dynamic-odds card streak (`HI`/`LO`/`SAME`/`Skip`/`Cash Out` inside the widget). |
| **Blackjack** | `blackjack` | `widget` (verifiable) | 1 | Classic 21 (`Hit`/`Stand`/`Double`), dealer hits soft 17, 3:2 natural blackjack. |
| **Dice Roll** | `dice` | `sticker` (fun-only) | 1–6 | Native Telegram `🎲` animated dice sticker duel / solo roll (`fun_only` ledger isolation). |
| **Slots** | `slots` | `sticker` (fun-only) | 1 | Native Telegram `🎰` animated slot sticker (`fun_only` ledger isolation). |
| **Self-Test Flip** | `_selftest_flip` | `widget` (hidden) | 1–2 | Admin-only (`/admin selftest`) platform end-to-end verification game. |

## Quick Commands

```bash
# Full verification gate (compile & validate all 14 widgets -> serverless lint -> all tests)
npm run check

# Build specific widgets fast during iteration
node scripts/build-widgets.mjs roulette poker home

# Build a self-contained standalone HTML simulator (all 14 compiled widgets + real plugins)
npm run simulator:html -- /tmp/nocasino_widget_simulator.html

# Start local interactive simulator HTTP server
npm run simulator

# Deploy to Telegram Serverless
npm run deploy
```

## Documentation Index

- **[`AGENTS.md`](AGENTS.md)** — Mandatory platform rules, strict in-UI gameplay conventions, and verification gate for coding agents.
- **[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)** — Complete architecture map: deployable files, update handlers, action prefixes (`h:`, `p:`, `r:`, `g:`), SQLite schema, room/ledger engine, fairness, widget pipeline, and testing harness.
- **[`docs/ADDING_GAMES.md`](docs/ADDING_GAMES.md)** — Step-by-step `GamePlugin` & HTML widget authoring guide, QuickJS/CSS sandbox bans, and starter templates.
- **[`skills/README.md`](skills/README.md)** — Vendored Telegram Serverless, Telegram Widget (`widget.py`), Bot UI, and Superpowers skills.
- **[`docs/superpowers/`](docs/superpowers/)** — Original v1 design specification and TDD implementation plans.
