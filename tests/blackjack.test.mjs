import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { db } from 'sdk';
import { eq } from 'sdk/db';
import { ledgerEntries, roomPlayers, rooms, users } from 'schema';
import { ensureUser, getUser } from 'lib/wallet';
import {
  registerGame,
  getGame,
  listVisibleGames,
  validateActionButtons,
  clearRegistryForTest,
} from 'lib/games/registry';
import { blackjackPlugin, scoreHand, formatCard } from 'lib/games/blackjack';
import {
  createSoloRoom,
  createGroupLobby,
  handleRoomAction,
  retryRoom,
} from 'lib/rooms';
import { ensureBuiltinGames } from 'lib/actions';
import { assertWidgetDataSize } from 'lib/sanitize';
import { createCommitment, buildRoomClientSeed, deriveInt } from 'lib/fairness';
import callbackHandler from 'handlers/callback_query';
import messageHandler from 'handlers/message';
import { resetTestEnv, apiCalls, setApiMock, BotApiError } from './helpers/sdk-mock.mjs';

// Card helpers: suit 0=♠,1=♥,2=♦,3=♣; rank 0=A,1=2..9=10,10=J,11=Q,12=K
const c = (suit, rank) => suit * 13 + rank;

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

test('scoreHand and formatCard handle Aces, soft/hard totals, face cards, and hidden card', () => {
  assert.equal(formatCard(c(0, 0)), 'A♠');
  assert.equal(formatCard(c(0, 12)), 'K♠');
  assert.equal(formatCard(c(1, 9)), '10♥');
  assert.equal(formatCard(c(2, 10)), 'J♦');
  assert.equal(formatCard(c(3, 11)), 'Q♣');
  assert.equal(formatCard(-1), '?');

  assert.deepEqual(scoreHand([c(0, 0), c(1, 12)]), { total: 21, isSoft: true }); // A + K = 21 soft
  assert.deepEqual(scoreHand([c(0, 0), c(1, 0)]), { total: 12, isSoft: true }); // A + A = 12 soft
  assert.deepEqual(scoreHand([c(0, 0), c(1, 0), c(2, 8)]), { total: 21, isSoft: true }); // A + A + 9 = 21 soft
  assert.deepEqual(scoreHand([c(0, 0), c(1, 8), c(2, 4)]), { total: 15, isSoft: false }); // A(1) + 9 + 5 = 15 hard
  assert.deepEqual(scoreHand([c(0, 11), c(1, 12), c(2, 4)]), { total: 25, isSoft: false }); // Q + K + 5 = 25 bust
  assert.deepEqual(scoreHand([c(0, 5), -1]), { total: 6, isSoft: false }); // 6 + hidden
});

test('blackjackPlugin registers cleanly with required metadata and verifiable cashout eligibility', () => {
  clearRegistryForTest();
  ensureBuiltinGames();

  const bj = getGame('blackjack');
  assert.ok(bj);
  assert.equal(bj.id, 'blackjack');
  assert.equal(bj.name, 'Blackjack');
  assert.equal(bj.emoji, '🃏');
  assert.equal(bj.kind, 'widget');
  assert.equal(bj.cashoutEligible, true);
  assert.equal(bj.hidden, false);
  assert.equal(bj.minPlayers, 1);
  assert.equal(bj.maxPlayers, 1);
  assert.equal(bj.minBet, 10);
  assert.equal(bj.maxBet, 100);
  assert.equal(bj.turnTimeoutSec, 90);
  assert.equal(typeof bj.widgetHtml, 'string');
  assert.ok(bj.widgetHtml.length > 0);
  assert.equal(listVisibleGames().some((g) => g.id === 'blackjack'), true);
});

