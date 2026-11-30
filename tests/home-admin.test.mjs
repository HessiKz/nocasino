import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureUser, applyCreditOp, getUser } from 'lib/wallet';
import {
  touchGroupMember,
  getGlobalLeaderboard,
  getGroupLeaderboard,
  formatLeaderboardCard,
} from 'lib/leaderboard';
import {
  sendHomeWidget,
  buildHomePayload,
  refreshHomeWidget,
  handleHomeAction,
} from 'lib/home';
import { handleAdminCommand, isAdmin, ensureBootstrapAdmins } from 'lib/admin';
import { registerGame, clearRegistryForTest } from 'lib/games/registry';
import { BotApiError, db } from 'sdk';
import { eq } from 'sdk/db';
import { admins, users, walletOps } from 'schema';
import { BOOTSTRAP_ADMIN_IDS } from 'lib/config';
import { resetTestEnv, apiCalls, setApiMock } from './helpers/sdk-mock.mjs';

test('global and per-group leaderboards exclude banned users and compute exact caller rank', async () => {
  resetTestEnv();
  await ensureUser({ tgId: 1, firstName: 'A', startedDm: true });
  await ensureUser({ tgId: 2, firstName: 'B', startedDm: true });
  await ensureUser({ tgId: 3, firstName: 'C', startedDm: true });
  await applyCreditOp({
    opKey: 'b:2',
    tgId: 2,
    delta: 500,
    kind: 'admin_credit',
    eligibility: 'promo',
    refType: 'admin',
    refId: '1',
    allowBanned: true,
  });
  await touchGroupMember(-10055, 1, 10);
  await touchGroupMember(-10055, 2, 10);
  await touchGroupMember(-10055, 2, 20);

  const glob = await getGlobalLeaderboard(3, 10);
  assert.equal(glob.entries[0].tgId, 2);
  assert.equal(glob.callerRank, 3);

  const grp = await getGroupLeaderboard(-10055, 1, 10);
  assert.deepEqual(grp.entries.map((e) => e.tgId), [2, 1]);
  assert.equal(grp.callerRank, 2);

  const card = formatLeaderboardCard('Group Top 10', grp.entries, grp.callerRank);
  assert.equal(card.title, 'Group Top 10');
  assert.equal(card.lines.length, 2);
  assert.equal(card.footer.includes('#2'), true);
});

test('sendHomeWidget strips reply_markup from previous widget and fits chat_data <= 1024B', async () => {
  resetTestEnv();
  await ensureUser({ tgId: 20, firstName: 'https://t.me/spam Alex', startedDm: true });
  let msgId = 100;
  setApiMock('sendWidget', async () => ({ message_id: ++msgId }));

  await sendHomeWidget(20, 20);
  await sendHomeWidget(20, 20);
  const stripCall = apiCalls.find((c) => c.method === 'editMessageReplyMarkup' && c.params.message_id === 101);
  assert.ok(stripCall);
  const { chatDataJson, replyMarkup } = await buildHomePayload(20, {});
  assert.equal(new TextEncoder().encode(chatDataJson).length <= 1024, true);
  assert.equal(chatDataJson.includes('t.me/spam'), false);

  const allBtns = replyMarkup.inline_keyboard.flat();
  for (const btn of allBtns) {
    assert.notEqual(btn.style, 'disabled');
    if (btn.style !== undefined) {
      assert.equal(['primary', 'success', 'danger'].includes(btn.style), true);
    }
  }
});

