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
import { db } from 'sdk';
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
  await ensureUser({ tgId: 51, firstName: 'Player', startedDm: true });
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