test('blackjackPlugin createInitialState deals deterministically and handles natural 21 outcomes', () => {
  const { serverSeed, seedHash } = createCommitment();
  const room = { roomId: 'bj000001', mode: 'solo', bet: 20, pot: 20, seedHash };
  const player = { tgId: 101, displayName: 'https://evil.test Alice', seat: 0 };
  const clientSeed = buildRoomClientSeed(room.roomId, [101]);

  let nonce = 0;
  const fair1 = { nextInt: (max) => deriveInt(serverSeed, clientSeed, nonce++, max) };
  const init1 = blackjackPlugin.createInitialState({ room, players: [player], fair: fair1 });

  let nonce2 = 0;
  const fair2 = { nextInt: (max) => deriveInt(serverSeed, clientSeed, nonce2++, max) };
  const init2 = blackjackPlugin.createInitialState({ room, players: [player], fair: fair2 });

  assert.deepEqual(init1.state.deck, init2.state.deck);
  assert.equal(init1.state.deck.length, 52);
  assert.equal(new Set(init1.state.deck).size, 52);
  assert.equal(init1.state.playerCards.length, 2);
  assert.equal(init1.state.dealerCards.length, 2);
  assert.equal(init1.state.players[0].name.includes('evil.test'), false);

  // Find deterministic seeds that yield: (a) player natural 21, (b) dealer natural 21, (c) push both 21, (d) normal play
  let foundPlayerBJ = false;
  let foundDealerBJ = false;
  let foundBothBJ = false;
  let foundPlay = false;

  for (let s = 1; s <= 5000 && (!foundPlayerBJ || !foundDealerBJ || !foundBothBJ || !foundPlay); s++) {
    let n = 0;
    const f = { nextInt: (max) => deriveInt(`seed_${s}`, 'client_bj', n++, max) };
    const r = blackjackPlugin.createInitialState({ room, players: [player], fair: f });
    const pT = scoreHand(r.state.playerCards).total;
    const dT = scoreHand(r.state.dealerCards).total;
    if (pT === 21 && dT === 21 && !foundBothBJ) {
      foundBothBJ = true;
      assert.equal(r.finished, true);
      assert.equal(r.state.phase, 'settled');
      assert.equal(r.state.win, 0);
      assert.equal(r.state.label, 'Push · Both 21');
      assert.equal(r.state.payout, 20);
      assert.deepEqual(r.payoutPlan, [{ tgId: 101, amount: 20, reason: 'Blackjack push (both 21)' }]);
    } else if (pT === 21 && dT !== 21 && !foundPlayerBJ) {
      foundPlayerBJ = true;
      assert.equal(r.finished, true);
      assert.equal(r.state.phase, 'settled');
      assert.equal(r.state.win, 1);
      assert.equal(r.state.label, 'Blackjack 3:2');
      assert.equal(r.state.payout, 50); // floor(20 * 5 / 2) = 50
      assert.deepEqual(r.payoutPlan, [{ tgId: 101, amount: 50, reason: 'Blackjack 3:2' }]);
    } else if (pT !== 21 && dT === 21 && !foundDealerBJ) {
      foundDealerBJ = true;
      assert.equal(r.finished, true);
      assert.equal(r.state.phase, 'settled');
      assert.equal(r.state.win, -1);
      assert.equal(r.state.label, 'Dealer Blackjack');
      assert.equal(r.state.payout, 0);
      assert.deepEqual(r.payoutPlan, []);
    } else if (pT < 21 && dT < 21 && !foundPlay) {
      foundPlay = true;
      assert.equal(Boolean(r.finished), false);
      assert.equal(r.state.phase, 'play');
      assert.equal(r.state.win, null);
    }
  }
  assert.ok(foundPlayerBJ, 'Expected to find Player Natural 21 seed');
  assert.ok(foundDealerBJ, 'Expected to find Dealer Natural 21 seed');
  assert.ok(foundBothBJ, 'Expected to find Both Natural 21 seed');
  assert.ok(foundPlay, 'Expected to find normal play seed');
});