test('home actions handle daily claim, comeback pre-commit + play, tab switch, and banned guard', async () => {
  resetTestEnv();
  await ensureUser({ tgId: 30, firstName: 'BrokeUser', startedDm: true });
  let msgId = 200;
  setApiMock('sendWidget', async () => ({ message_id: ++msgId }));

  const nowMs = Date.UTC(2026, 10, 30, 12, 0, 0);
  await sendHomeWidget(30, 30, { nowMs });

  const toasts = [];
  await handleHomeAction({
    chatId: 30,
    tgId: 30,
    messageId: 201,
    action: 'h:daily',
    replyToast: async (text, alert) => toasts.push({ text, alert }),
    nowMs,
  });
  assert.equal((await getUser(30)).balance, 1200);
  assert.equal(toasts.at(-1).text.includes('200'), true);

  // Drain user to 0 so comeback becomes eligible
  await applyCreditOp({
    opKey: 'drain:30',
    tgId: 30,
    delta: -1200,
    kind: 'wager',
    eligibility: 'verifiable',
    refType: 'room',
    refId: 'r1',
  });

  const payloadCb = await buildHomePayload(30, { nowMs });
  const dataCb = JSON.parse(payloadCb.chatDataJson);
  assert.equal(dataCb.cb, 1);
  assert.equal(dataCb.csh.length, 16);

  await handleHomeAction({
    chatId: 30,
    tgId: 30,
    messageId: 201,
    action: 'h:cb:h',
    replyToast: async (text, alert) => toasts.push({ text, alert }),
    nowMs,
  });
  const afterCb = await getUser(30);
  assert.equal(afterCb.balance === 150 || afterCb.balance === 50, true);

  await handleHomeAction({
    chatId: 30,
    tgId: 30,
    messageId: 201,
    action: 'h:tab:t',
    replyToast: async (text, alert) => toasts.push({ text, alert }),
    nowMs,
  });
  const dataEdit = apiCalls.filter((c) => c.method === 'editMessageWidgetData').at(-1);
  assert.equal(JSON.parse(dataEdit.params.chat_data).tab, 't');

  await refreshHomeWidget(30, { msg: 'Synced', nowMs });
  const refEdit = apiCalls.filter((c) => c.method === 'editMessageWidgetData').at(-1);
  assert.equal(JSON.parse(refEdit.params.chat_data).msg, 'Synced');

  // Banned user blocked from home actions
  await db.update(users).set({ isBanned: true, banReason: 'test' }).where(eq(users.tgId, 30)).run();
  const balBeforeBan = (await getUser(30)).balance;
  await handleHomeAction({
    chatId: 30,
    tgId: 30,
    messageId: 201,
    action: 'h:daily',
    replyToast: async (text, alert) => toasts.push({ text, alert }),
    nowMs: nowMs + 86_400_000,
  });
  assert.equal((await getUser(30)).balance, balBeforeBan);
  assert.equal(toasts.at(-1).alert, true);
});

