import http from 'node:http';
import { URL } from 'node:url';
import { db } from 'sdk';
import { desc, eq } from 'sdk/db';
import { admins, ledgerEntries, users } from 'schema';
import { resetTestEnv, setApiMock } from '../tests/helpers/sdk-mock.mjs';
import messageHandler from 'handlers/message';
import callbackHandler from 'handlers/callback_query';
import { ensureBuiltinGames } from 'lib/actions';
import { listVisibleGames } from 'lib/games/registry';

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT) || 4173;

const GROUP_CHAT_ID = -100777;
const GROUP_TITLE = 'High Rollers Lounge';
const BOT_INFO = {
  id: 999999,
  is_bot: true,
  username: 'nocasino_bot',
  first_name: 'nocasino',
};

const DEMO_ACTORS = [
  { tgId: 1001, firstName: 'Alex', username: 'alex', isAdmin: true },
  { tgId: 1002, firstName: 'Maya', username: 'maya', isAdmin: false },
  { tgId: 1003, firstName: 'Leo', username: 'leo', isAdmin: false },
];

const actorById = new Map(DEMO_ACTORS.map((a) => [a.tgId, a]));

let updateSeq = 0;
let messageSeq = 0;
let callbackSeq = 0;
let lastToast = null;

/** @type {Map<number, Array<object>>} */
const chatStore = new Map();

function getChatMessages(chatId) {
  let list = chatStore.get(chatId);
  if (!list) {
    list = [];
    chatStore.set(chatId, list);
  }
  return list;
}

function findMessage(chatId, messageId) {
  const list = chatStore.get(chatId);
  if (!list) return null;
  return list.find((m) => m.messageId === messageId) ?? null;
}

function installApiInterceptor() {
  setApiMock('getMe', async () => ({ ...BOT_INFO }));

  setApiMock('sendWidget', async (params = {}) => {
    const chatId = Number(params.chat_id);
    const messageId = ++messageSeq;
    const msg = {
      messageId,
      chatId,
      type: 'widget',
      html: String(params.html || ''),
      chatData: params.chat_data != null ? String(params.chat_data) : '{}',
      caption: params.caption != null ? String(params.caption) : '',
      replyMarkup: params.reply_markup ? structuredClone(params.reply_markup) : null,
      rev: 1,
      ts: Date.now(),
    };
    getChatMessages(chatId).push(msg);
    return { ok: true, message_id: messageId };
  });

  setApiMock('editMessageWidgetData', async (params = {}) => {
    const chatId = Number(params.chat_id);
    const messageId = Number(params.message_id);
    const msg = findMessage(chatId, messageId);
    if (!msg) {
      return { ok: true };
    }
    if (params.chat_data !== undefined) {
      msg.chatData = String(params.chat_data);
    }
    if (params.reply_markup !== undefined) {
      msg.replyMarkup = params.reply_markup ? structuredClone(params.reply_markup) : null;
    }
    msg.rev = (msg.rev || 1) + 1;
    msg.ts = Date.now();
    return { ok: true };
  });

  setApiMock('sendMessage', async (params = {}) => {
    const chatId = Number(params.chat_id);
    const messageId = ++messageSeq;
    const msg = {
      messageId,
      chatId,
      type: 'text',
      text: params.text != null ? String(params.text) : '',
      parseMode: params.parse_mode || null,
      richMessage: null,
      replyMarkup: params.reply_markup ? structuredClone(params.reply_markup) : null,
      rev: 1,
      ts: Date.now(),
    };
    getChatMessages(chatId).push(msg);
    return { ok: true, message_id: messageId };
  });

  setApiMock('sendRichMessage', async (params = {}) => {
    const chatId = Number(params.chat_id);
    const messageId = ++messageSeq;
    const msg = {
      messageId,
      chatId,
      type: 'text',
      text: '',
      richMessage: params.rich_message ? structuredClone(params.rich_message) : null,
      replyMarkup: params.reply_markup ? structuredClone(params.reply_markup) : null,
      rev: 1,
      ts: Date.now(),
    };
    getChatMessages(chatId).push(msg);
    return { ok: true, message_id: messageId };
  });

  setApiMock('editMessageText', async (params = {}) => {
    const chatId = Number(params.chat_id);
    const messageId = Number(params.message_id);
    const msg = findMessage(chatId, messageId);
    if (!msg) {
      return { ok: true };
    }
    if (params.text !== undefined) {
      msg.text = String(params.text);
      msg.parseMode = params.parse_mode || msg.parseMode || null;
    }
    if (params.rich_message !== undefined) {
      msg.richMessage = params.rich_message ? structuredClone(params.rich_message) : null;
    }
    if (params.reply_markup !== undefined) {
      msg.replyMarkup = params.reply_markup ? structuredClone(params.reply_markup) : null;
    }
    msg.rev = (msg.rev || 1) + 1;
    msg.ts = Date.now();
    return { ok: true };
  });

  setApiMock('editMessageReplyMarkup', async (params = {}) => {
    const chatId = Number(params.chat_id);
    const messageId = Number(params.message_id);
    const msg = findMessage(chatId, messageId);
    if (!msg) {
      return { ok: true };
    }
    msg.replyMarkup = params.reply_markup ? structuredClone(params.reply_markup) : null;
    msg.rev = (msg.rev || 1) + 1;
    msg.ts = Date.now();
    return { ok: true };
  });

  setApiMock('sendDice', async (params = {}) => {
    const chatId = Number(params.chat_id);
    const emoji = params.emoji === '🎰' ? '🎰' : '🎲';
    const maxVal = emoji === '🎰' ? 64 : 6;
    const value = 1 + Math.floor(Math.random() * maxVal);
    const messageId = ++messageSeq;
    const msg = {
      messageId,
      chatId,
      type: 'dice',
      emoji,
      value,
      rev: 1,
      ts: Date.now(),
    };
    getChatMessages(chatId).push(msg);
    return { ok: true, message_id: messageId, dice: { emoji, value } };
  });

  setApiMock('deleteMessage', async (params = {}) => {
    const chatId = Number(params.chat_id);
    const messageId = Number(params.message_id);
    const list = chatStore.get(chatId);
    if (list) {
      const idx = list.findIndex((m) => m.messageId === messageId);
      if (idx !== -1) list.splice(idx, 1);
    }
    return { ok: true };
  });

  setApiMock('answerCallbackQuery', async (params = {}) => {
    lastToast = {
      text: params.text != null ? String(params.text) : '',
      showAlert: Boolean(params.show_alert),
      ts: Date.now(),
    };
    return true;
  });
}

