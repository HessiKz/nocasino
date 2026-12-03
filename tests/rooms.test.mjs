import test from 'node:test';
import assert from 'node:assert/strict';
import { db } from 'sdk';
import { eq } from 'sdk/db';
import { ledgerEntries, rooms, users } from 'schema';
import { ensureUser, getUser } from 'lib/wallet';
import { registerGame, clearRegistryForTest } from 'lib/games/registry';
import { selftestFlipPlugin } from 'lib/games/selftest-flip';
import {
  createSoloRoom,
  createGroupLobby,
  joinLobby,
  leaveLobby,
  startRoom,
  handleRoomAction,
  handleRoomTimeout,
  cancelExpiredLobby,
  verifyRoom,
  retryRoom,
} from 'lib/rooms';
import { resetTestEnv, apiCalls, setApiMock, BotApiError } from './helpers/sdk-mock.mjs';

test('group lobby enforces host/joiner hasStartedDm, seat limit, non-host Start, and full 2P DM widget sync (Review Focus #3 & #4)', async () => {
  resetTestEnv();
  clearRegistryForTest();
  registerGame(selftestFlipPlugin);
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 10;
  setApiMock('sendRichMessage', async () => ({ message_id: ++mid }));
  setApiMock('sendWidget', async () => ({ message_id: ++mid }));

  const hostId = 7512345678;
  const p2Id = 7512345679;
  const p3Id = 7512345680;
  const groupId = -1001987654321;

  await ensureUser({ tgId: hostId, firstName: 'Host', startedDm: false });
  const noDmHost = await createGroupLobby({
    gameId: '_selftest_flip',
    hostTgId: hostId,
    chatId: groupId,
    bet: 50,
    allowHidden: true,
  });
  assert.equal(noDmHost.ok, false);
  assert.equal(noDmHost.reason, 'dm_required');
  assert.equal(noDmHost.needsDmUrl?.includes('t.me/nocasino_bot'), true);
  assert.equal((await getUser(hostId)).balance, 1000); // never debited

  await ensureUser({ tgId: hostId, firstName: 'Host', startedDm: true });
  const created = await createGroupLobby({
    gameId: '_selftest_flip',
    hostTgId: hostId,
    chatId: groupId,
    bet: 50,
    allowHidden: true,
  });
  assert.equal(created.ok, true);
  assert.equal((await getUser(hostId)).balance, 950);

  // Verify lobby buttons obey style rules and <= 64B ASCII callback_data
  const lobbyCall = apiCalls.find((c) => c.method === 'sendRichMessage');
  assert.ok(lobbyCall);
  assert.equal(lobbyCall.params.chat_id, groupId);
  for (const btn of lobbyCall.params.reply_markup.inline_keyboard.flat()) {
    assert.notEqual(btn.style, 'disabled');
    if (btn.style !== undefined) {
      assert.equal(['primary', 'success', 'danger'].includes(btn.style), true);
    }
    if (btn.callback_data) {
      assert.equal(Buffer.byteLength(btn.callback_data, 'utf8') <= 64, true);
    }
  }

  // Verify refuses to reveal serverSeed before settled
  const preVerify = await verifyRoom(created.room.roomId);
  assert.equal(preVerify.ok, false);

  await ensureUser({ tgId: p2Id, firstName: 'P2', startedDm: false });
  const noDmP2 = await joinLobby({ roomId: created.room.roomId, tgId: p2Id });
  assert.equal(noDmP2.ok, false);
  assert.equal(noDmP2.reason, 'dm_required');
  assert.equal(noDmP2.needsDmUrl, `https://t.me/nocasino_bot?start=j_${created.room.roomId}`);
  assert.equal((await getUser(p2Id)).balance, 1000);

  await ensureUser({ tgId: p2Id, firstName: 'P2', startedDm: true });
  assert.equal((await joinLobby({ roomId: created.room.roomId, tgId: p2Id })).ok, true);

  // Third player rejected cleanly without losing credits (maxPlayers = 2)
  await ensureUser({ tgId: p3Id, firstName: 'P3', startedDm: true });
  const full = await joinLobby({ roomId: created.room.roomId, tgId: p3Id });
  assert.equal(full.ok, false);
  assert.equal((await getUser(p3Id)).balance, 1000);

  // Non-host cannot start
  const badStart = await startRoom({ roomId: created.room.roomId, actorTgId: p2Id });
  assert.equal(badStart.ok, false);

  assert.equal((await startRoom({ roomId: created.room.roomId, actorTgId: hostId })).ok, true);
  assert.equal(apiCalls.filter((c) => c.method === 'sendWidget').length, 2);

  // Verify still refused while active
  assert.equal((await verifyRoom(created.room.roomId)).ok, false);

  // Host picks Heads -> settles, reveals seed, pays 100 to winner
  const act = await handleRoomAction({ roomId: created.room.roomId, tgId: hostId, action: 'h' });
  assert.equal(act.ok, true);
  assert.equal(act.finished, true);
  const totalBal = (await getUser(hostId)).balance + (await getUser(p2Id)).balance;
  assert.equal(totalBal, 2000);

  // Payout ledger entry is marked 'verifiable'
  const payoutRows = await db
    .select()
    .from(ledgerEntries)
    .where(eq(ledgerEntries.refId, created.room.roomId))
    .all();
  const payoutEntry = payoutRows.find((r) => r.kind === 'payout');
  assert.ok(payoutEntry);
  assert.equal(payoutEntry.eligibility, 'verifiable');
  assert.equal(payoutEntry.opKey, `room:${created.room.roomId}:pay:${payoutEntry.tgId}`);

  // Replay action after settlement fails cleanly
  const replay = await handleRoomAction({ roomId: created.room.roomId, tgId: hostId, action: 't' });
  assert.equal(replay.ok, false);

  const ver = await verifyRoom(created.room.roomId);
  assert.equal(ver.ok, true);
  assert.equal(ver.summary.includes('Verified'), true);
  assert.equal(ver.summary.includes(String(hostId)), true);
  assert.equal(ver.summary.includes(String(p2Id)), true);
});