test('admin credit/debit/ban/unban/history/add/remove/selftest guards non-admins, group chats, and last admin', async () => {
  resetTestEnv();
  await ensureUser({ tgId: 50, firstName: 'Admin', startedDm: true });
  await ensureUser({ tgId: 51, firstName: 'Player\nFakeLine', startedDm: true });
  await db.insert(admins).values({ tgId: 50, addedBy: 50, createdAt: 1 }).run();
  assert.equal(await isAdmin(50), true);

  const denied = await handleAdminCommand({ chat: { id: 51, type: 'private' }, from: { id: 51 } }, ['history', '51']);
  assert.equal(denied, 'Unauthorized.');

  const groupBlocked = await handleAdminCommand({ chat: { id: -1001, type: 'supergroup' }, from: { id: 50 } }, ['credit', '51', '10', 'test']);
  assert.equal(/private chat/i.test(groupBlocked), true);

  const cr = await handleAdminCommand({ chat: { id: 50, type: 'private' }, from: { id: 50 } }, ['credit', '51', '250', 'promo', 'fix']);
  assert.equal(cr.includes('1250'), true);

  const dbRes = await handleAdminCommand({ chat: { id: 50, type: 'private' }, from: { id: 50 } }, ['debit', '51', '50', 'clawback']);
  assert.equal(dbRes.includes('1200'), true);

  const overDebit = await handleAdminCommand({ chat: { id: 50, type: 'private' }, from: { id: 50 } }, ['debit', '51', '99999', 'too much']);
  assert.equal(/insufficient_funds/i.test(overDebit), true);

  const remLast = await handleAdminCommand({ chat: { id: 50, type: 'private' }, from: { id: 50 } }, ['remove', '50']);
  assert.equal(/last admin/i.test(remLast), true);

  const ban = await handleAdminCommand({ chat: { id: 50, type: 'private' }, from: { id: 50 } }, ['ban', '51', 'abuse']);
  assert.equal(/banned/i.test(ban), true);
  const glob = await getGlobalLeaderboard(50, 10);
  assert.equal(glob.entries.some((e) => e.tgId === 51), false);

  // Admin credit works even when target user is banned (allowBanned: true)
  const crBanned = await handleAdminCommand({ chat: { id: 50, type: 'private' }, from: { id: 50 } }, ['credit', '51', '100', 'refund']);
  assert.equal(crBanned.includes('1300'), true);

  // Stuck 'applied' op is reconciled when /admin history runs
  await db.insert(walletOps).values({
    opKey: 'stuck:51',
    tgId: 51,
    delta: 1,
    kind: 'admin_credit',
    eligibility: 'promo',
    refType: 'admin',
    refId: '50',
    actorId: 50,
    note: 'healed',
    status: 'applied',
    balanceAfter: 1301,
    createdAt: 100,
  }).run();
  const hist = await handleAdminCommand({ chat: { id: 50, type: 'private' }, from: { id: 50 } }, ['history', '51', '5']);
  assert.equal(hist.includes('healed'), true);
  assert.equal(hist.split('\n')[0].includes('FakeLine'), true);
  assert.equal(hist.split('\n')[0].includes('Player FakeLine'), true);

  const unban = await handleAdminCommand({ chat: { id: 50, type: 'private' }, from: { id: 50 } }, ['unban', '51']);
  assert.equal(/unbanned/i.test(unban), true);

  // Add second admin and remove original
  await handleAdminCommand({ chat: { id: 50, type: 'private' }, from: { id: 50 } }, ['add', '51']);
  assert.equal(await isAdmin(51), true);
  await handleAdminCommand({ chat: { id: 51, type: 'private' }, from: { id: 51 } }, ['remove', '50']);
  assert.equal(await isAdmin(50), false);

  // Selftest allowed in group chat
  let selftestCalled = null;
  const stRes = await handleAdminCommand(
    { chat: { id: -1001, type: 'supergroup' }, from: { id: 51 } },
    ['selftest', '25'],
    async (ctx) => {
      selftestCalled = ctx;
      return 'Selftest started';
    },
  );
  assert.equal(stRes, 'Selftest started');
  assert.equal(selftestCalled.bet, 25);
});

test('ensureBootstrapAdmins seeds BOOTSTRAP_ADMIN_IDS when admins table is empty', async () => {
  resetTestEnv();
  await ensureBootstrapAdmins();
  for (const id of BOOTSTRAP_ADMIN_IDS) {
    assert.equal(await isAdmin(id), true);
  }
});

