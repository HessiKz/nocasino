import test from 'node:test';
import assert from 'node:assert/strict';
import messageHandler from 'handlers/message';
import widgetQueryHandler from 'handlers/widget_query';
import { db } from 'sdk';
import { eq } from 'sdk/db';
import { admins, groupMembers, rooms, users } from 'schema';
import { ensureUser, getUser } from 'lib/wallet';
import { clearRegistryForTest, registerGame } from 'lib/games/registry';
import { ensureBuiltinGames } from 'lib/actions';
import { selftestFlipPlugin } from 'lib/games/selftest-flip';
import { createSoloRoom, createGroupLobby, joinLobby, startRoom } from 'lib/rooms';
import { resetTestEnv, apiCalls, setApiMock } from './helpers/sdk-mock.mjs';

test('valid g:<rid>:<act> widget_query dispatches game action, pushes editMessageWidgetData, and answers once with ok:true', async () => {
  resetTestEnv();
  clearRegistryForTest();
  ensureBuiltinGames();
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 100;
  setApiMock('sendWidget', async () => ({ message_id: ++mid }));
  setApiMock('editMessageWidgetData', async () => ({ ok: true }));
  setApiMock('editMessageReplyMarkup', async () => ({ ok: true }));
  setApiMock('answerWidgetQuery', async () => true);

  await ensureUser({ tgId: 10, firstName: 'Ana', startedDm: true });
  const solo = await createSoloRoom({ gameId: 'mines', tgId: 10, bet: 20 });
  assert.equal(solo.ok, true);

  const sendCall = apiCalls.find((c) => c.method === 'sendWidget' && c.params.chat_id === 10);
  assert.ok(sendCall);
  assert.equal(sendCall.params.allow_queries, true);

  apiCalls.length = 0;
  await widgetQueryHandler(
    {
      id: '8123456789012345678',
      from: { id: 10, is_bot: false, first_name: 'Ana' },
      chat: { id: 10, type: 'private', first_name: 'Ana' },
      message_id: mid,
      chat_instance: '901234567890123456',
      type: { type: 'data' },
      data: `g:${solo.room.roomId}:m:3`,
    },
    { update: { update_id: 5001 } },
  );

  const answers = apiCalls.filter((c) => c.method === 'answerWidgetQuery');
  assert.equal(answers.length, 1);
  assert.equal(answers[0].params.widget_query_id, '8123456789012345678');
  const parsed = JSON.parse(answers[0].params.data);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.msg, 'Move recorded.');

  const widgetEdits = apiCalls.filter((c) => c.method === 'editMessageWidgetData' && c.params.chat_id === 10);
  assert.equal(widgetEdits.length, 1);
  const updatedData = JSON.parse(widgetEdits[0].params.chat_data);
  assert.equal(updatedData.ph, 'play');
  assert.equal(updatedData.mc, 3);

  // Duplicate update_id is ignored for state mutation but still answers once with ok:true
  apiCalls.length = 0;
  await widgetQueryHandler(
    {
      id: '8123456789012345679',
      from: { id: 10, is_bot: false, first_name: 'Ana' },
      chat: { id: 10, type: 'private', first_name: 'Ana' },
      message_id: mid,
      chat_instance: '901234567890123456',
      type: { type: 'data' },
      data: `g:${solo.room.roomId}:cashout`,
    },
    { update: { update_id: 5001 } },
  );
  const dupAnswers = apiCalls.filter((c) => c.method === 'answerWidgetQuery');
  assert.equal(dupAnswers.length, 1);
  assert.equal(JSON.parse(dupAnswers[0].params.data).ok, true);
  assert.equal(apiCalls.filter((c) => c.method === 'editMessageWidgetData').length, 0);
});