test('concurrent last-seat lobby race seats at most maxPlayers and never debits loser', async () => {
  resetTestEnv();
  clearRegistryForTest();
  registerGame(selftestFlipPlugin);
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 50;
  setApiMock('sendRichMessage', async () => ({ message_id: ++mid }));

  const hostId = 7512345690;
  const p2Id = 7512345691;
  const p3Id = 7512345692;
  await ensureUser({ tgId: hostId, firstName: 'Host', startedDm: true });
  await ensureUser({ tgId: p2Id, firstName: 'RacerA', startedDm: true });
  await ensureUser({ tgId: p3Id, firstName: 'RacerB', startedDm: true });

  const created = await createGroupLobby({
    gameId: '_selftest_flip',
    hostTgId: hostId,
    chatId: -1001987654322,
    bet: 50,
    allowHidden: true,
  });
  assert.equal(created.ok, true);

  const [resA, resB] = await Promise.all([
    joinLobby({ roomId: created.room.roomId, tgId: p2Id }),
    joinLobby({ roomId: created.room.roomId, tgId: p3Id }),
  ]);

  const successes = [resA, resB].filter((r) => r.ok);
  const failures = [resA, resB].filter((r) => !r.ok);
  assert.equal(successes.length, 1);
  assert.equal(failures.length, 1);

  const roomRow = await db.select().from(rooms).where(eq(rooms.roomId, created.room.roomId)).get();
  assert.equal(roomRow.playerCount, 2);
  assert.equal(roomRow.pot, 100);

  const balA = (await getUser(p2Id)).balance;
  const balB = (await getUser(p3Id)).balance;
  assert.equal(balA + balB, 1950);
  assert.equal(resA.ok ? balA : balB, 950);
  assert.equal(resA.ok ? balB : balA, 1000);
});

test('stale lobby expiry refunds all seated players; active timeout forfeits inactive turn player', async () => {
  resetTestEnv();
  clearRegistryForTest();
  registerGame(selftestFlipPlugin);
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  setApiMock('sendRichMessage', async () => ({ message_id: 20 }));
  setApiMock('sendWidget', async () => ({ message_id: 21 }));

  await ensureUser({ tgId: 100, firstName: 'H', startedDm: true });
  await ensureUser({ tgId: 101, firstName: 'G', startedDm: true });

  const t0 = 1_700_000_000_000;
  const r1 = await createGroupLobby({
    gameId: '_selftest_flip',
    hostTgId: 100,
    chatId: -1001,
    bet: 40,
    allowHidden: true,
    nowMs: t0,
  });
  await joinLobby({ roomId: r1.room.roomId, tgId: 101, nowMs: t0 + 1000 });

  // Not expired yet -> rejected
  const earlyExp = await cancelExpiredLobby({ roomId: r1.room.roomId, actorTgId: 101, nowMs: t0 + 500_000 });
  assert.equal(earlyExp.ok, false);

  const exp = await cancelExpiredLobby({ roomId: r1.room.roomId, actorTgId: 101, nowMs: t0 + 601_000 });
  assert.equal(exp.ok, true);
  assert.equal((await getUser(100)).balance, 1000);
  assert.equal((await getUser(101)).balance, 1000);

  // Active timeout
  const r2 = await createGroupLobby({
    gameId: '_selftest_flip',
    hostTgId: 100,
    chatId: -1001,
    bet: 40,
    allowHidden: true,
    nowMs: t0 + 700_000,
  });
  await joinLobby({ roomId: r2.room.roomId, tgId: 101, nowMs: t0 + 701_000 });
  await startRoom({ roomId: r2.room.roomId, actorTgId: 100, nowMs: t0 + 702_000 });

  // Too early for timeout
  const earlyTo = await handleRoomTimeout({ roomId: r2.room.roomId, actorTgId: 101, nowMs: t0 + 710_000 });
  assert.equal(earlyTo.ok, false);

  const to = await handleRoomTimeout({ roomId: r2.room.roomId, actorTgId: 101, nowMs: t0 + 735_000 });
  assert.equal(to.ok, true);
  assert.equal(to.finished, true);
  assert.equal((await getUser(101)).balance, 1040);
});

