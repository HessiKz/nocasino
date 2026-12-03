import fs from 'node:fs';
import path from 'node:path';
import { HTML as HOME_HTML, ZLIB_BYTES as HOME_ZLIB } from 'lib/widgets/home';
import { HTML as POKER_HTML, ZLIB_BYTES as POKER_ZLIB } from 'lib/widgets/poker';
import { HTML as BLACKJACK_HTML, ZLIB_BYTES as BLACKJACK_ZLIB } from 'lib/widgets/blackjack';
import { HTML as DICE_HTML, ZLIB_BYTES as DICE_ZLIB } from 'lib/widgets/dice';
import { HTML as SLOTS_HTML, ZLIB_BYTES as SLOTS_ZLIB } from 'lib/widgets/slots';
import { HTML as FLIP_HTML, ZLIB_BYTES as FLIP_ZLIB } from 'lib/widgets/selftest-flip';
import { HTML as ROULETTE_HTML, ZLIB_BYTES as ROULETTE_ZLIB } from 'lib/widgets/roulette';
import { HTML as PLINKO_HTML, ZLIB_BYTES as PLINKO_ZLIB } from 'lib/widgets/plinko';
import { HTML as CRASH_HTML, ZLIB_BYTES as CRASH_ZLIB } from 'lib/widgets/crash';
import { HTML as MINES_HTML, ZLIB_BYTES as MINES_ZLIB } from 'lib/widgets/mines';
import { HTML as CHICKEN_HTML, ZLIB_BYTES as CHICKEN_ZLIB } from 'lib/widgets/chicken';
import { HTML as TREASURE_HTML, ZLIB_BYTES as TREASURE_ZLIB } from 'lib/widgets/treasure';
import { HTML as SAFE_HTML, ZLIB_BYTES as SAFE_ZLIB } from 'lib/widgets/safe';
import { HTML as HILO_HTML, ZLIB_BYTES as HILO_ZLIB } from 'lib/widgets/hilo';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

const WIDGET_ENTRIES = [
  { key: 'home', constName: 'HOME_HTML', label: 'Home', html: HOME_HTML, zlib: HOME_ZLIB },
  { key: 'roulette', constName: 'ROULETTE_HTML', label: 'Roulette', html: ROULETTE_HTML, zlib: ROULETTE_ZLIB },
  { key: 'plinko', constName: 'PLINKO_HTML', label: 'Plinko', html: PLINKO_HTML, zlib: PLINKO_ZLIB },
  { key: 'crash', constName: 'CRASH_HTML', label: 'Crash', html: CRASH_HTML, zlib: CRASH_ZLIB },
  { key: 'mines', constName: 'MINES_HTML', label: 'Mines', html: MINES_HTML, zlib: MINES_ZLIB },
  { key: 'chicken', constName: 'CHICKEN_HTML', label: 'Chicken', html: CHICKEN_HTML, zlib: CHICKEN_ZLIB },
  { key: 'treasure', constName: 'TREASURE_HTML', label: 'Treasure', html: TREASURE_HTML, zlib: TREASURE_ZLIB },
  { key: 'safe', constName: 'SAFE_HTML', label: 'Safe', html: SAFE_HTML, zlib: SAFE_ZLIB },
  { key: 'hilo', constName: 'HILO_HTML', label: 'Hi-Lo', html: HILO_HTML, zlib: HILO_ZLIB },
  { key: 'blackjack', constName: 'BLACKJACK_HTML', label: 'BJ', html: BLACKJACK_HTML, zlib: BLACKJACK_ZLIB },
  { key: 'poker', constName: 'POKER_HTML', label: 'Poker', html: POKER_HTML, zlib: POKER_ZLIB },
  { key: 'dice', constName: 'DICE_HTML', label: 'Dice', html: DICE_HTML, zlib: DICE_ZLIB },
  { key: 'slots', constName: 'SLOTS_HTML', label: 'Slots', html: SLOTS_HTML, zlib: SLOTS_ZLIB },
  { key: '_selftest_flip', constName: 'FLIP_HTML', label: 'Flip', html: FLIP_HTML, zlib: FLIP_ZLIB },
];