test('blackjackPlugin hit, bust, auto-stand at 21, stand S17, double, timeout, widget masking & summary', () => {
  const room = { roomId: 'bj000002', mode: 'solo', bet: 20, pot: 20, seedHash: 'a'.repeat(64), serverSeed: 's'.repeat(64) };
  const player = { tgId: 202, displayName: 'Player', seat: 0 };
  const baseState = {
    roomId: 'bj000002',
    mode: 'solo',
    bet: 20,
    stake: 20,
    doubled: false,
    phase: 'play',
    players: [{ tgId: 202, seat: 0, name: 'Player' }],
    playerCards: [c(0, 9), c(1, 5)], // 10 + 6 = 16
    dealerCards: [c(2, 9), c(3, 6)], // 10 + 7 = 17 (S17)
    deck: [c(0, 9), c(2, 9), c(1, 5), c(3, 6), c(0, 8), c(1, 4), c(2, 3), c(3, 2)],
    deckIdx: 4,
    win: null,
    label: 'In Play',
    payout: 0,
  };

  // Initial buttons: Hit, Stand, Double
  const btns2 = blackjackPlugin.getActionButtons({ state: baseState, player });
  validateActionButtons(btns2);
  assert.deepEqual(btns2[0].map((b) => b.action), ['hit', 'stand', 'double']);

  // Active widget data strictly masks hole card and serverSeed
  const activeWidget = blackjackPlugin.formatWidgetData({ state: baseState, player, room });
  assert.deepEqual(activeWidget.dc, [c(2, 9), -1]);
  assert.equal(activeWidget.dh, 1);
  assert.equal(activeWidget.ds, 10);
  assert.equal(activeWidget.ss, '');
  assert.equal(activeWidget.sh.length, 12);
  assertWidgetValid(blackjackPlugin.widgetHtml, activeWidget, 'bj-active');

  const activeSummary = blackjackPlugin.formatGroupSummary({ state: baseState, players: [player], room: { ...room, serverSeed: null } });
  assert.equal(activeSummary.lines.some((l) => l.includes('[?]')), true);

  // Wrong player rejected
  assert.equal(blackjackPlugin.handleAction({ state: baseState, player: { tgId: 999 }, action: 'hit' }).ok, false);

  // Hit -> busts (16 + 9 = 25)
  const bustRes = blackjackPlugin.handleAction({ state: baseState, player, action: 'hit' });
  assert.equal(bustRes.ok, true);
  assert.equal(bustRes.finished, true);
  assert.equal(bustRes.state.phase, 'settled');
  assert.equal(bustRes.state.win, -1);
  assert.equal(bustRes.state.label, 'Bust');
  assert.equal(bustRes.state.payout, 0);
  assert.deepEqual(bustRes.payoutPlan, []);

  // Hit -> non-bust removes Double button
  const hitState = { ...baseState, playerCards: [c(0, 4), c(1, 5)], deck: [0, 0, 0, 0, c(2, 2)] }; // 5 + 6 = 11, next is 3 -> 14
  const nonBustRes = blackjackPlugin.handleAction({ state: hitState, player, action: 'hit' });
  assert.equal(nonBustRes.ok, true);
  assert.equal(nonBustRes.finished, false);
  const btns3 = blackjackPlugin.getActionButtons({ state: nonBustRes.state, player });
  assert.deepEqual(btns3[0].map((b) => b.action), ['hit', 'stand']);
  // Double rejected after hit
  assert.equal(blackjackPlugin.handleAction({ state: nonBustRes.state, player, action: 'double' }).ok, false);

  // Hit to 21 -> auto-stands and beats dealer 17
  const hit21State = { ...baseState, playerCards: [c(0, 9), c(1, 0)], deck: [0, 0, 0, 0, c(2, 9)] }; // wait A+10 is 21 already; use 6+5=11 + 10 = 21
  hit21State.playerCards = [c(0, 5), c(1, 4)];
  const auto21Res = blackjackPlugin.handleAction({ state: hit21State, player, action: 'hit' });
  assert.equal(auto21Res.ok, true);
  assert.equal(auto21Res.finished, true);
  assert.equal(auto21Res.state.win, 1);
  assert.equal(auto21Res.state.payout, 40);

  // Stand with Soft 17 dealer (S17: dealer stands on A+6=17!)
  const s17State = {
    ...baseState,
    playerCards: [c(0, 9), c(1, 8)], // 19
    dealerCards: [c(2, 0), c(3, 5)], // A + 6 = Soft 17 -> must stand!
    deck: [0, 0, 0, 0, c(0, 9)],
    deckIdx: 4,
  };
  const standRes = blackjackPlugin.handleAction({ state: s17State, player, action: 'stand' });
  assert.equal(standRes.ok, true);
  assert.equal(standRes.finished, true);
  assert.equal(standRes.state.dealerCards.length, 2, 'Dealer must stand on soft 17 (S17)');
  assert.equal(standRes.state.win, 1);
  assert.equal(standRes.state.label, 'Player Wins');
  assert.equal(standRes.state.payout, 40);

  // Double down win against dealer bust (stake doubles 20 -> 40, payout 80)
  const dblState = {
    ...baseState,
    playerCards: [c(0, 5), c(1, 4)], // 11
    dealerCards: [c(2, 9), c(3, 5)], // 16 -> draws 10 -> 26 bust
    deck: [0, 0, 0, 0, c(0, 8), c(1, 9)], // player draws 9 (20), dealer draws 10 (26 bust)
    deckIdx: 4,
  };
  const dblRes = blackjackPlugin.handleAction({ state: dblState, player, action: 'double' });
  assert.equal(dblRes.ok, true);
  assert.equal(dblRes.finished, true);
  assert.equal(dblRes.extraWager, 20);
  assert.equal(dblRes.state.doubled, true);
  assert.equal(dblRes.state.stake, 40);
  assert.equal(dblRes.state.win, 1);
  assert.equal(dblRes.state.label, 'Dealer Bust');
  assert.equal(dblRes.state.payout, 80);
  assert.deepEqual(dblRes.payoutPlan, [{ tgId: 202, amount: 80, reason: 'Blackjack (Dealer Bust)' }]);

  const settledWidget = blackjackPlugin.formatWidgetData({ state: dblRes.state, player, room });
  assert.equal(settledWidget.dh, 0);
  assert.equal(settledWidget.ss, room.serverSeed);
  assertWidgetValid(blackjackPlugin.widgetHtml, settledWidget, 'bj-settled');

  // Timeout
  const toRes = blackjackPlugin.handleTimeout({ state: baseState });
  assert.equal(toRes.finished, true);
  assert.equal(toRes.state.phase, 'timeout');
  assert.equal(toRes.state.win, -1);
  assert.equal(toRes.state.label, 'Timed Out');
  assert.equal(toRes.state.payout, 0);
  assert.deepEqual(toRes.payoutPlan, []);
});