test('buildHomePayload gracefully trims worst-case multi-byte UTF-8 payloads to <= 1024 bytes', async () => {
  resetTestEnv();
  clearRegistryForTest();
  const noop = () => {};
  try {
    for (let i = 1; i <= 6; i++) {
      registerGame({
        id: `mb_${i}`,
        name: '龍'.repeat(18),
        emoji: '🎲',
        kind: 'widget',
        cashoutEligible: true,
        hidden: false,
        minPlayers: 1,
        maxPlayers: 4,
        minBet: 10,
        maxBet: 1000,
        turnTimeoutSec: 30,
        widgetHtml: '<p>x</p>',
        createInitialState: noop,
        getActionButtons: () => [],
        handleAction: noop,
        handleTimeout: noop,
        formatWidgetData: noop,
        formatGroupSummary: noop,
      });
    }

    const cjkEmojiName = '🪙' + '龍'.repeat(18); // 20 UTF-16 code units, 58 UTF-8 bytes
    await ensureUser({ tgId: 60, firstName: cjkEmojiName, startedDm: true });

    for (let i = 1; i <= 5; i++) {
      const topId = 60 + i;
      await ensureUser({ tgId: topId, firstName: '龍'.repeat(16), startedDm: true });
      await applyCreditOp({
        opKey: `top:${topId}`,
        tgId: topId,
        delta: 100000 * i,
        kind: 'admin_credit',
        eligibility: 'promo',
        refType: 'admin',
        refId: '1',
      });
    }

    for (let i = 1; i <= 5; i++) {
      await applyCreditOp({
        opKey: `tx:60:${i}`,
        tgId: 60,
        delta: 10000,
        kind: 'admin_credit',
        eligibility: 'promo',
        refType: 'admin',
        refId: '1',
        note: '龍'.repeat(22), // 22 UTF-16 code units = 66 UTF-8 bytes
      });
    }

    const { chatDataJson } = await buildHomePayload(60, {
      msg: '龍'.repeat(48), // 48 UTF-16 code units = 144 UTF-8 bytes
      nowMs: Date.UTC(2026, 10, 30, 12, 0, 0),
    });
    const byteLen = new TextEncoder().encode(chatDataJson).length;
    assert.equal(byteLen <= 1024, true, `Expected <= 1024 bytes, got ${byteLen}`);
    const parsed = JSON.parse(chatDataJson);
    assert.equal(typeof parsed.n, 'string');
    assert.equal(parsed.n.length > 0, true);
  } finally {
    clearRegistryForTest();
  }
});

test('refreshHomeWidget resends deleted widget, ignores not-modified, and honors opts.chatId/messageId', async () => {
  resetTestEnv();
  await ensureUser({ tgId: 70, firstName: 'WidgetUser', startedDm: true });
  let nextMsgId = 500;
  setApiMock('sendWidget', async () => ({ message_id: ++nextMsgId }));

  // 1. opts.chatId + opts.messageId work even when user.homeWidgetChatId/homeWidgetMsgId are null
  await refreshHomeWidget(70, { chatId: 70, messageId: 401, msg: 'ViaOpts' });
  const optEdit = apiCalls.filter((c) => c.method === 'editMessageWidgetData').at(-1);
  assert.equal(optEdit.params.chat_id, 70);
  assert.equal(optEdit.params.message_id, 401);
  assert.equal(apiCalls.some((c) => c.method === 'sendWidget'), false);

  // 2. 'message is not modified' on editMessageWidgetData / editMessageReplyMarkup must NOT resend
  apiCalls.length = 0;
  setApiMock('editMessageWidgetData', async () => {
    throw new BotApiError({ error_code: 400, description: 'Bad Request: message is not modified' }, 'editMessageWidgetData');
  });
  setApiMock('editMessageReplyMarkup', async () => {
    throw new BotApiError({ error_code: 400, description: 'Bad Request: message is not modified' }, 'editMessageReplyMarkup');
  });
  await refreshHomeWidget(70, { chatId: 70, messageId: 401 });
  assert.equal(apiCalls.some((c) => c.method === 'sendWidget'), false);

  // 3. 'message to edit not found' falls back to sendWidget and updates stored message_id
  apiCalls.length = 0;
  setApiMock('editMessageWidgetData', async () => {
    throw new BotApiError({ error_code: 400, description: 'Bad Request: message to edit not found' }, 'editMessageWidgetData');
  });
  setApiMock('editMessageReplyMarkup', null);
  const resent = await refreshHomeWidget(70, { chatId: 70, messageId: 401, msg: 'Resent' });
  assert.equal(resent.message_id, 501);
  assert.equal(apiCalls.filter((c) => c.method === 'sendWidget').length, 1);
  assert.equal((await getUser(70)).homeWidgetMsgId, 501);

  // 4. Non-benign error (e.g. 403 / 500) is re-thrown
  setApiMock('editMessageWidgetData', async () => {
    throw new BotApiError({ error_code: 403, description: 'Forbidden: bot was blocked by the user' }, 'editMessageWidgetData');
  });
  await assert.rejects(
    () => refreshHomeWidget(70),
    (err) => err instanceof BotApiError && err.code === 403,
  );
});

