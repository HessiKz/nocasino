import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { db } from 'sdk';
import { eq } from 'sdk/db';
import { ledgerEntries, rooms, users } from 'schema';
import { ensureUser, getUser } from 'lib/wallet';
import {
  registerGame,
  getGame,
  listVisibleGames,
  validateActionButtons,
  clearRegistryForTest,
} from 'lib/games/registry';
import { dicePlugin } from 'lib/games/dice';
import { slotsPlugin, decodeSlotReels } from 'lib/games/slots';
import {
  createSoloRoom,
  createGroupLobby,
  joinLobby,
  startRoom,
  handleRoomAction,
  handleRoomTimeout,
  retryRoom,
} from 'lib/rooms';
import { ensureBuiltinGames } from 'lib/actions';
import { buildHomePayload } from 'lib/home';
import messageHandler from 'handlers/message';
import callbackHandler from 'handlers/callback_query';
import { assertWidgetDataSize } from 'lib/sanitize';
import { resetTestEnv, apiCalls, setApiMock, BotApiError } from './helpers/sdk-mock.mjs';

function assertWidgetValid(html, dataObj, label) {
  const json = assertWidgetDataSize(dataObj);
  const out = execFileSync(
    'python3',
    ['-B', 'skills/telegram-widget/scripts/widget.py', 'check', '-', '--chat-data', json],
    { input: html, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] },
  );
  const parsed = JSON.parse(out);
  assert.equal(parsed.ok, true, `${label} failed widget.py check: ${out}`);
  assert.equal(parsed.errors.length, 0, `${label} errors: ${JSON.stringify(parsed.errors)}`);
  assert.equal(parsed.warnings.length, 0, `${label} warnings: ${JSON.stringify(parsed.warnings)}`);
  assert.equal(parsed.stats.compressed_bytes <= 3800, true, `${label} zlib=${parsed.stats.compressed_bytes}`);
  return parsed;
}

test('registry enforces sticker isolation with optional resultWidgetHtml and registers dice + slots', () => {
  clearRegistryForTest();
  ensureBuiltinGames();

  const dice = getGame('dice');
  const slots = getGame('slots');
  assert.ok(dice);
  assert.ok(slots);
  assert.equal(dice.kind, 'sticker');
  assert.equal(dice.cashoutEligible, false);
  assert.equal(dice.widgetHtml, null);
  assert.equal(dice.hidden, false);
  assert.equal(typeof dice.resultWidgetHtml, 'string');
  assert.ok(dice.resultWidgetHtml.length > 0);

  assert.equal(slots.kind, 'sticker');
  assert.equal(slots.cashoutEligible, false);
  assert.equal(slots.widgetHtml, null);
  assert.equal(slots.hidden, false);
  assert.equal(typeof slots.resultWidgetHtml, 'string');
  assert.ok(slots.resultWidgetHtml.length > 0);

  const visibleIds = listVisibleGames().map((g) => g.id);
  assert.equal(visibleIds.includes('dice'), true);
  assert.equal(visibleIds.includes('slots'), true);

  // Reject empty/non-string resultWidgetHtml when provided on sticker plugin
  assert.throws(() => registerGame({
    ...dice,
    id: 'bad_res_empty',
    resultWidgetHtml: '   ',
  }), /resultWidgetHtml/);
  assert.throws(() => registerGame({
    ...dice,
    id: 'bad_res_num',
    resultWidgetHtml: 123,
  }), /resultWidgetHtml/);
});