function resolveChatContext(actorId, chatType) {
  if (chatType === 'group') {
    return {
      chatType: 'group',
      chatId: GROUP_CHAT_ID,
      tgChatType: 'supergroup',
      chatTitle: GROUP_TITLE,
    };
  }
  return {
    chatType: 'dm',
    chatId: actorId,
    tgChatType: 'private',
    chatTitle: null,
  };
}

function recordUserCommandMessage(actor, chatCtx, text) {
  const messageId = ++messageSeq;
  getChatMessages(chatCtx.chatId).push({
    messageId,
    chatId: chatCtx.chatId,
    type: 'user',
    fromTgId: actor.tgId,
    fromName: actor.firstName,
    text,
    rev: 1,
    ts: Date.now(),
  });
  return messageId;
}

async function runCommand({ actorId, chatType, text, recordEcho = true }) {
  const actor = actorById.get(Number(actorId)) || DEMO_ACTORS[0];
  const cleanText = String(text ?? '').trim();
  if (!cleanText) return;
  const chatCtx = resolveChatContext(actor.tgId, chatType);
  const messageId = recordEcho
    ? recordUserCommandMessage(actor, chatCtx, cleanText)
    : ++messageSeq;

  const updateId = ++updateSeq;
  await messageHandler(
    {
      message_id: messageId,
      chat: {
        id: chatCtx.chatId,
        type: chatCtx.tgChatType,
        ...(chatCtx.chatTitle ? { title: chatCtx.chatTitle } : {}),
      },
      from: {
        id: actor.tgId,
        is_bot: false,
        first_name: actor.firstName,
        username: actor.username,
      },
      text: cleanText,
    },
    { update: { update_id: updateId } },
  );
}

async function runCallback({ actorId, chatType, messageId, data }) {
  const actor = actorById.get(Number(actorId)) || DEMO_ACTORS[0];
  const chatCtx = resolveChatContext(actor.tgId, chatType);
  const updateId = ++updateSeq;
  const cbId = `sim_cb_${++callbackSeq}`;

  await callbackHandler(
    {
      id: cbId,
      from: {
        id: actor.tgId,
        is_bot: false,
        first_name: actor.firstName,
        username: actor.username,
      },
      message: {
        message_id: Number(messageId),
        chat: {
          id: chatCtx.chatId,
          type: chatCtx.tgChatType,
          ...(chatCtx.chatTitle ? { title: chatCtx.chatTitle } : {}),
        },
      },
      data: String(data ?? ''),
    },
    { update: { update_id: updateId } },
  );
}