const PLUGIN_SPECS = [
  { id: 'dice', file: 'lib/games/dice.js', varName: 'dicePlugin', htmlConst: 'DICE_HTML' },
  { id: 'slots', file: 'lib/games/slots.js', varName: 'slotsPlugin', htmlConst: 'SLOTS_HTML' },
  { id: 'blackjack', file: 'lib/games/blackjack.js', varName: 'blackjackPlugin', htmlConst: 'BLACKJACK_HTML' },
  { id: 'poker', file: 'lib/games/poker.js', varName: 'pokerPlugin', htmlConst: 'POKER_HTML' },
  { id: 'roulette', file: 'lib/games/roulette.js', varName: 'roulettePlugin', htmlConst: 'ROULETTE_HTML' },
  { id: 'plinko', file: 'lib/games/plinko.js', varName: 'plinkoPlugin', htmlConst: 'PLINKO_HTML' },
  { id: 'crash', file: 'lib/games/crash.js', varName: 'crashPlugin', htmlConst: 'CRASH_HTML' },
  { id: 'mines', file: 'lib/games/mines.js', varName: 'minesPlugin', htmlConst: 'MINES_HTML' },
  { id: 'chicken', file: 'lib/games/chicken.js', varName: 'chickenPlugin', htmlConst: 'CHICKEN_HTML' },
  { id: 'treasure', file: 'lib/games/treasure.js', varName: 'treasurePlugin', htmlConst: 'TREASURE_HTML' },
  { id: 'safe', file: 'lib/games/safe.js', varName: 'safePlugin', htmlConst: 'SAFE_HTML' },
  { id: 'hilo', file: 'lib/games/hilo.js', varName: 'hiloPlugin', htmlConst: 'HILO_HTML' },
  { id: '_selftest_flip', file: 'lib/games/selftest-flip.js', varName: 'selftestFlipPlugin', htmlConst: 'SELFTEST_FLIP_HTML' },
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

function buildWidgetConstantsScript() {
  const decls = WIDGET_ENTRIES.map((w) => {
    const safeLit = escapeScriptClose(JSON.stringify(w.html));
    return `  const ${w.constName} = ${safeLit};`;
  }).join('\n');

  const zlibObj = WIDGET_ENTRIES.map((w) => `    ${JSON.stringify(w.key)}: ${w.zlib}`).join(',\n');

  return `${decls}
  const WIDGET_ZLIB_BYTES = {
${zlibObj}
  };
  const WIDGET_HTML_BY_KEY = {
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
    _selftest_flip: FLIP_HTML
  };`;
}

function buildBundledModulesScript() {
  const configIIFE = compileModuleToIIFE('lib/config.js');
  const sanitizeIIFE = compileModuleToIIFE(
    'lib/sanitize.js',
    'const WIDGET_DATA_MAX_BYTES = _cfg.WIDGET_DATA_MAX_BYTES;\n',
  );
  const fairnessIIFE = compileModuleToIIFE('lib/fairness.js');

  const pluginBlocks = PLUGIN_SPECS.map((spec) => {
    const iife = compileModuleToIIFE(
      spec.file,
      `const { sanitizeWidgetText, assertWidgetDataSize, escapeHtml } = _san;\nconst ${spec.htmlConst} = WIDGET_HTML_BY_KEY[${JSON.stringify(spec.id)}];\n`,
    );
    return `  _plugins.push((${iife}).${spec.varName});`;
  }).join('\n');

  return `  const _cfg = ${configIIFE};
  const _san = ${sanitizeIIFE};
  const _fair = ${fairnessIIFE};
  const _plugins = [];
${pluginBlocks}`;
}

function buildZlibSummaryHtml() {
  return WIDGET_ENTRIES.map((w) => {
    return `<span class="z-chip"><b>${w.label}</b> ${w.zlib}B</span>`;
  }).join('');
}

function buildSimulatorHtml() {
  const widgetConstsScript = buildWidgetConstantsScript();
  const bundledModules = buildBundledModulesScript();
  const zlibChips = buildZlibSummaryHtml();

  return `<!doctype html>
<html lang="en" data-widget-theme="dark">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>nocasino · Canonical Widget Simulator (All 14 Widgets)</title>
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: var(--background, #0f172a);
    color: var(--foreground, #f1f5f9);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, system-ui, sans-serif;
    font-size: 13px;
    line-height: 1.4;
  }
  .sim-shell {
    max-width: 1120px;
    margin: 0 auto;
    padding: 14px 14px 22px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  /* Header */
  .sim-header {
    background: var(--card, #1e293b);
    border: 1px solid var(--card-border, var(--border, #334155));
    border-radius: 14px;
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .sim-header-top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .sim-title-wrap {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .sim-title {
    font-size: 16px;
    font-weight: 800;
    letter-spacing: -0.2px;
  }
  .sim-sub {
    font-size: 11.5px;
    color: var(--muted-foreground, #94a3b8);
  }
  .sim-hdr-stats {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .bal-badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 5px 11px;
    border-radius: 999px;
    background: rgba(34, 197, 94, 0.14);
    border: 1px solid rgba(34, 197, 94, 0.35);
    color: var(--success, #22c55e);
    font-weight: 800;
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
  }
  .zlib-strip {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    align-items: center;
  }
  .z-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 7px;
    border-radius: 6px;
    background: rgba(148, 163, 184, 0.10);
    border: 1px solid var(--card-border, var(--border, #334155));
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10.5px;
    color: var(--muted-foreground, #94a3b8);
    white-space: nowrap;
  }
  .z-chip b {
    color: var(--foreground, #f1f5f9);
    font-weight: 700;
  }

  /* Navigation Tabs */
  .nav-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    background: var(--card, #1e293b);
    border: 1px solid var(--card-border, var(--border, #334155));
    border-radius: 14px;
    padding: 10px;
  }
  .tab-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    padding: 6px 11px;
    border-radius: 9px;
    border: 1px solid var(--card-border, var(--border, #334155));
    background: rgba(148, 163, 184, 0.08);
    color: var(--foreground, #f1f5f9);
    font: inherit;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    flex: 0 0 auto;
    transition: border-color 0.14s ease, background 0.14s ease;
  }
  .tab-btn:hover {
    border-color: var(--primary, #3b82f6);
  }
  .tab-btn.active {
    background: var(--primary, #3b82f6);
    border-color: var(--primary, #3b82f6);
    color: var(--primary-foreground, #ffffff);
  }

  /* Preset Toolbar */
  .preset-toolbar {
    background: var(--card, #1e293b);
    border: 1px solid var(--card-border, var(--border, #334155));
    border-radius: 14px;
    padding: 10px 12px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .toolbar-group {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .toolbar-label {
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.45px;
    color: var(--muted-foreground, #94a3b8);
    margin-right: 2px;
  }
  .tb-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    padding: 6px 10px;
    border-radius: 8px;
    border: 1px solid var(--card-border, var(--border, #334155));
    background: rgba(148, 163, 184, 0.10);
    color: var(--foreground, #f1f5f9);
    font: inherit;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    flex: 0 0 auto;
  }
  .tb-btn:hover {
    border-color: var(--primary, #3b82f6);
  }
  .tb-btn.active {
    background: var(--primary, #3b82f6);
    border-color: var(--primary, #3b82f6);
    color: var(--primary-foreground, #ffffff);
  }
  .tb-btn.success {
    background: rgba(34, 197, 94, 0.18);
    border-color: rgba(34, 197, 94, 0.45);
    color: var(--success, #22c55e);
  }
  .tb-btn.danger {
    background: rgba(239, 68, 68, 0.16);
    border-color: rgba(239, 68, 68, 0.40);
    color: var(--error, #ef4444);
  }

  /* Main Stage Grid */
  .main-grid {
    display: grid;
    grid-template-columns: minmax(348px, 386px) minmax(300px, 1fr);
    gap: 12px;
    align-items: start;
  }
  @media (max-width: 820px) {
    .main-grid {
      grid-template-columns: 1fr;
    }
  }

  /* Telegram Phone Chat Stage */
  .tg-stage {
    background: var(--card, #1e293b);
    border: 1px solid var(--card-border, var(--border, #334155));
    border-radius: 16px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    position: relative;
  }
  .tg-topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 10px 12px;
    border-bottom: 1px solid var(--card-border, var(--border, #334155));
    background: rgba(15, 23, 42, 0.28);
  }
  .tg-peer {
    display: flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
  }
  .tg-avatar {
    width: 32px;
    height: 32px;
    border-radius: 50%;
    background: linear-gradient(135deg, #3b82f6, #6366f1);
    color: #ffffff;
    font-weight: 800;
    font-size: 13px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 auto;
  }
  .tg-peer-title {
    font-weight: 700;
    font-size: 13px;
  }
  .tg-peer-sub {
    font-size: 11px;
    color: var(--muted-foreground, #94a3b8);
  }
  .toast-bar {
    position: absolute;
    bottom: 12px;
    left: 50%;
    transform: translateX(-50%) translateY(6px);
    background: rgba(15, 23, 42, 0.94);
    color: #ffffff;
    border: 1px solid rgba(255, 255, 255, 0.16);
    border-radius: 999px;
    padding: 5px 13px;
    font-size: 11.5px;
    font-weight: 600;
    pointer-events: none;
    opacity: 0;
    transition: opacity 0.18s ease, transform 0.18s ease;
    z-index: 20;
    white-space: nowrap;
  }
  .toast-bar.show {
    opacity: 1;
    transform: translateX(-50%) translateY(0);
  }
  .toast-bar.alert {
    background: rgba(185, 28, 28, 0.96);
  }

  .chat-canvas {
    padding: 12px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    background: rgba(10, 15, 26, 0.35);
  }
  .sticker-step-card {
    width: 100%;
    max-width: 356px;
    background: rgba(59, 130, 246, 0.10);
    border: 1px solid rgba(59, 130, 246, 0.35);
    border-radius: 12px;
    padding: 9px 11px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .sticker-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .sticker-left {
    display: flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
  }
  .sticker-glyph {
    font-size: 26px;
    line-height: 1;
    flex: 0 0 auto;
  }
  .sticker-title {
    font-size: 12px;
    font-weight: 800;
    color: var(--foreground, #f1f5f9);
  }
  .sticker-sub {
    font-size: 11px;
    color: var(--muted-foreground, #94a3b8);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    word-break: break-word;
  }
  .elig-badge {
    display: inline-flex;
    align-items: center;
    padding: 3px 8px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 700;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    white-space: nowrap;
  }
  .elig-badge.verifiable {
    background: rgba(34, 197, 94, 0.16);
    color: var(--success, #22c55e);
    border: 1px solid rgba(34, 197, 94, 0.36);
  }
  .elig-badge.fun_only {
    background: rgba(245, 158, 11, 0.16);
    color: var(--warning, #f59e0b);
    border: 1px solid rgba(245, 158, 11, 0.38);
  }
  .elig-badge.promo {
    background: rgba(59, 130, 246, 0.16);
    color: var(--primary, #3b82f6);
    border: 1px solid rgba(59, 130, 246, 0.38);
  }

  .widget-bubble {
    width: 322px;
    max-width: 100%;
    border-radius: 14px;
    border: 1px solid var(--card-border, var(--border, #334155));
    overflow: hidden;
    background: #182533;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.30);
  }
  html[data-widget-theme="light"] .widget-bubble {
    background: #ffffff;
  }
  .widget-iframe {
    display: block;
    width: 320px;
    height: 360px;
    border: 0;
    background: transparent;
  }
  .widget-caption {
    padding: 6px 10px;
    font-size: 11px;
    color: var(--muted-foreground, #94a3b8);
    border-top: 1px solid var(--card-border, var(--border, #334155));
    display: flex;
    justify-content: space-between;
    gap: 8px;
  }

  /* Inline Keyboard (Telegram Bot API styles only: primary, success, danger, neutral) */
  .ik-box {
    width: 100%;
    max-width: 356px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .ik-row {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .ik-btn {
    flex: 1 1 auto;
    min-width: 0;
    border: 1px solid rgba(148, 163, 184, 0.25);
    border-radius: 9px;
    padding: 7px 9px;
    font: inherit;
    font-size: 12px;
    font-weight: 600;
    color: var(--foreground, #f1f5f9);
    background: rgba(148, 163, 184, 0.14);
    cursor: pointer;
    white-space: nowrap;
    text-align: center;
    transition: transform 0.08s ease, filter 0.12s ease;
  }
  .ik-btn:hover {
    filter: brightness(1.12);
  }
  .ik-btn:active {
    transform: scale(0.98);
  }
  .ik-btn.primary {
    background: rgba(59, 130, 246, 0.26);
    border-color: rgba(59, 130, 246, 0.45);
    color: #93c5fd;
  }
  .ik-btn.success {
    background: rgba(34, 197, 94, 0.22);
    border-color: rgba(34, 197, 94, 0.45);
    color: #86efac;
  }
  .ik-btn.danger {
    background: rgba(239, 68, 68, 0.22);
    border-color: rgba(239, 68, 68, 0.45);
    color: #fca5a5;
  }

  /* Right Column: Proof / Group Summary / Inspector / Ledger */
  .side-col {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }
  .info-card {
    background: var(--card, #1e293b);
    border: 1px solid var(--card-border, var(--border, #334155));
    border-radius: 14px;
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .card-hdr {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .card-title {
    font-size: 12px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.45px;
    color: var(--muted-foreground, #94a3b8);
  }
  .mono-pill {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    font-weight: 700;
    padding: 2px 8px;
    border-radius: 999px;
    background: rgba(59, 130, 246, 0.16);
    color: var(--primary, #3b82f6);
    border: 1px solid rgba(59, 130, 246, 0.32);
  }
  .mono-pill.ok {
    background: rgba(34, 197, 94, 0.16);
    color: var(--success, #22c55e);
    border-color: rgba(34, 197, 94, 0.35);
  }
  .mono-pill.warn {
    background: rgba(239, 68, 68, 0.16);
    color: var(--error, #ef4444);
    border-color: rgba(239, 68, 68, 0.35);
  }

  .proof-grid {
    display: grid;
    grid-template-columns: 120px 1fr;
    gap: 6px 10px;
    font-size: 11.5px;
    align-items: baseline;
  }
  .proof-k {
    color: var(--muted-foreground, #94a3b8);
    font-weight: 600;
  }
  .proof-v {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    word-break: break-all;
    color: var(--foreground, #f1f5f9);
  }
  .verify-banner {
    padding: 8px 10px;
    border-radius: 9px;
    font-size: 12px;
    font-weight: 700;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  .verify-banner.ok {
    background: rgba(34, 197, 94, 0.14);
    border: 1px solid rgba(34, 197, 94, 0.38);
    color: var(--success, #22c55e);
  }
  .verify-banner.wait {
    background: rgba(148, 163, 184, 0.10);
    border: 1px solid var(--card-border, var(--border, #334155));
    color: var(--muted-foreground, #94a3b8);
  }
  .verify-banner.fun {
    background: rgba(245, 158, 11, 0.12);
    border: 1px solid rgba(245, 158, 11, 0.36);
    color: var(--warning, #f59e0b);
  }

  .summary-box {
    background: rgba(15, 23, 42, 0.35);
    border: 1px solid var(--card-border, var(--border, #334155));
    border-radius: 10px;
    padding: 9px 11px;
    font-size: 12px;
  }
  .summary-title {
    font-weight: 800;
    margin-bottom: 4px;
  }
  .summary-line {
    margin: 2px 0;
    color: var(--foreground, #f1f5f9);
  }
  .summary-footer {
    margin-top: 5px;
    padding-top: 5px;
    border-top: 1px solid var(--card-border, var(--border, #334155));
    font-size: 11px;
    color: var(--muted-foreground, #94a3b8);
  }

  pre.json-pre {
    margin: 0;
    padding: 9px 10px;
    border-radius: 9px;
    background: rgba(15, 23, 42, 0.45);
    border: 1px solid var(--card-border, var(--border, #334155));
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    line-height: 1.4;
    overflow: auto;
    max-height: 185px;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .haptic-strip {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .haptic-tag {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10.5px;
    padding: 2px 7px;
    border-radius: 999px;
    background: rgba(59, 130, 246, 0.14);
    border: 1px solid rgba(59, 130, 246, 0.28);
    color: var(--primary, #3b82f6);
  }

  .ledger-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .ledger-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 9px;
    border-radius: 9px;
    background: rgba(15, 23, 42, 0.30);
    border: 1px solid var(--card-border, var(--border, #334155));
    font-size: 11.5px;
  }
  .ledger-left {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .ledger-note {
    font-weight: 700;
  }
  .ledger-meta {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 10.5px;
    color: var(--muted-foreground, #94a3b8);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  .ledger-right {
    text-align: right;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-variant-numeric: tabular-nums;
  }
  .delta-pos {
    font-weight: 800;
    color: var(--success, #22c55e);
  }
  .delta-neg {
    font-weight: 800;
    color: var(--error, #ef4444);
  }
  .hide { display: none !important; }
</style>
</head>
<body>
<div class="sim-shell">
  <header class="sim-header">
    <div class="sim-header-top">
      <div class="sim-title-wrap">
        <div class="sim-title">🎰 nocasino · Canonical Telegram Widget Simulator</div>
        <div class="sim-sub">Synced 14 compiled widgets (Home + 12 playable games + Self-Test Flip) · Zero-eval pure GamePlugins · Bot API 10.4 chatDataChanged</div>
      </div>
      <div class="sim-hdr-stats">
        <span class="bal-badge" id="hdrBalance">💰 1,000 credits</span>
        <span class="mono-pill" id="hdrActor">Alex (1001)</span>
      </div>
    </div>
    <div class="zlib-strip" id="zlibStrip">
      <span class="toolbar-label">ZLIB_BYTES:</span>
      ${zlibChips}
    </div>
  </header>

  <nav class="nav-tabs" id="navTabs" aria-label="Widget Simulator Tabs">
    <button type="button" class="tab-btn active" id="tabHome" data-tab="home">🏠 Home</button>
    <button type="button" class="tab-btn" id="tabRoulette" data-tab="roulette">🎡 Roulette</button>
    <button type="button" class="tab-btn" id="tabPlinko" data-tab="plinko">🔺 Plinko</button>
    <button type="button" class="tab-btn" id="tabCrash" data-tab="crash">🚀 Crash</button>
    <button type="button" class="tab-btn" id="tabMines" data-tab="mines">💣 Mines</button>
    <button type="button" class="tab-btn" id="tabChicken" data-tab="chicken">🐔 Chicken</button>
    <button type="button" class="tab-btn" id="tabTreasure" data-tab="treasure">🗺️ Treasure</button>
    <button type="button" class="tab-btn" id="tabSafe" data-tab="safe">🔐 Safe</button>
    <button type="button" class="tab-btn" id="tabHilo" data-tab="hilo">↕️ Hi-Lo</button>
    <button type="button" class="tab-btn" id="tabBlackjack" data-tab="blackjack">🃏 Blackjack</button>
    <button type="button" class="tab-btn" id="tabPoker" data-tab="poker">♠️ Poker</button>
    <button type="button" class="tab-btn" id="tabDice" data-tab="dice">🎲 Dice</button>
    <button type="button" class="tab-btn" id="tabSlots" data-tab="slots">🎰 Slots</button>
    <button type="button" class="tab-btn" id="tabFlip" data-tab="_selftest_flip">🪙 Flip</button>
  </nav>

  <section class="preset-toolbar" id="gameToolbar" aria-label="Preset Controls"></section>

  <div class="main-grid">
    <section class="tg-stage">
      <div class="tg-topbar">
        <div class="tg-peer">
          <div class="tg-avatar" id="peerAvatar">N</div>
          <div>
            <div class="tg-peer-title" id="peerTitle">nocasino_bot</div>
            <div class="tg-peer-sub" id="peerSub">Telegram Widget Preview · 320px</div>
          </div>
        </div>
        <span class="elig-badge verifiable" id="stageEligBadge">verifiable</span>
      </div>
      <div class="toast-bar" id="toastBar"></div>
      <div class="chat-canvas">
        <div class="sticker-step-card hide" id="stickerBubble">
          <div class="sticker-top">
            <div class="sticker-left">
              <span class="sticker-glyph" id="stickerGlyph">🎰</span>
              <div class="sticker-title">1. Telegram Sticker Sent First</div>
            </div>
            <span class="elig-badge fun_only">fun_only · cashoutEligible: false</span>
          </div>
          <div class="sticker-sub" id="stickerDetail">dice.value = 1 · fun_only</div>
        </div>

        <div class="widget-bubble">
          <iframe class="widget-iframe" id="widgetFrame" sandbox="allow-scripts" title="Telegram HTML Widget"></iframe>
          <div class="widget-caption">
            <span id="widgetCaptionLeft">nocasino · Home</span>
            <span id="widgetCaptionRight">rev 1</span>
          </div>
        </div>

        <div class="ik-box" id="inlineKeyboard"></div>
      </div>
    </section>

    <aside class="side-col">
      <div class="info-card" id="proofCard">
        <div class="card-hdr">
          <span class="card-title" id="proofCardTitle">Provably Fair SHA-256 Commit-Reveal</span>
          <span class="mono-pill" id="chatDataBytesPill">0 / 1,024 B</span>
        </div>
        <div id="proofCardBody"></div>
      </div>

      <div class="info-card" id="groupSummaryCard">
        <div class="card-hdr">
          <span class="card-title">Group Summary / Bot Card</span>
          <span class="mono-pill" id="roomStatusPill">active</span>
        </div>
        <div class="summary-box" id="groupSummaryBox"></div>
      </div>

      <div class="info-card">
        <div class="card-hdr">
          <span class="card-title">Live chat_data JSON</span>
          <span class="mono-pill" id="hapticCounter">0 haptics</span>
        </div>
        <pre class="json-pre" id="chatDataJson">{}</pre>
        <div class="haptic-strip" id="hapticStrip"></div>
      </div>

      <div class="info-card">
        <div class="card-hdr">
          <span class="card-title">Double-Entry Ledger</span>
          <span class="mono-pill" id="ledgerCountPill">0 entries</span>
        </div>
        <div class="ledger-list" id="ledgerList"></div>
      </div>
    </aside>
  </div>
</div>

<script>
(function () {
  'use strict';

  /* ===== 1. Exact Compiled Widget HTML & ZLIB_BYTES (Generated from lib/widgets/*.js) ===== */
${widgetConstsScript}

  /* ===== 2. Bundled Real Pure Modules (config, sanitize, fairness, all 13 GamePlugins) ===== */
${bundledModules}

  /* ===== 3. Simulator State, Wallet, Ledger, Home & Room Engine ===== */
  const ACTORS = [
    { tgId: 1001, firstName: 'Alex', username: 'alex', isAdmin: true },
    { tgId: 1002, firstName: 'Maya', username: 'maya', isAdmin: false },
    { tgId: 1003, firstName: 'Leo', username: 'leo', isAdmin: false },
  ];

  const pluginMap = new Map(_plugins.map((p) => [p.id, p]));
  const visiblePlugins = _plugins.filter((p) => !p.hidden);
  const utf8 = new TextEncoder();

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

  const sim = {
    activeTab: 'home',
    theme: 'dark',
    bet: 25,
    actorId: 1001,
    homeViewTab: 'h',
    homeMsg: '',
    users: new Map(),
    ledger: [],
    ledgerSeq: 0,
    opKeys: new Set(),
    roomsByTab: new Map(),
    roomSeq: 0,
    haptics: [],
    iframeKey: null,
    iframeRev: 0,
    lastSticker: null,
    toastTimer: null,
    tabModes: {
      roulette: '1p',
      crash: 'target1p',
      poker: 'solo',
      dice: '1p',
      _selftest_flip: '1p',
    },
  };

  const dom = {
    hdrBalance: document.getElementById('hdrBalance'),
    hdrActor: document.getElementById('hdrActor'),
    navTabs: document.getElementById('navTabs'),
    gameToolbar: document.getElementById('gameToolbar'),
    peerAvatar: document.getElementById('peerAvatar'),
    peerTitle: document.getElementById('peerTitle'),
    peerSub: document.getElementById('peerSub'),
    stageEligBadge: document.getElementById('stageEligBadge'),
    toastBar: document.getElementById('toastBar'),
    stickerBubble: document.getElementById('stickerBubble'),
    stickerGlyph: document.getElementById('stickerGlyph'),
    stickerDetail: document.getElementById('stickerDetail'),
    widgetFrame: document.getElementById('widgetFrame'),
    widgetCaptionLeft: document.getElementById('widgetCaptionLeft'),
    widgetCaptionRight: document.getElementById('widgetCaptionRight'),
    inlineKeyboard: document.getElementById('inlineKeyboard'),
    proofCardTitle: document.getElementById('proofCardTitle'),
    chatDataBytesPill: document.getElementById('chatDataBytesPill'),
    proofCardBody: document.getElementById('proofCardBody'),
    roomStatusPill: document.getElementById('roomStatusPill'),
    groupSummaryBox: document.getElementById('groupSummaryBox'),
    chatDataJson: document.getElementById('chatDataJson'),
    hapticCounter: document.getElementById('hapticCounter'),
    hapticStrip: document.getElementById('hapticStrip'),
    ledgerCountPill: document.getElementById('ledgerCountPill'),
    ledgerList: document.getElementById('ledgerList'),
  };

  function showToast(text, isAlert) {
    if (!text) return;
    dom.toastBar.textContent = String(text);
    dom.toastBar.className = 'toast-bar show' + (isAlert ? ' alert' : '');
    if (sim.toastTimer) clearTimeout(sim.toastTimer);
    sim.toastTimer = setTimeout(() => {
      dom.toastBar.className = 'toast-bar';
    }, 2400);
  }

  function nextRoomId() {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    let out = '';
    for (let i = 0; i < bytes.length; i++) out += chars[bytes[i] % chars.length];
    return out;
  }

  function randDiceValue(emoji) {
    const maxVal = emoji === '🎰' ? 64 : 6;
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return 1 + (arr[0] % maxVal);
  }

  function makeFair(serverSeed, clientSeed, startNonce = 0) {
    let nonce = startNonce;
    return {
      nextInt(max) {
        const val = _fair.deriveInt(serverSeed, clientSeed, nonce, max);
        nonce += 1;
        return val;
      },
      getNonce() { return nonce; },
    };
  }

  function applyCreditOp({ opKey, tgId, delta, kind, eligibility, refType, refId, note = '' }) {
    if (sim.opKeys.has(opKey)) {
      return { ok: true, idempotent: true, balance: sim.users.get(tgId)?.balance ?? 0 };
    }
    const user = sim.users.get(tgId);
    if (!user) return { ok: false, reason: 'user_not_found' };
    if (delta < 0 && user.balance + delta < 0) {
      return { ok: false, reason: 'insufficient_funds' };
    }
    sim.opKeys.add(opKey);
    user.balance += delta;
    user.updatedAt = Math.floor(Date.now() / 1000);
    const entry = {
      id: ++sim.ledgerSeq,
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
    sim.ledger.push(entry);
    return { ok: true, idempotent: false, entry, balance: user.balance };
  }

  function resetAllUsers(balanceTarget = _cfg.START_BALANCE) {
    sim.users.clear();
    sim.ledger = [];
    sim.ledgerSeq = 0;
    sim.opKeys.clear();
    sim.roomsByTab.clear();
    sim.homeViewTab = 'h';
    sim.homeMsg = '';
    sim.lastSticker = null;
    sim.actorId = 1001;

    const nowSec = Math.floor(Date.now() / 1000);
    for (const a of ACTORS) {
      sim.users.set(a.tgId, {
        tgId: a.tgId,
        firstName: a.firstName,
        username: a.username,
        balance: 0,
        dailyClaimDay: null,
        comebackAt: 0,
        comebackSeed: null,
        comebackSeedHash: null,
        isBanned: false,
        createdAt: nowSec,
        updatedAt: nowSec,
      });
      if (balanceTarget > 0) {
        applyCreditOp({
          opKey: 'init:' + a.tgId + ':' + (++sim.roomSeq),
          tgId: a.tgId,
          delta: balanceTarget,
          kind: 'signup',
          eligibility: 'promo',
          refType: 'system',
          refId: 'welcome',
          note: 'Welcome bonus',
        });
      }
    }
  }

  function getActiveUser() {
    return sim.users.get(sim.actorId) || sim.users.get(1001);
  }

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
    const user = sim.users.get(tgId);
    if (!user || user.isBanned || user.balance !== 0) return { eligible: false };
    if (nowSec - (user.comebackAt || 0) < _cfg.COMEBACK_COOLDOWN_SEC) return { eligible: false };
    if (!user.comebackSeed || !user.comebackSeedHash) {
      const c = _fair.createCommitment();
      user.comebackSeed = c.serverSeed;
      user.comebackSeedHash = c.seedHash;
    }
    return { eligible: true, seedHash: user.comebackSeedHash };
  }

  function buildHomeViewState(nowMs = Date.now()) {
    const user = getActiveUser();
    const nowSec = Math.floor(nowMs / 1000);
    const today = new Date(nowMs).toISOString().slice(0, 10);
    const dReady = !user.isBanned && user.dailyClaimDay !== today;
    const cbStatus = prepareComeback(user.tgId, nowSec);
    const cbReady = Boolean(cbStatus.eligible && cbStatus.seedHash);
    const csh = cbReady ? String(cbStatus.seedHash).slice(0, 16) : '';

    const visibleGames = visiblePlugins.slice(0, 12).map((g) => {
      const sn = getShortGameLabel(g);
      const lbl = _san.sanitizeWidgetText(g.emoji ? (g.emoji + ' ' + sn) : sn, 14);
      return [g.id, lbl, Math.max(g.minBet, Math.min(g.maxBet, sim.bet))];
    });

    const tx = sim.ledger
      .filter((e) => e.tgId === user.tgId)
      .slice(-5)
      .reverse()
      .map((e) => [
        e.delta > 0 ? ('+' + e.delta) : String(e.delta),
        _san.sanitizeWidgetText(e.note || e.kind || '', 22),
      ]);

    const sortedUsers = [...sim.users.values()]
      .filter((u) => !u.isBanned)
      .sort((a, b) => (b.balance - a.balance) || (a.tgId - b.tgId));
    const callerRank = sortedUsers.findIndex((u) => u.tgId === user.tgId) + 1;
    const top = sortedUsers.slice(0, 5).map((u, idx) => [
      _san.sanitizeWidgetText(u.firstName || 'Player', 16) || 'Player',
      u.balance,
      idx + 1,
    ]);

    const chatData = {
      n: _san.sanitizeWidgetText(user.firstName || 'Player', 20) || 'Player',
      b: user.balance,
      d: dReady ? 1 : 0,
      cb: cbReady ? 1 : 0,
      csh,
      tab: sim.homeViewTab === 't' ? 't' : 'h',
      g: visibleGames,
      tx,
      top,
      rk: callerRank || 1,
      msg: _san.sanitizeWidgetText(sim.homeMsg || '', 48),
    };

    while (utf8.encode(JSON.stringify(chatData)).length > _cfg.WIDGET_DATA_MAX_BYTES && chatData.tx.length > 0) {
      chatData.tx.pop();
    }
    const chatDataJson = _san.assertWidgetDataSize(chatData);

    // Exact match to lib/home.js buildReplyMarkup (NO game buttons under Home; games launch inside widget UI!)
    const rows = [];
    const row1 = [];
    if (dReady) {
      row1.push({ text: '🎁 Claim +200', action: 'h:daily', style: 'success' });
    }
    if (cbReady) {
      row1.push({ text: '🪙 Comeback: Heads', action: 'h:cb:h', style: 'primary' });
      row1.push({ text: '🪙 Comeback: Tails', action: 'h:cb:t', style: 'primary' });
    }
    if (row1.length > 0) rows.push(row1);

    rows.push([
      chatData.tab === 't'
        ? { text: '🏠 Home', action: 'h:tab:h', style: 'primary' }
        : { text: '🏆 Leaderboard', action: 'h:tab:t', style: 'primary' },
      { text: '🔄 Refresh', action: 'h:ref' },
    ]);

    return {
      chatData,
      chatDataJson,
      rows,
      caption: 'nocasino · Balance: ' + user.balance + ' credits',
    };
  }

  function handleHomeAction(action) {
    const user = getActiveUser();
    const nowMs = Date.now();
    const nowSec = Math.floor(nowMs / 1000);
    if (action === 'h:daily') {
      const today = new Date(nowMs).toISOString().slice(0, 10);
      const res = applyCreditOp({
        opKey: 'daily:' + user.tgId + ':' + today + ':' + (user.dailyClaimDay ? 'dup' : 'ok'),
        tgId: user.tgId,
        delta: _cfg.DAILY_AMOUNT,
        kind: 'daily',
        eligibility: 'promo',
        refType: 'system',
        refId: today,
        note: 'Daily bonus',
      });
      if (user.dailyClaimDay !== today && res.ok) {
        user.dailyClaimDay = today;
        sim.homeMsg = 'Claimed +' + _cfg.DAILY_AMOUNT + ' daily credits!';
        showToast('+' + _cfg.DAILY_AMOUNT + ' credits claimed!', false);
      } else {
        sim.homeMsg = 'Daily already claimed today.';
        showToast('Daily bonus already claimed today.', false);
      }
    } else if (action === 'h:cb:h' || action === 'h:cb:t') {
      const pick = action === 'h:cb:h' ? 'h' : 't';
      const prep = prepareComeback(user.tgId, nowSec);
      if (!prep.eligible) {
        sim.homeMsg = 'Comeback unavailable (need 0 cr).';
        showToast(sim.homeMsg, true);
      } else {
        const bucket = Math.floor(nowSec / _cfg.COMEBACK_COOLDOWN_SEC);
        const clientSeed = user.tgId + ':' + pick + ':' + bucket;
        const outcome = _fair.deriveInt(user.comebackSeed, clientSeed, 0, 2) === 0 ? 'h' : 't';
        const won = outcome === pick;
        const reward = won ? _cfg.COMEBACK_WIN_AMOUNT : _cfg.COMEBACK_CONSOLATION_AMOUNT;
        applyCreditOp({
          opKey: 'comeback:' + user.tgId + ':' + bucket + ':' + (++sim.roomSeq),
          tgId: user.tgId,
          delta: reward,
          kind: 'comeback',
          eligibility: 'promo',
          refType: 'system',
          refId: String(bucket),
          note: won ? 'Comeback win' : 'Comeback bonus',
        });
        user.comebackAt = nowSec;
        user.comebackSeed = null;
        user.comebackSeedHash = null;
        const side = outcome === 'h' ? 'Heads' : 'Tails';
        sim.homeMsg = won ? ('Comeback ' + side + '! Won +' + reward) : ('Comeback ' + side + ': +' + reward + ' bonus');
        showToast(sim.homeMsg, false);
      }
    } else if (action === 'h:tab:t') {
      sim.homeViewTab = 't';
      sim.homeMsg = '';
      showToast('Leaderboard', false);
    } else if (action === 'h:tab:h') {
      sim.homeViewTab = 'h';
      sim.homeMsg = '';
      showToast('Home', false);
    } else if (action === 'h:ref') {
      sim.homeMsg = 'Refreshed';
      showToast('Refreshed', false);
    }
    renderAll();
  }

  /* ===== 4. Real GamePlugin Room Lifecycle ===== */
  function startNewRoom(gameId, opts = {}) {
    const plugin = pluginMap.get(gameId);
    if (!plugin) return null;

    const bet = Math.max(plugin.minBet, Math.min(plugin.maxBet, Number(opts.bet ?? sim.bet) || plugin.minBet));
    const isMulti = Boolean(opts.multiplayer) && plugin.maxPlayers >= 2;
    const playerActors = isMulti
      ? (plugin.maxPlayers === 2 ? ACTORS.slice(0, 2) : ACTORS.slice(0, 3))
      : [ACTORS.find((a) => a.tgId === sim.actorId) || ACTORS[0]];

    const eligibility = plugin.cashoutEligible ? 'verifiable' : 'fun_only';
    const roomId = nextRoomId();
    const nowMs = Date.now();
    const nowSec = Math.floor(nowMs / 1000);

    // Ensure players have enough credits for demo if needed
    for (const a of playerActors) {
      const u = sim.users.get(a.tgId);
      if (u && u.balance < bet) {
        applyCreditOp({
          opKey: 'topup:' + roomId + ':' + a.tgId,
          tgId: a.tgId,
          delta: _cfg.START_BALANCE,
          kind: 'signup',
          eligibility: 'promo',
          refType: 'system',
          refId: 'sim_topup',
          note: 'Simulator auto-refill',
        });
      }
    }

    for (const a of playerActors) {
      applyCreditOp({
        opKey: 'room:' + roomId + ':wager:' + a.tgId,
        tgId: a.tgId,
        delta: -bet,
        kind: 'wager',
        eligibility,
        refType: 'room',
        refId: roomId,
        note: plugin.name + (isMulti ? ' table wager' : ' wager'),
      });
    }

    const { serverSeed, seedHash } = _fair.createCommitment();
    const clientSeed = _fair.buildRoomClientSeed(roomId, playerActors.map((a) => a.tgId));
    const fair = makeFair(serverSeed, clientSeed, 0);

    const players = playerActors.map((a, idx) => ({
      tgId: a.tgId,
      displayName: a.firstName,
      seat: idx,
      seatStatus: 'joined',
      wager: bet,
      payout: 0,
      privateState: {},
    }));

    const room = {
      roomId,
      gameId: plugin.id,
      mode: isMulti ? 'group' : 'solo',
      hostTgId: players[0].tgId,
      bet,
      pot: bet * players.length,
      playerCount: players.length,
      status: 'active',
      serverSeed,
      seedHash,
      clientSeed,
      nonce: 0,
      state: {},
      players,
      createdAt: nowSec,
      updatedAt: nowSec,
      rev: 1,
      lastSticker: null,
    };

    const initRes = plugin.createInitialState({ room, players, fair, nowMs }) || {};
    room.state = initRes.state ?? {};
    room.nonce = fair.getNonce();
    if (initRes.privateStates) {
      for (const p of players) {
        if (initRes.privateStates[p.tgId] !== undefined) p.privateState = initRes.privateStates[p.tgId];
      }
    }

    if (initRes.finished) {
      settleRoomState(room, plugin, room.state, fair.getNonce(), initRes.payoutPlan || [], initRes.privateStates);
    } else if (plugin.kind === 'sticker' && initRes.requestDice) {
      const soloAction = initRes.requestDice === '🎰' ? 'spin' : 'roll';
      const forcedVal = opts.forceDiceValue != null ? opts.forceDiceValue : randDiceValue(initRes.requestDice);
      room.lastSticker = { emoji: initRes.requestDice, value: forcedVal, playerName: players[0].displayName };
      const actRes = plugin.handleAction({
        state: room.state,
        privateState: players[0].privateState,
        player: players[0],
        action: soloAction,
        fair,
        diceValue: forcedVal,
        nowMs,
      });
      if (actRes && actRes.ok && actRes.finished) {
        settleRoomState(room, plugin, actRes.state ?? room.state, fair.getNonce(), actRes.payoutPlan || [], actRes.privateStates);
      }
    }

    sim.roomsByTab.set(gameId, room);
    if (isMulti) {
      sim.actorId = players[0].tgId;
    }

    // Optional preset auto-action (e.g. Plinko risk, Mines mineCount, Chicken diff, Treasure exp, Safe vault, Crash mode)
    if (opts.autoAction && room.status === 'active') {
      performGameAction(gameId, opts.autoAction, { silentToast: true });
    }

    return room;
  }

  function settleRoomState(room, plugin, nextState, nextNonce, payoutPlan, privateStates) {
    room.status = 'settled';
    room.state = nextState;
    room.nonce = nextNonce;
    room.updatedAt = Math.floor(Date.now() / 1000);
    if (privateStates) {
      for (const p of room.players) {
        if (privateStates[p.tgId] !== undefined) p.privateState = privateStates[p.tgId];
      }
    }
    const eligibility = plugin.cashoutEligible ? 'verifiable' : 'fun_only';
    const aggregated = new Map();
    for (const item of (payoutPlan || [])) {
      if (!item || !Number.isSafeInteger(item.tgId) || item.amount <= 0) continue;
      const prev = aggregated.get(item.tgId);
      aggregated.set(item.tgId, {
        amount: (prev?.amount ?? 0) + item.amount,
        reason: item.reason || item.note || prev?.reason || (plugin.name + ' payout'),
      });
    }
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
      const pl = room.players.find((p) => p.tgId === payTgId);
      if (pl) pl.payout = info.amount;
    }
  }

  function performGameAction(gameId, action, opts = {}) {
    const room = sim.roomsByTab.get(gameId);
    const plugin = pluginMap.get(gameId);
    if (!room || !plugin) return;
    if (room.status !== 'active') return;

    const actor = room.players.find((p) => p.tgId === sim.actorId) || room.players[0];
    const nowMs = Date.now();
    const fair = makeFair(room.serverSeed, room.clientSeed, room.nonce || 0);

    let res = plugin.handleAction({
      state: room.state,
      privateState: actor.privateState,
      player: actor,
      action,
      fair,
      nowMs,
    });
    if (!res || !res.ok) {
      if (!opts.silentToast) showToast(res?.error || 'Action rejected', true);
      return;
    }

    if (res.requestDice) {
      const diceVal = opts.forceDiceValue != null ? opts.forceDiceValue : randDiceValue(res.requestDice);
      room.lastSticker = { emoji: res.requestDice, value: diceVal, playerName: actor.displayName };
      res = plugin.handleAction({
        state: res.state ?? room.state,
        privateState: actor.privateState,
        player: actor,
        action,
        fair,
        diceValue: diceVal,
        nowMs,
      });
      if (!res || !res.ok) {
        if (!opts.silentToast) showToast(res?.error || 'Dice action failed', true);
        return;
      }
    }

    const extraWager = Number.isSafeInteger(res.extraWager) && res.extraWager > 0 ? res.extraWager : 0;
    if (extraWager > 0) {
      const u = sim.users.get(actor.tgId);
      if (u && u.balance < extraWager) {
        applyCreditOp({
          opKey: 'topup:' + room.roomId + ':extra:' + actor.tgId + ':' + (++sim.roomSeq),
          tgId: actor.tgId,
          delta: _cfg.START_BALANCE,
          kind: 'signup',
          eligibility: 'promo',
          refType: 'system',
          refId: 'sim_topup',
          note: 'Simulator auto-refill',
        });
      }
      const extraKey = res.extraWagerKey ? String(res.extraWagerKey) : String(room.nonce || 0);
      applyCreditOp({
        opKey: 'room:' + room.roomId + ':extra:' + actor.tgId + ':' + extraKey,
        tgId: actor.tgId,
        delta: -extraWager,
        kind: 'wager',
        eligibility: plugin.cashoutEligible ? 'verifiable' : 'fun_only',
        refType: 'room',
        refId: room.roomId,
        note: plugin.name + ' ' + (res.extraWagerNote || 'extra bet'),
      });
      room.pot += extraWager;
      actor.wager += extraWager;
    }

    const nextState = res.state ?? room.state;
    const nextNonce = fair.getNonce();

    if (res.finished) {
      settleRoomState(room, plugin, nextState, nextNonce, res.payoutPlan || [], res.privateStates);
      if (!opts.silentToast) showToast('Round settled!', false);
    } else {
      room.state = nextState;
      room.nonce = nextNonce;
      room.updatedAt = Math.floor(nowMs / 1000);
      if (res.privateStates) {
        for (const p of room.players) {
          if (res.privateStates[p.tgId] !== undefined) p.privateState = res.privateStates[p.tgId];
        }
      }
      if (!opts.silentToast) showToast('Move recorded', false);
    }

    // Auto-advance seat to next pending player in multiplayer if current player finished their turn
    if (room.status === 'active' && room.players.length > 1) {
      const curState = room.state;
      if (curState.turnTgId && room.players.some((p) => p.tgId === curState.turnTgId)) {
        sim.actorId = curState.turnTgId;
      } else {
        const nextBtnPlayer = room.players.find((p) => {
          const btns = plugin.getActionButtons({ state: curState, player: p, room });
          return Array.isArray(btns) && btns.length > 0;
        });
        if (nextBtnPlayer) sim.actorId = nextBtnPlayer.tgId;
      }
    }

    room.rev += 1;
    renderAll();
  }

  function ensureActiveTabRoom() {
    if (sim.activeTab === 'home') return null;
    let room = sim.roomsByTab.get(sim.activeTab);
    if (!room) {
      const mode = sim.tabModes[sim.activeTab];
      const isMulti = mode === '3p' || mode === '2p' || mode === 'target3p';
      room = startNewRoom(sim.activeTab, { multiplayer: isMulti });
    }
    return room;
  }

  /* ===== 5. Persistent Widget Iframe + PostMessage chatDataChanged ===== */
  function buildWidgetSrcdoc(widgetHtml, chatDataStr, scheme, viewer) {
    const palette = PALETTES[scheme] || PALETTES.dark;
    const initJson = JSON.stringify({
      chatData: chatDataStr,
      scheme,
      vars: palette,
      viewer: { id: viewer ? viewer.tgId : 1001, first_name: viewer ? viewer.firstName : 'Alex' },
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
        'if(h>0)postParent({type:"tg_widget_resize",height:Math.min(580,Math.max(220,h))});' +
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
        'chatType:"private",' +
        'viewer:init.viewer,' +
        'chatData:init.chatData,' +
        'publicData:null,wallet:null,' +
        'contentSafeAreaInset:{top:0,right:0,bottom:0,left:0,cornerLeft:0,cornerRight:0},' +
        'HapticFeedback:{' +
          'impactOccurred:function(st){postParent({type:"tg_haptic",kind:"impact",detail:String(st||"light")});return this;},' +
          'notificationOccurred:function(tp){postParent({type:"tg_haptic",kind:"notify",detail:String(tp||"success")});return this;},' +
          'selectionChanged:function(){postParent({type:"tg_haptic",kind:"select",detail:"changed"});return this;}' +
        '},' +
        'onEvent:function(t,f){if(typeof f==="function"){handlers[t]=handlers[t]||[];handlers[t].push(f);}},' +
        'offEvent:function(t,f){if(handlers[t])handlers[t]=handlers[t].filter(function(g){return g!==f;});},' +
        'ready:function(){reportHeight();setTimeout(reportHeight,50);},' +
        'setResizeAnchor:function(){},watchPublicData:function(){},unwatchPublicData:function(){},' +
        'openLink:function(){},openTelegramLink:function(){},copyText:function(){},' +
        'request:function(data){postParent({type:"tg_widget_request",data:String(data||"")});return Promise.resolve({result:null});}' +
      '};' +
      'window.addEventListener("message",function(ev){' +
        'var d=ev.data;if(!d||typeof d!=="object")return;' +
        'if(d.type==="tg_chat_data"){' +
          'window.TelegramWidget.chatData=d.chatData;' +
          'fire("chatDataChanged");' +
        '}else if(d.type==="tg_theme"){' +
          'var v=d.vars;' +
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
    if (d.type === 'tg_widget_resize') {
      const h = Math.max(220, Math.min(580, Number(d.height) || 340));
      dom.widgetFrame.style.height = h + 'px';
    } else if (d.type === 'tg_haptic') {
      sim.haptics.unshift({
        kind: d.kind,
        detail: d.detail,
        ts: new Date().toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      });
      if (sim.haptics.length > 16) sim.haptics.length = 16;
      renderHaptics();
    } else if (d.type === 'tg_widget_request') {
      const raw = String(d.data || '');
      if (raw.startsWith('p:')) {
        const parts = raw.split(':');
        const gid = parts[1];
        if (gid && pluginMap.has(gid)) {
          sim.activeTab = gid;
          startNewRoom(gid, { multiplayer: false });
          renderAll();
        }
      } else if (raw.startsWith('h:')) {
        handleHomeAction(raw);
      } else if (raw.startsWith('g:')) {
        const idx = raw.indexOf(':', 2);
        if (idx > 2) {
          const rid = raw.slice(2, idx);
          const action = raw.slice(idx + 1);
          let targetGame = sim.activeTab;
          for (const [gid, r] of sim.roomsByTab.entries()) {
            if (r && r.roomId === rid) { targetGame = gid; break; }
          }
          if (targetGame && targetGame !== 'home') {
            performGameAction(targetGame, action);
          }
        }
      }
    }
  });

  function pushToWidgetFrame(widgetKey, widgetHtml, chatDataStr, viewer) {
    if (sim.iframeKey !== widgetKey) {
      sim.iframeKey = widgetKey;
      sim.iframeRev = 1;
      dom.widgetFrame.srcdoc = buildWidgetSrcdoc(widgetHtml, chatDataStr, sim.theme, viewer);
    } else {
      sim.iframeRev += 1;
      if (dom.widgetFrame.contentWindow) {
        dom.widgetFrame.contentWindow.postMessage({ type: 'tg_chat_data', chatData: chatDataStr }, '*');
      }
    }
  }

  function toggleWidgetTheme() {
    sim.theme = sim.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-widget-theme', sim.theme);
    const vars = PALETTES[sim.theme];
    if (dom.widgetFrame.contentWindow) {
      dom.widgetFrame.contentWindow.postMessage({ type: 'tg_theme', scheme: sim.theme, vars }, '*');
    }
    renderToolbar();
  }

  /* ===== 6. Rendering Toolbar, Keyboard, Proof Card, Summary & Ledger ===== */
  function makeTbBtn(label, cls, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tb-btn' + (cls ? ' ' + cls : '');
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  }

  function renderToolbar() {
    const frag = document.createDocumentFragment();

    // Left: Common Controls (Theme, Bet pills, Reset)
    const commonGrp = document.createElement('div');
    commonGrp.className = 'toolbar-group';

    commonGrp.appendChild(makeTbBtn(sim.theme === 'dark' ? '☀️ Light' : '🌙 Dark', '', toggleWidgetTheme));

    const betLbl = document.createElement('span');
    betLbl.className = 'toolbar-label';
    betLbl.textContent = 'Bet';
    commonGrp.appendChild(betLbl);

    for (const amt of [10, 25, 50, 100]) {
      commonGrp.appendChild(makeTbBtn(String(amt), sim.bet === amt ? 'active' : '', () => {
        sim.bet = amt;
        renderAll();
      }));
    }

    const user = getActiveUser();
    commonGrp.appendChild(makeTbBtn('💰 ' + user.balance + ' cr · +1000 Reset', 'success', () => {
      resetAllUsers(_cfg.START_BALANCE);
      showToast('All players reset to 1,000 credits', false);
      renderAll();
    }));

    frag.appendChild(commonGrp);

    // Right: Context-sensitive Presets
    const ctxGrp = document.createElement('div');
    ctxGrp.className = 'toolbar-group';

    const tab = sim.activeTab;
    const room = sim.roomsByTab.get(tab);

    if (tab === 'home') {
      ctxGrp.appendChild(makeTbBtn('🎁 Test Daily', 'success', () => handleHomeAction('h:daily')));
      ctxGrp.appendChild(makeTbBtn('💸 Test 0 cr Comeback', 'danger', () => {
        resetAllUsers(0);
        sim.homeMsg = 'Balance 0 cr — Comeback Coin Flip ready!';
        showToast('Balance set to 0 cr for Comeback test', false);
        renderAll();
      }));
      ctxGrp.appendChild(makeTbBtn('🏆 Leaderboard Tab', sim.homeViewTab === 't' ? 'active' : '', () => handleHomeAction('h:tab:t')));
      ctxGrp.appendChild(makeTbBtn('📜 History Tab', sim.homeViewTab === 'h' ? 'active' : '', () => handleHomeAction('h:tab:h')));
    } else if (tab === 'roulette') {
      const m = sim.tabModes.roulette || '1p';
      ctxGrp.appendChild(makeTbBtn('1P Solo', m === '1p' ? 'active' : '', () => {
        sim.tabModes.roulette = '1p';
        startNewRoom('roulette', { multiplayer: false });
        renderAll();
      }));
      ctxGrp.appendChild(makeTbBtn('3P Group Table', m === '3p' ? 'active' : '', () => {
        sim.tabModes.roulette = '3p';
        startNewRoom('roulette', { multiplayer: true });
        renderAll();
      }));
      if (room && room.players.length > 1) {
        for (const p of room.players) {
          ctxGrp.appendChild(makeTbBtn('Seat: ' + p.displayName, sim.actorId === p.tgId ? 'active' : '', () => {
            sim.actorId = p.tgId;
            renderAll();
          }));
        }
      }
    } else if (tab === 'plinko') {
      ctxGrp.appendChild(makeTbBtn('🟢 Low', '', () => {
        startNewRoom('plinko', { autoAction: 'low' });
        renderAll();
      }));
      ctxGrp.appendChild(makeTbBtn('🟡 Med', '', () => {
        startNewRoom('plinko', { autoAction: 'med' });
        renderAll();
      }));
      ctxGrp.appendChild(makeTbBtn('🔴 High', '', () => {
        startNewRoom('plinko', { autoAction: 'high' });
        renderAll();
      }));
    } else if (tab === 'crash') {
      const m = sim.tabModes.crash || 'target1p';
      ctxGrp.appendChild(makeTbBtn('🎯 Target (1P)', m === 'target1p' ? 'active' : '', () => {
        sim.tabModes.crash = 'target1p';
        startNewRoom('crash', { multiplayer: false, autoAction: 'm:target' });
        renderAll();
      }));
      ctxGrp.appendChild(makeTbBtn('👥 Target (3P Group)', m === 'target3p' ? 'active' : '', () => {
        sim.tabModes.crash = 'target3p';
        startNewRoom('crash', { multiplayer: true, autoAction: 'm:target' });
        renderAll();
      }));
      ctxGrp.appendChild(makeTbBtn('🧗 Rungs', m === 'rungs' ? 'active' : '', () => {
        sim.tabModes.crash = 'rungs';
        startNewRoom('crash', { multiplayer: false, autoAction: 'm:rungs' });
        renderAll();
      }));
      ctxGrp.appendChild(makeTbBtn('⚡ Live Flight', m === 'live' ? 'active' : '', () => {
        sim.tabModes.crash = 'live';
        startNewRoom('crash', { multiplayer: false, autoAction: 'm:live' });
        renderAll();
      }));
      if (room && room.players.length > 1) {
        for (const p of room.players) {
          ctxGrp.appendChild(makeTbBtn('Seat: ' + p.displayName, sim.actorId === p.tgId ? 'active' : '', () => {
            sim.actorId = p.tgId;
            renderAll();
          }));
        }
      }
    } else if (tab === 'mines') {
      for (const mc of [1, 3, 5, 10]) {
        const active = room && room.state?.mineCount === mc;
        ctxGrp.appendChild(makeTbBtn(mc + (mc === 1 ? ' Mine' : ' Mines'), active ? 'active' : '', () => {
          startNewRoom('mines', { autoAction: 'm:' + mc });
          renderAll();
        }));
      }
    } else if (tab === 'chicken') {
      const diffs = [
        ['Easy', 'easy'],
        ['Medium', 'med'],
        ['Hard', 'hard'],
        ['Daredevil', 'dare'],
      ];
      for (const [label, key] of diffs) {
        const active = room && room.state?.df === key;
        ctxGrp.appendChild(makeTbBtn(label, active ? 'active' : '', () => {
          startNewRoom('chicken', { autoAction: 'd:' + key });
          renderAll();
        }));
      }
    } else if (tab === 'treasure') {
      const exps = [
        ['Scout', 'scout'],
        ['Explorer', 'explorer'],
        ['Pirate King', 'pirate'],
      ];
      for (const [label, key] of exps) {
        const active = room && room.state?.exp === key;
        ctxGrp.appendChild(makeTbBtn(label, active ? 'active' : '', () => {
          startNewRoom('treasure', { autoAction: 'e:' + key });
          renderAll();
        }));
      }
    } else if (tab === 'safe') {
      const vaults = [
        ['Bronze', 'bronze'],
        ['Steel', 'steel'],
        ['Titanium', 'titan'],
      ];
      for (const [label, key] of vaults) {
        const active = room && room.state?.vt === key;
        ctxGrp.appendChild(makeTbBtn(label, active ? 'active' : '', () => {
          startNewRoom('safe', { autoAction: 'v:' + key });
          renderAll();
        }));
      }
    } else if (tab === 'hilo') {
      ctxGrp.appendChild(makeTbBtn('New Streak', 'active', () => {
        startNewRoom('hilo');
        renderAll();
      }));
    } else if (tab === 'blackjack') {
      ctxGrp.appendChild(makeTbBtn('New Hand', 'active', () => {
        startNewRoom('blackjack');
        renderAll();
      }));
    } else if (tab === 'poker') {
      const m = sim.tabModes.poker || 'solo';
      ctxGrp.appendChild(makeTbBtn("Heads-Up Hold'em", m === 'solo' ? 'active' : '', () => {
        sim.tabModes.poker = 'solo';
        startNewRoom('poker', { multiplayer: false });
        renderAll();
      }));
      ctxGrp.appendChild(makeTbBtn("3P Group Hold'em", m === '3p' ? 'active' : '', () => {
        sim.tabModes.poker = '3p';
        startNewRoom('poker', { multiplayer: true });
        renderAll();
      }));
      if (room && room.players.length > 1) {
        for (const p of room.players) {
          ctxGrp.appendChild(makeTbBtn('Seat: ' + p.displayName, sim.actorId === p.tgId ? 'active' : '', () => {
            sim.actorId = p.tgId;
            renderAll();
          }));
        }
      }
    } else if (tab === 'dice') {
      const m = sim.tabModes.dice || '1p';
      ctxGrp.appendChild(makeTbBtn('1P Roll', m === '1p' ? 'active' : '', () => {
        sim.tabModes.dice = '1p';
        startNewRoom('dice', { multiplayer: false });
        renderAll();
      }));
      ctxGrp.appendChild(makeTbBtn('3P Group Roll', m === '3p' ? 'active' : '', () => {
        sim.tabModes.dice = '3p';
        startNewRoom('dice', { multiplayer: true });
        renderAll();
      }));
      if (room && room.players.length > 1) {
        for (const p of room.players) {
          ctxGrp.appendChild(makeTbBtn('Seat: ' + p.displayName, sim.actorId === p.tgId ? 'active' : '', () => {
            sim.actorId = p.tgId;
            renderAll();
          }));
        }
      }
    } else if (tab === 'slots') {
      ctxGrp.appendChild(makeTbBtn('New Spin', 'active', () => {
        startNewRoom('slots');
        renderAll();
      }));
      ctxGrp.appendChild(makeTbBtn('🎰 Test Jackpot (64)', 'success', () => {
        startNewRoom('slots', { forceDiceValue: 64 });
        showToast('Rolled 🎰 Jackpot #64 (7·7·7)!', false);
        renderAll();
      }));
    } else if (tab === '_selftest_flip') {
      const m = sim.tabModes._selftest_flip || '1p';
      ctxGrp.appendChild(makeTbBtn('1P Flip', m === '1p' ? 'active' : '', () => {
        sim.tabModes._selftest_flip = '1p';
        startNewRoom('_selftest_flip', { multiplayer: false });
        renderAll();
      }));
      ctxGrp.appendChild(makeTbBtn('2P Flip', m === '2p' ? 'active' : '', () => {
        sim.tabModes._selftest_flip = '2p';
        startNewRoom('_selftest_flip', { multiplayer: true });
        renderAll();
      }));
    }

    frag.appendChild(ctxGrp);
    dom.gameToolbar.replaceChildren(frag);
  }

  function renderInlineKeyboard(rows, onAction) {
    if (!Array.isArray(rows) || rows.length === 0) {
      dom.inlineKeyboard.replaceChildren();
      return;
    }
    const frag = document.createDocumentFragment();
    for (const row of rows) {
      if (!Array.isArray(row) || row.length === 0) continue;
      const rEl = document.createElement('div');
      rEl.className = 'ik-row';
      for (const btn of row) {
        const b = document.createElement('button');
        b.type = 'button';
        // Strictly primary, success, danger, or neutral — NEVER disabled
        const validStyle = btn.style === 'primary' || btn.style === 'success' || btn.style === 'danger' ? btn.style : '';
        b.className = 'ik-btn' + (validStyle ? ' ' + validStyle : '');
        b.textContent = btn.text;
        b.addEventListener('click', () => onAction(btn.action));
        rEl.appendChild(b);
      }
      frag.appendChild(rEl);
    }
    dom.inlineKeyboard.replaceChildren(frag);
  }

  function addProofRow(grid, k, v) {
    const kEl = document.createElement('div');
    kEl.className = 'proof-k';
    kEl.textContent = k;
    const vEl = document.createElement('div');
    vEl.className = 'proof-v';
    vEl.textContent = v;
    grid.appendChild(kEl);
    grid.appendChild(vEl);
  }

  function renderProofCard(tab, plugin, room, chatDataBytes) {
    dom.chatDataBytesPill.textContent = chatDataBytes + ' / 1,024 B';
    dom.chatDataBytesPill.className = chatDataBytes > 1024 ? 'mono-pill warn' : 'mono-pill ok';

    const frag = document.createDocumentFragment();
    const grid = document.createElement('div');
    grid.className = 'proof-grid';

    if (tab === 'home') {
      dom.proofCardTitle.textContent = 'Home Wallet & Synced Navigation';
      const user = getActiveUser();
      const nowSec = Math.floor(Date.now() / 1000);
      const cb = prepareComeback(user.tgId, nowSec);
      addProofRow(grid, 'Player', user.firstName + ' (' + user.tgId + ')');
      addProofRow(grid, 'Balance', user.balance.toLocaleString() + ' credits');
      addProofRow(grid, 'Visible Games', visiblePlugins.length + ' games (3 per row)');
      addProofRow(grid, 'Comeback Seed', cb.eligible ? cb.seedHash : 'Available when balance === 0');
      addProofRow(grid, 'chat_data', chatDataBytes + ' / 1,024 B');
      frag.appendChild(grid);
      const banner = document.createElement('div');
      banner.className = 'verify-banner wait';
      banner.textContent = 'Tap any game pill in the Telegram keyboard to launch it directly';
      frag.appendChild(banner);
      dom.proofCardBody.replaceChildren(frag);
      return;
    }

    if (plugin.kind === 'sticker') {
      dom.proofCardTitle.textContent = 'Telegram Sticker Outcome & Isolation';
      const st = room.lastSticker;
      addProofRow(grid, 'Sticker Sent First', st ? (st.emoji + ' dice.value = ' + st.value) : (plugin.emoji + ' Waiting for roll'));
      addProofRow(grid, 'Eligibility', 'fun_only · cashoutEligible: false');
      addProofRow(grid, 'Room ID', room.roomId);
      addProofRow(grid, 'chat_data', chatDataBytes + ' / 1,024 B');
      frag.appendChild(grid);
      const banner = document.createElement('div');
      banner.className = 'verify-banner fun';
      banner.textContent = '🎲/🎰 Fun-Only Sticker Isolation enforced (cashoutEligible: false)';
      frag.appendChild(banner);
      dom.proofCardBody.replaceChildren(frag);
      return;
    }

    dom.proofCardTitle.textContent = 'Provably Fair SHA-256 Commit-Reveal';
    const isSettled = room.status === 'settled';
    addProofRow(grid, 'Committed seedHash', room.seedHash);
    addProofRow(grid, 'clientSeed', room.clientSeed);
    addProofRow(grid, 'nonce', String(room.nonce));
    addProofRow(grid, 'serverSeed', isSettled ? room.serverSeed : '🔒 Hidden until settlement');
    addProofRow(grid, 'Eligibility', plugin.cashoutEligible ? 'verifiable' : 'fun_only');
    addProofRow(grid, 'chat_data', chatDataBytes + ' / 1,024 B');
    frag.appendChild(grid);

    const banner = document.createElement('div');
    if (isSettled) {
      const computed = _fair.sha256Hex(room.serverSeed);
      const ok = computed === room.seedHash;
      banner.className = ok ? 'verify-banner ok' : 'verify-banner wait';
      banner.textContent = ok
        ? '✅ Verified: sha256(serverSeed) === seedHash'
        : '❌ Hash mismatch';
    } else {
      banner.className = 'verify-banner wait';
      banner.textContent = '🔒 serverSeed withheld from widget chat_data while room is active';
    }
    frag.appendChild(banner);
    dom.proofCardBody.replaceChildren(frag);
  }

  function renderGroupSummaryCard(tab, plugin, room, homePayload) {
    const frag = document.createDocumentFragment();
    if (tab === 'home') {
      dom.roomStatusPill.textContent = sim.homeViewTab === 't' ? 'leaderboard' : 'home';
      dom.roomStatusPill.className = 'mono-pill';
      const tEl = document.createElement('div');
      tEl.className = 'summary-title';
      tEl.textContent = homePayload.caption;
      frag.appendChild(tEl);
      const lEl = document.createElement('div');
      lEl.className = 'summary-line';
      lEl.textContent = 'Synced Home keyboard: ' + homePayload.rows.length + ' rows · ' + visiblePlugins.length + ' games';
      frag.appendChild(lEl);
      dom.groupSummaryBox.replaceChildren(frag);
      return;
    }

    dom.roomStatusPill.textContent = room.status;
    dom.roomStatusPill.className = room.status === 'settled' ? 'mono-pill ok' : 'mono-pill';
    const safeRoom = room.status === 'settled' ? room : { ...room, serverSeed: null };
    const summary = plugin.formatGroupSummary({ state: room.state, players: room.players, room: safeRoom });
    const titleEl = document.createElement('div');
    titleEl.className = 'summary-title';
    titleEl.textContent = summary.title || plugin.name;
    frag.appendChild(titleEl);
    for (const line of (summary.lines || [])) {
      const p = document.createElement('div');
      p.className = 'summary-line';
      p.textContent = line;
      frag.appendChild(p);
    }
    if (summary.footer) {
      const f = document.createElement('div');
      f.className = 'summary-footer';
      f.textContent = summary.footer;
      frag.appendChild(f);
    }
    dom.groupSummaryBox.replaceChildren(frag);
  }

  function renderHaptics() {
    dom.hapticCounter.textContent = sim.haptics.length + ' haptics';
    const frag = document.createDocumentFragment();
    for (const h of sim.haptics.slice(0, 8)) {
      const s = document.createElement('span');
      s.className = 'haptic-tag';
      s.textContent = h.kind + ':' + h.detail + ' (' + h.ts + ')';
      frag.appendChild(s);
    }
    dom.hapticStrip.replaceChildren(frag);
  }

  function renderLedger() {
    const user = getActiveUser();
    const entries = sim.ledger.filter((e) => e.tgId === user.tgId).slice(-8).reverse();
    dom.ledgerCountPill.textContent = entries.length + ' entries';
    const frag = document.createDocumentFragment();
    for (const e of entries) {
      const row = document.createElement('div');
      row.className = 'ledger-row';

      const left = document.createElement('div');
      left.className = 'ledger-left';
      const note = document.createElement('div');
      note.className = 'ledger-note';
      note.textContent = e.note || e.kind;
      const meta = document.createElement('div');
      meta.className = 'ledger-meta';
      const badge = document.createElement('span');
      badge.className = 'elig-badge ' + e.eligibility;
      badge.textContent = e.eligibility;
      const ref = document.createElement('span');
      ref.textContent = e.kind + (e.refId ? ' · #' + e.refId : '');
      meta.appendChild(badge);
      meta.appendChild(ref);
      left.appendChild(note);
      left.appendChild(meta);

      const right = document.createElement('div');
      right.className = 'ledger-right';
      const d = document.createElement('div');
      d.className = e.delta >= 0 ? 'delta-pos' : 'delta-neg';
      d.textContent = (e.delta > 0 ? '+' : '') + e.delta;
      const bal = document.createElement('div');
      bal.style.color = 'var(--muted-foreground, #94a3b8)';
      bal.textContent = 'bal ' + e.balanceAfter;
      right.appendChild(d);
      right.appendChild(bal);

      row.appendChild(left);
      row.appendChild(right);
      frag.appendChild(row);
    }
    dom.ledgerList.replaceChildren(frag);
  }

  function renderAll() {
    const user = getActiveUser();
    dom.hdrBalance.textContent = '💰 ' + user.balance.toLocaleString() + ' credits';
    dom.hdrActor.textContent = user.firstName + ' (' + user.tgId + ')';

    // Sync nav tabs active state
    const tabBtns = dom.navTabs.querySelectorAll('.tab-btn');
    for (const tb of tabBtns) {
      tb.classList.toggle('active', tb.dataset.tab === sim.activeTab);
    }

    renderToolbar();

    if (sim.activeTab === 'home') {
      const payload = buildHomeViewState();
      const chatDataBytes = utf8.encode(payload.chatDataJson).length;
      dom.peerAvatar.textContent = 'N';
      dom.peerTitle.textContent = 'nocasino_bot';
      dom.peerSub.textContent = 'Home Hub · ' + user.firstName + ' (' + user.balance + ' cr)';
      dom.stageEligBadge.textContent = 'promo · home';
      dom.stageEligBadge.className = 'elig-badge promo';
      dom.stickerBubble.classList.add('hide');

      pushToWidgetFrame('home', HOME_HTML, payload.chatDataJson, user);
      dom.widgetCaptionLeft.textContent = payload.caption;
      dom.widgetCaptionRight.textContent = 'rev ' + sim.iframeRev;
      dom.chatDataJson.textContent = JSON.stringify(payload.chatData, null, 2);

      renderInlineKeyboard(payload.rows, (action) => {
        if (action.startsWith('h:')) {
          handleHomeAction(action);
        } else if (action.startsWith('p:')) {
          const parts = action.split(':');
          const gameId = parts[1];
          const bet = Number(parts[2]) || sim.bet;
          sim.activeTab = gameId;
          startNewRoom(gameId, { bet });
          renderAll();
        }
      });

      renderProofCard('home', null, null, chatDataBytes);
      renderGroupSummaryCard('home', null, null, payload);
      renderHaptics();
      renderLedger();
      return;
    }

    const plugin = pluginMap.get(sim.activeTab);
    const room = ensureActiveTabRoom();
    const viewer = room.players.find((p) => p.tgId === sim.actorId) || room.players[0];
    const safeRoom = room.status === 'settled' ? room : { ...room, serverSeed: null };

    dom.peerAvatar.textContent = plugin.emoji;
    dom.peerTitle.textContent = plugin.name + ' · #' + room.roomId;
    dom.peerSub.textContent = (room.players.length > 1 ? (room.players.length + 'P Table · Seat: ') : 'Solo DM · ') + viewer.displayName;
    dom.stageEligBadge.textContent = plugin.cashoutEligible ? 'verifiable' : 'fun_only';
    dom.stageEligBadge.className = 'elig-badge ' + (plugin.cashoutEligible ? 'verifiable' : 'fun_only');

    if (plugin.kind === 'sticker') {
      dom.stickerBubble.classList.remove('hide');
      dom.stickerGlyph.textContent = plugin.emoji;
      const st = room.lastSticker;
      dom.stickerDetail.textContent = st
        ? ('telegram.sendDice(' + st.emoji + ') → dice.value = ' + st.value + ' · sent before widget')
        : ('Tap 🎲 Roll to send ' + plugin.emoji + ' sticker first');
    } else {
      dom.stickerBubble.classList.add('hide');
    }

    const widgetHtml = plugin.kind === 'widget' ? plugin.widgetHtml : plugin.resultWidgetHtml;
    let widgetData;
    if (plugin.kind === 'sticker' && room.status !== 'settled') {
      // Group dice waiting for first/next roll: preview clean pre-roll state
      widgetData = {
        id: room.roomId,
        b: room.bet,
        pot: room.pot,
        pl: viewer.displayName,
        v: room.lastSticker ? room.lastSticker.value : 1,
        lb: room.state.turnTgId === viewer.tgId ? 'Your Roll!' : 'Waiting...',
        win: 0,
        pay: 0,
      };
    } else {
      widgetData = plugin.formatWidgetData({ state: room.state, player: viewer, room: safeRoom });
    }
    const chatDataJson = _san.assertWidgetDataSize(widgetData);
    const chatDataBytes = utf8.encode(chatDataJson).length;

    pushToWidgetFrame(plugin.id, widgetHtml, chatDataJson, viewer);
    dom.widgetCaptionLeft.textContent = plugin.emoji + ' ' + plugin.name + ' · Room ' + room.roomId;
    dom.widgetCaptionRight.textContent = 'rev ' + sim.iframeRev;
    dom.chatDataJson.textContent = JSON.stringify(widgetData, null, 2);

    const kbdRows = room.status === 'settled'
      ? [[{ text: '🔄 Retry (' + room.bet + ')', action: '__retry__', style: 'primary' }]]
      : (plugin.getActionButtons({ state: room.state, player: viewer, room: safeRoom }) || []);

    renderInlineKeyboard(kbdRows, (action) => {
      if (action === '__retry__') {
        const isMulti = room.players.length > 1;
        startNewRoom(plugin.id, { bet: room.bet, multiplayer: isMulti });
        showToast('New round started!', false);
        renderAll();
      } else {
        performGameAction(plugin.id, action);
      }
    });

    renderProofCard(plugin.id, plugin, room, chatDataBytes);
    renderGroupSummaryCard(plugin.id, plugin, room, null);
    renderHaptics();
    renderLedger();
  }

  /* ===== 7. Tab Switching & Boot ===== */
  dom.navTabs.addEventListener('click', (ev) => {
    const btn = ev.target.closest('.tab-btn');
    if (!btn || !btn.dataset.tab) return;
    sim.activeTab = btn.dataset.tab;
    renderAll();
  });

  resetAllUsers(_cfg.START_BALANCE);
  renderAll();
})();
</script>
</body>
</html>
`;
}

function main() {
  const defaultOut = path.join(ROOT, 'dist/nocasino-widget-simulator.html');
  const outArgs = process.argv.slice(2).filter(Boolean);
  const targets = outArgs.length > 0 ? outArgs.map((p) => path.resolve(p)) : [defaultOut];

  const html = buildSimulatorHtml();
  const bytes = Buffer.byteLength(html, 'utf8');

  for (const outPath of targets) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, html, 'utf8');
    console.log(`[build-widget-simulator] wrote ${outPath} (${bytes} bytes)`);
  }
}

main();
