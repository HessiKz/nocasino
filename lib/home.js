import { api, db } from 'sdk';
import { eq } from 'sdk/db';
import { users } from 'schema';
import { HTML as HOME_HTML } from 'lib/widgets/home';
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
import { safe, stripReplyMarkup } from 'lib/telegram';

function formatDelta(delta) {
  return delta > 0 ? `+${delta}` : String(delta);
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

  const visibleGames = listVisibleGames().slice(0, 6).map((g) => {
    const label = g.emoji ? `${g.emoji} ${g.name}` : g.name;
    return sanitizeWidgetText(label, 18);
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

  const chatDataJson = assertWidgetDataSize(chatData);
  const replyMarkup = buildReplyMarkup({ dReady, cbReady, tab: activeTab });
  const caption = `nocasino · Balance: ${user.balance} credits`;

  return { chatDataJson, replyMarkup, caption };
}

export async function sendHomeWidget(chatId, tgId, opts = {}) {
  const prevUser = await getUser(tgId);
  const prevChatId = prevUser?.homeWidgetChatId;
  const prevMsgId = prevUser?.homeWidgetMsgId;

  const { chatDataJson, replyMarkup, caption } = await buildHomePayload(tgId, opts);
  const sent = await api.sendWidget({
    chat_id: chatId,
    html: HOME_HTML,
    width: 0,
    height: 0,
    chat_data: chatDataJson,
    caption,
    reply_markup: replyMarkup,
  });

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
  if (!user || user.homeWidgetChatId == null || user.homeWidgetMsgId == null) {
    return;
  }

  const chatId = opts.chatId ?? user.homeWidgetChatId;
  const messageId = opts.messageId ?? user.homeWidgetMsgId;
  const { chatDataJson, replyMarkup } = await buildHomePayload(tgId, opts);

  await safe(() =>
    api.editMessageWidgetData({
      chat_id: chatId,
      message_id: messageId,
      chat_data: chatDataJson,
    }),
  );
  await safe(() =>
    api.editMessageReplyMarkup({
      chat_id: chatId,
      message_id: messageId,
      reply_markup: replyMarkup,
    }),
  );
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