test('createSoloRoom, leaveLobby refund/cancel, lobby edit throttle, and sticker requestDice hook work end-to-end', async () => {
  resetTestEnv();
  clearRegistryForTest();
  registerGame(selftestFlipPlugin);
  registerGame({
    id: '_mock_dice',
    name: 'Mock Dice',
    emoji: '🎲',
    kind: 'sticker',
    cashoutEligible: false,
    hidden: true,
    minPlayers: 1,
    maxPlayers: 3,
    minBet: 10,
    maxBet: 100,
    turnTimeoutSec: 30,
    widgetHtml: null,
    createInitialState: () => ({ state: { rolled: false } }),
    getActionButtons: () => [[{ text: 'Roll', action: 'roll', style: 'primary' }]],
    handleAction: ({ state, player, diceValue }) => {
      if (diceValue == null) return { ok: true, state, requestDice: '🎲' };
      return {
        ok: true,
        state: { rolled: true, diceValue },
        finished: true,
        payoutPlan: [{ tgId: player.tgId, amount: diceValue >= 4 ? 20 : 0, reason: 'dice' }],
      };
    },
    handleTimeout: ({ state }) => ({ state, finished: true, payoutPlan: [], note: 'timeout' }),
    formatWidgetData: () => ({}),
    formatGroupSummary: ({ state }) => ({ title: 'Mock Dice', lines: [`v=${state.diceValue || 0}`] }),
  });
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  setApiMock('sendRichMessage', async () => ({ message_id: 30 }));
  setApiMock('sendWidget', async () => ({ message_id: 31 }));
  setApiMock('sendDice', async () => ({ message_id: 32, dice: { emoji: '🎲', value: 6 } }));

  const t0 = 1_700_001_000_000;
  await ensureUser({ tgId: 200, firstName: 'Solo', startedDm: true });
  await ensureUser({ tgId: 201, firstName: 'Guest1', startedDm: true });
  await ensureUser({ tgId: 202, firstName: 'Guest2', startedDm: true });

  const solo = await createSoloRoom({ gameId: '_selftest_flip', tgId: 200, bet: 20, allowHidden: true, nowMs: t0 });
  assert.equal(solo.ok, true);
  const soloAct = await handleRoomAction({ roomId: solo.room.roomId, tgId: 200, action: 'h', nowMs: t0 + 1000 });
  assert.equal(soloAct.finished, true);

  // Throttled lobby edit (>= 3000ms) & non-host leaveLobby refund
  const thr = await createGroupLobby({
    gameId: '_mock_dice',
    hostTgId: 200,
    chatId: -1007,
    bet: 10,
    allowHidden: true,
    nowMs: t0 + 10_000,
  });
  apiCalls.length = 0;
  // Join within 500ms -> throttled (no editMessageText)
  await joinLobby({ roomId: thr.room.roomId, tgId: 201, nowMs: t0 + 10_500 });
  assert.equal(apiCalls.filter((c) => c.method === 'editMessageText').length, 0);
  // Join after 3500ms -> edits lobby card
  await joinLobby({ roomId: thr.room.roomId, tgId: 202, nowMs: t0 + 14_000 });
  assert.equal(apiCalls.filter((c) => c.method === 'editMessageText').length, 1);
  // Non-host leave refunds only guest 201; room remains open
  const bal201Before = (await getUser(201)).balance;
  const guestLeave = await leaveLobby({ roomId: thr.room.roomId, tgId: 201, nowMs: t0 + 18_000 });
  assert.equal(guestLeave.ok, true);
  assert.equal(guestLeave.cancelled, false);
  assert.equal((await getUser(201)).balance, bal201Before + 10);

  // Host leaveLobby cancels and refunds remaining players
  const bal200Before = (await getUser(200)).balance;
  const bal202Before = (await getUser(202)).balance;
  const hostLeave = await leaveLobby({ roomId: thr.room.roomId, tgId: 200, nowMs: t0 + 18_500 });
  assert.equal(hostLeave.ok, true);
  assert.equal(hostLeave.cancelled, true);
  assert.equal((await getUser(200)).balance, bal200Before + 10);
  assert.equal((await getUser(202)).balance, bal202Before + 10);

  // Sticker game calls api.sendDice and resolves fun_only payout
  const sRoom = await createGroupLobby({
    gameId: '_mock_dice',
    hostTgId: 200,
    chatId: -1007,
    bet: 10,
    allowHidden: true,
    nowMs: t0 + 20_000,
  });
  await startRoom({ roomId: sRoom.room.roomId, actorTgId: 200, nowMs: t0 + 21_000 });
  const sAct = await handleRoomAction({ roomId: sRoom.room.roomId, tgId: 200, action: 'roll', nowMs: t0 + 22_000 });
  assert.equal(sAct.finished, true);
  assert.equal(apiCalls.filter((c) => c.method === 'sendDice').length, 1);

  const stickerPayout = (
    await db.select().from(ledgerEntries).where(eq(ledgerEntries.refId, sRoom.room.roomId)).all()
  ).find((r) => r.kind === 'payout');
  assert.ok(stickerPayout);
  assert.equal(stickerPayout.eligibility, 'fun_only');
});

test('startRoom handles 403 blocked DM on player 2 by cancelling room, stripping DM widgets, and refunding all players', async () => {
  resetTestEnv();
  clearRegistryForTest();
  registerGame(selftestFlipPlugin);
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 100;
  setApiMock('sendRichMessage', async () => ({ message_id: ++mid }));
  setApiMock('sendWidget', async (params) => {
    if (params.chat_id === 302) {
      throw new BotApiError({ error_code: 403, description: 'Forbidden: bot was blocked by the user' }, 'sendWidget');
    }
    return { message_id: ++mid };
  });

  await ensureUser({ tgId: 301, firstName: 'Host', startedDm: true });
  await ensureUser({ tgId: 302, firstName: 'Blocker', startedDm: true });

  const created = await createGroupLobby({
    gameId: '_selftest_flip',
    hostTgId: 301,
    chatId: -100301,
    bet: 50,
    allowHidden: true,
  });
  assert.equal(created.ok, true);
  assert.equal((await joinLobby({ roomId: created.room.roomId, tgId: 302 })).ok, true);

  const started = await startRoom({ roomId: created.room.roomId, actorTgId: 301 });
  assert.equal(started.ok, false);
  assert.equal(started.reason, 'dm_blocked');
  assert.equal(started.blockedTgId, 302);

  const roomRow = await db.select().from(rooms).where(eq(rooms.roomId, created.room.roomId)).get();
  assert.equal(roomRow.status, 'cancelled');
  assert.equal((await getUser(301)).balance, 1000);
  assert.equal((await getUser(302)).balance, 1000);

  const editLobby = apiCalls.filter((c) => c.method === 'editMessageText' && c.params.chat_id === -100301);
  assert.equal(editLobby.length >= 1, true);
  const lastEdit = editLobby[editLobby.length - 1];
  assert.deepEqual(lastEdit.params.reply_markup, { inline_keyboard: [] });
  const strippedP1 = apiCalls.find((c) => c.method === 'editMessageReplyMarkup' && c.params.chat_id === 301);
  assert.ok(strippedP1);
});

