import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import zlib from 'node:zlib';
import messageHandler from 'handlers/message';
import callbackHandler from 'handlers/callback_query';
import { db } from 'sdk';
import { eq } from 'sdk/db';
import { rooms } from 'schema';
import { BOOTSTRAP_ADMIN_IDS, START_BALANCE, DAILY_AMOUNT, COMEBACK_WIN_AMOUNT, COMEBACK_CONSOLATION_AMOUNT } from 'lib/config';
import { getUser } from 'lib/wallet';
import { sha256Hex, verifyCommitment } from 'lib/fairness';
import { clearRegistryForTest } from 'lib/games/registry';
import { HTML as HOME_HTML, ZLIB_BYTES as HOME_ZLIB } from 'lib/widgets/home';
import { HTML as FLIP_HTML, ZLIB_BYTES as FLIP_ZLIB } from 'lib/widgets/selftest-flip';
import { resetTestEnv, apiCalls, setApiMock } from './helpers/sdk-mock.mjs';

function assertWidgetPyPasses(html, chatDataJson, label) {
  const byteLen = Buffer.byteLength(chatDataJson, 'utf8');
  assert.equal(byteLen <= 1024, true, `${label} chat_data exceeded 1024B: ${byteLen}`);
  const out = execFileSync(
    'python3',
    ['-B', 'skills/telegram-widget/scripts/widget.py', 'check', '-', '--chat-data', chatDataJson],
    {
      input: html,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  const report = JSON.parse(out);
  assert.equal(report.ok, true, `${label} widget.py failed: ${out}`);
  assert.equal(report.errors.length, 0, `${label} widget.py errors: ${JSON.stringify(report.errors)}`);
  assert.equal(
    report.stats.compressed_bytes <= 3800,
    true,
    `${label} exceeded 3800B zlib: ${report.stats.compressed_bytes}`,
  );
  return report;
}

test('serverless linter passes with exit 0 and repo has required handoff files', () => {
  assert.equal(existsSync('scripts/check-all.mjs'), true);
  assert.equal(existsSync('.gitignore'), true);
  const out = execFileSync('node', ['skills/telegram-serverless/scripts/lint-project.mjs', '.', '--offline'], {
    encoding: 'utf8',
  });
  assert.equal(/^ERROR\b/m.test(out), false, out);
  assert.equal(/^WARN\b/m.test(out), false, out);
  assert.equal(/0 error\(s\), 0 warning\(s\)/.test(out), true, out);
});

test('end-to-end platform journey: onboarding, daily, comeback, 2P lobby, play, /verify, /top, /admin, ban guard, widgets', async () => {
  resetTestEnv();
  clearRegistryForTest();

  let updateId = 1000;
  let nextMsgId = 5000;
  const widgetPayloads = [];

  setApiMock('getMe', async () => ({ id: 999, username: 'nocasino_bot' }));
  setApiMock('sendMessage', async () => ({ message_id: ++nextMsgId }));
  setApiMock('sendRichMessage', async () => ({ message_id: ++nextMsgId }));
  setApiMock('editRichMessage', async () => ({ ok: true }));
  setApiMock('sendWidget', async (params) => {
    widgetPayloads.push({ method: 'sendWidget', params });
    return { message_id: ++nextMsgId };
  });
  setApiMock('editMessageWidgetData', async (params) => {
    widgetPayloads.push({ method: 'editMessageWidgetData', params });
    return true;
  });
  setApiMock('editMessageReplyMarkup', async () => true);
  setApiMock('answerCallbackQuery', async () => true);

  const adminId = BOOTSTRAP_ADMIN_IDS[0];
  const playerId = 2002;
  const outsiderId = 3003;
  const groupChatId = -100123456;

  // 1. Fresh DM onboarding for admin & player -> Home widgets sent
  await messageHandler(
    { chat: { id: adminId, type: 'private' }, from: { id: adminId, first_name: 'AdminHost', username: 'adminhost' }, text: '/start' },
    { update: { update_id: ++updateId } },
  );
  await messageHandler(
    { chat: { id: playerId, type: 'private' }, from: { id: playerId, first_name: 'GuestPlayer', username: 'guestp' }, text: '/start' },
    { update: { update_id: ++updateId } },
  );

  const adminUser0 = await getUser(adminId);
  const playerUser0 = await getUser(playerId);
  assert.equal(adminUser0.balance, START_BALANCE);
  assert.equal(playerUser0.balance, START_BALANCE);
  assert.equal(adminUser0.hasStartedDm, true);
  assert.equal(playerUser0.hasStartedDm, true);
  assert.equal(apiCalls.filter((c) => c.method === 'sendWidget').length, 2);

  // 2. Daily claim via Home widget callback
  await callbackHandler(
    {
      id: 'cq-e2e-daily',
      from: { id: playerId, first_name: 'GuestPlayer' },
      message: { message_id: playerUser0.homeWidgetMsgId, chat: { id: playerId, type: 'private' } },
      data: 'h:daily',
    },
    { update: { update_id: ++updateId } },
  );
  assert.equal((await getUser(playerId)).balance, START_BALANCE + DAILY_AMOUNT);

  // 3. Drain player to 0 via DM /admin debit -> zero-balance comeback round
  await messageHandler(
    {
      chat: { id: adminId, type: 'private' },
      from: { id: adminId, first_name: 'AdminHost' },
      message_id: 7001,
      text: `/admin debit ${playerId} ${START_BALANCE + DAILY_AMOUNT} zero_for_comeback`,
    },
    { update: { update_id: ++updateId } },
  );
  assert.equal((await getUser(playerId)).balance, 0);

  await callbackHandler(
    {
      id: 'cq-e2e-ref',
      from: { id: playerId, first_name: 'GuestPlayer' },
      message: { message_id: playerUser0.homeWidgetMsgId, chat: { id: playerId, type: 'private' } },
      data: 'h:ref',
    },
    { update: { update_id: ++updateId } },
  );
  const cbPromptData = JSON.parse(
    apiCalls.filter((c) => c.method === 'editMessageWidgetData' && c.params.chat_id === playerId).at(-1).params.chat_data,
  );
  assert.equal(cbPromptData.cb, 1);
  assert.equal(cbPromptData.csh.length, 16);

  await callbackHandler(
    {
      id: 'cq-e2e-comeback',
      from: { id: playerId, first_name: 'GuestPlayer' },
      message: { message_id: playerUser0.homeWidgetMsgId, chat: { id: playerId, type: 'private' } },
      data: 'h:cb:h',
    },
    { update: { update_id: ++updateId } },
  );
  const afterComebackBal = (await getUser(playerId)).balance;
  assert.equal(
    afterComebackBal === COMEBACK_WIN_AMOUNT || afterComebackBal === COMEBACK_CONSOLATION_AMOUNT,
    true,
    `Unexpected comeback balance: ${afterComebackBal}`,
  );

  // Credit player so they can join a 50-credit 2P lobby even if comeback was consolation (50)
  await messageHandler(
    {
      chat: { id: adminId, type: 'private' },
      from: { id: adminId, first_name: 'AdminHost' },
      message_id: 7002,
      text: `/admin credit ${playerId} 200 match_stake`,
    },
    { update: { update_id: ++updateId } },
  );
  const playerPreMatchBal = (await getUser(playerId)).balance;
  const adminPreMatchBal = (await getUser(adminId)).balance;

  // 4. 2P group lobby via /admin selftest 50 -> deep-link join -> start -> synced DM widgets -> play -> settle
  await messageHandler(
    { chat: { id: groupChatId, type: 'supergroup' }, from: { id: adminId, first_name: 'AdminHost' }, text: '/admin selftest 50' },
    { update: { update_id: ++updateId } },
  );
  const lobbyCardCall = apiCalls.filter((c) => c.method === 'sendRichMessage' && c.params.chat_id === groupChatId).at(-1);
  assert.ok(lobbyCardCall);
  const deepLinkMatch = JSON.stringify(lobbyCardCall.params).match(/https:\/\/t\.me\/nocasino_bot\?start=j_([a-z0-9]+)/i);
  assert.ok(deepLinkMatch, 'Expected deep-link join button on group lobby card');
  const roomId = deepLinkMatch[1];

  // Player joins via DM deep link /start j_<roomId>
  await messageHandler(
    { chat: { id: playerId, type: 'private' }, from: { id: playerId, first_name: 'GuestPlayer' }, text: `/start j_${roomId}` },
    { update: { update_id: ++updateId } },
  );
  assert.equal((await getUser(playerId)).balance, playerPreMatchBal - 50);

  // Host starts game in group
  const roomLobby = await db.select().from(rooms).where(eq(rooms.roomId, roomId)).get();
  await callbackHandler(
    {
      id: 'cq-e2e-start',
      from: { id: adminId, first_name: 'AdminHost' },
      message: { message_id: roomLobby.lobbyMsgId, chat: { id: groupChatId, type: 'supergroup' } },
      data: `r:s:${roomId}`,
    },
    { update: { update_id: ++updateId } },
  );

  const gameWidgetsSent = widgetPayloads.filter(
    (w) => w.method === 'sendWidget' && w.params.html === FLIP_HTML,
  );
  assert.equal(gameWidgetsSent.length, 2, 'Both players must receive synced DM game widgets');

  // /verify before settlement must keep seeds hidden
  apiCalls.length = 0;
  await messageHandler(
    { chat: { id: groupChatId, type: 'supergroup' }, from: { id: playerId, first_name: 'GuestPlayer' }, text: `/verify ${roomId}` },
    { update: { update_id: ++updateId } },
  );
  assert.equal(apiCalls.some((c) => c.method === 'sendMessage' && /not settled/i.test(c.params.text)), true);

  // Seat 0 (adminId) plays g:<roomId>:h -> settles room
  const hostWidgetMsgId = (await getUser(adminId)).homeWidgetMsgId + 1;
  await callbackHandler(
    {
      id: 'cq-e2e-play',
      from: { id: adminId, first_name: 'AdminHost' },
      message: { message_id: hostWidgetMsgId, chat: { id: adminId, type: 'private' } },
      data: `g:${roomId}:h`,
    },
    { update: { update_id: ++updateId } },
  );

  const settledRoom = await db.select().from(rooms).where(eq(rooms.roomId, roomId)).get();
  assert.equal(settledRoom.status, 'settled');
  assert.equal(
    (await getUser(adminId)).balance + (await getUser(playerId)).balance,
    adminPreMatchBal + playerPreMatchBal,
  );

  // 5. /verify after settlement succeeds and matches independent commit-reveal proof
  apiCalls.length = 0;
  await messageHandler(
    { chat: { id: groupChatId, type: 'supergroup' }, from: { id: playerId, first_name: 'GuestPlayer' }, text: `/verify ${roomId}` },
    { update: { update_id: ++updateId } },
  );
  const verifyMsg = apiCalls.find((c) => c.method === 'sendMessage' && /Verified room/i.test(c.params.text));
  assert.ok(verifyMsg, 'Expected /verify summary after settlement');
  assert.equal(sha256Hex(settledRoom.serverSeed), settledRoom.seedHash);
  assert.equal(
    verifyCommitment({
      serverSeed: settledRoom.serverSeed,
      seedHash: settledRoom.seedHash,
      clientSeed: settledRoom.clientSeed,
      nonce: 0,
      max: 2,
    }).valid,
    true,
  );

  // 6. Global /top (DM) and Group /top (group)
  await messageHandler(
    { chat: { id: outsiderId, type: 'private' }, from: { id: outsiderId, first_name: 'Outsider' }, text: '/start' },
    { update: { update_id: ++updateId } },
  );

  apiCalls.length = 0;
  await messageHandler(
    { chat: { id: playerId, type: 'private' }, from: { id: playerId, first_name: 'GuestPlayer' }, text: '/top' },
    { update: { update_id: ++updateId } },
  );
  const globalTop = apiCalls.find((c) => c.method === 'sendRichMessage');
  assert.ok(globalTop);
  assert.equal(/Global/i.test(JSON.stringify(globalTop.params)), true);
  assert.equal(JSON.stringify(globalTop.params).includes('Outsider'), true);

  apiCalls.length = 0;
  await messageHandler(
    { chat: { id: groupChatId, type: 'supergroup' }, from: { id: playerId, first_name: 'GuestPlayer' }, text: '/top' },
    { update: { update_id: ++updateId } },
  );
  const groupTop = apiCalls.find((c) => c.method === 'sendRichMessage');
  assert.ok(groupTop);
  assert.equal(/Group/i.test(JSON.stringify(groupTop.params)), true);
  assert.equal(JSON.stringify(groupTop.params).includes('Outsider'), false);

  // 7. DM /admin commands: history, add, remove, ban, unban + DM-only enforcement
  apiCalls.length = 0;
  await messageHandler(
    { chat: { id: groupChatId, type: 'supergroup' }, from: { id: adminId, first_name: 'AdminHost' }, text: `/admin ban ${outsiderId} test` },
    { update: { update_id: ++updateId } },
  );
  assert.equal(apiCalls.some((c) => c.method === 'sendMessage' && /private chat/i.test(c.params.text)), true);

  await messageHandler(
    { chat: { id: adminId, type: 'private' }, from: { id: adminId, first_name: 'AdminHost' }, text: `/admin add ${playerId}` },
    { update: { update_id: ++updateId } },
  );
  await messageHandler(
    { chat: { id: playerId, type: 'private' }, from: { id: playerId, first_name: 'GuestPlayer' }, text: `/admin history ${playerId} 5` },
    { update: { update_id: ++updateId } },
  );
  assert.equal(apiCalls.some((c) => c.method === 'sendMessage' && c.params.text.includes('match_stake')), true);

  await messageHandler(
    { chat: { id: adminId, type: 'private' }, from: { id: adminId, first_name: 'AdminHost' }, text: `/admin remove ${playerId}` },
    { update: { update_id: ++updateId } },
  );

  // 8. Ban user -> verify all replay/callback attempts rejected with zero balance mutation -> unban
  await messageHandler(
    { chat: { id: adminId, type: 'private' }, from: { id: adminId, first_name: 'AdminHost' }, text: `/admin ban ${outsiderId} abuse` },
    { update: { update_id: ++updateId } },
  );
  assert.equal((await getUser(outsiderId)).isBanned, true);

  const outsiderBalBefore = (await getUser(outsiderId)).balance;
  await callbackHandler(
    {
      id: 'cq-banned-daily',
      from: { id: outsiderId, first_name: 'Outsider' },
      message: { message_id: 9001, chat: { id: outsiderId, type: 'private' } },
      data: 'h:daily',
    },
    { update: { update_id: ++updateId } },
  );
  await callbackHandler(
    {
      id: 'cq-banned-room',
      from: { id: outsiderId, first_name: 'Outsider' },
      message: { message_id: 9002, chat: { id: groupChatId, type: 'supergroup' } },
      data: `r:j:${roomId}`,
    },
    { update: { update_id: ++updateId } },
  );
  await messageHandler(
    { chat: { id: outsiderId, type: 'private' }, from: { id: outsiderId, first_name: 'Outsider' }, text: '/start' },
    { update: { update_id: ++updateId } },
  );
  assert.equal((await getUser(outsiderId)).balance, outsiderBalBefore);

  await messageHandler(
    { chat: { id: adminId, type: 'private' }, from: { id: adminId, first_name: 'AdminHost' }, text: `/admin unban ${outsiderId}` },
    { update: { update_id: ++updateId } },
  );
  assert.equal((await getUser(outsiderId)).isBanned, false);

  // 9. Widget budgets & widget.py validation against real payloads emitted during E2E
  assert.equal(HOME_ZLIB > 0 && HOME_ZLIB <= 3800, true);
  assert.equal(FLIP_ZLIB > 0 && FLIP_ZLIB <= 3800, true);
  assert.equal(HOME_ZLIB, zlib.deflateSync(Buffer.from(HOME_HTML, 'utf8'), { level: 9 }).length);
  assert.equal(FLIP_ZLIB, zlib.deflateSync(Buffer.from(FLIP_HTML, 'utf8'), { level: 9 }).length);

  const latestHomeData = widgetPayloads
    .filter((w) => w.params.chat_id === playerId && w.method === 'editMessageWidgetData')
    .at(-1).params.chat_data;
  const latestFlipData = widgetPayloads
    .filter((w) => w.params.chat_id === adminId && w.method === 'editMessageWidgetData')
    .at(-1).params.chat_data;

  assertWidgetPyPasses(HOME_HTML, latestHomeData, 'home-e2e');
  assertWidgetPyPasses(FLIP_HTML, latestFlipData, 'selftest-flip-e2e');
});
