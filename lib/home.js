import { api, db } from 'sdk';
import { eq } from 'sdk/db';
import { users } from 'schema';
import { HTML as HOME_HTML } from 'lib/widgets/home';
import { WIDGET_DATA_MAX_BYTES } from 'lib/config';
import {
  getUser,
  getRecentLedger,
  claimDaily,
  prepareComeback,
  playComeback,
} from 'lib/wallet';
import { getGlobalLeaderboard } from 'lib/leaderboard';
import { listVisibleGames } from 'lib/games/registry';
import { sanitizeWidgetText, assertWidgetDataSize } from 'lib/sanitize';
import {
  stripReplyMarkup,
  sendCard,
  editCard,
  isNotModifiedError,
  isMissingOrUneditable,
  isWidgetNotAllowed,
  isWidgetEditFallbackable,
} from 'lib/telegram';

const UTF8_ENCODER = new TextEncoder();

function chatDataByteLength(chatData) {
  return UTF8_ENCODER.encode(JSON.stringify(chatData)).length;
}

function trimHomeChatData(chatData) {
  if (chatDataByteLength(chatData) <= WIDGET_DATA_MAX_BYTES) return;

  if (chatData.msg) {
    const half = Math.floor(chatData.msg.length / 2);
    if (half > 0) {
      chatData.msg = sanitizeWidgetText(chatData.msg, half);
    }
    if (chatDataByteLength(chatData) > WIDGET_DATA_MAX_BYTES) {
      chatData.msg = '';
    }
  }

  while (chatDataByteLength(chatData) > WIDGET_DATA_MAX_BYTES && chatData.tx.length > 0) {
    chatData.tx.pop();
  }
  while (chatDataByteLength(chatData) > WIDGET_DATA_MAX_BYTES && chatData.top.length > 0) {
    chatData.top.pop();
  }
  while (chatDataByteLength(chatData) > WIDGET_DATA_MAX_BYTES && chatData.g.length > 0) {
    chatData.g.pop();
  }

  while (chatDataByteLength(chatData) > WIDGET_DATA_MAX_BYTES && chatData.n.length > 1) {
    const nextLen = Math.max(1, Math.floor(chatData.n.length / 2));
    const trimmed = sanitizeWidgetText(chatData.n, nextLen);
    if (!trimmed || trimmed.length >= chatData.n.length) break;
    chatData.n = trimmed;
  }
  if (chatDataByteLength(chatData) > WIDGET_DATA_MAX_BYTES && chatData.n !== 'Player') {
    chatData.n = 'Player';
  }
}

function formatDelta(delta) {
  return delta > 0 ? `+${delta}` : String(delta);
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
    default: return sanitizeWidgetText(g.name, 12);
  }
}

function buildReplyMarkup({ dReady, cbReady, tab }) {
  const rows = [];
  const row1 = [];
  if (dReady) {
    row1.push({ text: '🎁 Claim +200', callback_data: 'h:daily', style: 'success' });
  }
  if (cbReady) {
    row1.push({ text: '🪙 Comeback: Heads', callback_data: 'h:cb:h', style: 'primary' });
    row1.push({ text: '🪙 Comeback: Tails', callback_data: 'h:cb:t', style: 'primary' });
  }
  if (row1.length > 0) {
    rows.push(row1);
  }

  const row2 = [
    tab === 't'
      ? { text: '🏠 Home', callback_data: 'h:tab:h', style: 'primary' }
      : { text: '🏆 Leaderboard', callback_data: 'h:tab:t', style: 'primary' },
    { text: '🔄 Refresh', callback_data: 'h:ref' },
  ];
  rows.push(row2);

  return { inline_keyboard: rows };
}