test('syncPlayerWidgets / settleRoom skips 403 blocked DM on player 1 without failing payouts or player 2 / group updates', async () => {
  resetTestEnv();
  clearRegistryForTest();
  registerGame(selftestFlipPlugin);
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 200;
  setApiMock('sendRichMessage', async () => ({ message_id: ++mid }));
  setApiMock('sendWidget', async () => ({ message_id: ++mid }));
  setApiMock('editMessageWidgetData', async (params) => {
    if (params.chat_id === 401) {
      throw new BotApiError({ error_code: 403, description: 'Forbidden: bot was blocked by the user' }, 'editMessageWidgetData');
    }
    return { ok: true };
  });

  await ensureUser({ tgId: 401, firstName: 'Host', startedDm: true });
  await ensureUser({ tgId: 402, firstName: 'Guest', startedDm: true });

  const created = await createGroupLobby({
    gameId: '_selftest_flip',
    hostTgId: 401,
    chatId: -100401,
    bet: 50,
    allowHidden: true,
  });
  await joinLobby({ roomId: created.room.roomId, tgId: 402 });
  assert.equal((await startRoom({ roomId: created.room.roomId, actorTgId: 401 })).ok, true);

  apiCalls.length = 0;
  const act = await handleRoomAction({ roomId: created.room.roomId, tgId: 401, action: 'h' });
  assert.equal(act.ok, true);
  assert.equal(act.finished, true);

  const roomRow = await db.select().from(rooms).where(eq(rooms.roomId, created.room.roomId)).get();
  assert.equal(roomRow.status, 'settled');
  assert.equal((await getUser(401)).balance + (await getUser(402)).balance, 2000);

  const p2WidgetEdit = apiCalls.find((c) => c.method === 'editMessageWidgetData' && c.params.chat_id === 402);
  assert.ok(p2WidgetEdit);
  const groupSummaryEdit = apiCalls.find((c) => c.method === 'editMessageText' && c.params.chat_id === -100401);
  assert.ok(groupSummaryEdit);
});

test('concurrent handleRoomAction race enforces state/nonce CAS with no double payout or privateJson corruption', async () => {
  resetTestEnv();
  clearRegistryForTest();
  let calls = 0;
  registerGame({
    id: '_mock_race',
    name: 'Mock Race',
    emoji: '⚔️',
    kind: 'widget',
    cashoutEligible: true,
    hidden: true,
    minPlayers: 2,
    maxPlayers: 2,
    minBet: 10,
    maxBet: 100,
    turnTimeoutSec: 30,
    widgetHtml: '<html></html>',
    createInitialState: ({ players }) => ({
      state: { step: 0, winner: null },
      privateStates: { [players[0].tgId]: { tag: 'init0' }, [players[1].tgId]: { tag: 'init1' } },
    }),
    getActionButtons: () => [[{ text: 'Step', action: 'step', style: 'primary' }]],
    handleAction: ({ state, player, action }) => {
      calls += 1;
      if (action === 'step') {
        return {
          ok: true,
          state: { step: state.step + 1, by: player.tgId },
          privateStates: { [player.tgId]: { tag: `step_${calls}` } },
          finished: false,
        };
      }
      return {
        ok: true,
        state: { step: state.step + 1, winner: player.tgId },
        privateStates: { [player.tgId]: { tag: `win_${calls}` } },
        finished: true,
        payoutPlan: [{ tgId: player.tgId, amount: 100, reason: 'race win' }],
      };
    },
    handleTimeout: ({ state }) => ({ state, finished: true, payoutPlan: [] }),
    formatWidgetData: ({ state }) => ({ s: state.step }),
    formatGroupSummary: () => ({ title: 'Race', lines: ['Done'] }),
  });

  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 300;
  setApiMock('sendRichMessage', async () => ({ message_id: ++mid }));
  setApiMock('sendWidget', async () => ({ message_id: ++mid }));

  await ensureUser({ tgId: 501, firstName: 'P1', startedDm: true });
  await ensureUser({ tgId: 502, firstName: 'P2', startedDm: true });

  const created = await createGroupLobby({
    gameId: '_mock_race',
    hostTgId: 501,
    chatId: -100501,
    bet: 50,
    allowHidden: true,
  });
  await joinLobby({ roomId: created.room.roomId, tgId: 502 });
  await startRoom({ roomId: created.room.roomId, actorTgId: 501 });

  // Race two non-finishing actions on the exact same initial state/nonce
  // Delay update via microtask by running concurrently after reading room, using sendDice async suspension on action 1
  const [rA, rB] = await Promise.all([
    handleRoomAction({ roomId: created.room.roomId, tgId: 501, action: 'step' }),
    handleRoomAction({ roomId: created.room.roomId, tgId: 502, action: 'step' }),
  ]);

  const wins = [rA, rB].filter((r) => r.ok);
  const losses = [rA, rB].filter((r) => !r.ok);
  assert.equal(wins.length, 1);
  assert.equal(losses.length, 1);
  assert.equal(['stale_state', 'already_settled', 'room_not_active'].includes(losses[0].reason), true);

  // Also test concurrent finishing race: only one settles and pays out
  const [fA, fB] = await Promise.all([
    handleRoomAction({ roomId: created.room.roomId, tgId: 501, action: 'finish' }),
    handleRoomAction({ roomId: created.room.roomId, tgId: 502, action: 'finish' }),
  ]);
  const fWins = [fA, fB].filter((r) => r.ok);
  const fLosses = [fA, fB].filter((r) => !r.ok);
  assert.equal(fWins.length, 1);
  assert.equal(fLosses.length, 1);
  assert.equal((await getUser(501)).balance + (await getUser(502)).balance, 2000);
});