test('decodeSlotReels decodes Telegram 🎰 1..64 base-4 3-reel outcomes and slotsPlugin payouts match exact table', () => {
  // Exact 4 triples
  assert.deepEqual(decodeSlotReels(1).reels, [0, 0, 0]);
  assert.deepEqual(decodeSlotReels(1).symbols, ['bar', 'bar', 'bar']);

  assert.deepEqual(decodeSlotReels(22).reels, [1, 1, 1]);
  assert.deepEqual(decodeSlotReels(22).symbols, ['grape', 'grape', 'grape']);

  assert.deepEqual(decodeSlotReels(43).reels, [2, 2, 2]);
  assert.deepEqual(decodeSlotReels(43).symbols, ['lemon', 'lemon', 'lemon']);

  assert.deepEqual(decodeSlotReels(64).reels, [3, 3, 3]);
  assert.deepEqual(decodeSlotReels(64).symbols, ['seven', 'seven', 'seven']);

  // Verify payout table across representative outcomes
  const room = { roomId: 'slot0001', mode: 'solo', bet: 20, pot: 20, seedHash: 'a'.repeat(64) };
  const player = { tgId: 101, displayName: 'Spinner', seat: 0 };
  const fair = { nextInt: () => 0, getNonce: () => 0 };

  const { state, requestDice } = slotsPlugin.createInitialState({ room, players: [player], fair });
  assert.equal(requestDice, '🎰');

  const cases = [
    [64, 10, 200, 'JACKPOT 7·7·7'],   // [3,3,3]
    [1, 5, 100, 'TRIPLE BAR'],        // [0,0,0]
    [43, 4, 80, 'TRIPLE LEMON'],      // [2,2,2]
    [22, 3, 60, 'TRIPLE GRAPE'],      // [1,1,1]
    [16, 2, 40, 'DOUBLE SEVEN'],      // 16-1=15 -> [3,3,0]
    [52, 2, 40, 'DOUBLE SEVEN'],      // 52-1=51 -> [3,0,3]
    [61, 2, 40, 'DOUBLE SEVEN'],      // 61-1=60 -> [0,3,3]
    [17, 1, 20, 'PAIR PUSH'],         // 17-1=16 -> [0,0,1]
    [21, 1, 20, 'PAIR PUSH'],         // 21-1=20 -> [0,1,1]
    [33, 0, 0, 'NO MATCH'],           // 33-1=32 -> [0,0,2]? Wait: 32 -> 0,0,2 is adjacent pair!
  ];
  // 33-1=32 -> [0,0,2] is an adjacent pair; pick [0,1,0] = 0 + 4 + 0 = 4 -> value 5, and [0,1,2] = 0 + 4 + 32 = 36 -> value 37
  cases[cases.length - 1] = [5, 0, 0, 'NO MATCH']; // [0,1,0] non-adjacent non-7
  cases.push([37, 0, 0, 'NO MATCH']);               // [0,1,2] all distinct

  for (const [diceValue, mult, expectedPay, expectedLabel] of cases) {
    const res = slotsPlugin.handleAction({ state, player, action: 'spin', fair, diceValue });
    assert.equal(res.ok, true, `diceValue=${diceValue}`);
    assert.equal(res.finished, true);
    assert.equal(res.state.mult, mult, `diceValue=${diceValue} mult`);
    assert.equal(res.state.payout, expectedPay, `diceValue=${diceValue} payout`);
    assert.equal(res.state.label, expectedLabel, `diceValue=${diceValue} label`);
    const totalPay = res.payoutPlan.reduce((sum, p) => sum + p.amount, 0);
    assert.equal(totalPay, expectedPay);

    const wData = slotsPlugin.formatWidgetData({ state: res.state, player, room });
    assertWidgetValid(slotsPlugin.resultWidgetHtml, wData, `slots-v${diceValue}`);
  }
});