test('createSoloRoom settles Natural Blackjack immediately and handleRoomAction handles Double Down + insufficient funds', async () => {
  resetTestEnv();
  clearRegistryForTest();
  ensureBuiltinGames();
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 100;
  setApiMock('sendWidget', async () => ({ message_id: ++mid }));
  setApiMock('sendRichMessage', async () => ({ message_id: ++mid }));
  setApiMock('editMessageWidgetData', async () => ({ ok: true }));
  setApiMock('editMessageReplyMarkup', async () => ({ ok: true }));
  setApiMock('answerCallbackQuery', async () => true);

  await ensureUser({ tgId: 901, firstName: 'Ace', startedDm: true });

  // Stub createInitialState once to simulate immediate Natural Blackjack settlement on deal
  const bj = getGame('blackjack');
  const origInit = bj.createInitialState;
  bj.createInitialState = ({ room, players }) => ({
    finished: true,
    payoutPlan: [{ tgId: players[0].tgId, amount: Math.floor((room.bet * 5) / 2), reason: 'Blackjack 3:2' }],
    state: {
      roomId: room.roomId,
      mode: 'solo',
      bet: room.bet,
      stake: room.bet,
      doubled: false,
      phase: 'settled',
      players: [{ tgId: players[0].tgId, seat: 0, name: 'Ace' }],
      playerCards: [c(0, 0), c(1, 12)],
      dealerCards: [c(2, 9), c(3, 6)],
      deck: [],
      deckIdx: 4,
      win: 1,
      label: 'Blackjack 3:2',
      payout: Math.floor((room.bet * 5) / 2),
    },
  });

  try {
    apiCalls.length = 0;
    const natRoom = await createSoloRoom({ gameId: 'blackjack', tgId: 901, bet: 20 });
    assert.equal(natRoom.ok, true);
    assert.equal(natRoom.room.status, 'settled');
    assert.equal((await getUser(901)).balance, 1030); // 1000 - 20 + 50
    const wCall = apiCalls.find((x) => x.method === 'sendWidget');
    assert.ok(wCall);
    assert.equal(wCall.params.reply_markup.inline_keyboard[0][0].callback_data, `r:r:${natRoom.room.roomId}`);
    assert.equal(wCall.params.reply_markup.inline_keyboard[0][0].text, '🔄 Retry (20)');
    const wData = JSON.parse(wCall.params.chat_data);
    assert.equal(wData.ph, 'settled');
    assert.ok(wData.ss.length > 0);
  } finally {
    bj.createInitialState = origInit;
  }

  // Now test Double Down in active solo room + insufficient funds alert
  await ensureUser({ tgId: 902, firstName: 'Doubler', startedDm: true });
  // Give 902 exactly 50 credits total (balance 50)
  await db.update(users).set({ balance: 50 }).where(eq(users.tgId, 902)).run();

  // Stub createInitialState to guarantee active non-21 play
  bj.createInitialState = ({ room, players }) => ({
    state: {
      roomId: room.roomId,
      mode: 'solo',
      bet: room.bet,
      stake: room.bet,
      doubled: false,
      phase: 'play',
      players: [{ tgId: players[0].tgId, seat: 0, name: 'Doubler' }],
      playerCards: [c(0, 5), c(1, 4)], // 11
      dealerCards: [c(2, 9), c(3, 6)], // 17
      deck: [0, 0, 0, 0, c(0, 9), c(1, 8)], // double draws 10 -> 21 vs 17 -> win!
      deckIdx: 4,
      win: null,
      label: 'In Play',
      payout: 0,
    },
  });

  try {
    // Bet 40 -> leaves 10 credits (cannot afford extraWager 40!)
    const rLow = await createSoloRoom({ gameId: 'blackjack', tgId: 902, bet: 40 });
    assert.equal(rLow.ok, true);
    assert.equal((await getUser(902)).balance, 10);

    apiCalls.length = 0;
    await callbackHandler(
      {
        id: 'cq-dbl-low',
        from: { id: 902, first_name: 'Doubler' },
        message: { message_id: 105, chat: { id: 902, type: 'private' } },
        data: `g:${rLow.room.roomId}:double`,
      },
      { update: { update_id: 500 } },
    );
    const lowToast = apiCalls.find((x) => x.method === 'answerCallbackQuery' && x.params.callback_query_id === 'cq-dbl-low');
    assert.ok(lowToast);
    assert.equal(lowToast.params.show_alert, true);
    assert.equal(lowToast.params.text, 'Not enough credits to double down.');
    assert.equal((await getUser(902)).balance, 10);
    const roomAfterFail = await db.select().from(rooms).where(eq(rooms.roomId, rLow.room.roomId)).get();
    assert.equal(roomAfterFail.status, 'active');

    // Give 902 enough credits (10 + 40 = 50) and Double Down succeeds!
    await db.update(users).set({ balance: 50 }).where(eq(users.tgId, 902)).run();
    const dblAct = await handleRoomAction({ roomId: rLow.room.roomId, tgId: 902, action: 'double' });
    assert.equal(dblAct.ok, true);
    assert.equal(dblAct.finished, true);
    // Balance: 50 - 40 (double) + 160 (2 * 80) = 170
    assert.equal((await getUser(902)).balance, 170);
    const rp = await db.select().from(roomPlayers).where(eq(roomPlayers.roomId, rLow.room.roomId)).get();
    assert.equal(rp.wager, 80);
    assert.equal(rp.payout, 160);
    const rSettled = await db.select().from(rooms).where(eq(rooms.roomId, rLow.room.roomId)).get();
    assert.equal(rSettled.pot, 80);
    assert.equal(rSettled.status, 'settled');
    const ledger = await db.select().from(ledgerEntries).where(eq(ledgerEntries.refId, rLow.room.roomId)).all();
    assert.equal(ledger.some((e) => e.kind === 'wager' && e.delta === -40 && e.eligibility === 'verifiable'), true);
    assert.equal(ledger.some((e) => e.kind === 'payout' && e.delta === 160 && e.eligibility === 'verifiable'), true);

    // Retry works cleanly on settled blackjack room
    const ret = await retryRoom({ roomId: rLow.room.roomId, tgId: 902 });
    assert.equal(ret.ok, true);
  } finally {
    bj.createInitialState = origInit;
  }
});