test('joinLobby refunds joiner if lobby transitions to cancelled mid-debit and startRoom rejects expired lobby', async () => {
  resetTestEnv();
  clearRegistryForTest();
  registerGame(selftestFlipPlugin);
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 400;
  setApiMock('sendRichMessage', async () => ({ message_id: ++mid }));

  await ensureUser({ tgId: 601, firstName: 'Host', startedDm: true });
  await ensureUser({ tgId: 602, firstName: 'Joiner', startedDm: true });

  const t0 = 1_700_005_000_000;
  const created = await createGroupLobby({
    gameId: '_selftest_flip',
    hostTgId: 601,
    chatId: -100601,
    bet: 50,
    allowHidden: true,
    nowMs: t0,
  });

  // Simulate lobby cancelled mid-debit by intercepting db.update(rooms) for seat reservation -> after debit
  const origUpdate = db.update.bind(db);
  let roomUpdateCount = 0;
  db.update = (tbl) => {
    const builder = origUpdate(tbl);
    if (tbl === rooms) {
      const origWhere = builder.where.bind(builder);
      builder.where = (cond) => {
        const res = origWhere(cond);
        const origRun = res.run.bind(res);
        res.run = async () => {
          roomUpdateCount += 1;
          // 1st rooms update in joinLobby = seat reservation; 2nd = post-debit pot update
          if (roomUpdateCount === 2) {
            await origUpdate(rooms).set({ status: 'cancelled' }).where(eq(rooms.roomId, created.room.roomId)).run();
          }
          return origRun();
        };
        return res;
      };
    }
    return builder;
  };

  let joinRes;
  try {
    joinRes = await joinLobby({ roomId: created.room.roomId, tgId: 602, nowMs: t0 + 1000 });
  } finally {
    db.update = origUpdate;
  }

  assert.equal(joinRes.ok, false);
  assert.equal(joinRes.reason, 'lobby_closed');
  assert.equal((await getUser(602)).balance, 1000);

  // Cancel created first so host 601 has no open room, then test startRoom expiry
  await cancelExpiredLobby({ roomId: created.room.roomId, actorTgId: 601, isAdmin: true, nowMs: t0 + 601_000 });
  // Refund created's host explicitly since created was already flipped to cancelled above
  await db.update(rooms).set({ status: 'lobby' }).where(eq(rooms.roomId, created.room.roomId)).run();
  await cancelExpiredLobby({ roomId: created.room.roomId, actorTgId: 601, isAdmin: true, nowMs: t0 + 601_000 });

  // startRoom rejects expired lobby and cancels/refunds host
  const created2 = await createGroupLobby({
    gameId: '_selftest_flip',
    hostTgId: 601,
    chatId: -100602,
    bet: 50,
    allowHidden: true,
    nowMs: t0 + 10_000,
  });
  assert.equal(created2.ok, true);
  const expStart = await startRoom({ roomId: created2.room.roomId, actorTgId: 601, nowMs: t0 + 10_000 + 601_000 });
  assert.equal(expStart.ok, false);
  assert.equal(expStart.reason, 'lobby_expired');
  const room2 = await db.select().from(rooms).where(eq(rooms.roomId, created2.room.roomId)).get();
  assert.equal(room2.status, 'cancelled');
  assert.equal((await getUser(601)).balance, 1000);
});