test('dicePlugin resolves 1P payouts (1..6) and 2P highest-roll & tie split + timeout', () => {
  const fair = { nextInt: () => 0, getNonce: () => 0 };

  // 1P solo payouts 1..6
  const soloRoom = { roomId: 'dice0001', mode: 'solo', bet: 25, pot: 25, seedHash: 'b'.repeat(64) };
  const p1 = { tgId: 201, displayName: 'Roller', seat: 0 };
  const init1p = dicePlugin.createInitialState({ room: soloRoom, players: [p1], fair });
  assert.equal(init1p.requestDice, '🎲');

  const soloExpect = [
    [1, 0, 'Low Roll'],
    [2, 0, 'Low Roll'],
    [3, 0, 'Low Roll'],
    [4, 25, 'Push Four · 1×'],
    [5, 50, 'Big Five · 2×'],
    [6, 75, 'High Six · 3×'],
  ];
  for (const [val, pay, label] of soloExpect) {
    const res = dicePlugin.handleAction({ state: init1p.state, player: p1, action: 'roll', fair, diceValue: val });
    assert.equal(res.ok, true);
    assert.equal(res.finished, true);
    assert.equal(res.state.label, label);
    assert.equal(res.payoutPlan.reduce((s, x) => s + x.amount, 0), pay);
    const wData = dicePlugin.formatWidgetData({ state: res.state, player: p1, room: soloRoom });
    assertWidgetValid(dicePlugin.resultWidgetHtml, wData, `dice-1p-v${val}`);
  }

  // 2P highest roll wins pot
  const grpRoom = { roomId: 'dice0002', mode: 'group', bet: 50, pot: 100, seedHash: 'c'.repeat(64) };
  const gPlayers = [
    { tgId: 301, displayName: 'Alice', seat: 0 },
    { tgId: 302, displayName: 'Bob', seat: 1 },
  ];
  const init2p = dicePlugin.createInitialState({ room: grpRoom, players: gPlayers, fair });
  assert.equal(init2p.requestDice, undefined);
  validateActionButtons(dicePlugin.getActionButtons({ state: init2p.state, player: gPlayers[0], room: grpRoom }));
  assert.equal(dicePlugin.getActionButtons({ state: init2p.state, player: gPlayers[1], room: grpRoom }).length, 0);

  // Out of turn rejected
  assert.equal(dicePlugin.handleAction({ state: init2p.state, player: gPlayers[1], action: 'roll', fair }).ok, false);

  const req1 = dicePlugin.handleAction({ state: init2p.state, player: gPlayers[0], action: 'roll', fair });
  assert.equal(req1.requestDice, '🎲');
  const roll1 = dicePlugin.handleAction({ state: req1.state, player: gPlayers[0], action: 'roll', fair, diceValue: 4 });
  assert.equal(roll1.ok, true);
  assert.equal(roll1.finished, false);

  const roll2 = dicePlugin.handleAction({ state: roll1.state, player: gPlayers[1], action: 'roll', fair, diceValue: 6 });
  assert.equal(roll2.ok, true);
  assert.equal(roll2.finished, true);
  assert.deepEqual(roll2.payoutPlan, [{ tgId: 302, amount: 100, reason: 'Dice Roll win' }]);

  // 3P odd-pot tie split: pot=101 -> floor(101/2)=50, remainder 1 to first winner => [51, 50]
  const tieRoom = { roomId: 'dice0003', mode: 'group', bet: 33, pot: 101, seedHash: 'd'.repeat(64) };
  const tPlayers = [
    { tgId: 401, displayName: 'A', seat: 0 },
    { tgId: 402, displayName: 'B', seat: 1 },
    { tgId: 403, displayName: 'C', seat: 2 },
  ];
  let st = dicePlugin.createInitialState({ room: tieRoom, players: tPlayers, fair }).state;
  st = dicePlugin.handleAction({ state: st, player: tPlayers[0], action: 'roll', fair, diceValue: 5 }).state;
  st = dicePlugin.handleAction({ state: st, player: tPlayers[1], action: 'roll', fair, diceValue: 2 }).state;
  const tieEnd = dicePlugin.handleAction({ state: st, player: tPlayers[2], action: 'roll', fair, diceValue: 5 });
  assert.equal(tieEnd.finished, true);
  assert.deepEqual(
    tieEnd.payoutPlan.map((p) => ({ tgId: p.tgId, amount: p.amount })),
    [
      { tgId: 401, amount: 51 },
      { tgId: 403, amount: 50 },
    ],
  );
  assert.equal(tieEnd.payoutPlan.reduce((s, x) => s + x.amount, 0), 101);

  // Timeout forfeits inactive player in 2P
  const toRes = dicePlugin.handleTimeout({ state: init2p.state, timedOutTgId: 301, fair });
  assert.equal(toRes.finished, true);
  assert.deepEqual(toRes.payoutPlan, [{ tgId: 302, amount: 100, reason: 'Opponent timeout forfeit' }]);
});