test('handleRoomAction refunds extraWager if CAS update fails during double down', async () => {
  resetTestEnv();
  clearRegistryForTest();
  ensureBuiltinGames();
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  setApiMock('sendWidget', async () => ({ message_id: 201 }));
  setApiMock('editMessageWidgetData', async () => ({ ok: true }));
  setApiMock('editMessageReplyMarkup', async () => ({ ok: true }));

  await ensureUser({ tgId: 903, firstName: 'CasTest', startedDm: true });
  const bj = getGame('blackjack');
  const origInit = bj.createInitialState;
  bj.createInitialState = ({ room, players }) => ({
    state: {
      roomId: room.roomId,
      mode: 'solo',
      bet: room.bet,
      stake: room.bet,
      doubled: false,
      phase: 'play',
      players: [{ tgId: players[0].tgId, seat: 0, name: 'CasTest' }],
      playerCards: [c(0, 5), c(1, 4)],
      dealerCards: [c(2, 9), c(3, 6)],
      deck: [0, 0, 0, 0, c(0, 9)],
      deckIdx: 4,
      win: null,
      label: 'In Play',
      payout: 0,
    },
  });

  try {
    const r = await createSoloRoom({ gameId: 'blackjack', tgId: 903, bet: 25 });
    assert.equal(r.ok, true);
    assert.equal((await getUser(903)).balance, 975);

    // Concurrent stand + double race: stand settles first, double's CAS fails and refunds extraWager!
    const [standP, dblP] = await Promise.all([
      handleRoomAction({ roomId: r.room.roomId, tgId: 903, action: 'stand' }),
      handleRoomAction({ roomId: r.room.roomId, tgId: 903, action: 'double' }),
    ]);

    // Exactly one succeeds, the other fails cleanly with no lost double-down wager!
    assert.equal([standP.ok, dblP.ok].filter(Boolean).length, 1);
    const ledger = await db.select().from(ledgerEntries).where(eq(ledgerEntries.refId, r.room.roomId)).all();
    const sumDelta = ledger.reduce((acc, row) => acc + row.delta, 0);
    assert.equal((await getUser(903)).balance, 1000 + sumDelta);
    if (standP.ok && !dblP.ok) {
      // If double debited extraWager then lost CAS, it MUST have an extra_refund and preserve pot/wager
      const hasExtra = ledger.some((e) => e.opKey.includes(':extra:'));
      if (hasExtra) {
        assert.equal(ledger.some((e) => e.opKey.includes(':extra_refund:')), true);
      }
      const roomRow = await db.select().from(rooms).where(eq(rooms.roomId, r.room.roomId)).get();
      const rpRow = await db.select().from(roomPlayers).where(eq(roomPlayers.roomId, r.room.roomId)).get();
      assert.equal(roomRow.pot, 25);
      assert.equal(rpRow.wager, 25);
    }
  } finally {
    bj.createInitialState = origInit;
  }
});