test('solo and 2P rooms fall back cleanly to rich cards on INPUT_MEDIA_WIDGET_NOT_ALLOWED without leaking serverSeed', async () => {
  resetTestEnv();
  clearRegistryForTest();
  registerGame(selftestFlipPlugin);
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));

  let mid = 800;
  setApiMock('sendRichMessage', async () => ({ message_id: ++mid }));
  setApiMock('editMessageText', async () => ({ ok: true }));
  setApiMock('sendWidget', async () => {
    throw new BotApiError({ error_code: 400, description: 'Bad Request: INPUT_MEDIA_WIDGET_NOT_ALLOWED' }, 'sendWidget');
  });
  setApiMock('editMessageWidgetData', async () => {
    throw new BotApiError({ error_code: 400, description: 'Bad Request: INPUT_MEDIA_WIDGET_NOT_ALLOWED' }, 'editMessageWidgetData');
  });

  // 1. Solo room fallback
  await ensureUser({ tgId: 701, firstName: 'SoloFallback', startedDm: true });
  const solo = await createSoloRoom({ gameId: '_selftest_flip', tgId: 701, bet: 25, allowHidden: true });
  assert.equal(solo.ok, true);

  const soloCardCall = apiCalls.find((c) => c.method === 'sendRichMessage' && c.params.chat_id === 701);
  assert.ok(soloCardCall);
  const soloCardText = soloCardCall.params.rich_message.blocks.map((b) => b.text).join('\n');
  assert.equal(soloCardText.includes(solo.room.serverSeed), false, 'active DM card must never leak serverSeed');
  assert.equal(soloCardText.includes(solo.room.seedHash.slice(0, 16)), true);
  const soloBtns = soloCardCall.params.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
  assert.equal(soloBtns.includes(`g:${solo.room.roomId}:h`), true);
  assert.equal(soloBtns.includes(`g:${solo.room.roomId}:t`), true);

  const soloAct = await handleRoomAction({ roomId: solo.room.roomId, tgId: 701, action: 'h' });
  assert.equal(soloAct.ok, true);
  assert.equal(soloAct.finished, true);
  const soloEditCall = apiCalls.filter((c) => c.method === 'editMessageText' && c.params.chat_id === 701).at(-1);
  assert.ok(soloEditCall);
  const soloSettledText = soloEditCall.params.rich_message.blocks.map((b) => b.text).join('\n');
  assert.equal(soloSettledText.includes(solo.room.serverSeed), true, 'settled DM card reveals serverSeed');

  const soloVer = await verifyRoom(solo.room.roomId);
  assert.equal(soloVer.ok, true);

  // 2. 2P group room fallback
  apiCalls.length = 0;
  await ensureUser({ tgId: 702, firstName: 'HostFallback', startedDm: true });
  await ensureUser({ tgId: 703, firstName: 'GuestFallback', startedDm: true });

  const created = await createGroupLobby({
    gameId: '_selftest_flip',
    hostTgId: 702,
    chatId: -100702,
    bet: 50,
    allowHidden: true,
  });
  assert.equal(created.ok, true);
  assert.equal((await joinLobby({ roomId: created.room.roomId, tgId: 703 })).ok, true);

  const started = await startRoom({ roomId: created.room.roomId, actorTgId: 702 });
  assert.equal(started.ok, true);

  const roomRowActive = await db.select().from(rooms).where(eq(rooms.roomId, created.room.roomId)).get();
  const dmP1 = apiCalls.find((c) => c.method === 'sendRichMessage' && c.params.chat_id === 702);
  const dmP2 = apiCalls.find((c) => c.method === 'sendRichMessage' && c.params.chat_id === 703);
  assert.ok(dmP1);
  assert.ok(dmP2);

  const dmP1Text = dmP1.params.rich_message.blocks.map((b) => b.text).join('\n');
  const dmP2Text = dmP2.params.rich_message.blocks.map((b) => b.text).join('\n');
  assert.equal(dmP1Text.includes(roomRowActive.serverSeed), false);
  assert.equal(dmP2Text.includes(roomRowActive.serverSeed), false);
  assert.equal(dmP1.params.reply_markup.inline_keyboard.flat().some((b) => b.callback_data === `g:${created.room.roomId}:h`), true);

  const act2p = await handleRoomAction({ roomId: created.room.roomId, tgId: 702, action: 'h' });
  assert.equal(act2p.ok, true);
  assert.equal(act2p.finished, true);
  assert.equal((await getUser(702)).balance + (await getUser(703)).balance, 2000);

  const editP1 = apiCalls.filter((c) => c.method === 'editMessageText' && c.params.chat_id === 702).at(-1);
  const editP2 = apiCalls.filter((c) => c.method === 'editMessageText' && c.params.chat_id === 703).at(-1);
  assert.ok(editP1);
  assert.ok(editP2);
  assert.equal(editP1.params.rich_message.blocks.map((b) => b.text).join('\n').includes(roomRowActive.serverSeed), true);
  assert.equal(editP2.params.rich_message.blocks.map((b) => b.text).join('\n').includes(roomRowActive.serverSeed), true);
});

test('syncPlayerWidgets edits fallback DM cards in-place on MESSAGE_ID_INVALID and handles deleted DM cards without throwing', async () => {
  resetTestEnv();
  clearRegistryForTest();
  registerGame(selftestFlipPlugin);
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));

  let mid = 900;
  setApiMock('sendRichMessage', async () => ({ message_id: ++mid }));
  setApiMock('sendWidget', async () => {
    throw new BotApiError({ error_code: 400, description: 'Bad Request: INPUT_MEDIA_WIDGET_NOT_ALLOWED' }, 'sendWidget');
  });
  setApiMock('editMessageWidgetData', async () => {
    throw new BotApiError({ error_code: 400, description: 'Bad Request: MESSAGE_ID_INVALID' }, 'editMessageWidgetData');
  });
  setApiMock('editMessageText', async () => ({ ok: true }));

  await ensureUser({ tgId: 710, firstName: 'SoloInvalid', startedDm: true });
  const solo = await createSoloRoom({ gameId: '_selftest_flip', tgId: 710, bet: 25, allowHidden: true });
  assert.equal(solo.ok, true);

  apiCalls.length = 0;
  const soloAct = await handleRoomAction({ roomId: solo.room.roomId, tgId: 710, action: 'h' });
  assert.equal(soloAct.ok, true);
  assert.equal(soloAct.finished, true);

  const soloEditCall = apiCalls.filter((c) => c.method === 'editMessageText' && c.params.chat_id === 710).at(-1);
  assert.ok(soloEditCall);
  assert.equal(soloEditCall.params.rich_message.blocks.map((b) => b.text).join('\n').includes(solo.room.serverSeed), true);

  // Deleted DM card (editMessageText also throws MESSAGE_ID_INVALID for P1) must not crash settlement or skip P2/group
  await ensureUser({ tgId: 711, firstName: 'HostDeleted', startedDm: true });
  await ensureUser({ tgId: 712, firstName: 'GuestAlive', startedDm: true });

  const created = await createGroupLobby({
    gameId: '_selftest_flip',
    hostTgId: 711,
    chatId: -100711,
    bet: 50,
    allowHidden: true,
  });
  assert.equal(created.ok, true);
  assert.equal((await joinLobby({ roomId: created.room.roomId, tgId: 712 })).ok, true);
  assert.equal((await startRoom({ roomId: created.room.roomId, actorTgId: 711 })).ok, true);

  apiCalls.length = 0;
  setApiMock('editMessageText', async (params) => {
    if (params.chat_id === 711) {
      throw new BotApiError({ error_code: 400, description: 'Bad Request: MESSAGE_ID_INVALID' }, 'editMessageText');
    }
    return { ok: true };
  });

  const act2p = await handleRoomAction({ roomId: created.room.roomId, tgId: 711, action: 'h' });
  assert.equal(act2p.ok, true);
  assert.equal(act2p.finished, true);
  assert.equal((await getUser(711)).balance + (await getUser(712)).balance, 2000);
  const p2Edit = apiCalls.find((c) => c.method === 'editMessageText' && c.params.chat_id === 712);
  const grpEdit = apiCalls.find((c) => c.method === 'editMessageText' && c.params.chat_id === -100711);
  assert.ok(p2Edit);
  assert.ok(grpEdit);
});