async function seedSimulator() {
  resetTestEnv();
  chatStore.clear();
  updateSeq = 0;
  messageSeq = 0;
  callbackSeq = 0;
  lastToast = null;

  installApiInterceptor();
  ensureBuiltinGames();

  const nowSec = Math.floor(Date.now() / 1000);
  for (const actor of DEMO_ACTORS) {
    await runCommand({
      actorId: actor.tgId,
      chatType: 'dm',
      text: '/start',
      recordEcho: false,
    });
    if (actor.isAdmin) {
      await db
        .insert(admins)
        .values({ tgId: actor.tgId, addedBy: actor.tgId, createdAt: nowSec })
        .onConflictDoNothing({ target: admins.tgId })
        .run();
    }
  }
  lastToast = null;
}

async function getStatePayload(actorIdParam, chatTypeParam) {
  const rawActor = Number(actorIdParam);
  const actor = actorById.get(rawActor) || DEMO_ACTORS[0];
  const chatType = chatTypeParam === 'group' ? 'group' : 'dm';
  const chatCtx = resolveChatContext(actor.tgId, chatType);

  const dbUsers = await db.select().from(users).all();
  const userById = new Map(dbUsers.map((u) => [u.tgId, u]));
  const actors = DEMO_ACTORS.map((a) => {
    const row = userById.get(a.tgId);
    return {
      tgId: a.tgId,
      firstName: row?.firstName || a.firstName,
      username: row?.username || a.username,
      isAdmin: a.isAdmin,
      balance: row?.balance ?? 0,
    };
  });

  const ledgerRows = await db
    .select()
    .from(ledgerEntries)
    .where(eq(ledgerEntries.tgId, actor.tgId))
    .orderBy(desc(ledgerEntries.id))
    .limit(20)
    .all();

  const ledger = ledgerRows.map((e) => ({
    id: e.id,
    delta: e.delta,
    balanceAfter: e.balanceAfter,
    kind: e.kind,
    eligibility: e.eligibility,
    refType: e.refType,
    refId: e.refId,
    note: e.note || '',
    createdAt: e.createdAt,
  }));

  const games = listVisibleGames().map((g) => ({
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

  const messages = getChatMessages(chatCtx.chatId);

  return {
    actorId: actor.tgId,
    chatType,
    chatId: chatCtx.chatId,
    groupChatId: GROUP_CHAT_ID,
    groupTitle: GROUP_TITLE,
    actors,
    messages,
    ledger,
    games,
    lastToast,
  };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1024 * 1024) {
        reject(new Error('Body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

const SIMULATOR_HTML = /* html */ `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>nocasino · Telegram Widget Simulator</title>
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
    height: 100%;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, system-ui, sans-serif;
    font-size: 13px;
  }
  .app {
    display: grid;
    grid-template-columns: 288px minmax(360px, 410px) minmax(290px, 1fr);
    gap: 14px;
    height: 100vh;
    padding: 12px;
    max-width: 1460px;
    margin: 0 auto;
  }
  @media (max-width: 1100px) {
    .app {
      grid-template-columns: 260px minmax(350px, 1fr);
      grid-template-rows: 1fr auto;
      height: auto;
      min-height: 100vh;
    }
    .inspector { grid-column: 1 / -1; min-height: 320px; }
  }
  @media (max-width: 760px) {
    .app { grid-template-columns: 1fr; }
    .phone-stage { height: 78vh; }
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
        <div class="brand-sub">Real SQLite + Bot API 10.4</div>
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

<script>
(function () {
  var PALETTES = {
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

  var state = {
    actorId: 1001,
    chatType: 'dm',
    bet: 25,
    theme: 'dark',
    data: null,
    selectedMsgKey: null,
    lastToastTs: 0,
    haptics: [],
    renderedKeys: new Map()
  };

  var els = {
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

  var toastTimer = null;
  function showToast(text, isAlert) {
    if (!text) return;
    els.toastBanner.textContent = text;
    els.toastBanner.className = 'toast-banner show' + (isAlert ? ' alert' : '');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      els.toastBanner.className = 'toast-banner';
    }, 2600);
  }

  function buildWidgetSrcdoc(widgetHtml, chatDataStr, scheme, msgKey, chatType, actor) {
    var palette = PALETTES[scheme] || PALETTES.dark;
    var initJson = JSON.stringify({
      chatData: chatDataStr,
      scheme: scheme,
      vars: palette,
      msgKey: msgKey,
      chatType: chatType === 'group' ? 'supergroup' : 'private',
      viewer: { id: actor ? actor.tgId : 1001, first_name: actor ? actor.firstName : 'Player' }
    }).replace(/</g, '\\\\u003c');

    var shim =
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

  window.addEventListener('message', function (ev) {
    var d = ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'tg_widget_resize' && d.msgKey) {
      var entry = state.renderedKeys.get(d.msgKey);
      if (entry && entry.iframe) {
        entry.iframe.style.height = Math.max(80, Math.min(600, Number(d.height) || 160)) + 'px';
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
      els.hapticFeed.innerHTML = '<span class="muted-txt">Waiting for widget haptic events...</span>';
      return;
    }
    var frag = document.createDocumentFragment();
    for (var i = 0; i < state.haptics.length; i++) {
      var h = state.haptics[i];
      var span = document.createElement('span');
      span.className = 'haptic-pill';
      span.textContent = h.kind + ':' + h.detail + ' · ' + h.ts;
      frag.appendChild(span);
    }
    els.hapticFeed.replaceChildren(frag);
  }

  function renderKeyboard(container, replyMarkup, messageId) {
    var rows = replyMarkup && Array.isArray(replyMarkup.inline_keyboard) ? replyMarkup.inline_keyboard : [];
    if (rows.length === 0) {
      container.replaceChildren();
      container.style.display = 'none';
      return;
    }
    container.style.display = 'flex';
    var frag = document.createDocumentFragment();
    for (var r = 0; r < rows.length; r++) {
      var row = rows[r];
      if (!Array.isArray(row) || row.length === 0) continue;
      var rowEl = document.createElement('div');
      rowEl.className = 'ik-row';
      for (var c = 0; c < row.length; c++) {
        (function (btn) {
          var b = document.createElement('button');
          b.type = 'button';
          b.className = 'ik-btn' + (btn.style ? ' ' + btn.style : '');
          b.textContent = btn.text || 'Button';
          b.addEventListener('click', function () {
            if (btn.url) {
              var m = String(btn.url).match(/[?&]start=([^&#]+)/);
              if (m && m[1]) {
                var startParam = decodeURIComponent(m[1]);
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
        })(row[c]);
      }
      frag.appendChild(rowEl);
    }
    container.replaceChildren(frag);
  }

  function renderRichOrText(bodyEl, msg) {
    if (msg.richMessage && Array.isArray(msg.richMessage.blocks)) {
      bodyEl.className = 'rich-card';
      var frag = document.createDocumentFragment();
      for (var i = 0; i < msg.richMessage.blocks.length; i++) {
        var blk = msg.richMessage.blocks[i];
        var d = document.createElement('div');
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
    var target = null;
    if (state.selectedMsgKey) {
      for (var i = 0; i < messages.length; i++) {
        var m = messages[i];
        if (m.type === 'widget' && (m.chatId + ':' + m.messageId) === state.selectedMsgKey) {
          target = m;
          break;
        }
      }
    }
    if (!target) {
      for (var j = messages.length - 1; j >= 0; j--) {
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

    var raw = target.chatData || '{}';
    var bytes = new TextEncoder().encode(raw).length;
    els.chatDataBytes.textContent = bytes + ' / 1,024 B';
    els.chatDataBytes.className = bytes > 1024 ? 'byte-pill warn' : 'byte-pill';
    els.inspWidgetMeta.textContent =
      (target.caption || 'Widget') + ' · msg #' + target.messageId + ' · rev ' + target.rev;
    try {
      els.chatDataJson.textContent = JSON.stringify(JSON.parse(raw), null, 2);
    } catch (e) {
      els.chatDataJson.textContent = raw;
    }

    state.renderedKeys.forEach(function (entry, key) {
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
    var betBtns = els.betRow.querySelectorAll('button');
    for (var i = 0; i < betBtns.length; i++) {
      betBtns[i].classList.toggle('active', Number(betBtns[i].dataset.bet) === state.bet);
    }
  }

  function renderAll(payload) {
    state.data = payload;
    state.actorId = payload.actorId;
    state.chatType = payload.chatType;
    syncSidebarControls();

    // Players sidebar
    var actorsFrag = document.createDocumentFragment();
    var activeActor = payload.actors[0];
    for (var i = 0; i < payload.actors.length; i++) {
      (function (a) {
        if (a.tgId === payload.actorId) activeActor = a;
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'pill-btn' + (a.tgId === payload.actorId ? ' active' : '');
        var left = document.createElement('div');
        left.innerHTML = '<div>' + a.firstName + (a.isAdmin ? ' ★' : '') + '</div><div class="pill-meta">@' + a.username + ' · ' + a.tgId + '</div>';
        var right = document.createElement('div');
        right.className = 'pill-bal';
        right.textContent = Number(a.balance || 0).toLocaleString();
        b.appendChild(left);
        b.appendChild(right);
        b.addEventListener('click', function () {
          state.actorId = a.tgId;
          state.selectedMsgKey = null;
          refreshState();
        });
        actorsFrag.appendChild(b);
      })(payload.actors[i]);
    }
    els.actorPills.replaceChildren(actorsFrag);

    // Header
    if (payload.chatType === 'group') {
      els.peerAvatar.textContent = 'HR';
      els.peerTitle.textContent = payload.groupTitle;
      els.peerSub.textContent = 'Group ' + payload.chatId + ' · acting as ' + activeActor.firstName;
    } else {
      els.peerAvatar.textContent = 'N';
      els.peerTitle.textContent = 'nocasino_bot';
      els.peerSub.textContent = 'Private DM · ' + activeActor.firstName + ' (' + activeActor.balance + ' cr)';
    }

    // 12-Game Launcher
    if (els.gamesGrid.childElementCount === 0 && Array.isArray(payload.games)) {
      els.gameCountTag.textContent = String(payload.games.length);
      var gFrag = document.createDocumentFragment();
      for (var g = 0; g < payload.games.length; g++) {
        (function (game) {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'game-btn';
          var eSpan = document.createElement('span');
          eSpan.textContent = game.emoji;
          var nSpan = document.createElement('span');
          nSpan.textContent = game.name;
          btn.appendChild(eSpan);
          btn.appendChild(nSpan);
          btn.title = '/' + game.id + ' (min ' + game.minBet + ', max ' + game.maxBet + ')';
          btn.addEventListener('click', function () {
            var clamped = Math.max(game.minBet, Math.min(game.maxBet, state.bet));
            sendCommand('/' + game.id + ' ' + clamped);
          });
          gFrag.appendChild(btn);
        })(payload.games[g]);
      }
      els.gamesGrid.replaceChildren(gFrag);
    }

    // Persistent message rendering (keyed by chatId:messageId)
    var messages = payload.messages || [];
    var activeKeys = new Set();
    var addedNew = false;

    for (var m = 0; m < messages.length; m++) {
      var msg = messages[m];
      var key = msg.chatId + ':' + msg.messageId;
      activeKeys.add(key);
      var existing = state.renderedKeys.get(key);

      if (!existing) {
        addedNew = true;
        var wrap = document.createElement('div');
        wrap.className = 'msg-wrap ' + (msg.type === 'user' ? 'user' : 'bot');
        wrap.dataset.key = key;

        var bubble = document.createElement('div');
        bubble.className = 'bubble' + (msg.type === 'widget' ? ' widget-bubble' : '');

        var entry = {
          wrap: wrap,
          bubble: bubble,
          rev: msg.rev || 1,
          lastChatData: msg.chatData || '',
          isWidget: msg.type === 'widget',
          iframe: null,
          captionEl: null,
          bodyEl: null,
          kbdEl: null
        };

        if (msg.type === 'widget') {
          var iframe = document.createElement('iframe');
          iframe.className = 'widget-frame';
          iframe.setAttribute('sandbox', 'allow-scripts');
          iframe.srcdoc = buildWidgetSrcdoc(msg.html, msg.chatData, state.theme, key, payload.chatType, activeActor);
          bubble.appendChild(iframe);
          entry.iframe = iframe;

          var cap = document.createElement('div');
          cap.className = 'widget-caption';
          cap.innerHTML = '<span></span><span></span>';
          cap.firstChild.textContent = msg.caption || 'Widget';
          cap.lastChild.textContent = 'rev ' + (msg.rev || 1);
          (function (k) {
            cap.addEventListener('click', function () {
              state.selectedMsgKey = k;
              renderInspector(state.data ? state.data.messages : []);
            });
          })(key);
          bubble.appendChild(cap);
          entry.captionEl = cap;
          state.selectedMsgKey = key;
        } else if (msg.type === 'user') {
          var snd = document.createElement('div');
          snd.className = 'user-sender';
          snd.textContent = msg.fromName || 'Player';
          var ut = document.createElement('div');
          ut.textContent = msg.text || '';
          bubble.appendChild(snd);
          bubble.appendChild(ut);
        } else if (msg.type === 'dice') {
          var db = document.createElement('div');
          db.className = 'dice-bubble';
          db.innerHTML = '<div class="dice-glyph"></div><div><div class="dice-val"></div><div class="dice-sub">Telegram Dice Sticker</div></div>';
          db.firstChild.textContent = msg.emoji || '🎲';
          db.lastChild.firstChild.textContent = 'Value: ' + msg.value;
          bubble.appendChild(db);
        } else {
          var bodyEl = document.createElement('div');
          renderRichOrText(bodyEl, msg);
          bubble.appendChild(bodyEl);
          entry.bodyEl = bodyEl;
        }

        wrap.appendChild(bubble);

        if (msg.type !== 'user' && msg.type !== 'dice') {
          var kbdEl = document.createElement('div');
          kbdEl.className = 'ik-box';
          renderKeyboard(kbdEl, msg.replyMarkup, msg.messageId);
          wrap.appendChild(kbdEl);
          entry.kbdEl = kbdEl;
        }

        els.chatScroll.appendChild(wrap);
        state.renderedKeys.set(key, entry);
      } else {
        if ((msg.rev || 1) !== existing.rev) {
          existing.rev = msg.rev || 1;
          if (existing.isWidget) {
            if (msg.chatData !== existing.lastChatData) {
              existing.lastChatData = msg.chatData || '';
              if (existing.iframe && existing.iframe.contentWindow) {
                existing.iframe.contentWindow.postMessage({
                  type: 'tg_chat_data',
                  chatData: msg.chatData
                }, '*');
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
    }

    // Remove DOM nodes no longer present (e.g. switched chat or deleted or reset)
    var toRemove = [];
    state.renderedKeys.forEach(function (entry, key) {
      if (!activeKeys.has(key)) {
        entry.wrap.remove();
        toRemove.push(key);
      }
    });
    for (var r = 0; r < toRemove.length; r++) {
      state.renderedKeys.delete(toRemove[r]);
    }

    if (addedNew) {
      els.chatScroll.scrollTop = els.chatScroll.scrollHeight;
    }

    if (payload.lastToast && payload.lastToast.ts !== state.lastToastTs) {
      state.lastToastTs = payload.lastToast.ts;
      if (payload.lastToast.text) {
        showToast(payload.lastToast.text, payload.lastToast.showAlert);
      }
    }

    renderInspector(messages);

    // Ledger
    els.ledgerOwner.textContent = activeActor.firstName;
    var ledger = payload.ledger || [];
    if (ledger.length === 0) {
      els.ledgerList.innerHTML = '<div class="muted-txt">No ledger entries</div>';
    } else {
      var lFrag = document.createDocumentFragment();
      for (var l = 0; l < ledger.length; l++) {
        var le = ledger[l];
        var row = document.createElement('div');
        row.className = 'ledger-row';
        var leftDiv = document.createElement('div');
        var noteEl = document.createElement('div');
        noteEl.className = 'ledger-note';
        noteEl.textContent = le.note || le.kind;
        var subEl = document.createElement('div');
        subEl.className = 'ledger-sub';
        subEl.textContent = le.kind + ' · ' + le.eligibility + (le.refId ? ' · #' + le.refId : '');
        leftDiv.appendChild(noteEl);
        leftDiv.appendChild(subEl);

        var rightDiv = document.createElement('div');
        rightDiv.className = 'ledger-delta ' + (le.delta >= 0 ? 'pos' : 'neg');
        var dTxt = document.createElement('div');
        dTxt.textContent = (le.delta > 0 ? '+' : '') + le.delta;
        var balTxt = document.createElement('div');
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

  async function refreshState() {
    var res = await fetch('/api/state?actor=' + encodeURIComponent(state.actorId) + '&chat=' + encodeURIComponent(state.chatType));
    var data = await res.json();
    renderAll(data);
  }

  async function sendCommand(text) {
    var clean = String(text || '').trim();
    if (!clean) return;
    var res = await fetch('/api/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actorId: state.actorId, chatType: state.chatType, text: clean })
    });
    var data = await res.json();
    renderAll(data);
  }

  async function sendCallback(messageId, callbackData) {
    var res = await fetch('/api/callback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actorId: state.actorId,
        chatType: state.chatType,
        messageId: messageId,
        data: callbackData
      })
    });
    var data = await res.json();
    renderAll(data);
  }

  els.chatDmBtn.addEventListener('click', function () {
    state.chatType = 'dm';
    state.selectedMsgKey = null;
    refreshState();
  });
  els.chatGroupBtn.addEventListener('click', function () {
    state.chatType = 'group';
    state.selectedMsgKey = null;
    refreshState();
  });

  var betButtons = els.betRow.querySelectorAll('button');
  for (var b = 0; b < betButtons.length; b++) {
    (function (btn) {
      btn.addEventListener('click', function () {
        state.bet = Number(btn.dataset.bet) || 25;
        syncSidebarControls();
      });
    })(betButtons[b]);
  }

  document.getElementById('btnHome').addEventListener('click', function () {
    sendCommand('/home');
  });
  document.getElementById('btnTop').addEventListener('click', function () {
    sendCommand('/top');
  });
  document.getElementById('btnReset').addEventListener('click', async function () {
    state.renderedKeys.forEach(function (entry) { entry.wrap.remove(); });
    state.renderedKeys.clear();
    state.selectedMsgKey = null;
    state.haptics = [];
    renderHaptics();
    var res = await fetch('/api/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actorId: state.actorId, chatType: state.chatType })
    });
    var data = await res.json();
    renderAll(data);
    showToast('Simulator reset', false);
  });

  document.getElementById('clearInspectBtn').addEventListener('click', function () {
    state.selectedMsgKey = null;
    if (state.data) renderInspector(state.data.messages || []);
    els.chatScroll.scrollTop = els.chatScroll.scrollHeight;
  });

  els.themeBtn.addEventListener('click', function () {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', state.theme);
    els.themeBtn.textContent = state.theme === 'dark' ? '☀️ Light' : '🌙 Dark';
    var vars = PALETTES[state.theme];
    state.renderedKeys.forEach(function (entry) {
      if (entry.isWidget && entry.iframe && entry.iframe.contentWindow) {
        entry.iframe.contentWindow.postMessage({
          type: 'tg_theme',
          scheme: state.theme,
          vars: vars
        }, '*');
      }
    });
  });

  els.cmdForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var val = els.cmdInput.value;
    if (!val.trim()) return;
    els.cmdInput.value = '';
    sendCommand(val);
  });

  refreshState();
})();
</script>
</body>
</html>
`;

await seedSimulator();

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(SIMULATOR_HTML);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/state') {
      const actor = url.searchParams.get('actor') || '1001';
      const chat = url.searchParams.get('chat') || 'dm';
      const payload = await getStatePayload(actor, chat);
      sendJson(res, 200, payload);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/command') {
      const body = await readJsonBody(req);
      const actorId = Number(body.actorId) || 1001;
      const chatType = body.chatType === 'group' ? 'group' : 'dm';
      const text = String(body.text ?? '').trim();
      await runCommand({ actorId, chatType, text });
      const payload = await getStatePayload(actorId, chatType);
      sendJson(res, 200, payload);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/callback') {
      const body = await readJsonBody(req);
      const actorId = Number(body.actorId) || 1001;
      const chatType = body.chatType === 'group' ? 'group' : 'dm';
      const messageId = Number(body.messageId);
      const data = String(body.data ?? '');
      await runCallback({ actorId, chatType, messageId, data });
      const payload = await getStatePayload(actorId, chatType);
      sendJson(res, 200, payload);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/reset') {
      const body = await readJsonBody(req).catch(() => ({}));
      const actorId = Number(body.actorId) || 1001;
      const chatType = body.chatType === 'group' ? 'group' : 'dm';
      await seedSimulator();
      const payload = await getStatePayload(actorId, chatType);
      sendJson(res, 200, payload);
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    console.error('[simulator] request error:', err);
    sendJson(res, 500, { error: String(err?.message || err) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`nocasino Widget Simulator running at http://${HOST}:${PORT}`);
});
