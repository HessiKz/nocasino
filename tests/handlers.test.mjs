import test from 'node:test';
import assert from 'node:assert/strict';
import messageHandler from 'handlers/message';
import callbackHandler from 'handlers/callback_query';
import { db } from 'sdk';
import { admins, groupMembers, rooms, users } from 'schema';
import { eq } from 'sdk/db';
import { getUser, ensureUser } from 'lib/wallet';
import { clearRegistryForTest } from 'lib/games/registry';
import { resetTestEnv, apiCalls, setApiMock } from './helpers/sdk-mock.mjs';

test('/start sends Home Widget, /play announces no games yet, and /start j_<room> auto-joins', async () => {
  resetTestEnv();
  clearRegistryForTest();
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 1;
  setApiMock('sendWidget', async () => ({ message_id: ++mid }));
  setApiMock('sendRichMessage', async () => ({ message_id: ++mid }));
  setApiMock('sendMessage', async () => ({ message_id: ++mid }));

  await messageHandler(
    { chat: { id: 10, type: 'private' }, from: { id: 10, first_name: 'Ana' }, text: '/start' },
    { update: { update_id: 1 } },
  );
  assert.equal((await getUser(10)).balance, 1000);
  assert.equal(apiCalls.filter((c) => c.method === 'sendWidget').length, 1);

  await messageHandler(
    { chat: { id: 10, type: 'private' }, from: { id: 10, first_name: 'Ana' }, text: '/play' },
    { update: { update_id: 2 } },
  );
  const playMsgCall = apiCalls.find((c) => c.method === 'sendMessage' && /Dice Roll/i.test(c.params.text));
  assert.ok(playMsgCall);
  assert.equal(/Slot Machine/i.test(playMsgCall.params.text) && /Blackjack/i.test(playMsgCall.params.text), true);
  assert.equal(playMsgCall.params.reply_markup.inline_keyboard.every((row) => row.length <= 3), true);
  assert.equal(playMsgCall.params.reply_markup.inline_keyboard.flat().some((b) => b.callback_data === 'p:blackjack:10'), true);

  // Admin opens selftest group lobby -> second user clicks deep link /start j_<roomId>
  await db.insert(admins).values({ tgId: 10, addedBy: 10, createdAt: 1 }).run();
  await messageHandler(
    { chat: { id: -10099, type: 'supergroup' }, from: { id: 10, first_name: 'Ana' }, text: '/admin selftest 25' },
    { update: { update_id: 3 } },
  );
  const lobbyCall = apiCalls.find(
    (c) => c.method === 'sendRichMessage' || (c.method === 'sendMessage' && c.params.chat_id === -10099),
  );
  assert.ok(lobbyCall);
  const joinBtn = JSON.stringify(lobbyCall.params).match(/start=j_([a-z0-9]+)/i);
  assert.ok(joinBtn);

  await messageHandler(
    { chat: { id: 20, type: 'private' }, from: { id: 20, first_name: 'Ben' }, text: `/start j_${joinBtn[1]}` },
    { update: { update_id: 4 } },
  );
  assert.equal((await getUser(20)).balance, 975);
  assert.equal(apiCalls.filter((c) => c.method === 'sendWidget').length, 2);

  // /blackjack and /bj shortcuts launch blackjack solo room
  apiCalls.length = 0;
  await messageHandler(
    { chat: { id: 30, type: 'private' }, from: { id: 30, first_name: 'Cam' }, text: '/blackjack 25' },
    { update: { update_id: 5 } },
  );
  assert.equal(apiCalls.some((c) => c.method === 'sendWidget' && c.params.chat_id === 30 && /Blackjack/i.test(c.params.caption || '')), true);

  apiCalls.length = 0;
  await messageHandler(
    { chat: { id: 31, type: 'private' }, from: { id: 31, first_name: 'Dan' }, text: '/bj 15' },
    { update: { update_id: 6 } },
  );
  assert.equal(apiCalls.some((c) => c.method === 'sendWidget' && c.params.chat_id === 31 && /Blackjack/i.test(c.params.caption || '')), true);

  // /poker and /holdem shortcuts launch poker solo room
  apiCalls.length = 0;
  await messageHandler(
    { chat: { id: 32, type: 'private' }, from: { id: 32, first_name: 'Eve' }, text: '/poker 25' },
    { update: { update_id: 7 } },
  );
  assert.equal(apiCalls.some((c) => c.method === 'sendWidget' && c.params.chat_id === 32 && /Texas Hold'em/i.test(c.params.caption || '')), true);

  apiCalls.length = 0;
  await messageHandler(
    { chat: { id: 33, type: 'private' }, from: { id: 33, first_name: 'Fay' }, text: '/holdem 15' },
    { update: { update_id: 8 } },
  );
  assert.equal(apiCalls.some((c) => c.method === 'sendWidget' && c.params.chat_id === 33 && /Texas Hold'em/i.test(c.params.caption || '')), true);

  // /roulette, /plinko, /crash, /mines, /chicken, /treasure, /safe, /hilo shortcuts launch solo rooms
  const shortcuts = [
    ['/roulette 10', 34, /Roulette/i, 9],
    ['/plinko 10', 35, /Plinko/i, 10],
    ['/crash 10', 36, /Crash/i, 11],
    ['/mines 10', 37, /Mines/i, 12],
    ['/chicken 10', 38, /Chicken Road/i, 13],
    ['/treasure 10', 39, /Treasure Hunt/i, 14],
    ['/safe 10', 40, /Crack the Safe/i, 15],
    ['/hilo 10', 41, /Higher or Lower/i, 16],
  ];
  for (const [text, uid, captionRe, updateId] of shortcuts) {
    apiCalls.length = 0;
    await messageHandler(
      { chat: { id: uid, type: 'private' }, from: { id: uid, first_name: `U${uid}` }, text },
      { update: { update_id: updateId } },
    );
    assert.equal(
      apiCalls.some((c) => c.method === 'sendWidget' && c.params.chat_id === uid && captionRe.test(c.params.caption || '')),
      true,
      `Expected ${text} shortcut to launch widget`,
    );
  }

  // Home widget puts all 12 games inside chatData.g as clickable [id, label, minBet] buttons (NO game under-buttons!)
  const { buildHomePayload } = await import('lib/home');
  const homePayload = await buildHomePayload(10, { tab: 'h' });
  const quickRows = homePayload.replyMarkup.inline_keyboard.filter((row) =>
    row.some((btn) => btn.callback_data?.startsWith('p:')),
  );
  assert.equal(quickRows.length, 0);
  assert.equal(homePayload.chatData.g.length, 12);
  assert.equal(homePayload.chatData.g.some((g) => Array.isArray(g) && g[0] === 'blackjack' && g[2] === 10), true);
  assert.equal(homePayload.chatData.g.some((g) => Array.isArray(g) && g[0] === 'poker' && g[2] === 10), true);
  assert.equal(homePayload.chatData.g.some((g) => Array.isArray(g) && g[0] === 'roulette' && g[2] === 10), true);

  // When no visible games are enabled (e.g. hidden flags), /play shows coming-soon message
  const { listVisibleGames } = await import('lib/games/registry');
  const prevVisible = listVisibleGames();
  for (const g of prevVisible) g.hidden = true;
  try {
    apiCalls.length = 0;
    await messageHandler(
      { chat: { id: 10, type: 'private' }, from: { id: 10, first_name: 'Ana' }, text: '/play' },
      { update: { update_id: 201 } },
    );
    assert.equal(apiCalls.some((c) => c.method === 'sendMessage' && /no games/i.test(c.params.text)), true);
  } finally {
    for (const g of prevVisible) g.hidden = false;
  }
});

test('/home, /top in DM & group, @botusername suffixes, and /admin DM-only enforcement', async () => {
  resetTestEnv();
  clearRegistryForTest();
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 10;
  setApiMock('sendWidget', async () => ({ message_id: ++mid }));
  setApiMock('sendRichMessage', async () => ({ message_id: ++mid }));
  setApiMock('sendMessage', async () => ({ message_id: ++mid }));

  await messageHandler(
    { chat: { id: 11, type: 'private' }, from: { id: 11, first_name: 'Alice' }, text: '/start' },
    { update: { update_id: 20 } },
  );
  await messageHandler(
    { chat: { id: 12, type: 'private' }, from: { id: 12, first_name: 'Bob' }, text: '/home' },
    { update: { update_id: 21 } },
  );
  assert.equal(apiCalls.filter((c) => c.method === 'sendWidget').length, 2);

  // /home in group directs user to Bot DM
  await messageHandler(
    { chat: { id: -10050, type: 'supergroup' }, from: { id: 11, first_name: 'Alice' }, text: '/home@nocasino_bot' },
    { update: { update_id: 22 } },
  );
  const gmRow = await db.select().from(groupMembers).where(eq(groupMembers.chatId, -10050)).all();
  assert.equal(gmRow.some((r) => r.tgId === 11), true);

  // /top in DM (global) vs group (per-group)
  apiCalls.length = 0;
  await messageHandler(
    { chat: { id: 12, type: 'private' }, from: { id: 12, first_name: 'Bob' }, text: '/top' },
    { update: { update_id: 23 } },
  );
  const dmTop = apiCalls.find((c) => c.method === 'sendRichMessage');
  assert.ok(dmTop);
  assert.equal(/Global/i.test(JSON.stringify(dmTop.params)), true);

  apiCalls.length = 0;
  await messageHandler(
    { chat: { id: -10050, type: 'supergroup' }, from: { id: 11, first_name: 'Alice' }, text: '/top@nocasino_bot' },
    { update: { update_id: 24 } },
  );
  const grpTop = apiCalls.find((c) => c.method === 'sendRichMessage');
  assert.ok(grpTop);
  assert.equal(/Group/i.test(JSON.stringify(grpTop.params)), true);
  assert.equal(JSON.stringify(grpTop.params).includes('Bob'), false);

  // Command addressed to another bot is ignored
  apiCalls.length = 0;
  await messageHandler(
    { chat: { id: -10050, type: 'supergroup' }, from: { id: 11, first_name: 'Alice' }, text: '/play@other_bot' },
    { update: { update_id: 25 } },
  );
  assert.equal(apiCalls.length, 0);

  // /admin credit blocked in group, allowed in DM
  await db.insert(admins).values({ tgId: 11, addedBy: 11, createdAt: 1 }).run();
  await messageHandler(
    { chat: { id: -10050, type: 'supergroup' }, from: { id: 11, first_name: 'Alice' }, text: '/admin credit 12 100 test' },
    { update: { update_id: 26 } },
  );
  assert.equal((await getUser(12)).balance, 1000);
  assert.equal(apiCalls.some((c) => c.method === 'sendMessage' && /private chat/i.test(c.params.text)), true);

  await messageHandler(
    { chat: { id: 11, type: 'private' }, from: { id: 11, first_name: 'Alice' }, text: '/admin credit 12 100 bonus' },
    { update: { update_id: 27 } },
  );
  assert.equal((await getUser(12)).balance, 1100);
});

test('end-to-end /admin selftest group flow, callback_query routing (h:*, r:*, g:*), /verify, and update_id dedupe', async () => {
  resetTestEnv();
  clearRegistryForTest();
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 100;
  setApiMock('sendWidget', async () => ({ message_id: ++mid }));
  setApiMock('sendRichMessage', async () => ({ message_id: ++mid }));
  setApiMock('sendMessage', async () => ({ message_id: ++mid }));

  await messageHandler(
    { chat: { id: 1, type: 'private' }, from: { id: 1, first_name: 'Host' }, text: '/start' },
    { update: { update_id: 100 } },
  );
  await messageHandler(
    { chat: { id: 2, type: 'private' }, from: { id: 2, first_name: 'Guest' }, text: '/start' },
    { update: { update_id: 101 } },
  );

  // Home callbacks h:daily, h:tab:t, and duplicate update_id dedupe
  await callbackHandler(
    {
      id: 'cq-daily',
      from: { id: 1, first_name: 'Host' },
      message: { message_id: 101, chat: { id: 1, type: 'private' } },
      data: 'h:daily',
    },
    { update: { update_id: 102 } },
  );
  assert.equal((await getUser(1)).balance, 1200);

  // Duplicate update_id on callback_query is ignored (still answers callback)
  await callbackHandler(
    {
      id: 'cq-daily-dup',
      from: { id: 1, first_name: 'Host' },
      message: { message_id: 101, chat: { id: 1, type: 'private' } },
      data: 'h:tab:t',
    },
    { update: { update_id: 102 } },
  );
  assert.equal(apiCalls.some((c) => c.method === 'answerCallbackQuery'), true);

  // Duplicate update_id on message is ignored
  await messageHandler(
    { chat: { id: 1, type: 'private' }, from: { id: 1, first_name: 'Host' }, text: '/admin selftest 50' },
    { update: { update_id: 100 } },
  );
  assert.equal((await db.select().from(rooms).all()).length, 0);

  // Host starts selftest group lobby
  await db.insert(admins).values({ tgId: 1, addedBy: 1, createdAt: 1 }).run();
  await messageHandler(
    { chat: { id: -10077, type: 'supergroup' }, from: { id: 1, first_name: 'Host' }, text: '/admin selftest 50' },
    { update: { update_id: 103 } },
  );
  const createdRoom = (await db.select().from(rooms).all())[0];
  assert.ok(createdRoom);
  const roomId = createdRoom.roomId;

  // Guest joins via group lobby button r:j:<roomId>
  await callbackHandler(
    {
      id: 'cq-join',
      from: { id: 2, first_name: 'Guest' },
      message: { message_id: createdRoom.lobbyMsgId, chat: { id: -10077, type: 'supergroup' } },
      data: `r:j:${roomId}`,
    },
    { update: { update_id: 104 } },
  );
  assert.equal((await getUser(2)).balance, 950);

  // Host starts via r:s:<roomId>
  await callbackHandler(
    {
      id: 'cq-start',
      from: { id: 1, first_name: 'Host' },
      message: { message_id: createdRoom.lobbyMsgId, chat: { id: -10077, type: 'supergroup' } },
      data: `r:s:${roomId}`,
    },
    { update: { update_id: 105 } },
  );

  // /verify before settled fails safely
  apiCalls.length = 0;
  await messageHandler(
    { chat: { id: -10077, type: 'supergroup' }, from: { id: 1, first_name: 'Host' }, text: `/verify ${roomId}` },
    { update: { update_id: 106 } },
  );
  assert.equal(apiCalls.some((c) => c.method === 'sendMessage' && /not settled/i.test(c.params.text)), true);

  // Host plays g:<roomId>:h -> settles room
  await callbackHandler(
    {
      id: 'cq-flip',
      from: { id: 1, first_name: 'Host' },
      message: { message_id: 105, chat: { id: 1, type: 'private' } },
      data: `g:${roomId}:h`,
    },
    { update: { update_id: 107 } },
  );
  assert.equal((await getUser(1)).balance + (await getUser(2)).balance, 2200);

  // /verify after settled succeeds
  apiCalls.length = 0;
  await messageHandler(
    { chat: { id: -10077, type: 'supergroup' }, from: { id: 2, first_name: 'Guest' }, text: `/verify ${roomId}` },
    { update: { update_id: 108 } },
  );
  assert.equal(apiCalls.some((c) => c.method === 'sendMessage' && /Verified room/i.test(c.params.text)), true);

  // Stale settled-room callback replay (g:*, r:j:*, r:s:*, r:l:*, r:x:*) fails safely with zero credit changes
  const bal1Before = (await getUser(1)).balance;
  const bal2Before = (await getUser(2)).balance;
  for (const [idx, data] of [
    `g:${roomId}:h`,
    `r:j:${roomId}`,
    `r:s:${roomId}`,
    `r:l:${roomId}`,
    `r:x:${roomId}`,
  ].entries()) {
    await callbackHandler(
      {
        id: `cq-stale-${idx}`,
        from: { id: 1, first_name: 'Host' },
        message: { message_id: 105, chat: { id: 1, type: 'private' } },
        data,
      },
      { update: { update_id: 200 + idx } },
    );
  }
  assert.equal((await getUser(1)).balance, bal1Before);
  assert.equal((await getUser(2)).balance, bal2Before);

  // Tapping Retry button r:r:<roomId> routes through callback_query -> dispatchAction -> retryRoom
  apiCalls.length = 0;
  await callbackHandler(
    {
      id: 'cq-retry-group',
      from: { id: 1, first_name: 'Host' },
      message: { message_id: 105, chat: { id: 1, type: 'private' } },
      data: `r:r:${roomId}`,
    },
    { update: { update_id: 250 } },
  );
  const retryToast = apiCalls.find(
    (c) => c.method === 'answerCallbackQuery' && c.params.callback_query_id === 'cq-retry-group',
  );
  assert.ok(retryToast);
  assert.equal(retryToast.params.text, 'New lobby created!');
  assert.equal((await db.select().from(rooms).all()).length, 2);

  // Repeating r:r while new lobby is open rejects cleanly with toast
  apiCalls.length = 0;
  await callbackHandler(
    {
      id: 'cq-retry-open',
      from: { id: 1, first_name: 'Host' },
      message: { message_id: 105, chat: { id: 1, type: 'private' } },
      data: `r:r:${roomId}`,
    },
    { update: { update_id: 251 } },
  );
  const retryRejectToast = apiCalls.find(
    (c) => c.method === 'answerCallbackQuery' && c.params.callback_query_id === 'cq-retry-open',
  );
  assert.ok(retryRejectToast);
  assert.equal(retryRejectToast.params.show_alert, true);
  assert.match(retryRejectToast.params.text, /open room/i);
});

test('banned user and stale callback replay are rejected with zero credit mutation (Review Focus #5)', async () => {
  resetTestEnv();
  clearRegistryForTest();
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  setApiMock('sendWidget', async () => ({ message_id: 50 }));
  setApiMock('sendRichMessage', async () => ({ message_id: 51 }));

  await messageHandler(
    { chat: { id: 30, type: 'private' }, from: { id: 30, first_name: 'Bad' }, text: '/start' },
    { update: { update_id: 10 } },
  );
  await ensureUser({ tgId: 31, firstName: 'Host', startedDm: true });
  await db.insert(admins).values({ tgId: 31, addedBy: 31, createdAt: 1 }).run();
  await messageHandler(
    { chat: { id: -10088, type: 'supergroup' }, from: { id: 31, first_name: 'Host' }, text: '/admin selftest 20' },
    { update: { update_id: 11 } },
  );
  const lobbyRoom = (await db.select().from(rooms).all())[0];

  await db.update(users).set({ isBanned: true, banReason: 'test' }).where(eq(users.tgId, 30)).run();

  await callbackHandler(
    {
      id: 'cq1',
      from: { id: 30, first_name: 'Bad' },
      message: { message_id: 50, chat: { id: 30, type: 'private' } },
      data: 'h:daily',
    },
    { update: { update_id: 12 } },
  );
  assert.equal((await getUser(30)).balance, 1000);

  await callbackHandler(
    {
      id: 'cq-banned-lobby',
      from: { id: 30, first_name: 'Bad' },
      message: { message_id: 51, chat: { id: -10088, type: 'supergroup' } },
      data: `r:j:${lobbyRoom.roomId}`,
    },
    { update: { update_id: 13 } },
  );
  assert.equal((await getUser(30)).balance, 1000);

  await callbackHandler(
    {
      id: 'cq2',
      from: { id: 30, first_name: 'Bad' },
      message: { message_id: 50, chat: { id: 30, type: 'private' } },
      data: 'g:missing1:h',
    },
    { update: { update_id: 14 } },
  );
  assert.equal(apiCalls.filter((c) => c.method === 'answerCallbackQuery').length >= 3, true);

  // Bot sender and missing from are ignored cleanly
  apiCalls.length = 0;
  await messageHandler(
    { chat: { id: 30, type: 'private' }, from: { id: 999, is_bot: true, first_name: 'Bot' }, text: '/start' },
    { update: { update_id: 15 } },
  );
  await callbackHandler(
    { id: 'cq-bot', from: { id: 999, is_bot: true, first_name: 'Bot' }, data: 'h:daily' },
    { update: { update_id: 16 } },
  );
  assert.equal(apiCalls.length, 0);
});

test('callback_query always attempts answerCallbackQuery in finally even if downstream throws', async () => {
  resetTestEnv();
  clearRegistryForTest();
  setApiMock('editMessageWidgetData', async () => {
    throw new Error('unexpected downstream failure');
  });
  setApiMock('answerCallbackQuery', async () => true);

  await ensureUser({ tgId: 40, firstName: 'CrashTest', startedDm: true });

  await assert.rejects(
    () =>
      callbackHandler(
        {
          id: 'cq-boom',
          from: { id: 40, first_name: 'CrashTest' },
          message: { message_id: 901, chat: { id: 40, type: 'private' } },
          data: 'h:ref',
        },
        { update: { update_id: 300 } },
      ),
    /unexpected downstream failure/,
  );
  // Note: h:ref calls replyToast before refreshHomeWidget; now test an error BEFORE replyToast runs
  apiCalls.length = 0;
  setApiMock('editMessageWidgetData', null);
  const origSelect = db.select.bind(db);
  db.select = () => {
    throw new Error('pre-toast db failure');
  };
  try {
    await assert.rejects(
      () =>
        callbackHandler(
          {
            id: 'cq-pretoast-boom',
            from: { id: 40, first_name: 'CrashTest' },
            message: { message_id: 901, chat: { id: 40, type: 'private' } },
            data: 'h:ref',
          },
          { update: { update_id: 301 } },
        ),
      /pre-toast db failure/,
    );
  } finally {
    db.select = origSelect;
  }

  const ans = apiCalls.find((c) => c.method === 'answerCallbackQuery' && c.params.callback_query_id === 'cq-pretoast-boom');
  assert.ok(ans, 'Expected answerCallbackQuery to be called in finally when pre-toast error occurred');
});