test('regression: Natural 21 createSoloRoom does not throw if sendWidget and sendCard both fail after settling', async () => {
  resetTestEnv();
  clearRegistryForTest();
  ensureBuiltinGames();
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  setApiMock('sendWidget', async () => {
    throw new BotApiError({ error_code: 500, description: 'Widget service down' }, 'sendWidget');
  });
  setApiMock('sendRichMessage', async () => {
    throw new BotApiError({ error_code: 500, description: 'Rich message down' }, 'sendRichMessage');
  });
  setApiMock('sendMessage', async () => {
    throw new BotApiError({ error_code: 500, description: 'Message service down' }, 'sendMessage');
  });

  await ensureUser({ tgId: 904, firstName: 'NatFail', startedDm: true });
  const bj = getGame('blackjack');
  const origInit = bj.createInitialState;
  bj.createInitialState = ({ room, players }) => ({
    finished: true,
    payoutPlan: [{ tgId: players[0].tgId, amount: 50, reason: 'Blackjack 3:2' }],
    state: {
      roomId: room.roomId,
      mode: 'solo',
      bet: room.bet,
      stake: room.bet,
      doubled: false,
      phase: 'settled',
      players: [{ tgId: players[0].tgId, seat: 0, name: 'NatFail' }],
      playerCards: [c(0, 0), c(1, 12)],
      dealerCards: [c(2, 9), c(3, 6)],
      deck: [],
      deckIdx: 4,
      win: 1,
      label: 'Blackjack 3:2',
      payout: 50,
    },
  });

  try {
    const res = await createSoloRoom({ gameId: 'blackjack', tgId: 904, bet: 20 });
    assert.equal(res.ok, true);
    assert.equal(res.room.status, 'settled');
    assert.equal((await getUser(904)).balance, 1030);
    const ledger = await db.select().from(ledgerEntries).where(eq(ledgerEntries.refId, res.room.roomId)).all();
    assert.equal(ledger.some((e) => e.kind === 'wager' && e.delta === -20), true);
    assert.equal(ledger.some((e) => e.kind === 'payout' && e.delta === 50), true);
  } finally {
    bj.createInitialState = origInit;
  }
});