test('solo dice & slots call sendDice STRICTLY BEFORE sendWidget, mark fun_only, support Retry, and fallback cleanly', async () => {
  resetTestEnv();
  clearRegistryForTest();
  ensureBuiltinGames();
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 100;
  setApiMock('sendDice', async (params) => ({
    message_id: ++mid,
    dice: { emoji: params.emoji, value: params.emoji === '🎰' ? 64 : 6 },
  }));
  setApiMock('sendWidget', async () => ({ message_id: ++mid }));
  setApiMock('sendRichMessage', async () => ({ message_id: ++mid }));
  setApiMock('editMessageReplyMarkup', async () => ({ ok: true }));

  await ensureUser({ tgId: 501, firstName: 'SoloDice', startedDm: true });
  await ensureUser({ tgId: 502, firstName: 'SoloSlots', startedDm: true });

  // 1. Solo Dice
  apiCalls.length = 0;
  const dRoom = await createSoloRoom({ gameId: 'dice', tgId: 501, bet: 10 });
  assert.equal(dRoom.ok, true);
  assert.equal(dRoom.room.status, 'settled');
  assert.equal((await getUser(501)).balance, 1020); // 1000 - 10 + 30

  const diceIdx = apiCalls.findIndex((c) => c.method === 'sendDice' && c.params.emoji === '🎲');
  const dWidgetIdx = apiCalls.findIndex((c) => c.method === 'sendWidget' && c.params.chat_id === 501);
  assert.ok(diceIdx >= 0 && dWidgetIdx > diceIdx, 'sendDice MUST occur strictly before sendWidget for dice');
  assert.equal(apiCalls[dWidgetIdx].params.reply_markup.inline_keyboard[0][0].callback_data, `r:r:${dRoom.room.roomId}`);
  assert.equal(apiCalls[dWidgetIdx].params.reply_markup.inline_keyboard[0][0].text, '🔄 Retry (10)');
  assert.equal(apiCalls[dWidgetIdx].params.reply_markup.inline_keyboard[0][0].style, 'primary');

  const dLedger = await db.select().from(ledgerEntries).where(eq(ledgerEntries.refId, dRoom.room.roomId)).all();
  assert.equal(dLedger.length, 2);
  assert.equal(dLedger.every((e) => e.eligibility === 'fun_only'), true);

  // 2. Solo Slots (jackpot 64 => 10x)
  apiCalls.length = 0;
  const sRoom = await createSoloRoom({ gameId: 'slots', tgId: 502, bet: 10 });
  assert.equal(sRoom.ok, true);
  assert.equal(sRoom.room.status, 'settled');
  assert.equal((await getUser(502)).balance, 1090); // 1000 - 10 + 100

  const slotsIdx = apiCalls.findIndex((c) => c.method === 'sendDice' && c.params.emoji === '🎰');
  const sWidgetIdx = apiCalls.findIndex((c) => c.method === 'sendWidget' && c.params.chat_id === 502);
  assert.ok(slotsIdx >= 0 && sWidgetIdx > slotsIdx, 'sendDice MUST occur strictly before sendWidget for slots');
  assert.equal(apiCalls[sWidgetIdx].params.reply_markup.inline_keyboard[0][0].callback_data, `r:r:${sRoom.room.roomId}`);

  const sLedger = await db.select().from(ledgerEntries).where(eq(ledgerEntries.refId, sRoom.room.roomId)).all();
  assert.equal(sLedger.length, 2);
  assert.equal(sLedger.every((e) => e.eligibility === 'fun_only'), true);

  // 3. Retry (r:r:<roomId>) sends fresh sendDice FIRST then fresh widget and strips old Retry button
  apiCalls.length = 0;
  const retryRes = await retryRoom({ roomId: dRoom.room.roomId, tgId: 501 });
  assert.equal(retryRes.ok, true);
  const rDiceIdx = apiCalls.findIndex((c) => c.method === 'sendDice' && c.params.emoji === '🎲');
  const rWidgetIdx = apiCalls.findIndex((c) => c.method === 'sendWidget' && c.params.chat_id === 501);
  assert.ok(rDiceIdx >= 0 && rWidgetIdx > rDiceIdx, 'Retry must sendDice FIRST then fresh result widget');
  assert.equal(
    apiCalls.some((c) => c.method === 'editMessageReplyMarkup' && c.params.reply_markup.inline_keyboard.length === 0),
    true,
  );

  // 4. INPUT_MEDIA_WIDGET_NOT_ALLOWED fallback: sendDice FIRST then sendCard
  await ensureUser({ tgId: 503, firstName: 'Fallback', startedDm: true });
  setApiMock('sendWidget', async () => {
    throw new BotApiError({ error_code: 400, description: 'Bad Request: INPUT_MEDIA_WIDGET_NOT_ALLOWED' }, 'sendWidget');
  });
  apiCalls.length = 0;
  const fbRoom = await createSoloRoom({ gameId: 'slots', tgId: 503, bet: 10 });
  assert.equal(fbRoom.ok, true);
  const fbDiceIdx = apiCalls.findIndex((c) => c.method === 'sendDice' && c.params.emoji === '🎰');
  const fbCardIdx = apiCalls.findIndex((c) => c.method === 'sendRichMessage' && c.params.chat_id === 503);
  assert.ok(fbDiceIdx >= 0 && fbCardIdx > fbDiceIdx, 'sendDice MUST occur strictly before fallback sendCard');
  assert.equal(apiCalls[fbCardIdx].params.reply_markup.inline_keyboard[0][0].callback_data, `r:r:${fbRoom.room.roomId}`);
});