export async function buildHomePayload(tgId, { tab = 'h', msg = '', nowMs = Date.now() } = {}) {
  const nowSec = Math.floor(nowMs / 1000);
  const activeTab = tab === 't' ? 't' : 'h';

  const cbStatus = await prepareComeback(tgId, nowSec);
  const user = await getUser(tgId);
  if (!user) {
    throw new Error(`User not found: ${tgId}`);
  }

  const today = new Date(nowMs).toISOString().slice(0, 10);
  const dReady = !user.isBanned && user.dailyClaimDay !== today;
  const cbReady = Boolean(cbStatus?.eligible && cbStatus?.seedHash);
  const csh = cbReady ? String(cbStatus.seedHash).slice(0, 16) : '';

  const visiblePlugins = listVisibleGames();
  const visibleGames = visiblePlugins.slice(0, 12).map((g) => {
    const shortName = getShortGameLabel(g);
    const label = g.emoji ? `${g.emoji} ${shortName}` : shortName;
    return [g.id, sanitizeWidgetText(label, 14), g.minBet];
  });

  const ledger = await getRecentLedger(tgId, 5);
  const tx = ledger.map((entry) => [
    formatDelta(entry.delta),
    sanitizeWidgetText(entry.note || entry.kind || '', 22),
  ]);

  const { entries: topEntries, callerRank } = await getGlobalLeaderboard(tgId, 5);
  const top = topEntries.slice(0, 5).map((e, i) => [
    sanitizeWidgetText(e.firstName || 'Player', 16) || 'Player',
    e.balance,
    i + 1,
  ]);

  const chatData = {
    n: sanitizeWidgetText(user.firstName || 'Player', 20) || 'Player',
    b: user.balance,
    d: dReady ? 1 : 0,
    cb: cbReady ? 1 : 0,
    csh,
    tab: activeTab,
    g: visibleGames,
    tx,
    top,
    rk: callerRank || 0,
    msg: sanitizeWidgetText(msg, 48),
  };

  trimHomeChatData(chatData);
  const chatDataJson = assertWidgetDataSize(chatData);
  const replyMarkup = buildReplyMarkup({ dReady, cbReady, tab: activeTab });
  const caption = `nocasino · Balance: ${user.balance} credits`;

  return { chatData, chatDataJson, replyMarkup, caption };
}

export function formatHomeCard(chatData) {
  const data = chatData && typeof chatData === 'object' ? chatData : {};
  const balText = Number(data.b ?? 0).toLocaleString('en-US');
  const footer = data.rk ? `Your rank: #${data.rk}` : 'nocasino';

  if (data.tab === 't') {
    const top = Array.isArray(data.top) ? data.top : [];
    const lines = top.length > 0
      ? top.map((entry, idx) => {
          const rank = entry?.[2] ?? idx + 1;
          const name = entry?.[0] || 'Player';
          const bal = Number(entry?.[1] ?? 0).toLocaleString('en-US');
          return `#${rank} ${name} — ${bal}`;
        })
      : ['No players yet.'];

    if (data.msg) {
      lines.unshift(String(data.msg));
    }

    return {
      title: '🏆 Global Top 5',
      lines,
      footer,
    };
  }

  const lines = [
    `Player: ${data.n || 'Player'} · Credits: ${balText}`,
  ];
  if (data.msg) {
    lines.push(String(data.msg));
  }
  lines.push(`Daily: ${data.d ? 'Ready (+200)' : 'Claimed today'}`);
  if (data.cb) {
    lines.push(
      data.csh
        ? `Comeback: Ready · Commit: ${data.csh}`
        : 'Comeback: Ready',
    );
  } else {
    lines.push('Comeback: Unavailable');
  }

  const games = Array.isArray(data.g) ? data.g : [];
  const gameLabels = games.map((item) => (Array.isArray(item) ? String(item[1] || item[0] || '') : String(item)));
  lines.push(gameLabels.length === 0 ? 'Games: Coming Soon' : `Games: ${gameLabels.join(', ')}`);

  const txs = Array.isArray(data.tx) ? data.tx : [];
  if (txs.length > 0) {
    lines.push('Recent:');
    for (const item of txs) {
      const delta = item?.[0] ?? '';
      const note = item?.[1] ?? '';
      lines.push(note ? `• ${delta} ${note}` : `• ${delta}`);
    }
  }

  return {
    title: '🎰 nocasino Home',
    lines,
    footer,
  };
}

