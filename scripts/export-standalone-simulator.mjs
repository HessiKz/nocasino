import fs from 'node:fs';
import path from 'node:path';
import { HTML as HOME_HTML } from 'lib/widgets/home';
import { HTML as ROULETTE_HTML } from 'lib/widgets/roulette';
import { HTML as PLINKO_HTML } from 'lib/widgets/plinko';
import { HTML as CRASH_HTML } from 'lib/widgets/crash';
import { HTML as MINES_HTML } from 'lib/widgets/mines';
import { HTML as CHICKEN_HTML } from 'lib/widgets/chicken';
import { HTML as TREASURE_HTML } from 'lib/widgets/treasure';
import { HTML as SAFE_HTML } from 'lib/widgets/safe';
import { HTML as HILO_HTML } from 'lib/widgets/hilo';
import { HTML as BLACKJACK_HTML } from 'lib/widgets/blackjack';
import { HTML as POKER_HTML } from 'lib/widgets/poker';
import { HTML as DICE_HTML } from 'lib/widgets/dice';
import { HTML as SLOTS_HTML } from 'lib/widgets/slots';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

const WIDGET_MAP = {
  home: HOME_HTML,
  roulette: ROULETTE_HTML,
  plinko: PLINKO_HTML,
  crash: CRASH_HTML,
  mines: MINES_HTML,
  chicken: CHICKEN_HTML,
  treasure: TREASURE_HTML,
  safe: SAFE_HTML,
  hilo: HILO_HTML,
  blackjack: BLACKJACK_HTML,
  poker: POKER_HTML,
  dice: DICE_HTML,
  slots: SLOTS_HTML,
};

const GAME_ORDER = [
  'roulette',
  'plinko',
  'crash',
  'mines',
  'chicken',
  'treasure',
  'safe',
  'hilo',
  'blackjack',
  'poker',
  'dice',
  'slots',
];

function escapeScriptClose(str) {
  return String(str).replace(/<\/script/gi, '<\\/script');
}