test('home falls back to rich card on INPUT_MEDIA_WIDGET_NOT_ALLOWED for /start, h:daily, and h:tab:t with buttons intact', async () => {
  resetTestEnv();
  await ensureUser({ tgId: 80, firstName: 'CardFallback', startedDm: true });
  let nextMsgId = 700;
  setApiMock('sendWidget', async () => {
    throw new BotApiError({ error_code: 400, description: 'Bad Request: INPUT_MEDIA_WIDGET_NOT_ALLOWED' }, 'sendWidget');
  });
  setApiMock('editMessageWidgetData', async () => {
    throw new BotApiError({ error_code: 400, description: 'Bad Request: INPUT_MEDIA_WIDGET_NOT_ALLOWED' }, 'editMessageWidgetData');
  });
  setApiMock('sendRichMessage', async () => ({ message_id: ++nextMsgId }));
  setApiMock('editMessageText', async () => ({ ok: true }));

  const nowMs = Date.UTC(2026, 10, 30, 12, 0, 0);
  const sent = await sendHomeWidget(80, 80, { nowMs });
  assert.equal(sent.message_id, 701);
  assert.equal((await getUser(80)).homeWidgetMsgId, 701);

  const initialCard = apiCalls.find((c) => c.method === 'sendRichMessage');
  assert.ok(initialCard);
  assert.equal(initialCard.params.chat_id, 80);
  assert.ok(Array.isArray(initialCard.params.rich_message?.blocks));
  const initialBtns = initialCard.params.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
  assert.equal(initialBtns.includes('h:daily'), true);
  assert.equal(initialBtns.includes('h:tab:t'), true);
  assert.equal(initialBtns.includes('h:ref'), true);

  const toasts = [];
  await handleHomeAction({
    chatId: 80,
    tgId: 80,
    messageId: 701,
    action: 'h:daily',
    replyToast: async (text, alert) => toasts.push({ text, alert }),
    nowMs,
  });
  assert.equal((await getUser(80)).balance, 1200);
  const dailyEdit = apiCalls.filter((c) => c.method === 'editMessageText').at(-1);
  assert.ok(dailyEdit);
  assert.equal(dailyEdit.params.message_id, 701);
  const dailyText = dailyEdit.params.rich_message.blocks.map((b) => b.text).join('\n');
  assert.equal(dailyText.includes('1,200') || dailyText.includes('1200'), true);
  const dailyBtns = dailyEdit.params.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
  assert.equal(dailyBtns.includes('h:tab:t'), true);

  await handleHomeAction({
    chatId: 80,
    tgId: 80,
    messageId: 701,
    action: 'h:tab:t',
    replyToast: async (text, alert) => toasts.push({ text, alert }),
    nowMs,
  });
  const tabEdit = apiCalls.filter((c) => c.method === 'editMessageText').at(-1);
  assert.ok(tabEdit);
  const tabText = tabEdit.params.rich_message.blocks.map((b) => b.text).join('\n');
  assert.equal(tabText.includes('#1'), true);
  const tabBtns = tabEdit.params.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
  assert.equal(tabBtns.includes('h:tab:h'), true);
  assert.equal(tabBtns.includes('h:ref'), true);
});