test('regression: deterministic Double Down CAS loss leaves rooms.pot and roomPlayers.wager untouched and refunds extraWager', async () => {
  resetTestEnv();
  clearRegistryForTest();
  ensureBuiltinGames();
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  setApiMock('sendWidget', async () => ({ message_id: 301 }));
  setApiMock('editMessageWidgetData', async () => ({ ok: true }));
  setApiMock('editMessageReplyMarkup', async () => ({ ok: true }));

  await ensureUser({ tgId: 905, firstName: 'DeterministicCas', startedDm: true });
  const bj = getGame('blackjack');
  const origInit = bj.createInitialState;
  bj.createInitialState = ({ room, players }) => ({
    state: {
      roomId: room.roomId,
      mode: 'solo',
      bet: room.bet,
      stake: room.bet,
      doubled: false,
      phase: 'play',
      players: [{ tgId: players[0].tgId, seat: 0, name: 'DeterministicCas' }],
      playerCards: [c(0, 5), c(1, 4)],
      dealerCards: [c(2, 9), c(3, 6)],
      deck: [0, 0, 0, 0, c(0, 9), c(1, 8)],
      deckIdx: 4,
      win: null,
      label: 'In Play',
      payout: 0,
    },
  });

  try {
    const r = await createSoloRoom({ gameId: 'blackjack', tgId: 905, bet: 25 });
    assert.equal(r.ok, true);
    assert.equal((await getUser(905)).balance, 975);

    // Deterministic CAS failure: intercept first rooms UPDATE inside settleRoom by bumping nonce right before
    const origUpdate = db.update.bind(db);
    let bumped = false;
    db.update = (tbl) => {
      const builder = origUpdate(tbl);
      if (tbl === rooms && !bumped) {
        return {
          ...builder,
          set(vals) {
            const setChain = builder.set(vals);
            return {
              ...setChain,
              where(cond) {
                const whereChain = setChain.where(cond);
                return {
                  ...whereChain,
                  returning() {
                    const retChain = whereChain.returning();
                    return {
                      ...retChain,
                      async run() {
                        if (!bumped && vals && vals.status === 'settled') {
                          bumped = true;
                          await origUpdate(rooms).set({ nonce: 999 }).where(eq(rooms.roomId, r.room.roomId)).run();
                        }
                        return retChain.run();
                      },
                    };
                  },
                };
              },
            };
          },
        };
      }
      return builder;
    };

    try {
      const dblRes = await handleRoomAction({ roomId: r.room.roomId, tgId: 905, action: 'double' });
      assert.equal(dblRes.ok, false);
      assert.equal(dblRes.reason, 'stale_state');
    } finally {
      db.update = origUpdate;
    }

    const roomAfter = await db.select().from(rooms).where(eq(rooms.roomId, r.room.roomId)).get();
    const rpAfter = await db.select().from(roomPlayers).where(eq(roomPlayers.roomId, r.room.roomId)).get();
    assert.equal(roomAfter.pot, 25);
    assert.equal(rpAfter.wager, 25);
    assert.equal((await getUser(905)).balance, 975);
    const ledger = await db.select().from(ledgerEntries).where(eq(ledgerEntries.refId, r.room.roomId)).all();
    assert.equal(ledger.some((e) => e.opKey === `room:${r.room.roomId}:extra:905:0`), true);
    assert.equal(ledger.some((e) => e.opKey === `room:${r.room.roomId}:extra_refund:905:0`), true);
  } finally {
    bj.createInitialState = origInit;
  }
});

test('regression: createGroupLobby rejects 1P-only games (solo_only) and /blackjack in group replies solo-only without creating a room', async () => {
  resetTestEnv();
  clearRegistryForTest();
  ensureBuiltinGames();
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  setApiMock('sendMessage', async () => ({ message_id: 401 }));

  await ensureUser({ tgId: 906, firstName: 'GroupUser', startedDm: true });

  const grpRes = await createGroupLobby({
    gameId: 'blackjack',
    hostTgId: 906,
    chatId: -100906,
    bet: 20,
  });
  assert.equal(grpRes.ok, false);
  assert.equal(grpRes.error, 'solo_only');
  assert.equal((await getUser(906)).balance, 1000);
  assert.equal((await db.select().from(rooms).all()).length, 0);

  apiCalls.length = 0;
  await messageHandler(
    { chat: { id: -100906, type: 'supergroup' }, from: { id: 906, first_name: 'GroupUser' }, text: '/blackjack 20' },
    { update: { update_id: 600 } },
  );
  assert.equal((await db.select().from(rooms).all()).length, 0);
  assert.equal((await getUser(906)).balance, 1000);
  assert.equal(
    apiCalls.some((x) => x.method === 'sendMessage' && /solo game/i.test(x.params.text) && /\/play blackjack 20/i.test(x.params.text)),
    true,
  );
});