function compileModuleToIIFE(relPath, header = '') {
  const absPath = path.join(ROOT, relPath);
  const raw = fs.readFileSync(absPath, 'utf8');
  const lines = raw.split(/\r?\n/);
  const exportsList = [];
  const bodyLines = [];

  for (const line of lines) {
    if (/^\s*import\s+/.test(line)) {
      continue;
    }
    let m;
    if ((m = line.match(/^export\s+const\s+([A-Za-z_$][\w$]*)\s*=/))) {
      exportsList.push(m[1]);
      bodyLines.push(line.replace(/^export\s+/, ''));
    } else if ((m = line.match(/^export\s+let\s+([A-Za-z_$][\w$]*)\s*=/))) {
      exportsList.push(m[1]);
      bodyLines.push(line.replace(/^export\s+/, ''));
    } else if ((m = line.match(/^export\s+function\s+([A-Za-z_$][\w$]*)\s*\(/))) {
      exportsList.push(m[1]);
      bodyLines.push(line.replace(/^export\s+/, ''));
    } else {
      bodyLines.push(line);
    }
  }

  return escapeScriptClose(
    `(function () {\n${header}${bodyLines.join('\n')}\nreturn { ${exportsList.join(', ')} };\n})()`,
  );
}

function buildBundledModulesScript() {
  const configIIFE = compileModuleToIIFE('lib/config.js');
  const sanitizeIIFE = compileModuleToIIFE(
    'lib/sanitize.js',
    'const WIDGET_DATA_MAX_BYTES = _cfg.WIDGET_DATA_MAX_BYTES;\n',
  );
  const fairnessIIFE = compileModuleToIIFE('lib/fairness.js');

  const pluginBlocks = GAME_ORDER.map((id) => {
    const htmlConst = `${id.toUpperCase()}_HTML`;
    const pluginVar = `${id}Plugin`;
    const iife = compileModuleToIIFE(
      `lib/games/${id}.js`,
      `const { sanitizeWidgetText, assertWidgetDataSize, escapeHtml } = _san;\nconst ${htmlConst} = _widgets[${JSON.stringify(id)}];\n`,
    );
    return `  _plugins.push((${iife}).${pluginVar});`;
  }).join('\n');

  return `
const _widgets = JSON.parse(document.getElementById('nc-widgets').textContent);
const _cfg = ${configIIFE};
const _san = ${sanitizeIIFE};
const _fair = ${fairnessIIFE};
const _plugins = [];
${pluginBlocks}
`;
}

function buildStandaloneHtml() {
  const widgetsJson = escapeScriptClose(JSON.stringify(WIDGET_MAP));
  const bundledModules = buildBundledModulesScript();

  return `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>nocasino · Standalone Telegram Widget Simulator</title>
<style>
  :root {
    --bg: #0b141e;
    --panel: #121c27;
    --panel-2: #17212b;
    --border: rgba(255,255,255,0.08);
    --text: #eef3f8;
    --muted: #7f91a4;
    --accent: #3390ec;
    --accent-soft: rgba(51,144,236,0.16);
    --green: #34c759;
    --red: #ff595a;
    --chat-bg: #0e1621;
    --chat-pattern: radial-gradient(circle at 20% 20%, rgba(51,144,236,0.06), transparent 45%),
                    radial-gradient(circle at 80% 75%, rgba(52,199,89,0.05), transparent 45%);
    --bubble-bot: #182533;
    --bubble-user: #2b5278;
    --kbd-bg: rgba(255,255,255,0.09);
    --kbd-hover: rgba(255,255,255,0.15);
    --kbd-primary: rgba(51,144,236,0.28);
    --kbd-primary-text: #85c4ff;
    --kbd-success: rgba(52,199,89,0.24);
    --kbd-success-text: #72e690;
    --kbd-danger: rgba(255,89,90,0.24);
    --kbd-danger-text: #ff9494;
    --shadow: 0 18px 48px rgba(0,0,0,0.45);
  }
  html[data-theme="light"] {
    --bg: #edf1f5;
    --panel: #ffffff;
    --panel-2: #f6f8fa;
    --border: rgba(15,23,42,0.10);
    --text: #111827;
    --muted: #64748b;
    --accent: #2481cc;
    --accent-soft: rgba(36,129,204,0.12);
    --green: #16a34a;
    --red: #dc2626;
    --chat-bg: #dce8f2;
    --chat-pattern: radial-gradient(circle at 20% 20%, rgba(36,129,204,0.10), transparent 45%),
                    radial-gradient(circle at 80% 75%, rgba(22,163,74,0.08), transparent 45%);
    --bubble-bot: #ffffff;
    --bubble-user: #effdde;
    --kbd-bg: rgba(15,23,42,0.08);
    --kbd-hover: rgba(15,23,42,0.14);
    --kbd-primary: rgba(36,129,204,0.18);
    --kbd-primary-text: #0f5da3;
    --kbd-success: rgba(22,163,74,0.16);
    --kbd-success-text: #15803d;
    --kbd-danger: rgba(220,38,38,0.16);
    --kbd-danger-text: #b91c1c;
    --shadow: 0 18px 48px rgba(15,23,42,0.14);
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, system-ui, sans-serif;
    font-size: 13px;
  }
  .app {
    display: grid;
    grid-template-columns: 268px minmax(360px, 410px) minmax(260px, 1fr);
    gap: 12px;
    height: 760px;
    padding: 10px;
    max-width: 1460px;
    margin: 0 auto;
  }
  @media (max-width: 1079px) {
    .app {
      grid-template-columns: 236px minmax(340px, 1fr);
      grid-template-rows: 740px auto;
      height: auto;
    }
    .sidebar, .phone-stage { height: 740px; }
    .inspector { grid-column: 1 / -1; height: 320px; }
  }
  @media (max-width: 639px) {
    .app {
      grid-template-columns: 1fr;
      grid-template-rows: 430px auto auto;
      height: auto;
      padding: 6px;
      gap: 8px;
    }
    .phone-stage { order: -1; height: 430px; }
    .sidebar { height: auto; max-height: 360px; }
    .inspector { grid-column: auto; height: 280px; }
  }
  .panel {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 14px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    min-height: 0;
  }
  .sidebar, .inspector { padding: 12px; gap: 12px; overflow-y: auto; }
  .brand-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-bottom: 10px;
    border-bottom: 1px solid var(--border);
  }
  .brand-title { font-size: 15px; font-weight: 800; letter-spacing: -0.2px; }
  .brand-sub { font-size: 11px; color: var(--muted); }
  .theme-btn {
    border: 1px solid var(--border);
    background: var(--panel-2);
    color: var(--text);
    border-radius: 999px;
    padding: 5px 10px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .theme-btn:hover { border-color: var(--accent); }
  .sec-label {
    font-size: 10.5px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    color: var(--muted);
    margin-bottom: 6px;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .pills-col { display: flex; flex-direction: column; gap: 6px; }
  .pill-btn {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid var(--border);
    background: var(--panel-2);
    color: var(--text);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
    text-align: left;
  }
  .pill-btn:hover { border-color: var(--accent); }
  .pill-btn.active {
    background: var(--accent-soft);
    border-color: var(--accent);
  }
  .pill-meta { font-size: 11px; color: var(--muted); font-weight: 500; }
  .pill-bal { font-variant-numeric: tabular-nums; font-weight: 700; color: var(--green); }
  .seg-row { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
  .bet-row { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
  .chip-btn {
    border: 1px solid var(--border);
    background: var(--panel-2);
    color: var(--text);
    border-radius: 9px;
    padding: 7px 6px;
    font: inherit;
    font-weight: 700;
    cursor: pointer;
    text-align: center;
  }
  .chip-btn:hover { border-color: var(--accent); }
  .chip-btn.active {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }
  .games-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 6px;
  }
  .game-btn {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 7px 8px;
    border-radius: 9px;
    border: 1px solid var(--border);
    background: var(--panel-2);
    color: var(--text);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    min-width: 0;
  }
  .game-btn:hover { border-color: var(--accent); transform: translateY(-1px); }
  .game-btn span:last-child { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .util-row { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
  .util-btn {
    border: 1px solid var(--border);
    background: var(--panel-2);
    color: var(--text);
    border-radius: 9px;
    padding: 7px 6px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .util-btn:hover { border-color: var(--accent); }
  .util-btn.danger:hover { border-color: var(--red); color: var(--red); }

  /* Phone Chat Stage */
  .phone-stage {
    background: var(--chat-bg);
    background-image: var(--chat-pattern);
    border: 1px solid var(--border);
    border-radius: 18px;
    box-shadow: var(--shadow);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    position: relative;
    min-height: 0;
  }
  .tg-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 14px;
    background: var(--panel-2);
    border-bottom: 1px solid var(--border);
    flex: 0 0 auto;
  }
  .tg-peer { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .tg-avatar {
    width: 34px;
    height: 34px;
    border-radius: 50%;
    background: linear-gradient(135deg, #3390ec, #6366f1);
    color: #fff;
    font-weight: 800;
    display: flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 auto;
    font-size: 14px;
  }
  .tg-title { font-weight: 700; font-size: 13.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .tg-sub { font-size: 11px; color: var(--muted); }
  .toast-banner {
    position: absolute;
    top: 62px;
    left: 50%;
    transform: translateX(-50%) translateY(-8px);
    background: rgba(15, 23, 42, 0.92);
    color: #fff;
    padding: 7px 14px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 600;
    z-index: 30;
    pointer-events: none;
    opacity: 0;
    transition: opacity 0.18s ease, transform 0.18s ease;
    max-width: 90%;
    text-align: center;
    border: 1px solid rgba(255,255,255,0.14);
    box-shadow: 0 8px 24px rgba(0,0,0,0.35);
  }
  .toast-banner.show { opacity: 1; transform: translateX(-50%) translateY(0); }
  .toast-banner.alert { background: rgba(185, 28, 28, 0.95); }

  .chat-scroll {
    flex: 1 1 auto;
    overflow-y: auto;
    padding: 12px 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    scroll-behavior: smooth;
  }
  .msg-wrap {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    max-width: 100%;
  }
  .msg-wrap.user { align-items: flex-end; }
  .bubble {
    border-radius: 14px;
    background: var(--bubble-bot);
    border: 1px solid var(--border);
    overflow: hidden;
    max-width: 100%;
    box-shadow: 0 2px 8px rgba(0,0,0,0.12);
  }
  .msg-wrap.user .bubble {
    background: var(--bubble-user);
    border-bottom-right-radius: 4px;
    padding: 8px 12px;
    max-width: 82%;
  }
  .msg-wrap.bot .bubble { border-bottom-left-radius: 4px; }
  .bubble.widget-bubble { width: 322px; }
  .bubble.widget-bubble.selected { outline: 2px solid var(--accent); outline-offset: 1px; }
  .widget-frame {
    display: block;
    width: 320px;
    height: 160px;
    border: 0;
    background: transparent;
  }
  .widget-caption {
    padding: 6px 10px 7px;
    font-size: 11.5px;
    color: var(--muted);
    border-top: 1px solid var(--border);
    display: flex;
    justify-content: space-between;
    gap: 8px;
    cursor: pointer;
  }
  .text-body {
    padding: 9px 12px;
    font-size: 13px;
    line-height: 1.42;
    white-space: pre-wrap;
    word-break: break-word;
    max-width: 328px;
  }
  .rich-card { padding: 10px 12px; max-width: 328px; }
  .rich-h { font-size: 14px; font-weight: 800; margin-bottom: 5px; }
  .rich-p { font-size: 12.5px; line-height: 1.4; margin: 3px 0; }
  .rich-f { font-size: 11px; color: var(--muted); margin-top: 6px; padding-top: 5px; border-top: 1px solid var(--border); }
  .dice-bubble {
    padding: 10px 14px;
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .dice-glyph { font-size: 30px; line-height: 1; }
  .dice-val { font-weight: 800; font-size: 14px; }
  .dice-sub { font-size: 11px; color: var(--muted); }
  .user-sender { font-size: 10.5px; font-weight: 700; color: var(--accent); margin-bottom: 2px; }

  .ik-box {
    margin-top: 4px;
    width: 322px;
    max-width: 100%;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .ik-row { display: flex; gap: 4px; }
  .ik-btn {
    flex: 1 1 0;
    min-width: 0;
    border: 0;
    border-radius: 9px;
    padding: 8px 6px;
    font: inherit;
    font-size: 12px;
    font-weight: 600;
    color: var(--text);
    background: var(--kbd-bg);
    cursor: pointer;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    transition: background 0.12s ease, transform 0.08s ease;
  }
  .ik-btn:hover { background: var(--kbd-hover); }
  .ik-btn:active { transform: scale(0.98); }
  .ik-btn.primary { background: var(--kbd-primary); color: var(--kbd-primary-text); }
  .ik-btn.success { background: var(--kbd-success); color: var(--kbd-success-text); }
  .ik-btn.danger { background: var(--kbd-danger); color: var(--kbd-danger-text); }

  .composer {
    display: flex;
    gap: 8px;
    padding: 9px 10px;
    background: var(--panel-2);
    border-top: 1px solid var(--border);
    flex: 0 0 auto;
  }
  .cmd-input {
    flex: 1;
    min-width: 0;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
    border-radius: 999px;
    padding: 8px 13px;
    font: inherit;
    outline: none;
  }
  .cmd-input:focus { border-color: var(--accent); }
  .send-btn {
    border: 0;
    background: var(--accent);
    color: #fff;
    border-radius: 999px;
    padding: 0 15px;
    font: inherit;
    font-weight: 700;
    cursor: pointer;
  }
  .send-btn:hover { filter: brightness(1.08); }

  /* Right Inspector */
  .ins-card {
    background: var(--panel-2);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 10px;
  }
  .byte-pill {
    font-family: ui-monospace, monospace;
    font-size: 11px;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent);
    font-weight: 700;
  }
  .byte-pill.warn { background: var(--kbd-danger); color: var(--kbd-danger-text); }
  pre.json-view {
    margin: 6px 0 0;
    padding: 8px;
    border-radius: 8px;
    background: var(--bg);
    border: 1px solid var(--border);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    line-height: 1.4;
    overflow: auto;
    max-height: 220px;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .haptic-feed {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    min-height: 26px;
  }
  .haptic-pill {
    font-family: ui-monospace, monospace;
    font-size: 10.5px;
    padding: 3px 8px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent);
    border: 1px solid var(--border);
    animation: hpulse 0.45s ease;
  }
  @keyframes hpulse {
    0% { transform: scale(1.1); }
    100% { transform: scale(1); }
  }
  .ledger-list { display: flex; flex-direction: column; gap: 6px; }
  .ledger-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
    border-radius: 8px;
    background: var(--bg);
    border: 1px solid var(--border);
    font-size: 11.5px;
  }
  .ledger-note { font-weight: 600; }
  .ledger-sub { font-size: 10.5px; color: var(--muted); font-family: ui-monospace, monospace; }
  .ledger-delta { font-weight: 800; font-variant-numeric: tabular-nums; text-align: right; }
  .pos { color: var(--green); }
  .neg { color: var(--red); }
  .muted-txt { color: var(--muted); font-size: 11.5px; }
</style>
</head>
<body>
<div class="app">
  <aside class="panel sidebar">
    <div class="brand-row">
      <div>
        <div class="brand-title">🎰 nocasino Sim</div>
        <div class="brand-sub">Standalone · All 12 Games</div>
      </div>
      <button class="theme-btn" id="themeBtn" type="button">☀️ Light</button>
    </div>

    <div>
      <div class="sec-label"><span>Players</span><span id="activeActorTag">1001</span></div>
      <div class="pills-col" id="actorPills"></div>
    </div>

    <div>
      <div class="sec-label"><span>Chat Context</span></div>
      <div class="seg-row">
        <button class="chip-btn active" id="chatDmBtn" type="button">💬 Private DM</button>
        <button class="chip-btn" id="chatGroupBtn" type="button">👥 Group Lounge</button>
      </div>
    </div>

    <div>
      <div class="sec-label"><span>Quick Bet</span><span id="betTag">25 credits</span></div>
      <div class="bet-row" id="betRow">
        <button class="chip-btn" data-bet="10" type="button">10</button>
        <button class="chip-btn active" data-bet="25" type="button">25</button>
        <button class="chip-btn" data-bet="50" type="button">50</button>
        <button class="chip-btn" data-bet="100" type="button">100</button>
      </div>
    </div>

    <div>
      <div class="sec-label"><span>12-Game Launcher</span><span id="gameCountTag">12</span></div>
      <div class="games-grid" id="gamesGrid"></div>
    </div>

    <div>
      <div class="sec-label"><span>Quick Actions</span></div>
      <div class="util-row">
        <button class="util-btn" id="btnHome" type="button">🏠 /home</button>
        <button class="util-btn" id="btnTop" type="button">🏆 /top</button>
        <button class="util-btn danger" id="btnReset" type="button">🔄 Reset</button>
      </div>
    </div>
  </aside>

  <main class="phone-stage">
    <div class="tg-header">
      <div class="tg-peer">
        <div class="tg-avatar" id="peerAvatar">N</div>
        <div style="min-width:0">
          <div class="tg-title" id="peerTitle">nocasino_bot</div>
          <div class="tg-sub" id="peerSub">Private DM · Alex</div>
        </div>
      </div>
      <button class="theme-btn" id="clearInspectBtn" type="button" title="Jump to latest widget">Latest</button>
    </div>

    <div class="toast-banner" id="toastBanner"></div>
    <div class="chat-scroll" id="chatScroll"></div>

    <form class="composer" id="cmdForm">
      <input class="cmd-input" id="cmdInput" type="text" placeholder="Type /roulette 50, /verify <roomId>, /play..." autocomplete="off" />
      <button class="send-btn" type="submit">Send</button>
    </form>
  </main>

  <aside class="panel inspector">
    <div class="ins-card">
      <div class="sec-label">
        <span>Active Widget chat_data</span>
        <span class="byte-pill" id="chatDataBytes">0 / 1,024 B</span>
      </div>
      <div class="muted-txt" id="inspWidgetMeta">Click any widget caption to inspect</div>
      <pre class="json-view" id="chatDataJson">{}</pre>
    </div>

    <div class="ins-card">
      <div class="sec-label"><span>HapticFeedback Pulse</span><span id="hapticCount">0</span></div>
      <div class="haptic-feed" id="hapticFeed">
        <span class="muted-txt">Waiting for widget haptic events...</span>
      </div>
    </div>

    <div class="ins-card" style="flex:1;min-height:140px;display:flex;flex-direction:column;">
      <div class="sec-label"><span>Player Ledger</span><span id="ledgerOwner">Alex</span></div>
      <div class="ledger-list" id="ledgerList"></div>
    </div>
  </aside>
</div>

<script type="application/json" id="nc-widgets">${widgetsJson}</script>
<script>
(function () {
  'use strict';

  /* ===== 1. Bundled Real Modules (widgets, config, sanitize, fairness, 12 plugins) ===== */
${bundledModules}

  /* ===== 2. In-Memory Engine (100% Zero-Server, Zero-Eval) ===== */
  const GROUP_CHAT_ID = -100777;
  const GROUP_TITLE = 'High Rollers Lounge';
  const BOT_USERNAME = 'nocasino_bot';
  const DEMO_ACTORS = [
    { tgId: 1001, firstName: 'Alex', username: 'alex', isAdmin: true },
    { tgId: 1002, firstName: 'Maya', username: 'maya', isAdmin: false },
    { tgId: 1003, firstName: 'Leo', username: 'leo', isAdmin: false },
  ];

  const pluginMap = new Map(_plugins.map((p) => [p.id, p]));
  const utf8Encoder = new TextEncoder();

  const dbMem = {
    users: new Map(),
    ledger: [],
    ledgerSeq: 0,
    opKeys: new Set(),
    rooms: new Map(),
    roomPlayers: new Map(),
    groupMembers: new Set(),
    chats: new Map(),
    messageSeq: 0,
    lastToast: null,
  };

  function cloneVal(v) {
    return v == null ? v : JSON.parse(JSON.stringify(v));
  }

  function getChatMessages(chatId) {
    let list = dbMem.chats.get(chatId);
    if (!list) {
      list = [];
      dbMem.chats.set(chatId, list);
    }
    return list;
  }

  function findMessage(chatId, messageId) {
    const list = dbMem.chats.get(chatId);
    if (!list) return null;
    for (let i = 0; i < list.length; i++) {
      if (list[i].messageId === messageId) return list[i];
    }
    return null;
  }

  function simSendWidget(chatId, { html, chat_data, caption, reply_markup }) {
    const messageId = ++dbMem.messageSeq;
    getChatMessages(chatId).push({
      messageId,
      chatId,
      type: 'widget',
      html: String(html || ''),
      chatData: chat_data != null ? String(chat_data) : '{}',
      caption: caption != null ? String(caption) : '',
      replyMarkup: reply_markup ? cloneVal(reply_markup) : null,
      rev: 1,
      ts: Date.now(),
    });
    return { ok: true, message_id: messageId };
  }

  function simEditWidget(chatId, messageId, { chat_data, reply_markup }) {
    const msg = findMessage(chatId, messageId);
    if (!msg) return { ok: true };
    if (chat_data !== undefined) msg.chatData = String(chat_data);
    if (reply_markup !== undefined) msg.replyMarkup = reply_markup ? cloneVal(reply_markup) : null;
    msg.rev = (msg.rev || 1) + 1;
    msg.ts = Date.now();
    return { ok: true };
  }

  function simEditReplyMarkup(chatId, messageId, reply_markup) {
    const msg = findMessage(chatId, messageId);
    if (!msg) return { ok: true };
    msg.replyMarkup = reply_markup ? cloneVal(reply_markup) : null;
    msg.rev = (msg.rev || 1) + 1;
    msg.ts = Date.now();
    return { ok: true };
  }

  function simSendMessage(chatId, { text, reply_markup }) {
    const messageId = ++dbMem.messageSeq;
    getChatMessages(chatId).push({
      messageId,
      chatId,
      type: 'text',
      text: String(text || ''),
      richMessage: null,
      replyMarkup: reply_markup ? cloneVal(reply_markup) : null,
      rev: 1,
      ts: Date.now(),
    });
    return { ok: true, message_id: messageId };
  }

  function buildCardBlocks({ title, lines = [], footer }) {
    const blocks = [];
    if (title) blocks.push({ type: 'heading', size: 3, text: String(title) });
    for (let i = 0; i < lines.length; i++) {
      if (lines[i] != null && lines[i] !== '') {
        blocks.push({ type: 'paragraph', text: String(lines[i]) });
      }
    }
    if (footer) blocks.push({ type: 'footer', text: String(footer) });
    return { blocks };
  }

  function simSendCard(chatId, { title, lines, footer, replyMarkup }) {
    const messageId = ++dbMem.messageSeq;
    getChatMessages(chatId).push({
      messageId,
      chatId,
      type: 'text',
      text: '',
      richMessage: buildCardBlocks({ title, lines, footer }),
      replyMarkup: replyMarkup ? cloneVal(replyMarkup) : null,
      rev: 1,
      ts: Date.now(),
    });
    return { ok: true, message_id: messageId };
  }

  function simEditCard(chatId, messageId, { title, lines, footer, replyMarkup }) {
    const msg = findMessage(chatId, messageId);
    if (!msg) return { ok: true };
    msg.richMessage = buildCardBlocks({ title, lines, footer });
    if (replyMarkup !== undefined) msg.replyMarkup = replyMarkup ? cloneVal(replyMarkup) : null;
    msg.rev = (msg.rev || 1) + 1;
    msg.ts = Date.now();
    return { ok: true };
  }

  function simSendDice(chatId, emoji) {
    const glyph = emoji === '🎰' ? '🎰' : '🎲';
    const maxVal = glyph === '🎰' ? 64 : 6;
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    const value = 1 + (arr[0] % maxVal);
    const messageId = ++dbMem.messageSeq;
    getChatMessages(chatId).push({
      messageId,
      chatId,
      type: 'dice',
      emoji: glyph,
      value,
      rev: 1,
      ts: Date.now(),
    });
    return { ok: true, message_id: messageId, dice: { emoji: glyph, value } };
  }

  function pushToast(text, showAlert) {
    if (!text) return;
    dbMem.lastToast = { text: String(text), showAlert: Boolean(showAlert), ts: Date.now() + Math.random() };
  }

  function applyCreditOp({ opKey, tgId, delta, kind, eligibility, refType, refId, note = '' }) {
    if (dbMem.opKeys.has(opKey)) {
      return { ok: true, idempotent: true, balance: dbMem.users.get(tgId)?.balance ?? 0 };
    }
    const user = dbMem.users.get(tgId);
    if (!user) return { ok: false, reason: 'user_not_found' };
    if (delta < 0 && user.balance + delta < 0) {
      return { ok: false, reason: 'insufficient_funds' };
    }
    dbMem.opKeys.add(opKey);
    user.balance += delta;
    user.updatedAt = Math.floor(Date.now() / 1000);
    const entry = {
      id: ++dbMem.ledgerSeq,
      opKey,
      tgId,
      delta,
      balanceAfter: user.balance,
      kind,
      eligibility,
      refType,
      refId,
      note: String(note || ''),
      createdAt: user.updatedAt,
    };
    dbMem.ledger.push(entry);
    return { ok: true, idempotent: false, entry, balance: user.balance };
  }

  function ensureUser({ tgId, firstName, username = null, startedDm = false }) {
    let user = dbMem.users.get(tgId);
    const nowSec = Math.floor(Date.now() / 1000);
    if (!user) {
      user = {
        tgId,
        firstName: firstName || 'Player',
        username,
        balance: 0,
        hasStartedDm: Boolean(startedDm),
        dailyClaimDay: null,
        comebackAt: 0,
        comebackSeed: null,
        comebackSeedHash: null,
        homeWidgetChatId: null,
        homeWidgetMsgId: null,
        isBanned: false,
        createdAt: nowSec,
        updatedAt: nowSec,
      };
      dbMem.users.set(tgId, user);
    } else {
      user.firstName = firstName || user.firstName;
      if (username !== null) user.username = username;
      if (startedDm) user.hasStartedDm = true;
      user.updatedAt = nowSec;
    }
    applyCreditOp({
      opKey: 'signup:' + tgId,
      tgId,
      delta: _cfg.START_BALANCE,
      kind: 'signup',
      eligibility: 'promo',
      refType: 'system',
      refId: 'welcome',
      note: 'Welcome bonus',
    });
    return user;
  }

  function getRoomPlayers(roomId, seatStatus = 'joined') {
    const list = dbMem.roomPlayers.get(roomId) || [];
    return list
      .filter((p) => !seatStatus || p.seatStatus === seatStatus)
      .slice()
      .sort((a, b) => a.seat - b.seat);
  }

  function hasOpenRoom(tgId) {
    for (const [roomId, room] of dbMem.rooms.entries()) {
      if (room.status !== 'lobby' && room.status !== 'active') continue;
      const players = dbMem.roomPlayers.get(roomId) || [];
      if (players.some((p) => p.tgId === tgId && p.seatStatus === 'joined')) {
        return true;
      }
    }
    return false;
  }

  function getGlobalLeaderboard(callerTgId, limit = 10) {
    const sorted = [...dbMem.users.values()]
      .filter((u) => !u.isBanned)
      .sort((a, b) => (b.balance - a.balance) || (a.tgId - b.tgId));
    const entries = sorted.slice(0, limit).map((u) => ({
      tgId: u.tgId,
      firstName: u.firstName,
      username: u.username,
      balance: u.balance,
    }));
    const idx = sorted.findIndex((u) => u.tgId === callerTgId);
    return { entries, callerRank: idx >= 0 ? idx + 1 : null };
  }

  function getGroupLeaderboard(callerTgId, limit = 10) {
    const sorted = [...dbMem.users.values()]
      .filter((u) => !u.isBanned && dbMem.groupMembers.has(u.tgId))
      .sort((a, b) => (b.balance - a.balance) || (a.tgId - b.tgId));
    const entries = sorted.slice(0, limit).map((u) => ({
      tgId: u.tgId,
      firstName: u.firstName,
      username: u.username,
      balance: u.balance,
    }));
    const idx = sorted.findIndex((u) => u.tgId === callerTgId);
    return { entries, callerRank: idx >= 0 ? idx + 1 : null };
  }

  function formatLeaderboardCard(title, entries, callerRank) {
    const lines = entries.length === 0
      ? ['No ranked players yet.']
      : entries.map((e, i) => '#' + (i + 1) + ' ' + (_san.sanitizeWidgetText(e.firstName, 20) || 'Player') + (e.username ? ' (@' + e.username + ')' : '') + ' — ' + e.balance);
    return { title, lines, footer: callerRank != null ? 'Your rank: #' + callerRank : 'Unranked' };
  }

  /* ===== 3. Home Widget Logic ===== */
  function getShortGameLabel(g) {
    switch (g.id) {
      case 'dice': return 'Dice';
      case 'slots': return 'Slots';
      case 'blackjack': return 'BJ';
      case 'poker': return 'Poker';
      case 'roulette': return 'Roulette';
      case 'plinko': return 'Plinko';
      case 'crash': return 'Crash';
      case 'mines': return 'Mines';
      case 'chicken': return 'Chicken';
      case 'treasure': return 'Treasure';
      case 'safe': return 'Safe';
      case 'hilo': return 'Hi-Lo';
      default: return _san.sanitizeWidgetText(g.name, 12);
    }
  }

  function prepareComeback(tgId, nowSec) {
    const user = dbMem.users.get(tgId);
    if (!user || user.isBanned || user.balance !== 0) return { eligible: false };
    if (nowSec - (user.comebackAt || 0) < _cfg.COMEBACK_COOLDOWN_SEC) return { eligible: false };
    if (hasOpenRoom(tgId)) return { eligible: false };
    if (!user.comebackSeed || !user.comebackSeedHash) {
      const c = _fair.createCommitment();
      user.comebackSeed = c.serverSeed;
      user.comebackSeedHash = c.seedHash;
    }
    return { eligible: true, seedHash: user.comebackSeedHash };
  }

  function buildHomePayload(tgId, { tab = 'h', msg = '', nowMs = Date.now() } = {}) {
    const nowSec = Math.floor(nowMs / 1000);
    const activeTab = tab === 't' ? 't' : 'h';
    const cbStatus = prepareComeback(tgId, nowSec);
    const user = dbMem.users.get(tgId);
    const today = new Date(nowMs).toISOString().slice(0, 10);
    const dReady = !user.isBanned && user.dailyClaimDay !== today;
    const cbReady = Boolean(cbStatus.eligible && cbStatus.seedHash);
    const csh = cbReady ? String(cbStatus.seedHash).slice(0, 16) : '';

    const visibleGames = _plugins.slice(0, 12).map((g) => {
      const sn = getShortGameLabel(g);
      return _san.sanitizeWidgetText(g.emoji ? (g.emoji + ' ' + sn) : sn, 14);
    });

    const recentLedger = dbMem.ledger
      .filter((e) => e.tgId === tgId)
      .slice(-5)
      .reverse()
      .map((e) => [(e.delta > 0 ? '+' + e.delta : String(e.delta)), _san.sanitizeWidgetText(e.note || e.kind || '', 22)]);

    const lb = getGlobalLeaderboard(tgId, 5);
    const top = lb.entries.slice(0, 5).map((e, i) => [
      _san.sanitizeWidgetText(e.firstName || 'Player', 16) || 'Player',
      e.balance,
      i + 1,
    ]);

    const chatData = {
      n: _san.sanitizeWidgetText(user.firstName || 'Player', 20) || 'Player',
      b: user.balance,
      d: dReady ? 1 : 0,
      cb: cbReady ? 1 : 0,
      csh,
      tab: activeTab,
      g: visibleGames,
      tx: recentLedger,
      top,
      rk: lb.callerRank || 0,
      msg: _san.sanitizeWidgetText(msg, 48),
    };

    while (utf8Encoder.encode(JSON.stringify(chatData)).length > _cfg.WIDGET_DATA_MAX_BYTES && chatData.tx.length > 0) {
      chatData.tx.pop();
    }
    const chatDataJson = _san.assertWidgetDataSize(chatData);

    const rows = [];
    const row1 = [];
    if (dReady) row1.push({ text: '🎁 Claim +200', callback_data: 'h:daily', style: 'success' });
    if (cbReady) {
      row1.push({ text: '🪙 Comeback: Heads', callback_data: 'h:cb:h', style: 'primary' });
      row1.push({ text: '🪙 Comeback: Tails', callback_data: 'h:cb:t', style: 'primary' });
    }
    if (row1.length > 0) rows.push(row1);

    if (activeTab === 'h') {
      const quickButtons = _plugins.slice(0, 12).map((g) => ({
        text: (g.emoji ? g.emoji + ' ' : '') + getShortGameLabel(g),
        callback_data: 'p:' + g.id + ':' + g.minBet,
        style: 'primary',
      }));
      for (let i = 0; i < quickButtons.length; i += 3) {
        rows.push(quickButtons.slice(i, i + 3));
      }
    }

    rows.push([
      activeTab === 't'
        ? { text: '🏠 Home', callback_data: 'h:tab:h', style: 'primary' }
        : { text: '🏆 Leaderboard', callback_data: 'h:tab:t', style: 'primary' },
      { text: '🔄 Refresh', callback_data: 'h:ref' },
    ]);

    return {
      chatDataJson,
      replyMarkup: { inline_keyboard: rows },
      caption: 'nocasino · Balance: ' + user.balance + ' credits',
    };
  }

  function sendHomeWidget(chatId, tgId, opts = {}) {
    const user = dbMem.users.get(tgId);
    const prevChatId = user.homeWidgetChatId;
    const prevMsgId = user.homeWidgetMsgId;
    const payload = buildHomePayload(tgId, opts);
    const sent = simSendWidget(chatId, {
      html: _widgets.home,
      chat_data: payload.chatDataJson,
      caption: payload.caption,
      reply_markup: payload.replyMarkup,
    });
    user.homeWidgetChatId = chatId;
    user.homeWidgetMsgId = sent.message_id;
    if (prevChatId != null && prevMsgId != null && (prevChatId !== chatId || prevMsgId !== sent.message_id)) {
      simEditReplyMarkup(prevChatId, prevMsgId, { inline_keyboard: [] });
    }
    return sent;
  }

  function refreshHomeWidget(tgId, opts = {}) {
    const user = dbMem.users.get(tgId);
    if (!user) return;
    const chatId = opts.chatId ?? user.homeWidgetChatId;
    const msgId = opts.messageId ?? user.homeWidgetMsgId;
    if (chatId == null || msgId == null) return sendHomeWidget(tgId, tgId, opts);
    const payload = buildHomePayload(tgId, opts);
    simEditWidget(chatId, msgId, {
      chat_data: payload.chatDataJson,
      reply_markup: payload.replyMarkup,
    });
  }

  function handleHomeAction({ chatId, tgId, messageId, action }) {
    const nowMs = Date.now();
    const nowSec = Math.floor(nowMs / 1000);
    const user = dbMem.users.get(tgId);
    if (!user) return pushToast('Account not found.', true);

    let tab = 'h';
    let msg = '';
    let toastText = 'Updated';
    let toastAlert = false;

    if (action === 'h:daily') {
      const today = new Date(nowMs).toISOString().slice(0, 10);
      const res = applyCreditOp({
        opKey: 'daily:' + tgId + ':' + today,
        tgId,
        delta: _cfg.DAILY_AMOUNT,
        kind: 'daily',
        eligibility: 'promo',
        refType: 'system',
        refId: today,
        note: 'Daily bonus',
      });
      if (res.ok && !res.idempotent) {
        user.dailyClaimDay = today;
        msg = 'Claimed +' + _cfg.DAILY_AMOUNT + ' daily credits!';
        toastText = '+' + _cfg.DAILY_AMOUNT + ' credits claimed!';
      } else {
        msg = 'Daily already claimed today.';
        toastText = 'Daily bonus already claimed today.';
      }
    } else if (action === 'h:cb:h' || action === 'h:cb:t') {
      const pick = action === 'h:cb:h' ? 'h' : 't';
      const prep = prepareComeback(tgId, nowSec);
      if (!prep.eligible) {
        msg = 'Comeback unavailable.';
        toastText = msg;
        toastAlert = true;
      } else {
        const bucket = Math.floor(nowSec / _cfg.COMEBACK_COOLDOWN_SEC);
        const clientSeed = tgId + ':' + pick + ':' + bucket;
        const outcome = _fair.deriveInt(user.comebackSeed, clientSeed, 0, 2) === 0 ? 'h' : 't';
        const won = outcome === pick;
        const reward = won ? _cfg.COMEBACK_WIN_AMOUNT : _cfg.COMEBACK_CONSOLATION_AMOUNT;
        const credit = applyCreditOp({
          opKey: 'comeback:' + tgId + ':' + bucket,
          tgId,
          delta: reward,
          kind: 'comeback',
          eligibility: 'promo',
          refType: 'system',
          refId: String(bucket),
          note: won ? 'Comeback win' : 'Comeback bonus',
        });
        if (credit.ok && !credit.idempotent) {
          user.comebackAt = nowSec;
          user.comebackSeed = null;
          user.comebackSeedHash = null;
          const side = outcome === 'h' ? 'Heads' : 'Tails';
          msg = won ? 'Comeback ' + side + '! Won +' + reward : 'Comeback ' + side + ': +' + reward + ' bonus';
          toastText = msg;
        } else {
          msg = 'Comeback cooldown active.';
          toastText = msg;
          toastAlert = true;
        }
      }
    } else if (action === 'h:tab:t') {
      tab = 't';
      toastText = 'Leaderboard';
    } else if (action === 'h:tab:h') {
      tab = 'h';
      toastText = 'Home';
    } else if (action === 'h:ref') {
      tab = 'h';
      toastText = 'Refreshed';
    } else {
      return pushToast('Unknown home action.', true);
    }

    pushToast(toastText, toastAlert);
    refreshHomeWidget(tgId, { chatId, messageId, tab, msg, nowMs });
  }

  /* ===== 4. Room & Plugin Engine ===== */
  const ROOM_ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';
  function generateRoomId() {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    let id = '';
    for (let i = 0; i < bytes.length; i++) id += ROOM_ID_CHARS[bytes[i] % ROOM_ID_CHARS.length];
    return id;
  }

  function makeFair(serverSeed, clientSeed, startNonce = 0) {
    let nonce = startNonce;
    return {
      nextInt(max) {
        const value = _fair.deriveInt(serverSeed, clientSeed, nonce, max);
        nonce += 1;
        return value;
      },
      getNonce() { return nonce; },
    };
  }

  function playerDisplayName(user) {
    return _san.sanitizeWidgetText(user?.firstName || user?.username || String(user?.tgId ?? 'Player'), 20) || 'Player';
  }

  function gameEligibility(plugin) {
    return plugin.cashoutEligible ? 'verifiable' : 'fun_only';
  }

  function buildGameReplyMarkup(plugin, { state, player, room }) {
    const rows = plugin.getActionButtons({ state, player, room }) || [];
    return {
      inline_keyboard: rows.map((row) =>
        row.map((btn) => ({
          text: btn.text,
          callback_data: 'g:' + room.roomId + ':' + btn.action,
          ...(btn.style ? { style: btn.style } : {}),
        })),
      ),
    };
  }

  function buildSettledKeyboard(room) {
    return {
      inline_keyboard: [[{ text: '🔄 Retry (' + room.bet + ')', callback_data: 'r:r:' + room.roomId, style: 'primary' }]],
    };
  }

  function buildLobbyKeyboard(roomId, bet) {
    return {
      inline_keyboard: [
        [
          { text: 'Join (' + bet + ')', callback_data: 'r:j:' + roomId, style: 'primary' },
          { text: 'Start', callback_data: 'r:s:' + roomId, style: 'success' },
          { text: 'Leave', callback_data: 'r:l:' + roomId, style: 'danger' },
        ],
        [
          { text: 'Open Bot DM', url: 'https://t.me/' + BOT_USERNAME + '?start=j_' + roomId },
        ],
      ],
    };
  }

  function buildLobbyCardContent({ roomId, plugin, bet, players, maxPlayers, hostName }) {
    const names = players.map((p) => _san.sanitizeWidgetText(p.displayName, 18)).filter(Boolean);
    const modeLabel = plugin.kind === 'widget' ? 'Synced DM Widget' : 'Group Sticker';
    return {
      title: plugin.emoji + ' ' + plugin.name + ' Lobby (' + roomId + ')',
      lines: [
        'Host: ' + hostName + ' · Bet: ' + bet + ' · Mode: ' + modeLabel,
        'Players (' + players.length + '/' + maxPlayers + ', min ' + plugin.minPlayers + '): ' + (names.join(', ') || hostName),
      ],
      footer: 'Tap Join or Open Bot DM · Expires in 10m',
    };
  }

  function syncPlayerWidgets(plugin, state, players, room) {
    if (plugin.kind !== 'widget') return;
    const safeRoom = room.status === 'settled' ? room : { ...room, serverSeed: null };
    for (const player of players) {
      if (player.dmWidgetMsgId == null) continue;
      const chatId = player.dmChatId ?? player.tgId;
      const widgetData = plugin.formatWidgetData({ state, player, room: safeRoom });
      const chatDataJson = _san.assertWidgetDataSize(widgetData);
      const replyMarkup = room.status === 'settled'
        ? buildSettledKeyboard(room)
        : buildGameReplyMarkup(plugin, { state, player, room: safeRoom });
      simEditWidget(chatId, player.dmWidgetMsgId, {
        chat_data: chatDataJson,
        reply_markup: replyMarkup,
      });
    }
  }

  function deliverStickerResultWidgets(plugin, state, players, settledRoom) {
    if (plugin.kind !== 'sticker' || !plugin.resultWidgetHtml) return;
    const replyMarkup = buildSettledKeyboard(settledRoom);
    for (const player of players) {
      const chatId = player.dmChatId ?? player.tgId;
      const widgetData = plugin.formatWidgetData({ state, player, room: settledRoom });
      const chatDataJson = _san.assertWidgetDataSize(widgetData);
      const sent = simSendWidget(chatId, {
        html: plugin.resultWidgetHtml,
        chat_data: chatDataJson,
        caption: plugin.emoji + ' ' + plugin.name + ' · Room ' + settledRoom.roomId,
        reply_markup: replyMarkup,
      });
      player.dmWidgetMsgId = sent.message_id;
    }
  }

  function settleRoom({ room, plugin, players, nextState, nextNonce, payoutPlan, privateStates, extraWager = 0, extraWagerTgId = null, nowMs }) {
    const plan = Array.isArray(payoutPlan) ? payoutPlan : [];
    const aggregated = new Map();
    for (const item of plan) {
      if (!item || !Number.isSafeInteger(item.tgId)) throw new Error('Invalid payoutPlan tgId');
      if (!Number.isSafeInteger(item.amount) || item.amount < 0) throw new Error('Invalid payout amount');
      if (item.amount === 0) continue;
      const prev = aggregated.get(item.tgId);
      aggregated.set(item.tgId, {
        amount: (prev?.amount ?? 0) + item.amount,
        reason: item.reason || prev?.reason || (plugin.name + ' payout'),
      });
    }

    if (extraWager > 0) {
      room.pot += extraWager;
      if (extraWagerTgId != null) {
        const ep = players.find((p) => p.tgId === extraWagerTgId);
        if (ep) ep.wager += extraWager;
      }
    }

    room.status = 'settled';
    room.state = nextState;
    room.nonce = nextNonce;
    room.turnDeadlineMs = null;
    room.updatedAt = Math.floor(nowMs / 1000);

    if (privateStates) {
      for (const p of players) {
        if (privateStates[p.tgId] !== undefined) p.privateState = privateStates[p.tgId];
      }
    }

    const eligibility = gameEligibility(plugin);
    for (const [payTgId, info] of aggregated.entries()) {
      applyCreditOp({
        opKey: 'room:' + room.roomId + ':pay:' + payTgId,
        tgId: payTgId,
        delta: info.amount,
        kind: 'payout',
        eligibility,
        refType: 'room',
        refId: room.roomId,
        note: _san.sanitizeWidgetText(info.reason, 48) || 'Payout',
      });
      const p = players.find((pl) => pl.tgId === payTgId);
      if (p) p.payout = info.amount;
    }

    syncPlayerWidgets(plugin, nextState, players, room);
    deliverStickerResultWidgets(plugin, nextState, players, room);

    if (room.mode === 'group' && room.lobbyMsgId != null) {
      const summary = plugin.formatGroupSummary({ state: nextState, players, room });
      simEditCard(room.lobbyChatId, room.lobbyMsgId, {
        title: summary.title,
        lines: summary.lines,
        footer: summary.footer,
        replyMarkup: { inline_keyboard: [] },
      });
    }
    return { ok: true, room };
  }

  function createSoloRoom({ gameId, tgId, bet, nowMs = Date.now() }) {
    const plugin = pluginMap.get(gameId);
    if (!plugin || plugin.hidden) return { ok: false, reason: 'game_not_found' };
    if (!Number.isSafeInteger(bet) || bet < plugin.minBet || bet > plugin.maxBet) return { ok: false, reason: 'invalid_bet' };
    if (plugin.minPlayers > 1) return { ok: false, reason: 'min_players_not_met' };

    const user = dbMem.users.get(tgId);
    if (!user) return { ok: false, reason: 'user_not_found' };
    if (hasOpenRoom(tgId)) return { ok: false, reason: 'open_room_exists' };
    if (user.balance < bet) return { ok: false, reason: 'insufficient_funds' };

    const roomId = generateRoomId();
    const nowSec = Math.floor(nowMs / 1000);
    const displayName = playerDisplayName(user);
    const eligibility = gameEligibility(plugin);

    const debit = applyCreditOp({
      opKey: 'room:' + roomId + ':wager:' + tgId,
      tgId,
      delta: -bet,
      kind: 'wager',
      eligibility,
      refType: 'room',
      refId: roomId,
      note: plugin.name + ' solo wager',
    });
    if (!debit.ok) return { ok: false, reason: debit.reason };

    const { serverSeed, seedHash } = _fair.createCommitment();
    const clientSeed = _fair.buildRoomClientSeed(roomId, [tgId]);
    const fair = makeFair(serverSeed, clientSeed, 0);
    const playerObj = { tgId, displayName, seat: 0, seatStatus: 'joined', wager: bet, payout: 0, dmChatId: tgId, dmWidgetMsgId: null, privateState: {} };
    const room = {
      roomId,
      gameId: plugin.id,
      mode: 'solo',
      hostTgId: tgId,
      lobbyChatId: tgId,
      lobbyMsgId: null,
      bet,
      pot: bet,
      playerCount: 1,
      status: 'active',
      serverSeed,
      seedHash,
      clientSeed,
      nonce: 0,
      state: {},
      turnDeadlineMs: nowMs + plugin.turnTimeoutSec * 1000,
      createdAt: nowSec,
      updatedAt: nowSec,
    };

    const initRes = plugin.createInitialState({ room, players: [playerObj], fair, nowMs }) || {};
    room.state = initRes.state ?? {};
    room.nonce = fair.getNonce();
    if (initRes.privateStates && initRes.privateStates[tgId] !== undefined) {
      playerObj.privateState = initRes.privateStates[tgId];
    }

    dbMem.rooms.set(roomId, room);
    dbMem.roomPlayers.set(roomId, [playerObj]);

    if (plugin.kind === 'widget') {
      if (initRes.finished) {
        const settled = settleRoom({
          room,
          plugin,
          players: [playerObj],
          nextState: room.state,
          nextNonce: fair.getNonce(),
          payoutPlan: initRes.payoutPlan || [],
          privateStates: initRes.privateStates,
          nowMs,
        });
        const widgetData = plugin.formatWidgetData({ state: room.state, player: playerObj, room: settled.room });
        const chatDataJson = _san.assertWidgetDataSize(widgetData);
        const sent = simSendWidget(tgId, {
          html: plugin.widgetHtml,
          chat_data: chatDataJson,
          caption: plugin.emoji + ' ' + plugin.name + ' · Room ' + roomId,
          reply_markup: buildSettledKeyboard(settled.room),
        });
        playerObj.dmWidgetMsgId = sent.message_id;
        return { ok: true, room: settled.room };
      }

      const safeRoom = { ...room, serverSeed: null };
      const widgetData = plugin.formatWidgetData({ state: room.state, player: playerObj, room: safeRoom });
      const chatDataJson = _san.assertWidgetDataSize(widgetData);
      const replyMarkup = buildGameReplyMarkup(plugin, { state: room.state, player: playerObj, room: safeRoom });
      const sent = simSendWidget(tgId, {
        html: plugin.widgetHtml,
        chat_data: chatDataJson,
        caption: plugin.emoji + ' ' + plugin.name + ' · Room ' + roomId,
        reply_markup: replyMarkup,
      });
      playerObj.dmWidgetMsgId = sent.message_id;
      return { ok: true, room };
    }

    if (plugin.kind === 'sticker' && initRes.requestDice) {
      const soloAction = initRes.requestDice === '🎰' ? 'spin' : 'roll';
      const diceMsg = simSendDice(tgId, initRes.requestDice);
      const actRes = plugin.handleAction({
        state: room.state,
        privateState: playerObj.privateState,
        player: playerObj,
        action: soloAction,
        fair,
        diceValue: diceMsg.dice.value,
        nowMs,
      });
      if (!actRes || !actRes.ok || !actRes.finished) {
        return { ok: false, reason: 'sticker_resolve_failed' };
      }
      const settled = settleRoom({
        room,
        plugin,
        players: [playerObj],
        nextState: actRes.state ?? room.state,
        nextNonce: fair.getNonce(),
        payoutPlan: actRes.payoutPlan || [],
        privateStates: actRes.privateStates,
        nowMs,
      });
      return { ok: true, room: settled.room };
    }

    return { ok: true, room };
  }

  function createGroupLobby({ gameId, hostTgId, chatId, bet, nowMs = Date.now() }) {
    const plugin = pluginMap.get(gameId);
    if (!plugin || plugin.hidden) return { ok: false, reason: 'game_not_found' };
    if (plugin.maxPlayers < 2) return { ok: false, reason: 'solo_only', error: 'solo_only' };
    if (!Number.isSafeInteger(bet) || bet < plugin.minBet || bet > plugin.maxBet) return { ok: false, reason: 'invalid_bet' };

    const host = dbMem.users.get(hostTgId);
    if (!host) return { ok: false, reason: 'user_not_found' };
    if (hasOpenRoom(hostTgId)) return { ok: false, reason: 'open_room_exists' };
    if (host.balance < bet) return { ok: false, reason: 'insufficient_funds' };

    const roomId = generateRoomId();
    const nowSec = Math.floor(nowMs / 1000);
    const hostName = playerDisplayName(host);
    const eligibility = gameEligibility(plugin);

    const debit = applyCreditOp({
      opKey: 'room:' + roomId + ':wager:' + hostTgId,
      tgId: hostTgId,
      delta: -bet,
      kind: 'wager',
      eligibility,
      refType: 'room',
      refId: roomId,
      note: plugin.name + ' lobby wager',
    });
    if (!debit.ok) return { ok: false, reason: debit.reason };

    const card = buildLobbyCardContent({
      roomId,
      plugin,
      bet,
      players: [{ displayName: hostName }],
      maxPlayers: plugin.maxPlayers,
      hostName,
    });
    const sentLobby = simSendCard(chatId, {
      ...card,
      replyMarkup: buildLobbyKeyboard(roomId, bet),
    });

    const hostObj = {
      tgId: hostTgId,
      displayName: hostName,
      seat: 0,
      seatStatus: 'joined',
      wager: bet,
      payout: 0,
      dmChatId: hostTgId,
      dmWidgetMsgId: null,
      privateState: {},
    };
    const room = {
      roomId,
      gameId: plugin.id,
      mode: 'group',
      hostTgId,
      lobbyChatId: chatId,
      lobbyMsgId: sentLobby.message_id,
      bet,
      pot: bet,
      playerCount: 1,
      status: 'lobby',
      lobbyExpiresAtMs: nowMs + _cfg.LOBBY_TTL_MS,
      serverSeed: null,
      seedHash: null,
      clientSeed: null,
      nonce: 0,
      state: {},
      turnDeadlineMs: null,
      createdAt: nowSec,
      updatedAt: nowSec,
    };

    dbMem.rooms.set(roomId, room);
    dbMem.roomPlayers.set(roomId, [hostObj]);
    return { ok: true, room };
  }

  function joinLobby({ roomId, tgId, nowMs = Date.now() }) {
    const room = dbMem.rooms.get(roomId);
    if (!room) return { ok: false, reason: 'room_not_found' };
    if (room.status !== 'lobby') return { ok: false, reason: 'room_closed' };
    const plugin = pluginMap.get(room.gameId);
    if (!plugin) return { ok: false, reason: 'game_not_found' };
    const user = dbMem.users.get(tgId);
    if (!user) return { ok: false, reason: 'user_not_found' };

    const players = dbMem.roomPlayers.get(roomId) || [];
    if (players.some((p) => p.tgId === tgId)) return { ok: false, reason: 'already_joined' };
    if (players.length >= plugin.maxPlayers) return { ok: false, reason: 'room_full_or_closed' };
    if (hasOpenRoom(tgId)) return { ok: false, reason: 'open_room_exists' };
    if (user.balance < room.bet) return { ok: false, reason: 'insufficient_funds' };

    const debit = applyCreditOp({
      opKey: 'room:' + roomId + ':wager:' + tgId,
      tgId,
      delta: -room.bet,
      kind: 'wager',
      eligibility: gameEligibility(plugin),
      refType: 'room',
      refId: roomId,
      note: plugin.name + ' lobby wager',
    });
    if (!debit.ok) return { ok: false, reason: debit.reason };

    const playerObj = {
      tgId,
      displayName: playerDisplayName(user),
      seat: players.length,
      seatStatus: 'joined',
      wager: room.bet,
      payout: 0,
      dmChatId: tgId,
      dmWidgetMsgId: null,
      privateState: {},
    };
    players.push(playerObj);
    room.playerCount = players.length;
    room.pot += room.bet;
    room.updatedAt = Math.floor(nowMs / 1000);

    const host = players.find((p) => p.tgId === room.hostTgId) || players[0];
    const hostName = host ? _san.sanitizeWidgetText(host.displayName, 18) : String(room.hostTgId);
    if (room.lobbyMsgId != null) {
      const card = buildLobbyCardContent({
        roomId: room.roomId,
        plugin,
        bet: room.bet,
        players,
        maxPlayers: plugin.maxPlayers,
        hostName,
      });
      simEditCard(room.lobbyChatId, room.lobbyMsgId, {
        ...card,
        replyMarkup: buildLobbyKeyboard(room.roomId, room.bet),
      });
    }
    return { ok: true, room };
  }

  function leaveLobby({ roomId, tgId, nowMs = Date.now() }) {
    const room = dbMem.rooms.get(roomId);
    if (!room) return { ok: false, reason: 'room_not_found' };
    if (room.status !== 'lobby') return { ok: false, reason: 'room_not_in_lobby' };
    const players = dbMem.roomPlayers.get(roomId) || [];
    const idx = players.findIndex((p) => p.tgId === tgId);
    if (idx === -1) return { ok: false, reason: 'not_in_room' };

    const plugin = pluginMap.get(room.gameId);
    const eligibility = gameEligibility(plugin);

    if (room.hostTgId === tgId) {
      room.status = 'cancelled';
      room.updatedAt = Math.floor(nowMs / 1000);
      for (const p of players) {
        if (p.wager > 0) {
          applyCreditOp({
            opKey: 'room:' + roomId + ':refund:' + p.tgId,
            tgId: p.tgId,
            delta: p.wager,
            kind: 'refund',
            eligibility,
            refType: 'room',
            refId: roomId,
            note: 'Lobby cancelled by host',
          });
        }
      }
      if (room.lobbyMsgId != null) {
        simEditCard(room.lobbyChatId, room.lobbyMsgId, {
          title: (plugin ? plugin.emoji + ' ' + plugin.name : room.gameId) + ' (' + roomId + ') — Cancelled',
          lines: ['Cancelled — wagers refunded.'],
          replyMarkup: { inline_keyboard: [] },
        });
      }
      return { ok: true, cancelled: true };
    }

    const [left] = players.splice(idx, 1);
    players.forEach((p, i) => { p.seat = i; });
    room.playerCount = players.length;
    room.pot = Math.max(0, room.pot - left.wager);
    room.updatedAt = Math.floor(nowMs / 1000);

    if (left.wager > 0) {
      applyCreditOp({
        opKey: 'room:' + roomId + ':refund:' + tgId,
        tgId,
        delta: left.wager,
        kind: 'refund',
        eligibility,
        refType: 'room',
        refId: roomId,
        note: 'Left lobby',
      });
    }

    if (room.lobbyMsgId != null && plugin) {
      const host = players.find((p) => p.tgId === room.hostTgId) || players[0];
      const hostName = host ? _san.sanitizeWidgetText(host.displayName, 18) : String(room.hostTgId);
      const card = buildLobbyCardContent({
        roomId: room.roomId,
        plugin,
        bet: room.bet,
        players,
        maxPlayers: plugin.maxPlayers,
        hostName,
      });
      simEditCard(room.lobbyChatId, room.lobbyMsgId, {
        ...card,
        replyMarkup: buildLobbyKeyboard(room.roomId, room.bet),
      });
    }
    return { ok: true, cancelled: false };
  }

  function startRoom({ roomId, actorTgId, nowMs = Date.now() }) {
    const room = dbMem.rooms.get(roomId);
    if (!room) return { ok: false, reason: 'room_not_found' };
    if (room.status !== 'lobby') return { ok: false, reason: 'room_not_in_lobby' };
    if (room.hostTgId !== actorTgId) return { ok: false, reason: 'not_host' };

    const plugin = pluginMap.get(room.gameId);
    if (!plugin) return { ok: false, reason: 'game_not_found' };
    const players = getRoomPlayers(roomId, 'joined');
    if (players.length < plugin.minPlayers) return { ok: false, reason: 'not_enough_players' };

    const { serverSeed, seedHash } = _fair.createCommitment();
    const clientSeed = _fair.buildRoomClientSeed(roomId, players.map((p) => p.tgId));
    const fair = makeFair(serverSeed, clientSeed, 0);

    room.status = 'active';
    room.serverSeed = serverSeed;
    room.seedHash = seedHash;
    room.clientSeed = clientSeed;
    room.turnDeadlineMs = nowMs + plugin.turnTimeoutSec * 1000;
    room.updatedAt = Math.floor(nowMs / 1000);

    const initRes = plugin.createInitialState({ room, players, fair, nowMs }) || {};
    room.state = initRes.state ?? {};
    room.nonce = fair.getNonce();
    if (initRes.privateStates) {
      for (const p of players) {
        if (initRes.privateStates[p.tgId] !== undefined) p.privateState = initRes.privateStates[p.tgId];
      }
    }

    const safeRoom = { ...room, serverSeed: null };

    if (plugin.kind === 'widget') {
      for (const p of players) {
        const chatId = p.dmChatId ?? p.tgId;
        const widgetData = plugin.formatWidgetData({ state: room.state, player: p, room: safeRoom });
        const chatDataJson = _san.assertWidgetDataSize(widgetData);
        const replyMarkup = buildGameReplyMarkup(plugin, { state: room.state, player: p, room: safeRoom });
        const sent = simSendWidget(chatId, {
          html: plugin.widgetHtml,
          chat_data: chatDataJson,
          caption: plugin.emoji + ' ' + plugin.name + ' · Room ' + roomId,
          reply_markup: replyMarkup,
        });
        p.dmWidgetMsgId = sent.message_id;
      }
    }

    if (room.lobbyMsgId != null) {
      const activeMarkup = plugin.kind === 'sticker'
        ? buildGameReplyMarkup(plugin, { state: room.state, player: players[0], room: safeRoom })
        : { inline_keyboard: [[{ text: 'Claim Timeout', callback_data: 'r:x:' + roomId, style: 'danger' }]] };
      const lines = plugin.kind === 'widget'
        ? ['In Progress — check your DM', 'Players: ' + players.map((p) => _san.sanitizeWidgetText(p.displayName, 16)).join(', ')]
        : (plugin.formatGroupSummary({ state: room.state, players, room: safeRoom }).lines || ['In Progress']);
      simEditCard(room.lobbyChatId, room.lobbyMsgId, {
        title: plugin.emoji + ' ' + plugin.name + ' (' + roomId + ') — In Progress',
        lines,
        footer: 'Hash: ' + seedHash.slice(0, 16),
        replyMarkup: activeMarkup,
      });
    }

    return { ok: true, room };
  }

  function handleRoomAction({ roomId, tgId, action, nowMs = Date.now() }) {
    const room = dbMem.rooms.get(roomId);
    if (!room) return { ok: false, error: 'Room not found' };
    if (room.status !== 'active') return { ok: false, error: 'Room is not active' };
    const plugin = pluginMap.get(room.gameId);
    if (!plugin) return { ok: false, error: 'Game not found' };

    const players = getRoomPlayers(roomId, 'joined');
    const actor = players.find((p) => p.tgId === tgId);
    if (!actor) return { ok: false, error: 'You are not in this room' };

    const fair = makeFair(room.serverSeed, room.clientSeed, room.nonce || 0);
    let res = plugin.handleAction({ state: room.state, privateState: actor.privateState, player: actor, action, fair, nowMs });
    if (!res || !res.ok) return { ok: false, error: res?.error || 'Action rejected', finished: false };

    if (res.requestDice) {
      const targetChatId = room.mode === 'group' ? room.lobbyChatId : (actor.dmChatId ?? actor.tgId);
      const diceMsg = simSendDice(targetChatId, res.requestDice);
      res = plugin.handleAction({
        state: res.state ?? room.state,
        privateState: actor.privateState,
        player: actor,
        action,
        fair,
        diceValue: diceMsg.dice.value,
        nowMs,
      });
      if (!res || !res.ok) return { ok: false, error: res?.error || 'Dice action failed', finished: false };
    }

    const nextState = res.state ?? room.state;
    const nextNonce = fair.getNonce();
    const extraWager = Number.isSafeInteger(res.extraWager) && res.extraWager > 0 ? res.extraWager : 0;
    const extraKey = res.extraWagerKey ? String(res.extraWagerKey) : String(room.nonce || 0);
    const extraNote = res.extraWagerNote ? String(res.extraWagerNote) : 'extra bet';
    const eligibility = gameEligibility(plugin);

    if (extraWager > 0) {
      const freshUser = dbMem.users.get(tgId);
      if (!freshUser || freshUser.balance < extraWager) {
        return { ok: false, error: 'insufficient_funds', reason: 'insufficient_funds' };
      }
      const extraOp = applyCreditOp({
        opKey: 'room:' + roomId + ':extra:' + tgId + ':' + extraKey,
        tgId,
        delta: -extraWager,
        kind: 'wager',
        eligibility,
        refType: 'room',
        refId: roomId,
        note: plugin.name + ' ' + extraNote,
      });
      if (!extraOp.ok) return { ok: false, error: 'insufficient_funds', reason: extraOp.reason };
    }

    if (res.finished) {
      settleRoom({
        room,
        plugin,
        players,
        nextState,
        nextNonce,
        payoutPlan: res.payoutPlan || [],
        privateStates: res.privateStates,
        extraWager,
        extraWagerTgId: tgId,
        nowMs,
      });
      return { ok: true, finished: true };
    }

    if (extraWager > 0) {
      room.pot += extraWager;
      actor.wager += extraWager;
    }
    room.state = nextState;
    room.nonce = nextNonce;
    room.turnDeadlineMs = nowMs + plugin.turnTimeoutSec * 1000;
    room.updatedAt = Math.floor(nowMs / 1000);

    if (res.privateStates) {
      for (const p of players) {
        if (res.privateStates[p.tgId] !== undefined) p.privateState = res.privateStates[p.tgId];
      }
    }

    syncPlayerWidgets(plugin, nextState, players, { ...room, serverSeed: null });

    if (plugin.kind === 'sticker' && room.mode === 'group' && room.lobbyMsgId != null) {
      const safeRoom = { ...room, serverSeed: null };
      const summary = plugin.formatGroupSummary({ state: nextState, players, room: safeRoom });
      const nextTurnPlayer = players.find((p) => p.tgId === nextState.turnTgId) || players[0];
      const nextMarkup = buildGameReplyMarkup(plugin, { state: nextState, player: nextTurnPlayer, room: safeRoom });
      simEditCard(safeRoom.lobbyChatId, safeRoom.lobbyMsgId, {
        title: summary.title,
        lines: summary.lines,
        footer: summary.footer,
        replyMarkup: nextMarkup,
      });
    }

    return { ok: true, finished: false };
  }

  function retryRoom({ roomId, tgId, nowMs = Date.now() }) {
    const room = dbMem.rooms.get(roomId);
    if (!room || room.status !== 'settled') return { ok: false, reason: 'room_not_settled' };
    const players = dbMem.roomPlayers.get(roomId) || [];
    const player = players.find((p) => p.tgId === tgId);
    if (!player) return { ok: false, reason: 'not_in_room' };
    if (hasOpenRoom(tgId)) return { ok: false, reason: 'already_in_room' };

    const res = room.mode === 'group'
      ? createGroupLobby({ gameId: room.gameId, hostTgId: tgId, chatId: room.lobbyChatId, bet: room.bet, nowMs })
      : createSoloRoom({ gameId: room.gameId, tgId, bet: room.bet, nowMs });

    if (res.ok && player.dmWidgetMsgId != null) {
      simEditReplyMarkup(player.dmChatId ?? player.tgId, player.dmWidgetMsgId, { inline_keyboard: [] });
    }
    return res;
  }

  function verifyRoom(roomId) {
    const room = dbMem.rooms.get(roomId);
    if (!room) return { ok: false, reason: 'room_not_found' };
    if (room.status !== 'settled') return { ok: false, reason: 'room_not_settled' };
    if (!room.serverSeed || !room.seedHash || !room.clientSeed) return { ok: false, reason: 'no_fairness_data' };
    const check = _fair.verifyCommitment({
      serverSeed: room.serverSeed,
      seedHash: room.seedHash,
      clientSeed: room.clientSeed,
      nonce: 0,
      max: 2,
    });
    const summary = [
      check.valid ? 'Verified room ' + room.roomId : 'Verification FAILED for room ' + room.roomId,
      'Game: ' + room.gameId + ' · Nonces used: ' + room.nonce,
      'Seed Hash: ' + room.seedHash,
      'Server Seed: ' + room.serverSeed,
      'Client Seed: ' + room.clientSeed,
    ].join('\\n');
    return { ok: check.valid, summary };
  }

  function formatRoomReason(reason) {
    switch (reason) {
      case 'room_not_found': return 'Room not found.';
      case 'room_closed':
      case 'room_not_in_lobby': return 'Lobby is no longer open.';
      case 'room_not_active':
      case 'already_settled': return 'Game already settled.';
      case 'already_joined': return 'You are already in this lobby.';
      case 'open_room_exists':
      case 'already_in_room': return 'Finish your open room first.';
      case 'room_not_settled': return 'Room is not settled yet.';
      case 'insufficient_funds': return 'Insufficient credits.';
      case 'room_full_or_closed': return 'Room is full or closed.';
      case 'not_host': return 'Only the host can start the room.';
      case 'not_enough_players': return 'Not enough players to start.';
      case 'not_in_room': return 'You are not in this room.';
      case 'solo_only': return 'This game is solo-only — play it in DM.';
      default: return reason ? 'Action failed (' + reason + ').' : 'Action failed.';
    }
  }

  function resolveChatContext(actorId, chatType) {
    if (chatType === 'group') {
      return { chatType: 'group', chatId: GROUP_CHAT_ID, tgChatType: 'supergroup', chatTitle: GROUP_TITLE };
    }
    return { chatType: 'dm', chatId: actorId, tgChatType: 'private', chatTitle: null };
  }

  const CMD_ALIASES = {
    bj: 'blackjack',
    holdem: 'poker',
    rl: 'roulette',
    chicken_road: 'chicken',
    road: 'chicken',
    hunt: 'treasure',
    vault: 'safe',
    higher: 'hilo',
    hl: 'hilo',
  };

  function runCommand({ actorId, chatType, text, recordEcho = true }) {
    const actor = DEMO_ACTORS.find((a) => a.tgId === Number(actorId)) || DEMO_ACTORS[0];
    const cleanText = String(text || '').trim();
    if (!cleanText) return;
    const chatCtx = resolveChatContext(actor.tgId, chatType);
    ensureUser({ tgId: actor.tgId, firstName: actor.firstName, username: actor.username, startedDm: chatCtx.tgChatType === 'private' });
    if (chatType === 'group') dbMem.groupMembers.add(actor.tgId);

    if (recordEcho) {
      getChatMessages(chatCtx.chatId).push({
        messageId: ++dbMem.messageSeq,
        chatId: chatCtx.chatId,
        type: 'user',
        fromTgId: actor.tgId,
        fromName: actor.firstName,
        text: cleanText,
        rev: 1,
        ts: Date.now(),
      });
    }

    if (!cleanText.startsWith('/')) return;
    const parts = cleanText.split(/\\s+/);
    const head = parts[0].slice(1).split('@')[0].toLowerCase();
    const args = parts.slice(1);

    if (head === 'start' || head === 'home') {
      if (chatType === 'group') {
        simSendMessage(chatCtx.chatId, {
          text: 'Open your private chat with me for Home and wallet controls.',
          reply_markup: { inline_keyboard: [[{ text: 'Open Bot DM', url: 'https://t.me/' + BOT_USERNAME + '?start=home' }]] },
        });
        return;
      }
      if (head === 'start' && args[0] && args[0].startsWith('j_')) {
        const roomId = args[0].slice(2).trim();
        if (roomId) {
          const jr = joinLobby({ roomId, tgId: actor.tgId });
          simSendMessage(chatCtx.chatId, {
            text: jr.ok
              ? 'Joined room ' + roomId + ' (bet: ' + jr.room.bet + '). Waiting for host to start.'
              : formatRoomReason(jr.reason),
          });
        }
      }
      sendHomeWidget(chatCtx.chatId, actor.tgId);
      return;
    }

    if (head === 'top') {
      if (chatType === 'group') {
        const lb = getGroupLeaderboard(actor.tgId, 10);
        simSendCard(chatCtx.chatId, formatLeaderboardCard('🏆 Group Top 10', lb.entries, lb.callerRank));
      } else {
        const lb = getGlobalLeaderboard(actor.tgId, 10);
        simSendCard(chatCtx.chatId, formatLeaderboardCard('🏆 Global Top 10', lb.entries, lb.callerRank));
      }
      return;
    }

    if (head === 'verify') {
      const roomId = (args[0] || '').trim();
      if (!roomId) {
        simSendMessage(chatCtx.chatId, { text: 'Usage: /verify <roomId>' });
        return;
      }
      const res = verifyRoom(roomId);
      simSendMessage(chatCtx.chatId, {
        text: res.ok ? res.summary : (res.reason === 'room_not_settled' ? 'Room is not settled yet; seeds remain hidden until settlement.' : 'Verification unavailable (' + res.reason + ').'),
      });
      return;
    }

    if (head === 'play' && args.length === 0) {
      const lines = _plugins.map((g) => g.emoji + ' ' + g.name + ' (' + g.minBet + '–' + g.maxBet + ') · /play ' + g.id + ' ' + g.minBet);
      const quickButtons = chatType === 'dm'
        ? _plugins.map((g) => ({ text: g.emoji + ' ' + getShortGameLabel(g), callback_data: 'p:' + g.id + ':' + g.minBet, style: 'primary' }))
        : [];
      const quickRows = [];
      for (let i = 0; i < quickButtons.length; i += 3) quickRows.push(quickButtons.slice(i, i + 3));
      simSendMessage(chatCtx.chatId, {
        text: 'Available games:\\n' + lines.join('\\n') + '\\n\\nUsage: /play <game> [bet]',
        ...(quickRows.length > 0 ? { reply_markup: { inline_keyboard: quickRows } } : {}),
      });
      return;
    }

    let targetGameId = null;
    let betArg = args[0];
    if (head === 'play') {
      targetGameId = (args[0] || '').toLowerCase();
      targetGameId = CMD_ALIASES[targetGameId] || targetGameId;
      betArg = args[1];
    } else {
      const mapped = CMD_ALIASES[head] || head;
      if (pluginMap.has(mapped)) targetGameId = mapped;
    }

    if (!targetGameId || !pluginMap.has(targetGameId)) {
      simSendMessage(chatCtx.chatId, { text: 'Unknown command or game "' + head + '". Use /play to list games.' });
      return;
    }

    const plugin = pluginMap.get(targetGameId);
    let bet = plugin.minBet;
    if (betArg !== undefined) {
      const parsedBet = Number(betArg);
      if (!Number.isSafeInteger(parsedBet)) {
        simSendMessage(chatCtx.chatId, { text: 'Invalid bet. Usage: /play ' + plugin.id + ' <' + plugin.minBet + '–' + plugin.maxBet + '>' });
        return;
      }
      bet = parsedBet;
    }

    if (chatType === 'dm') {
      const res = createSoloRoom({ gameId: plugin.id, tgId: actor.tgId, bet });
      if (!res.ok) simSendMessage(chatCtx.chatId, { text: formatRoomReason(res.reason) });
    } else {
      const res = createGroupLobby({ gameId: plugin.id, hostTgId: actor.tgId, chatId: chatCtx.chatId, bet });
      if (!res.ok) simSendMessage(chatCtx.chatId, { text: formatRoomReason(res.reason) });
    }
  }

  function runCallback({ actorId, chatType, messageId, data }) {
    const actor = DEMO_ACTORS.find((a) => a.tgId === Number(actorId)) || DEMO_ACTORS[0];
    const chatCtx = resolveChatContext(actor.tgId, chatType);
    ensureUser({ tgId: actor.tgId, firstName: actor.firstName, username: actor.username, startedDm: chatCtx.tgChatType === 'private' });
    if (chatType === 'group') dbMem.groupMembers.add(actor.tgId);

    const str = String(data || '');
    if (str.startsWith('h:')) {
      handleHomeAction({ chatId: chatCtx.chatId, tgId: actor.tgId, messageId, action: str });
      return;
    }
    if (str.startsWith('r:')) {
      const parts = str.split(':');
      const op = parts[1];
      const roomId = parts[2];
      if (!roomId) return pushToast('Invalid room action.', true);
      if (op === 'j') {
        const res = joinLobby({ roomId, tgId: actor.tgId });
        pushToast(res.ok ? 'Joined lobby!' : formatRoomReason(res.reason), !res.ok);
      } else if (op === 's') {
        const res = startRoom({ roomId, actorTgId: actor.tgId });
        pushToast(res.ok ? 'Game started!' : formatRoomReason(res.reason), !res.ok);
      } else if (op === 'l') {
        const res = leaveLobby({ roomId, tgId: actor.tgId });
        pushToast(res.ok ? (res.cancelled ? 'Lobby cancelled and refunded.' : 'Left lobby.') : formatRoomReason(res.reason), !res.ok);
      } else if (op === 'r') {
        const res = retryRoom({ roomId, tgId: actor.tgId });
        pushToast(res.ok ? (res.room.mode === 'group' ? 'New lobby created!' : 'New round started!') : formatRoomReason(res.reason), !res.ok);
      }
      return;
    }
    if (str.startsWith('g:')) {
      const firstSep = str.indexOf(':');
      const secondSep = str.indexOf(':', firstSep + 1);
      if (secondSep === -1) return pushToast('Invalid game action.', true);
      const roomId = str.slice(firstSep + 1, secondSep);
      const action = str.slice(secondSep + 1);
      const res = handleRoomAction({ roomId, tgId: actor.tgId, action });
      if (res.ok) {
        pushToast(res.finished ? 'Round settled!' : 'Move recorded.', false);
      } else {
        pushToast(res.error === 'insufficient_funds' ? 'Not enough credits for this bet.' : (res.error || formatRoomReason(res.reason)), true);
      }
      return;
    }
    if (str.startsWith('p:')) {
      const parts = str.split(':');
      const gameId = parts[1];
      const plugin = pluginMap.get(gameId);
      if (!plugin) return pushToast('Game not found.', true);
      const parsedBet = parts[2] != null && parts[2] !== '' ? Number(parts[2]) : plugin.minBet;
      const bet = Number.isSafeInteger(parsedBet) ? parsedBet : plugin.minBet;
      if (chatType === 'group') {
        const res = createGroupLobby({ gameId: plugin.id, hostTgId: actor.tgId, chatId: chatCtx.chatId, bet });
        pushToast(res.ok ? (plugin.emoji + ' ' + plugin.name + ' lobby opened!') : formatRoomReason(res.reason), !res.ok);
      } else {
        const res = createSoloRoom({ gameId: plugin.id, tgId: actor.tgId, bet });
        pushToast(res.ok ? (plugin.emoji + ' ' + plugin.name + ' played!') : formatRoomReason(res.reason), !res.ok);
      }
      return;
    }
    pushToast('Unknown action.', true);
  }

  function seedSimulator() {
    dbMem.users.clear();
    dbMem.ledger = [];
    dbMem.ledgerSeq = 0;
    dbMem.opKeys.clear();
    dbMem.rooms.clear();
    dbMem.roomPlayers.clear();
    dbMem.groupMembers.clear();
    dbMem.chats.clear();
    dbMem.messageSeq = 0;
    dbMem.lastToast = null;

    for (const actor of DEMO_ACTORS) {
      dbMem.groupMembers.add(actor.tgId);
      runCommand({ actorId: actor.tgId, chatType: 'dm', text: '/start', recordEcho: false });
    }
    dbMem.lastToast = null;
  }

  function getStatePayload(actorIdParam, chatTypeParam) {
    const rawActor = Number(actorIdParam);
    const actor = DEMO_ACTORS.find((a) => a.tgId === rawActor) || DEMO_ACTORS[0];
    const chatType = chatTypeParam === 'group' ? 'group' : 'dm';
    const chatCtx = resolveChatContext(actor.tgId, chatType);

    const actors = DEMO_ACTORS.map((a) => {
      const row = dbMem.users.get(a.tgId);
      return {
        tgId: a.tgId,
        firstName: row?.firstName || a.firstName,
        username: row?.username || a.username,
        isAdmin: a.isAdmin,
        balance: row?.balance ?? 0,
      };
    });

    const ledger = dbMem.ledger
      .filter((e) => e.tgId === actor.tgId)
      .slice(-20)
      .reverse();

    const games = _plugins.map((g) => ({
      id: g.id,
      name: g.name,
      emoji: g.emoji,
      kind: g.kind,
      minPlayers: g.minPlayers,
      maxPlayers: g.maxPlayers,
      minBet: g.minBet,
      maxBet: g.maxBet,
      cashoutEligible: g.cashoutEligible,
    }));

    return {
      actorId: actor.tgId,
      chatType,
      chatId: chatCtx.chatId,
      groupChatId: GROUP_CHAT_ID,
      groupTitle: GROUP_TITLE,
      actors,
      messages: getChatMessages(chatCtx.chatId),
      ledger,
      games,
      lastToast: dbMem.lastToast,
    };
  }

  /* ===== 5. UI Controller (Persistent Animated Widget Iframes) ===== */
  const PALETTES = {
    light: {
      bg_color: '#ffffff', text_color: '#000000', hint_color: '#707579', link_color: '#3390ec',
      button_color: '#3390ec', button_text_color: '#ffffff', secondary_bg_color: '#f1f1f4',
      accent_text_color: '#3390ec', subtitle_text_color: '#707579', destructive_text_color: '#e53935',
      section_bg_color: '#ffffff', section_header_text_color: '#3390ec',
      section_separator_color: '#e7e7e7', header_bg_color: '#ffffff', bottom_bar_bg_color: '#ffffff'
    },
    dark: {
      bg_color: '#182533', text_color: '#f5f5f5', hint_color: '#708499', link_color: '#6ab3f3',
      button_color: '#5288c1', button_text_color: '#ffffff', secondary_bg_color: '#232e3c',
      accent_text_color: '#6ab2f2', subtitle_text_color: '#708499', destructive_text_color: '#ef5b5b',
      section_bg_color: '#182533', section_header_text_color: '#6ab3f3',
      section_separator_color: '#0f1923', header_bg_color: '#17212b', bottom_bar_bg_color: '#17212b'
    }
  };

  const state = {
    actorId: 1001,
    chatType: 'dm',
    bet: 25,
    theme: 'dark',
    data: null,
    selectedMsgKey: null,
    lastToastTs: 0,
    haptics: [],
    renderedKeys: new Map(),
    stickToBottom: true
  };

  const els = {
    actorPills: document.getElementById('actorPills'),
    activeActorTag: document.getElementById('activeActorTag'),
    chatDmBtn: document.getElementById('chatDmBtn'),
    chatGroupBtn: document.getElementById('chatGroupBtn'),
    betRow: document.getElementById('betRow'),
    betTag: document.getElementById('betTag'),
    gamesGrid: document.getElementById('gamesGrid'),
    gameCountTag: document.getElementById('gameCountTag'),
    chatScroll: document.getElementById('chatScroll'),
    peerAvatar: document.getElementById('peerAvatar'),
    peerTitle: document.getElementById('peerTitle'),
    peerSub: document.getElementById('peerSub'),
    toastBanner: document.getElementById('toastBanner'),
    cmdForm: document.getElementById('cmdForm'),
    cmdInput: document.getElementById('cmdInput'),
    themeBtn: document.getElementById('themeBtn'),
    chatDataBytes: document.getElementById('chatDataBytes'),
    inspWidgetMeta: document.getElementById('inspWidgetMeta'),
    chatDataJson: document.getElementById('chatDataJson'),
    hapticFeed: document.getElementById('hapticFeed'),
    hapticCount: document.getElementById('hapticCount'),
    ledgerOwner: document.getElementById('ledgerOwner'),
    ledgerList: document.getElementById('ledgerList')
  };

  let toastTimer = null;
  function showToast(text, isAlert) {
    if (!text) return;
    els.toastBanner.textContent = text;
    els.toastBanner.className = 'toast-banner show' + (isAlert ? ' alert' : '');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toastBanner.className = 'toast-banner';
    }, 2600);
  }

  function buildWidgetSrcdoc(widgetHtml, chatDataStr, scheme, msgKey, chatType, actor) {
    const palette = PALETTES[scheme] || PALETTES.dark;
    const initJson = JSON.stringify({
      chatData: chatDataStr,
      scheme,
      vars: palette,
      msgKey,
      chatType: chatType === 'group' ? 'supergroup' : 'private',
      viewer: { id: actor ? actor.tgId : 1001, first_name: actor ? actor.firstName : 'Player' }
    }).replace(/</g, '\\u003c');

    const shim =
      '<!doctype html><html><head><meta charset="utf-8" />' +
      '<style id="tg-sim-vars"></style>' +
      '<style>@layer tg-defaults{html{font-family:system-ui,sans-serif;font-size:15px;line-height:1.35;color:var(--tg-theme-text-color);}body{margin:8px 12px;padding:0;overflow:hidden;}a{color:var(--tg-theme-link-color);}}</style>' +
      '<script>(function(){' +
      'var init=' + initJson + ';' +
      'var handlers={};' +
      'function applyTheme(sc,pal){' +
        'var root=document.documentElement;var s="";' +
        'for(var k in pal){if(Object.prototype.hasOwnProperty.call(pal,k)){s+="--tg-theme-"+k.replace(/_/g,"-")+":"+pal[k]+";";}}' +
        's+="--tg-color-scheme:"+sc+";--tg-text-font-size:15px;--tg-text-line-height:1.35;--tg-button-bg:"+pal.button_color+";--tg-button-text:"+pal.button_text_color+";--tg-button-radius:8px;color-scheme:"+sc+";";' +
        'var el=document.getElementById("tg-sim-vars");' +
        'if(el)el.textContent=":root{"+s+"}html{background:var(--tg-theme-bg-color);}";' +
        'root.style.colorScheme=sc;' +
      '}' +
      'applyTheme(init.scheme,init.vars);' +
      'function postParent(payload){try{window.parent.postMessage(payload,"*");}catch(e){}}' +
      'function reportHeight(){' +
        'var b=document.body;if(!b)return;' +
        'var cs=getComputedStyle(b);' +
        'var mh=(parseFloat(cs.marginTop)||0)+(parseFloat(cs.marginBottom)||0);' +
        'var h=Math.max(Math.ceil(b.getBoundingClientRect().height+mh),Math.ceil(b.scrollHeight+mh));' +
        'if(h>0)postParent({type:"tg_widget_resize",msgKey:init.msgKey,height:Math.min(600,h)});' +
      '}' +
      'function fire(name){' +
        'var list=handlers[name]||[];' +
        'for(var i=0;i<list.length;i++){try{list[i]();}catch(e){}}' +
        'setTimeout(reportHeight,20);setTimeout(reportHeight,120);' +
      '}' +
      'window.TelegramWidget={' +
        'profile:1,' +
        'isProfileAtLeast:function(n){return typeof n==="number"&&n<=1;},' +
        'colorScheme:init.scheme,' +
        'themeParams:init.vars,' +
        'isActive:true,isPreview:false,isForward:false,' +
        'chatType:init.chatType,' +
        'viewer:init.viewer,' +
        'chatData:init.chatData,' +
        'publicData:null,' +
        'wallet:null,' +
        'contentSafeAreaInset:{top:0,right:0,bottom:0,left:0,cornerLeft:0,cornerRight:0},' +
        'HapticFeedback:{' +
          'impactOccurred:function(st){postParent({type:"tg_haptic",msgKey:init.msgKey,kind:"impact",detail:String(st||"light")});return this;},' +
          'notificationOccurred:function(tp){postParent({type:"tg_haptic",msgKey:init.msgKey,kind:"notify",detail:String(tp||"success")});return this;},' +
          'selectionChanged:function(){postParent({type:"tg_haptic",msgKey:init.msgKey,kind:"select",detail:"changed"});return this;}' +
        '},' +
        'onEvent:function(t,f){if(typeof f==="function"){handlers[t]=handlers[t]||[];handlers[t].push(f);}},' +
        'offEvent:function(t,f){if(handlers[t])handlers[t]=handlers[t].filter(function(g){return g!==f;});},' +
        'ready:function(){reportHeight();setTimeout(reportHeight,50);},' +
        'setResizeAnchor:function(){},' +
        'watchPublicData:function(){},unwatchPublicData:function(){},' +
        'openLink:function(){},openTelegramLink:function(){},copyText:function(){},' +
        'request:function(){return Promise.resolve({result:null});}' +
      '};' +
      'window.addEventListener("message",function(ev){' +
        'var d=ev.data;if(!d||typeof d!=="object")return;' +
        'if(d.type==="tg_chat_data"){' +
          'window.TelegramWidget.chatData=d.chatData;' +
          'fire("chatDataChanged");' +
        '}else if(d.type==="tg_theme"){' +
          'var v=d.vars||d.palette;' +
          'window.TelegramWidget.colorScheme=d.scheme;' +
          'window.TelegramWidget.themeParams=v;' +
          'applyTheme(d.scheme,v);' +
          'fire("themeChanged");' +
        '}' +
      '});' +
      'window.addEventListener("load",function(){' +
        'reportHeight();' +
        'if(typeof ResizeObserver!=="undefined"&&document.body){' +
          'new ResizeObserver(function(){reportHeight();}).observe(document.body);' +
        '}' +
      '});' +
      '})();<\\/script></head><body>';

    return shim + widgetHtml + '</body></html>';
  }

  window.addEventListener('message', (ev) => {
    const d = ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'tg_widget_resize' && d.msgKey) {
      const entry = state.renderedKeys.get(d.msgKey);
      if (entry && entry.iframe) {
        entry.iframe.style.height = Math.max(80, Math.min(600, Number(d.height) || 160)) + 'px';
        if (state.stickToBottom) {
          els.chatScroll.scrollTop = els.chatScroll.scrollHeight;
        }
      }
    } else if (d.type === 'tg_haptic') {
      state.haptics.unshift({
        kind: d.kind,
        detail: d.detail,
        ts: new Date().toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
      });
      if (state.haptics.length > 20) state.haptics.length = 20;
      renderHaptics();
    }
  });

  function renderHaptics() {
    els.hapticCount.textContent = String(state.haptics.length);
    if (state.haptics.length === 0) {
      const span = document.createElement('span');
      span.className = 'muted-txt';
      span.textContent = 'Waiting for widget haptic events...';
      els.hapticFeed.replaceChildren(span);
      return;
    }
    const frag = document.createDocumentFragment();
    for (let i = 0; i < state.haptics.length; i++) {
      const h = state.haptics[i];
      const span = document.createElement('span');
      span.className = 'haptic-pill';
      span.textContent = h.kind + ':' + h.detail + ' · ' + h.ts;
      frag.appendChild(span);
    }
    els.hapticFeed.replaceChildren(frag);
  }

  function renderKeyboard(container, replyMarkup, messageId) {
    const rows = replyMarkup && Array.isArray(replyMarkup.inline_keyboard) ? replyMarkup.inline_keyboard : [];
    if (rows.length === 0) {
      container.replaceChildren();
      container.style.display = 'none';
      return;
    }
    container.style.display = 'flex';
    const frag = document.createDocumentFragment();
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      if (!Array.isArray(row) || row.length === 0) continue;
      const rowEl = document.createElement('div');
      rowEl.className = 'ik-row';
      for (let c = 0; c < row.length; c++) {
        const btn = row[c];
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ik-btn' + (btn.style ? ' ' + btn.style : '');
        b.textContent = btn.text || 'Button';
        b.addEventListener('click', () => {
          if (btn.url) {
            const m = String(btn.url).match(/[?&]start=([^&#]+)/);
            if (m && m[1]) {
              const startParam = decodeURIComponent(m[1]);
              state.chatType = 'dm';
              syncSidebarControls();
              sendCommand('/start ' + startParam);
            } else {
              showToast('External link: ' + btn.url, false);
            }
            return;
          }
          if (btn.callback_data) {
            sendCallback(messageId, btn.callback_data);
          }
        });
        rowEl.appendChild(b);
      }
      frag.appendChild(rowEl);
    }
    container.replaceChildren(frag);
  }

  function renderRichOrText(bodyEl, msg) {
    if (msg.richMessage && Array.isArray(msg.richMessage.blocks)) {
      bodyEl.className = 'rich-card';
      const frag = document.createDocumentFragment();
      for (let i = 0; i < msg.richMessage.blocks.length; i++) {
        const blk = msg.richMessage.blocks[i];
        const d = document.createElement('div');
        if (blk.type === 'heading') d.className = 'rich-h';
        else if (blk.type === 'footer') d.className = 'rich-f';
        else d.className = 'rich-p';
        d.textContent = blk.text || '';
        frag.appendChild(d);
      }
      bodyEl.replaceChildren(frag);
      return;
    }
    bodyEl.className = 'text-body';
    bodyEl.textContent = msg.text || '';
  }

  function renderInspector(messages) {
    let target = null;
    if (state.selectedMsgKey) {
      for (let i = 0; i < messages.length; i++) {
        const m = messages[i];
        if (m.type === 'widget' && (m.chatId + ':' + m.messageId) === state.selectedMsgKey) {
          target = m;
          break;
        }
      }
    }
    if (!target) {
      for (let j = messages.length - 1; j >= 0; j--) {
        if (messages[j].type === 'widget') {
          target = messages[j];
          state.selectedMsgKey = target.chatId + ':' + target.messageId;
          break;
        }
      }
    }
    if (!target) {
      els.inspWidgetMeta.textContent = 'No widget in current chat';
      els.chatDataBytes.textContent = '0 / 1,024 B';
      els.chatDataBytes.className = 'byte-pill';
      els.chatDataJson.textContent = '{}';
      return;
    }

    const raw = target.chatData || '{}';
    const bytes = utf8Encoder.encode(raw).length;
    els.chatDataBytes.textContent = bytes + ' / 1,024 B';
    els.chatDataBytes.className = bytes > 1024 ? 'byte-pill warn' : 'byte-pill';
    els.inspWidgetMeta.textContent = (target.caption || 'Widget') + ' · msg #' + target.messageId + ' · rev ' + target.rev;
    try {
      els.chatDataJson.textContent = JSON.stringify(JSON.parse(raw), null, 2);
    } catch (e) {
      els.chatDataJson.textContent = raw;
    }

    state.renderedKeys.forEach((entry, key) => {
      if (entry.bubble && entry.isWidget) {
        entry.bubble.classList.toggle('selected', key === state.selectedMsgKey);
      }
    });
  }

  function syncSidebarControls() {
    els.chatDmBtn.classList.toggle('active', state.chatType === 'dm');
    els.chatGroupBtn.classList.toggle('active', state.chatType === 'group');
    els.activeActorTag.textContent = String(state.actorId);
    els.betTag.textContent = state.bet + ' credits';
    const betBtns = els.betRow.querySelectorAll('button');
    for (let i = 0; i < betBtns.length; i++) {
      betBtns[i].classList.toggle('active', Number(betBtns[i].dataset.bet) === state.bet);
    }
  }

  function renderAll(payload) {
    state.data = payload;
    state.actorId = payload.actorId;
    state.chatType = payload.chatType;
    syncSidebarControls();

    const actorsFrag = document.createDocumentFragment();
    let activeActor = payload.actors[0];
    for (let i = 0; i < payload.actors.length; i++) {
      const a = payload.actors[i];
      if (a.tgId === payload.actorId) activeActor = a;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pill-btn' + (a.tgId === payload.actorId ? ' active' : '');
      const left = document.createElement('div');
      const nameDiv = document.createElement('div');
      nameDiv.textContent = a.firstName + (a.isAdmin ? ' ★' : '');
      const metaDiv = document.createElement('div');
      metaDiv.className = 'pill-meta';
      metaDiv.textContent = '@' + a.username + ' · ' + a.tgId;
      left.appendChild(nameDiv);
      left.appendChild(metaDiv);
      const right = document.createElement('div');
      right.className = 'pill-bal';
      right.textContent = Number(a.balance || 0).toLocaleString();
      b.appendChild(left);
      b.appendChild(right);
      b.addEventListener('click', () => {
        state.actorId = a.tgId;
        state.selectedMsgKey = null;
        refreshState();
      });
      actorsFrag.appendChild(b);
    }
    els.actorPills.replaceChildren(actorsFrag);

    if (payload.chatType === 'group') {
      els.peerAvatar.textContent = 'HR';
      els.peerTitle.textContent = payload.groupTitle;
      els.peerSub.textContent = 'Group ' + payload.chatId + ' · acting as ' + activeActor.firstName;
    } else {
      els.peerAvatar.textContent = 'N';
      els.peerTitle.textContent = 'nocasino_bot';
      els.peerSub.textContent = 'Private DM · ' + activeActor.firstName + ' (' + activeActor.balance + ' cr)';
    }

    if (els.gamesGrid.childElementCount === 0 && Array.isArray(payload.games)) {
      els.gameCountTag.textContent = String(payload.games.length);
      const gFrag = document.createDocumentFragment();
      for (let g = 0; g < payload.games.length; g++) {
        const game = payload.games[g];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'game-btn';
        const eSpan = document.createElement('span');
        eSpan.textContent = game.emoji;
        const nSpan = document.createElement('span');
        nSpan.textContent = game.name;
        btn.appendChild(eSpan);
        btn.appendChild(nSpan);
        btn.title = '/' + game.id + ' (min ' + game.minBet + ', max ' + game.maxBet + ')';
        btn.addEventListener('click', () => {
          const clamped = Math.max(game.minBet, Math.min(game.maxBet, state.bet));
          sendCommand('/' + game.id + ' ' + clamped);
        });
        gFrag.appendChild(btn);
      }
      els.gamesGrid.replaceChildren(gFrag);
    }

    const messages = payload.messages || [];
    const activeKeys = new Set();
    let addedNew = false;

    for (let m = 0; m < messages.length; m++) {
      const msg = messages[m];
      const key = msg.chatId + ':' + msg.messageId;
      activeKeys.add(key);
      const existing = state.renderedKeys.get(key);

      if (!existing) {
        addedNew = true;
        const wrap = document.createElement('div');
        wrap.className = 'msg-wrap ' + (msg.type === 'user' ? 'user' : 'bot');
        wrap.dataset.key = key;

        const bubble = document.createElement('div');
        bubble.className = 'bubble' + (msg.type === 'widget' ? ' widget-bubble' : '');

        const entry = {
          wrap,
          bubble,
          rev: msg.rev || 1,
          lastChatData: msg.chatData || '',
          isWidget: msg.type === 'widget',
          iframe: null,
          captionEl: null,
          bodyEl: null,
          kbdEl: null,
        };

        if (msg.type === 'widget') {
          const iframe = document.createElement('iframe');
          iframe.className = 'widget-frame';
          iframe.setAttribute('sandbox', 'allow-scripts');
          iframe.srcdoc = buildWidgetSrcdoc(msg.html, msg.chatData, state.theme, key, payload.chatType, activeActor);
          bubble.appendChild(iframe);
          entry.iframe = iframe;

          const cap = document.createElement('div');
          cap.className = 'widget-caption';
          const cLeft = document.createElement('span');
          cLeft.textContent = msg.caption || 'Widget';
          const cRight = document.createElement('span');
          cRight.textContent = 'rev ' + (msg.rev || 1);
          cap.appendChild(cLeft);
          cap.appendChild(cRight);
          cap.addEventListener('click', () => {
            state.selectedMsgKey = key;
            renderInspector(state.data ? state.data.messages : []);
          });
          bubble.appendChild(cap);
          entry.captionEl = cap;
          state.selectedMsgKey = key;
        } else if (msg.type === 'user') {
          const snd = document.createElement('div');
          snd.className = 'user-sender';
          snd.textContent = msg.fromName || 'Player';
          const ut = document.createElement('div');
          ut.textContent = msg.text || '';
          bubble.appendChild(snd);
          bubble.appendChild(ut);
        } else if (msg.type === 'dice') {
          const db = document.createElement('div');
          db.className = 'dice-bubble';
          const dg = document.createElement('div');
          dg.className = 'dice-glyph';
          dg.textContent = msg.emoji || '🎲';
          const infoDiv = document.createElement('div');
          const dv = document.createElement('div');
          dv.className = 'dice-val';
          dv.textContent = 'Value: ' + msg.value;
          const ds = document.createElement('div');
          ds.className = 'dice-sub';
          ds.textContent = 'Telegram Dice Sticker';
          infoDiv.appendChild(dv);
          infoDiv.appendChild(ds);
          db.appendChild(dg);
          db.appendChild(infoDiv);
          bubble.appendChild(db);
        } else {
          const bodyEl = document.createElement('div');
          renderRichOrText(bodyEl, msg);
          bubble.appendChild(bodyEl);
          entry.bodyEl = bodyEl;
        }

        wrap.appendChild(bubble);

        if (msg.type !== 'user' && msg.type !== 'dice') {
          const kbdEl = document.createElement('div');
          kbdEl.className = 'ik-box';
          renderKeyboard(kbdEl, msg.replyMarkup, msg.messageId);
          wrap.appendChild(kbdEl);
          entry.kbdEl = kbdEl;
        }

        els.chatScroll.appendChild(wrap);
        state.renderedKeys.set(key, entry);
      } else if ((msg.rev || 1) !== existing.rev) {
        existing.rev = msg.rev || 1;
        if (existing.isWidget) {
          if (msg.chatData !== existing.lastChatData) {
            existing.lastChatData = msg.chatData || '';
            if (existing.iframe && existing.iframe.contentWindow) {
              existing.iframe.contentWindow.postMessage({ type: 'tg_chat_data', chatData: msg.chatData }, '*');
            }
          }
          if (existing.captionEl) {
            existing.captionEl.firstChild.textContent = msg.caption || 'Widget';
            existing.captionEl.lastChild.textContent = 'rev ' + existing.rev;
          }
          state.selectedMsgKey = key;
        } else if (existing.bodyEl) {
          renderRichOrText(existing.bodyEl, msg);
        }
        if (existing.kbdEl) {
          renderKeyboard(existing.kbdEl, msg.replyMarkup, msg.messageId);
        }
      }
    }

    const toRemove = [];
    state.renderedKeys.forEach((entry, key) => {
      if (!activeKeys.has(key)) {
        entry.wrap.remove();
        toRemove.push(key);
      }
    });
    for (let r = 0; r < toRemove.length; r++) state.renderedKeys.delete(toRemove[r]);

    if (addedNew) {
      state.stickToBottom = true;
      els.chatScroll.scrollTop = els.chatScroll.scrollHeight;
    }

    if (payload.lastToast && payload.lastToast.ts !== state.lastToastTs) {
      state.lastToastTs = payload.lastToast.ts;
      if (payload.lastToast.text) showToast(payload.lastToast.text, payload.lastToast.showAlert);
    }

    renderInspector(messages);

    els.ledgerOwner.textContent = activeActor.firstName;
    const ledger = payload.ledger || [];
    if (ledger.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'muted-txt';
      empty.textContent = 'No ledger entries';
      els.ledgerList.replaceChildren(empty);
    } else {
      const lFrag = document.createDocumentFragment();
      for (let l = 0; l < ledger.length; l++) {
        const le = ledger[l];
        const row = document.createElement('div');
        row.className = 'ledger-row';
        const leftDiv = document.createElement('div');
        const noteEl = document.createElement('div');
        noteEl.className = 'ledger-note';
        noteEl.textContent = le.note || le.kind;
        const subEl = document.createElement('div');
        subEl.className = 'ledger-sub';
        subEl.textContent = le.kind + ' · ' + le.eligibility + (le.refId ? ' · #' + le.refId : '');
        leftDiv.appendChild(noteEl);
        leftDiv.appendChild(subEl);

        const rightDiv = document.createElement('div');
        rightDiv.className = 'ledger-delta ' + (le.delta >= 0 ? 'pos' : 'neg');
        const dTxt = document.createElement('div');
        dTxt.textContent = (le.delta > 0 ? '+' : '') + le.delta;
        const balTxt = document.createElement('div');
        balTxt.className = 'ledger-sub';
        balTxt.textContent = 'bal ' + le.balanceAfter;
        rightDiv.appendChild(dTxt);
        rightDiv.appendChild(balTxt);

        row.appendChild(leftDiv);
        row.appendChild(rightDiv);
        lFrag.appendChild(row);
      }
      els.ledgerList.replaceChildren(lFrag);
    }
  }

  function refreshState() {
    renderAll(getStatePayload(state.actorId, state.chatType));
  }

  function sendCommand(text) {
    const clean = String(text || '').trim();
    if (!clean) return;
    runCommand({ actorId: state.actorId, chatType: state.chatType, text: clean });
    refreshState();
  }

  function sendCallback(messageId, callbackData) {
    runCallback({ actorId: state.actorId, chatType: state.chatType, messageId, data: callbackData });
    refreshState();
  }

  els.chatDmBtn.addEventListener('click', () => {
    state.chatType = 'dm';
    state.selectedMsgKey = null;
    refreshState();
  });
  els.chatGroupBtn.addEventListener('click', () => {
    state.chatType = 'group';
    state.selectedMsgKey = null;
    refreshState();
  });

  const betButtons = els.betRow.querySelectorAll('button');
  for (let b = 0; b < betButtons.length; b++) {
    const btn = betButtons[b];
    btn.addEventListener('click', () => {
      state.bet = Number(btn.dataset.bet) || 25;
      syncSidebarControls();
    });
  }

  document.getElementById('btnHome').addEventListener('click', () => sendCommand('/home'));
  document.getElementById('btnTop').addEventListener('click', () => sendCommand('/top'));
  document.getElementById('btnReset').addEventListener('click', () => {
    state.renderedKeys.forEach((entry) => entry.wrap.remove());
    state.renderedKeys.clear();
    state.selectedMsgKey = null;
    state.haptics = [];
    renderHaptics();
    seedSimulator();
    refreshState();
    showToast('Simulator reset', false);
  });

  document.getElementById('clearInspectBtn').addEventListener('click', () => {
    state.selectedMsgKey = null;
    if (state.data) renderInspector(state.data.messages || []);
    els.chatScroll.scrollTop = els.chatScroll.scrollHeight;
  });

  els.themeBtn.addEventListener('click', () => {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', state.theme);
    els.themeBtn.textContent = state.theme === 'dark' ? '☀️ Light' : '🌙 Dark';
    const vars = PALETTES[state.theme];
    state.renderedKeys.forEach((entry) => {
      if (entry.isWidget && entry.iframe && entry.iframe.contentWindow) {
        entry.iframe.contentWindow.postMessage({ type: 'tg_theme', scheme: state.theme, vars }, '*');
      }
    });
  });

  els.cmdForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = els.cmdInput.value;
    if (!val.trim()) return;
    els.cmdInput.value = '';
    sendCommand(val);
  });

  els.chatScroll.addEventListener('scroll', () => {
    const gap = els.chatScroll.scrollHeight - els.chatScroll.scrollTop - els.chatScroll.clientHeight;
    state.stickToBottom = gap < 48;
  });

  seedSimulator();
  refreshState();
})();
</script>
</body>
</html>
`;
}

function main() {
  const outArg = process.argv[2];
  const outPath = outArg
    ? path.resolve(outArg)
    : path.join(ROOT, 'dist/nocasino-widget-simulator.html');

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const html = buildStandaloneHtml();
  fs.writeFileSync(outPath, html, 'utf8');
  const bytes = Buffer.byteLength(html, 'utf8');
  console.log(`[export-standalone-simulator] wrote ${outPath} (${bytes} bytes)`);
}

main();