test('settled widget & fallback DM cards include Retry button and retryRoom starts a fresh room while guarding failures', async () => {
  resetTestEnv();
  clearRegistryForTest();
  registerGame(selftestFlipPlugin);
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 1000;
  setApiMock('sendWidget', async () => ({ message_id: ++mid }));
  setApiMock('sendRichMessage', async () => ({ message_id: ++mid }));
  setApiMock('editMessageWidgetData', async () => ({ ok: true }));
  setApiMock('editMessageReplyMarkup', async () => ({ ok: true }));
  setApiMock('editMessageText', async () => ({ ok: true }));

  await ensureUser({ tgId: 801, firstName: 'RetrySolo', startedDm: true });
  await ensureUser({ tgId: 802, firstName: 'RetryGuest', startedDm: true });

  const solo = await createSoloRoom({ gameId: '_selftest_flip', tgId: 801, bet: 10, allowHidden: true });
  assert.equal(solo.ok, true);

  // Active room cannot be retried
  const activeRetry = await retryRoom({ roomId: solo.room.roomId, tgId: 801 });
  assert.equal(activeRetry.ok, false);
  assert.equal(activeRetry.reason, 'room_not_settled');

  apiCalls.length = 0;
  const settledSolo = await handleRoomAction({ roomId: solo.room.roomId, tgId: 801, action: 'h' });
  assert.equal(settledSolo.ok, true);
  assert.equal(settledSolo.finished, true);

  const markupEdit = apiCalls.find(
    (c) => c.method === 'editMessageReplyMarkup' && c.params.chat_id === 801,
  );
  assert.ok(markupEdit, 'Expected editMessageReplyMarkup on settled solo widget');
  const retryBtn = markupEdit.params.reply_markup.inline_keyboard.flat()[0];
  assert.equal(retryBtn.text, '🔄 Retry (10)');
  assert.equal(retryBtn.callback_data, `r:r:${solo.room.roomId}`);
  assert.equal(retryBtn.style, 'primary');

  // Non-participant cannot retry
  const outsider = await retryRoom({ roomId: solo.room.roomId, tgId: 802 });
  assert.equal(outsider.ok, false);
  assert.equal(outsider.reason, 'not_in_room');

  // Insufficient funds leaves old Retry button untouched
  await db.update(users).set({ balance: 5 }).where(eq(users.tgId, 801)).run();
  apiCalls.length = 0;
  const brokeRetry = await retryRoom({ roomId: solo.room.roomId, tgId: 801 });
  assert.equal(brokeRetry.ok, false);
  assert.equal(brokeRetry.reason, 'insufficient_funds');
  assert.equal(apiCalls.filter((c) => c.method === 'editMessageReplyMarkup').length, 0);

  // Restore balance -> retryRoom succeeds, debits bet, creates new room, strips old Retry button
  await db.update(users).set({ balance: 500 }).where(eq(users.tgId, 801)).run();
  apiCalls.length = 0;
  const retriedSolo = await retryRoom({ roomId: solo.room.roomId, tgId: 801 });
  assert.equal(retriedSolo.ok, true);
  assert.notEqual(retriedSolo.room.roomId, solo.room.roomId);
  assert.equal(retriedSolo.room.status, 'active');
  assert.equal(retriedSolo.room.bet, 10);
  assert.equal((await getUser(801)).balance, 490);
  const strippedOld = apiCalls.find(
    (c) =>
      c.method === 'editMessageReplyMarkup' &&
      c.params.chat_id === 801 &&
      c.params.reply_markup.inline_keyboard.length === 0,
  );
  assert.ok(strippedOld, 'Expected old Retry button to be stripped after retry succeeds');

  // Already in an open room -> rejected
  const openReject = await retryRoom({ roomId: solo.room.roomId, tgId: 801 });
  assert.equal(openReject.ok, false);
  assert.equal(openReject.reason, 'already_in_room');

  // Banned -> rejected
  await db.update(users).set({ isBanned: true }).where(eq(users.tgId, 801)).run();
  const bannedReject = await retryRoom({ roomId: solo.room.roomId, tgId: 801 });
  assert.equal(bannedReject.ok, false);
  assert.equal(bannedReject.reason, 'banned');
  await db.update(users).set({ isBanned: false }).where(eq(users.tgId, 801)).run();

  // Settle retriedSolo, then test group room retry + fallback editCard Retry markup
  await handleRoomAction({ roomId: retriedSolo.room.roomId, tgId: 801, action: 'h' });

  setApiMock('sendWidget', async () => {
    throw new BotApiError({ error_code: 400, description: 'Bad Request: INPUT_MEDIA_WIDGET_NOT_ALLOWED' }, 'sendWidget');
  });
  setApiMock('editMessageWidgetData', async () => {
    throw new BotApiError({ error_code: 400, description: 'Bad Request: INPUT_MEDIA_WIDGET_NOT_ALLOWED' }, 'editMessageWidgetData');
  });

  const grp = await createGroupLobby({
    gameId: '_selftest_flip',
    hostTgId: 801,
    chatId: -100801,
    threadId: 77,
    bet: 25,
    allowHidden: true,
  });
  assert.equal(grp.ok, true);
  assert.equal((await joinLobby({ roomId: grp.room.roomId, tgId: 802 })).ok, true);
  assert.equal((await startRoom({ roomId: grp.room.roomId, actorTgId: 801 })).ok, true);
  apiCalls.length = 0;
  assert.equal((await handleRoomAction({ roomId: grp.room.roomId, tgId: 801, action: 'h' })).ok, true);

  const fallbackEdit = apiCalls.filter((c) => c.method === 'editMessageText' && c.params.chat_id === 801).at(-1);
  assert.ok(fallbackEdit);
  assert.equal(fallbackEdit.params.reply_markup.inline_keyboard[0][0].callback_data, `r:r:${grp.room.roomId}`);
  assert.equal(fallbackEdit.params.reply_markup.inline_keyboard[0][0].text, '🔄 Retry (25)');
  assert.equal(fallbackEdit.params.reply_markup.inline_keyboard[0][0].style, 'primary');

  const retriedGroup = await retryRoom({ roomId: grp.room.roomId, tgId: 802 });
  assert.equal(retriedGroup.ok, true);
  assert.notEqual(retriedGroup.room.roomId, grp.room.roomId);
  assert.equal(retriedGroup.room.mode, 'group');
  assert.equal(retriedGroup.room.status, 'lobby');
  assert.equal(retriedGroup.room.lobbyChatId, -100801);
  assert.equal(retriedGroup.room.lobbyThreadId, 77);
  assert.equal(retriedGroup.room.bet, 25);
});