test('sendDice failure in createSoloRoom refunds idempotently and marks room cancelled', async () => {
  resetTestEnv();
  clearRegistryForTest();
  ensureBuiltinGames();
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  setApiMock('sendDice', async () => {
    throw new BotApiError({ error_code: 500, description: 'Internal Server Error' }, 'sendDice');
  });

  await ensureUser({ tgId: 601, firstName: 'RefundMe', startedDm: true });
  const res = await createSoloRoom({ gameId: 'dice', tgId: 601, bet: 25 });
  assert.equal(res.ok, false);
  assert.equal((await getUser(601)).balance, 1000);

  const allRooms = await db.select().from(rooms).all();
  assert.equal(allRooms.length, 1);
  assert.equal(allRooms[0].status, 'cancelled');

  const entries = await db.select().from(ledgerEntries).where(eq(ledgerEntries.refId, allRooms[0].roomId)).all();
  const refund = entries.find((e) => e.kind === 'refund');
  assert.ok(refund);
  assert.equal(refund.opKey, `room:${allRooms[0].roomId}:refund:601`);
  assert.equal(refund.eligibility, 'fun_only');
});

test('multi-player group dice settles summary card and best-effort sends result widgets only to startedDm players', async () => {
  resetTestEnv();
  clearRegistryForTest();
  ensureBuiltinGames();
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 200;
  let rollCount = 0;
  setApiMock('sendRichMessage', async () => ({ message_id: ++mid }));
  setApiMock('editMessageText', async () => ({ ok: true }));
  setApiMock('sendDice', async () => ({ message_id: ++mid, dice: { emoji: '🎲', value: ++rollCount === 1 ? 3 : 6 } }));
  setApiMock('sendWidget', async (params) => {
    if (params.chat_id === 701) {
      throw new BotApiError({ error_code: 403, description: 'Forbidden: bot was blocked by the user' }, 'sendWidget');
    }
    return { message_id: ++mid };
  });

  await ensureUser({ tgId: 701, firstName: 'HostBlocked', startedDm: true });
  await ensureUser({ tgId: 702, firstName: 'NoDm', startedDm: false });
  await ensureUser({ tgId: 703, firstName: 'ReadyDm', startedDm: true });

  const grp = await createGroupLobby({ gameId: 'dice', hostTgId: 701, chatId: -100700, bet: 20 });
  assert.equal(grp.ok, true);
  assert.equal((await joinLobby({ roomId: grp.room.roomId, tgId: 702 })).ok, true);
  assert.equal((await joinLobby({ roomId: grp.room.roomId, tgId: 703 })).ok, true);
  assert.equal((await startRoom({ roomId: grp.room.roomId, actorTgId: 701 })).ok, true);

  // P1 (701) rolls 3, P2 (702) rolls 6, P3 (703) rolls 7-> wait let's cap mock value to 1..6
  rollCount = 0;
  setApiMock('sendDice', async () => {
    const vals = [3, 6, 4];
    return { message_id: ++mid, dice: { emoji: '🎲', value: vals[rollCount++] } };
  });

  assert.equal((await handleRoomAction({ roomId: grp.room.roomId, tgId: 701, action: 'roll' })).finished, false);
  assert.equal((await handleRoomAction({ roomId: grp.room.roomId, tgId: 702, action: 'roll' })).finished, false);

  apiCalls.length = 0;
  const finalAct = await handleRoomAction({ roomId: grp.room.roomId, tgId: 703, action: 'roll' });
  assert.equal(finalAct.ok, true);
  assert.equal(finalAct.finished, true);
  assert.equal((await getUser(702)).balance, 1040); // 1000 - 20 + 60

  // Group summary card edited, 701 blocked skipped, 702 (hasStartedDm=false) skipped, 703 received resultWidget
  assert.equal(apiCalls.some((c) => c.method === 'editMessageText' && c.params.chat_id === -100700), true);
  assert.equal(apiCalls.some((c) => c.method === 'sendWidget' && c.params.chat_id === 702), false);
  assert.equal(apiCalls.some((c) => c.method === 'sendWidget' && c.params.chat_id === 703), true);
});