export async function sendHomeWidget(chatId, tgId, opts = {}) {
  const prevUser = await getUser(tgId);
  const prevChatId = prevUser?.homeWidgetChatId;
  const prevMsgId = prevUser?.homeWidgetMsgId;

  const { chatData, chatDataJson, replyMarkup, caption } = await buildHomePayload(tgId, opts);
  let sent = null;
  try {
    sent = await api.sendWidget({
      chat_id: chatId,
      html: HOME_HTML,
      width: 0,
      height: 0,
      chat_data: chatDataJson,
      caption,
      allow_queries: true,
      reply_markup: replyMarkup,
    });
  } catch (err) {
    if (!isWidgetNotAllowed(err)) {
      throw err;
    }
    sent = await sendCard(chatId, {
      ...formatHomeCard(chatData),
      replyMarkup,
    });
  }

  if (sent?.message_id != null) {
    const nowSec = Math.floor((opts.nowMs ?? Date.now()) / 1000);
    await db
      .update(users)
      .set({
        homeWidgetChatId: chatId,
        homeWidgetMsgId: sent.message_id,
        updatedAt: nowSec,
      })
      .where(eq(users.tgId, tgId))
      .run();

    if (prevChatId != null && prevMsgId != null && (prevChatId !== chatId || prevMsgId !== sent.message_id)) {
      await stripReplyMarkup(prevChatId, prevMsgId);
    }
  }

  return sent;
}

export async function refreshHomeWidget(tgId, opts = {}) {
  const user = await getUser(tgId);
  if (!user) return;

  const chatId = opts.chatId ?? user.homeWidgetChatId;
  if (chatId == null) return;

  const messageId = opts.messageId ?? user.homeWidgetMsgId;
  if (messageId == null) {
    return await sendHomeWidget(chatId, tgId, opts);
  }

  const { chatData, chatDataJson, replyMarkup } = await buildHomePayload(tgId, opts);

  try {
    await api.editMessageWidgetData({
      chat_id: chatId,
      message_id: messageId,
      chat_data: chatDataJson,
    });
  } catch (err) {
    if (isWidgetEditFallbackable(err)) {
      try {
        return await editCard(chatId, messageId, {
          ...formatHomeCard(chatData),
          replyMarkup,
          throwOnMissing: true,
        });
      } catch (cardErr) {
        if (isMissingOrUneditable(cardErr)) {
          return await sendHomeWidget(chatId, tgId, opts);
        }
        throw cardErr;
      }
    }
    if (isMissingOrUneditable(err)) {
      return await sendHomeWidget(chatId, tgId, opts);
    }
    if (!isNotModifiedError(err)) {
      throw err;
    }
  }

  try {
    await api.editMessageReplyMarkup({
      chat_id: chatId,
      message_id: messageId,
      reply_markup: replyMarkup,
    });
  } catch (err) {
    if (isMissingOrUneditable(err)) {
      return await sendHomeWidget(chatId, tgId, opts);
    }
    if (!isNotModifiedError(err)) {
      throw err;
    }
  }
}

export async function handleHomeAction({ chatId, tgId, messageId, action, replyToast, nowMs = Date.now() }) {
  const toast = typeof replyToast === 'function' ? replyToast : async () => {};
  const user = await getUser(tgId);
  if (!user) {
    await toast('Account not found. Send /start first.', true);
    return;
  }
  if (user.isBanned) {
    await toast('Account banned.', true);
    return;
  }

  let tab = 'h';
  let msg = '';
  let toastText = 'Updated';
  let toastAlert = false;

  if (action === 'h:daily') {
    const res = await claimDaily(tgId, nowMs);
    if (res.ok) {
      msg = `Claimed +${res.amount} daily credits!`;
      toastText = `+${res.amount} credits claimed!`;
    } else if (res.reason === 'already_claimed') {
      msg = 'Daily already claimed today.';
      toastText = 'Daily bonus already claimed today.';
    } else {
      msg = 'Daily claim unavailable.';
      toastText = 'Daily claim unavailable.';
      toastAlert = true;
    }
  } else if (action === 'h:cb:h' || action === 'h:cb:t') {
    const pick = action === 'h:cb:h' ? 'h' : 't';
    const nowSec = Math.floor(nowMs / 1000);
    const res = await playComeback(tgId, pick, nowSec);
    if (res.ok) {
      const side = res.outcome === 'h' ? 'Heads' : 'Tails';
      msg = res.won
        ? `Comeback ${side}! Won +${res.reward}`
        : `Comeback ${side}: +${res.reward} bonus`;
      toastText = msg;
    } else {
      msg = `Comeback unavailable (${res.reason}).`;
      toastText = msg;
      toastAlert = true;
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
    await toast('Unknown home action.', true);
    return;
  }

  await toast(toastText, toastAlert);
  await refreshHomeWidget(tgId, { chatId, messageId, tab, msg, nowMs });
}