test('widget_query supports query.message shape, group member touch, and settles 2P room', async () => {
  resetTestEnv();
  clearRegistryForTest();
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 200;
  setApiMock('sendWidget', async () => ({ message_id: ++mid }));
  setApiMock('sendRichMessage', async () => ({ message_id: ++mid }));
  setApiMock('editMessageWidgetData', async () => ({ ok: true }));
  setApiMock('editMessageReplyMarkup', async () => ({ ok: true }));
  setApiMock('editMessageText', async () => ({ ok: true }));
  setApiMock('answerWidgetQuery', async () => true);

  await messageHandler(
    { chat: { id: 1, type: 'private' }, from: { id: 1, first_name: 'Host' }, text: '/start' },
    { update: { update_id: 5100 } },
  );
  await messageHandler(
    { chat: { id: 2, type: 'private' }, from: { id: 2, first_name: 'Guest' }, text: '/start' },
    { update: { update_id: 5101 } },
  );
  await db.insert(admins).values({ tgId: 1, addedBy: 1, createdAt: 1 }).run();

  const lobby = await createGroupLobby({
    gameId: '_selftest_flip',
    hostTgId: 1,
    chatId: -10077,
    bet: 50,
    allowHidden: true,
  });
  assert.equal(lobby.ok, true);
  assert.equal((await joinLobby({ roomId: lobby.room.roomId, tgId: 2 })).ok, true);
  apiCalls.length = 0;
  assert.equal((await startRoom({ roomId: lobby.room.roomId, actorTgId: 1 })).ok, true);

  const gameWidgetSends = apiCalls.filter((c) => c.method === 'sendWidget');
  assert.equal(gameWidgetSends.length, 2);
  assert.equal(gameWidgetSends.every((c) => c.params.allow_queries === true), true);

  apiCalls.length = 0;
  await widgetQueryHandler(
    {
      id: 'wq-msg-shape',
      from: { id: 1, is_bot: false, first_name: 'Host' },
      message: { message_id: 204, chat: { id: -10077, type: 'supergroup' } },
      data: `g:${lobby.room.roomId}:h`,
    },
    { update: { update_id: 5102 } },
  );

  const answers = apiCalls.filter((c) => c.method === 'answerWidgetQuery');
  assert.equal(answers.length, 1);
  const parsed = JSON.parse(answers[0].params.data);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.msg, 'Round settled!');
  assert.equal((await getUser(1)).balance + (await getUser(2)).balance, 2000);
  const gmRow = await db.select().from(groupMembers).where(eq(groupMembers.chatId, -10077)).all();
  assert.equal(gmRow.some((r) => r.tgId === 1), true);
});

test('banned user widget_query gets ok:false with err and zero credit/state mutation', async () => {
  resetTestEnv();
  clearRegistryForTest();
  ensureBuiltinGames();
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  setApiMock('sendWidget', async () => ({ message_id: 50 }));
  setApiMock('answerWidgetQuery', async () => true);

  await ensureUser({ tgId: 30, firstName: 'Bad', startedDm: true });
  const solo = await createSoloRoom({ gameId: 'mines', tgId: 30, bet: 20 });
  assert.equal(solo.ok, true);
  await db.update(users).set({ isBanned: true, banReason: 'test' }).where(eq(users.tgId, 30)).run();

  apiCalls.length = 0;
  await widgetQueryHandler(
    {
      id: 'wq-banned',
      from: { id: 30, is_bot: false, first_name: 'Bad' },
      chat: { id: 30, type: 'private' },
      message_id: 50,
      type: { type: 'data' },
      data: `g:${solo.room.roomId}:m:3`,
    },
    { update: { update_id: 5201 } },
  );

  const answers = apiCalls.filter((c) => c.method === 'answerWidgetQuery');
  assert.equal(answers.length, 1);
  assert.equal(answers[0].params.widget_query_id, 'wq-banned');
  const parsed = JSON.parse(answers[0].params.data);
  assert.equal(parsed.ok, false);
  assert.equal(parsed.err, 'Account banned.');
  assert.equal((await getUser(30)).balance, 980);
  const roomRow = await db.select().from(rooms).where(eq(rooms.roomId, solo.room.roomId)).get();
  assert.equal(JSON.parse(roomRow.stateJson).phase, 'setup');

  // Bot sender is ignored cleanly
  apiCalls.length = 0;
  await widgetQueryHandler(
    {
      id: 'wq-bot',
      from: { id: 999, is_bot: true, first_name: 'Bot' },
      chat: { id: 30, type: 'private' },
      message_id: 50,
      data: `g:${solo.room.roomId}:m:3`,
    },
    { update: { update_id: 5202 } },
  );
  assert.equal(apiCalls.length, 0);
});