test('refreshHomeWidget edits fallback rich card in-place on MESSAGE_ID_INVALID / widget-not-found without resending, and resends only when editMessageText also fails as deleted', async () => {
  resetTestEnv();
  await ensureUser({ tgId: 81, firstName: 'FallbackEdit', startedDm: true });
  let nextMsgId = 800;
  setApiMock('sendWidget', async () => {
    throw new BotApiError({ error_code: 400, description: 'Bad Request: INPUT_MEDIA_WIDGET_NOT_ALLOWED' }, 'sendWidget');
  });
  setApiMock('sendRichMessage', async () => ({ message_id: ++nextMsgId }));
  setApiMock('editMessageText', async () => ({ ok: true }));

  const nowMs = Date.UTC(2026, 10, 30, 12, 0, 0);
  const sent = await sendHomeWidget(81, 81, { nowMs });
  assert.equal(sent.message_id, 801);

  // 1. editMessageWidgetData throws MESSAGE_ID_INVALID -> editMessageText succeeds in-place, NO resend
  apiCalls.length = 0;
  setApiMock('editMessageWidgetData', async () => {
    throw new BotApiError({ error_code: 400, description: 'Bad Request: MESSAGE_ID_INVALID' }, 'editMessageWidgetData');
  });
  await refreshHomeWidget(81, { chatId: 81, messageId: 801, msg: 'InPlace', nowMs });
  const inPlaceEdit = apiCalls.filter((c) => c.method === 'editMessageText');
  assert.equal(inPlaceEdit.length, 1);
  assert.equal(inPlaceEdit[0].params.message_id, 801);
  assert.equal(apiCalls.some((c) => c.method === 'sendRichMessage' || c.method === 'sendWidget'), false);
  assert.equal((await getUser(81)).homeWidgetMsgId, 801);

  // 2. editMessageWidgetData throws "message with widget to edit not found" and editMessageText returns "message is not modified" -> NO resend
  apiCalls.length = 0;
  setApiMock('editMessageWidgetData', async () => {
    throw new BotApiError(
      { error_code: 400, description: 'Bad Request: message with widget to edit not found' },
      'editMessageWidgetData',
    );
  });
  setApiMock('editMessageText', async () => {
    throw new BotApiError({ error_code: 400, description: 'Bad Request: message is not modified' }, 'editMessageText');
  });
  await refreshHomeWidget(81, { chatId: 81, messageId: 801, msg: 'Same', nowMs });
  assert.equal(apiCalls.some((c) => c.method === 'sendRichMessage' || c.method === 'sendWidget'), false);
  assert.equal((await getUser(81)).homeWidgetMsgId, 801);

  // 3. Both editMessageWidgetData AND editMessageText throw missing/invalid -> resends via sendHomeWidget
  apiCalls.length = 0;
  setApiMock('editMessageWidgetData', async () => {
    throw new BotApiError({ error_code: 400, description: 'Bad Request: MESSAGE_ID_INVALID' }, 'editMessageWidgetData');
  });
  setApiMock('editMessageText', async () => {
    throw new BotApiError({ error_code: 400, description: 'Bad Request: message to edit not found' }, 'editMessageText');
  });
  const resent1 = await refreshHomeWidget(81, { chatId: 81, messageId: 801, msg: 'Deleted1', nowMs });
  assert.equal(resent1.message_id, 802);
  assert.equal(apiCalls.filter((c) => c.method === 'sendRichMessage').length, 1);
  assert.equal((await getUser(81)).homeWidgetMsgId, 802);

  // 4. Both editMessageWidgetData AND editMessageText throw MESSAGE_ID_INVALID -> resends via sendHomeWidget
  apiCalls.length = 0;
  setApiMock('editMessageText', async () => {
    throw new BotApiError({ error_code: 400, description: 'Bad Request: MESSAGE_ID_INVALID' }, 'editMessageText');
  });
  const resent2 = await refreshHomeWidget(81, { chatId: 81, messageId: 802, msg: 'Deleted2', nowMs });
  assert.equal(resent2.message_id, 803);
  assert.equal(apiCalls.filter((c) => c.method === 'sendRichMessage').length, 1);
  assert.equal((await getUser(81)).homeWidgetMsgId, 803);
});