test('/play, /play dice 10, /play slots 10, /dice, /slots, Home quick-play row, and p:<game>:<bet> callbacks', async () => {
  resetTestEnv();
  clearRegistryForTest();
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 300;
  setApiMock('sendMessage', async () => ({ message_id: ++mid }));
  setApiMock('sendRichMessage', async () => ({ message_id: ++mid }));
  setApiMock('sendWidget', async () => ({ message_id: ++mid }));
  setApiMock('sendDice', async (params) => ({
    message_id: ++mid,
    dice: { emoji: params.emoji, value: params.emoji === '🎰' ? 22 : 5 },
  }));

  await ensureUser({ tgId: 801, firstName: 'Player', startedDm: true });

  // Home widget renders all games as in-UI clickable buttons in chatData.g (no game under-buttons)
  ensureBuiltinGames();
  const homePayload = await buildHomePayload(801, { tab: 'h' });
  const homeBtns = homePayload.replyMarkup.inline_keyboard.flat();
  assert.equal(homeBtns.some((b) => b.callback_data?.startsWith('p:')), false);
  assert.equal(homePayload.chatData.g.some((g) => Array.isArray(g) && g[0] === 'dice' && g[2] === 10), true);
  assert.equal(homePayload.chatData.g.some((g) => Array.isArray(g) && g[0] === 'slots' && g[2] === 10), true);

  // /play with no args in DM lists games + quick-play buttons
  apiCalls.length = 0;
  await messageHandler(
    { chat: { id: 801, type: 'private' }, from: { id: 801, first_name: 'Player' }, text: '/play' },
    { update: { update_id: 10 } },
  );
  const playMsg = apiCalls.find((c) => c.method === 'sendMessage' && c.params.chat_id === 801);
  assert.ok(playMsg);
  assert.match(playMsg.params.text, /Dice Roll/i);
  assert.match(playMsg.params.text, /Slot Machine/i);
  const playBtns = playMsg.params.reply_markup.inline_keyboard.flat();
  assert.equal(playBtns.some((b) => b.callback_data === 'p:dice:10' && b.style === 'primary'), true);
  assert.equal(playBtns.some((b) => b.callback_data === 'p:slots:10' && b.style === 'primary'), true);

  // /play dice 10 -> sendDice(🎲) then sendWidget
  apiCalls.length = 0;
  await messageHandler(
    { chat: { id: 801, type: 'private' }, from: { id: 801, first_name: 'Player' }, text: '/play dice 10' },
    { update: { update_id: 11 } },
  );
  assert.equal(apiCalls.some((c) => c.method === 'sendDice' && c.params.emoji === '🎲'), true);
  assert.equal(apiCalls.some((c) => c.method === 'sendWidget' && c.params.chat_id === 801), true);
  assert.equal((await getUser(801)).balance, 1010); // -10 + 20

  // /play slots 10 -> sendDice(🎰) then sendWidget
  apiCalls.length = 0;
  await messageHandler(
    { chat: { id: 801, type: 'private' }, from: { id: 801, first_name: 'Player' }, text: '/play slots 10' },
    { update: { update_id: 12 } },
  );
  assert.equal(apiCalls.some((c) => c.method === 'sendDice' && c.params.emoji === '🎰'), true);
  assert.equal(apiCalls.some((c) => c.method === 'sendWidget' && c.params.chat_id === 801), true);
  assert.equal((await getUser(801)).balance, 1030); // -10 + 30 (value 22 = grape x3)

  // /dice and /slots shortcuts
  apiCalls.length = 0;
  await messageHandler(
    { chat: { id: 801, type: 'private' }, from: { id: 801, first_name: 'Player' }, text: '/dice 20' },
    { update: { update_id: 13 } },
  );
  assert.equal(apiCalls.some((c) => c.method === 'sendDice' && c.params.emoji === '🎲'), true);
  assert.equal((await getUser(801)).balance, 1050); // -20 + 40

  apiCalls.length = 0;
  await messageHandler(
    { chat: { id: 801, type: 'private' }, from: { id: 801, first_name: 'Player' }, text: '/slots 20' },
    { update: { update_id: 14 } },
  );
  assert.equal(apiCalls.some((c) => c.method === 'sendDice' && c.params.emoji === '🎰'), true);
  assert.equal((await getUser(801)).balance, 1090); // -20 + 60

  // p:dice:10 and p:slots:10 callbacks
  apiCalls.length = 0;
  await callbackHandler(
    {
      id: 'cq-p-dice',
      from: { id: 801, first_name: 'Player' },
      message: { message_id: 301, chat: { id: 801, type: 'private' } },
      data: 'p:dice:10',
    },
    { update: { update_id: 15 } },
  );
  assert.equal(apiCalls.some((c) => c.method === 'sendDice' && c.params.emoji === '🎲'), true);
  assert.equal(apiCalls.some((c) => c.method === 'answerCallbackQuery'), true);

  apiCalls.length = 0;
  await callbackHandler(
    {
      id: 'cq-p-slots',
      from: { id: 801, first_name: 'Player' },
      message: { message_id: 301, chat: { id: 801, type: 'private' } },
      data: 'p:slots:10',
    },
    { update: { update_id: 16 } },
  );
  assert.equal(apiCalls.some((c) => c.method === 'sendDice' && c.params.emoji === '🎰'), true);
  assert.equal(apiCalls.some((c) => c.method === 'answerCallbackQuery'), true);
});