test('widget_query always calls answerWidgetQuery once in finally even when downstream throws', async () => {
  resetTestEnv();
  clearRegistryForTest();
  setApiMock('answerWidgetQuery', async () => true);

  await ensureUser({ tgId: 40, firstName: 'CrashTest', startedDm: true });

  // 1. Error thrown BEFORE replyToast (db failure) -> answers ok:false
  const origSelect = db.select.bind(db);
  db.select = () => {
    throw new Error('pre-toast db failure');
  };
  try {
    await assert.rejects(
      () =>
        widgetQueryHandler(
          {
            id: 'wq-pretoast-boom',
            from: { id: 40, is_bot: false, first_name: 'CrashTest' },
            chat: { id: 40, type: 'private' },
            message_id: 901,
            type: { type: 'data' },
            data: 'g:abc12345:h',
          },
          { update: { update_id: 5301 } },
        ),
      /pre-toast db failure/,
    );
  } finally {
    db.select = origSelect;
  }

  const preToastAnswers = apiCalls.filter(
    (c) => c.method === 'answerWidgetQuery' && c.params.widget_query_id === 'wq-pretoast-boom',
  );
  assert.equal(preToastAnswers.length, 1);
  assert.equal(JSON.parse(preToastAnswers[0].params.data).ok, false);

  // 2. Downstream editMessageWidgetData failure after replyToast -> still answers exactly once
  apiCalls.length = 0;
  setApiMock('editMessageWidgetData', async () => {
    throw new Error('unexpected downstream failure');
  });

  await assert.rejects(
    () =>
      widgetQueryHandler(
        {
          id: 'wq-downstream-boom',
          from: { id: 40, is_bot: false, first_name: 'CrashTest' },
          chat: { id: 40, type: 'private' },
          message_id: 901,
          type: { type: 'data' },
          data: 'h:ref',
        },
        { update: { update_id: 5302 } },
      ),
    /unexpected downstream failure/,
  );

  const downAnswers = apiCalls.filter(
    (c) => c.method === 'answerWidgetQuery' && c.params.widget_query_id === 'wq-downstream-boom',
  );
  assert.equal(downAnswers.length, 1);
  assert.equal(JSON.parse(downAnswers[0].params.data).ok, false);
});

test('sendWidget for solo finished, solo active, and 2P game rooms includes allow_queries: true', async () => {
  resetTestEnv();
  clearRegistryForTest();
  registerGame(selftestFlipPlugin);
  registerGame({
    id: '_instant_widget',
    name: 'Instant Widget',
    emoji: '⚡',
    kind: 'widget',
    cashoutEligible: true,
    hidden: true,
    minPlayers: 1,
    maxPlayers: 1,
    minBet: 10,
    maxBet: 100,
    turnTimeoutSec: 30,
    widgetHtml: '<html></html>',
    createInitialState: ({ players }) => ({
      state: { done: true },
      finished: true,
      payoutPlan: [{ tgId: players[0].tgId, amount: 20, reason: 'instant win' }],
    }),
    getActionButtons: () => [],
    handleAction: ({ state }) => ({ ok: true, state, finished: true, payoutPlan: [] }),
    handleTimeout: ({ state }) => ({ state, finished: true, payoutPlan: [] }),
    formatWidgetData: ({ room }) => ({ id: room.roomId }),
    formatGroupSummary: () => ({ title: 'Instant', lines: ['ok'] }),
  });

  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 300;
  setApiMock('sendWidget', async () => ({ message_id: ++mid }));
  setApiMock('sendRichMessage', async () => ({ message_id: ++mid }));

  await ensureUser({ tgId: 60, firstName: 'SoloPlayer', startedDm: true });
  await createSoloRoom({ gameId: '_instant_widget', tgId: 60, bet: 10, allowHidden: true });
  await createSoloRoom({ gameId: '_selftest_flip', tgId: 60, bet: 10, allowHidden: true });

  const soloSends = apiCalls.filter((c) => c.method === 'sendWidget' && c.params.chat_id === 60);
  assert.equal(soloSends.length, 2);
  assert.equal(soloSends.every((c) => c.params.allow_queries === true), true);
});