test('lib/rooms passes nowMs (and players/room in handleTimeout) to all plugin lifecycle calls', async () => {
  resetTestEnv();
  clearRegistryForTest();

  const seen = {
    init: [],
    action: [],
    timeout: [],
  };

  registerGame({
    id: '_mock_lifecycle',
    name: 'Mock Lifecycle',
    emoji: '⏱️',
    kind: 'sticker',
    cashoutEligible: false,
    hidden: true,
    minPlayers: 1,
    maxPlayers: 2,
    minBet: 10,
    maxBet: 100,
    turnTimeoutSec: 30,
    widgetHtml: null,
    createInitialState: (args) => {
      seen.init.push(args);
      return { state: { turnTgId: args.players[0].tgId, step: 0 } };
    },
    getActionButtons: () => [[{ text: 'Roll', action: 'roll', style: 'primary' }]],
    handleAction: (args) => {
      seen.action.push(args);
      if (args.diceValue == null) {
        return { ok: true, state: { ...args.state, step: 1 }, requestDice: '🎲' };
      }
      return {
        ok: true,
        state: { ...args.state, step: 2, diceValue: args.diceValue },
        finished: true,
        payoutPlan: [],
      };
    },
    handleTimeout: (args) => {
      seen.timeout.push(args);
      return { state: { ...args.state, timedOut: true }, finished: true, payoutPlan: [] };
    },
    formatWidgetData: () => ({}),
    formatGroupSummary: () => ({ title: 'Lifecycle', lines: ['ok'] }),
  });

  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  setApiMock('sendRichMessage', async () => ({ message_id: 400 }));
  setApiMock('editMessageText', async () => ({ ok: true }));
  setApiMock('sendDice', async () => ({ message_id: 401, dice: { emoji: '🎲', value: 4 } }));

  await ensureUser({ tgId: 901, firstName: 'Life1', startedDm: true });
  await ensureUser({ tgId: 902, firstName: 'Life2', startedDm: true });

  const tInitSolo = 1_700_010_000_000;
  const solo = await createSoloRoom({
    gameId: '_mock_lifecycle',
    tgId: 901,
    bet: 10,
    allowHidden: true,
    nowMs: tInitSolo,
  });
  assert.equal(solo.ok, true);
  assert.equal(seen.init.length, 1);
  assert.equal(seen.init[0].nowMs, tInitSolo);

  const tActSolo = 1_700_010_005_000;
  const actSolo = await handleRoomAction({
    roomId: solo.room.roomId,
    tgId: 901,
    action: 'roll',
    nowMs: tActSolo,
  });
  assert.equal(actSolo.ok, true);
  assert.equal(seen.action.length, 2);
  assert.equal(seen.action[0].nowMs, tActSolo);
  assert.equal(seen.action[1].nowMs, tActSolo);
  assert.equal(seen.action[1].diceValue, 4);

  const tStart = 1_700_010_010_000;
  const grp = await createGroupLobby({
    gameId: '_mock_lifecycle',
    hostTgId: 901,
    chatId: -100901,
    bet: 10,
    allowHidden: true,
    nowMs: tStart - 2000,
  });
  assert.equal(grp.ok, true);
  assert.equal((await joinLobby({ roomId: grp.room.roomId, tgId: 902, nowMs: tStart - 1000 })).ok, true);
  assert.equal((await startRoom({ roomId: grp.room.roomId, actorTgId: 901, nowMs: tStart })).ok, true);
  assert.equal(seen.init.length, 2);
  assert.equal(seen.init[1].nowMs, tStart);

  const tTimeout = tStart + 35_000;
  const toRes = await handleRoomTimeout({
    roomId: grp.room.roomId,
    actorTgId: 902,
    nowMs: tTimeout,
  });
  assert.equal(toRes.ok, true);
  assert.equal(seen.timeout.length, 1);
  assert.equal(seen.timeout[0].nowMs, tTimeout);
  assert.equal(Array.isArray(seen.timeout[0].players), true);
  assert.equal(seen.timeout[0].players.length, 2);
  assert.equal(seen.timeout[0].room.roomId, grp.room.roomId);
  assert.equal(seen.timeout[0].timedOutTgId, 901);
  assert.equal(typeof seen.timeout[0].fair?.nextInt, 'function');
});


