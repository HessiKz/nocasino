import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { db } from 'sdk';
import { eq } from 'sdk/db';
import { ledgerEntries, roomPlayers, rooms, users } from 'schema';
import { ensureUser, getUser } from 'lib/wallet';
import {
  getGame,
  listVisibleGames,
  validateActionButtons,
  clearRegistryForTest,
} from 'lib/games/registry';
import {
  HAND_NAMES,
  evaluateBestHand,
  compareHands,
  dealerQualifies,
  formatCard,
  pokerPlugin,
} from 'lib/games/poker';
import {
  createSoloRoom,
  createGroupLobby,
  joinLobby,
  startRoom,
  handleRoomAction,
  handleRoomTimeout,
} from 'lib/rooms';
import { ensureBuiltinGames } from 'lib/actions';
import { assertWidgetDataSize } from 'lib/sanitize';
import { createCommitment, buildRoomClientSeed, deriveInt } from 'lib/fairness';
import callbackHandler from 'handlers/callback_query';
import { resetTestEnv, apiCalls, setApiMock } from './helpers/sdk-mock.mjs';

// Card helper: suit 0=♠,1=♥,2=♦,3=♣; rank 0=A,1=2..9=10,10=J,11=Q,12=K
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
  assert.deepEqual(
    parsed.warnings.filter((w) => w.rule !== 'js-requests'),
    [],
    `${label} warnings: ${JSON.stringify(parsed.warnings)}`,
  );
  assert.equal(parsed.stats.compressed_bytes <= 3800, true, `${label} zlib=${parsed.stats.compressed_bytes}`);
  return parsed;
}

test('HAND_NAMES, formatCard, evaluateBestHand (all 10 categories + wheel + pre-flop), compareHands, and dealerQualifies', () => {
  assert.equal(HAND_NAMES.length, 10);
  assert.equal(formatCard(c(0, 0)), 'A♠');
  assert.equal(formatCard(c(1, 12)), 'K♥');
  assert.equal(formatCard(c(2, 9)), '10♦');
  assert.equal(formatCard(-1), '?');

  // Pre-flop 2-card helper
  const prePair = evaluateBestHand([c(0, 0), c(1, 0)]);
  assert.equal(prePair.cat, 1);
  assert.equal(prePair.name, 'One Pair');
  const preHigh = evaluateBestHand([c(0, 0), c(1, 12)]);
  assert.equal(preHigh.cat, 0);
  assert.equal(preHigh.name, 'High Card');

  // All 10 hand rankings (7-card evaluation picking best 5)
  const royal = evaluateBestHand([c(0, 0), c(0, 12), c(0, 11), c(0, 10), c(0, 9), c(1, 1), c(2, 2)]);
  assert.equal(royal.cat, 9);
  assert.equal(royal.name, 'Royal Flush');

  const sf = evaluateBestHand([c(1, 8), c(1, 7), c(1, 6), c(1, 5), c(1, 4), c(0, 0), c(2, 12)]);
  assert.equal(sf.cat, 8);
  assert.equal(sf.name, 'Straight Flush');
  assert.deepEqual(sf.tiebreakers, [9]);

  const wheelSf = evaluateBestHand([c(2, 0), c(2, 1), c(2, 2), c(2, 3), c(2, 4), c(0, 12), c(1, 11)]);
  assert.equal(wheelSf.cat, 8);
  assert.deepEqual(wheelSf.tiebreakers, [5]);
  assert.ok(compareHands(sf, wheelSf) > 0);

  const quads = evaluateBestHand([c(0, 12), c(1, 12), c(2, 12), c(3, 12), c(0, 0), c(1, 5), c(2, 2)]);
  assert.equal(quads.cat, 7);
  assert.equal(quads.name, 'Four of a Kind');
  assert.deepEqual(quads.tiebreakers, [13, 14]);

  const boat = evaluateBestHand([c(0, 10), c(1, 10), c(2, 10), c(0, 12), c(1, 12), c(3, 4), c(2, 4)]);
  assert.equal(boat.cat, 6);
  assert.equal(boat.name, 'Full House');
  assert.deepEqual(boat.tiebreakers, [11, 13]);

  const flush = evaluateBestHand([c(3, 0), c(3, 11), c(3, 8), c(3, 4), c(3, 1), c(0, 12), c(1, 10)]);
  assert.equal(flush.cat, 5);
  assert.equal(flush.name, 'Flush');
  assert.deepEqual(flush.tiebreakers, [14, 12, 9, 5, 2]);

  const straight = evaluateBestHand([c(0, 9), c(1, 8), c(2, 7), c(3, 6), c(0, 5), c(1, 5), c(2, 1)]);
  assert.equal(straight.cat, 4);
  assert.equal(straight.name, 'Straight');
  assert.deepEqual(straight.tiebreakers, [10]);

  const wheel = evaluateBestHand([c(0, 0), c(1, 1), c(2, 2), c(3, 3), c(0, 4), c(1, 12), c(2, 11)]);
  assert.equal(wheel.cat, 4);
  assert.deepEqual(wheel.tiebreakers, [5]);
  assert.ok(compareHands(straight, wheel) > 0);

  const trips = evaluateBestHand([c(0, 7), c(1, 7), c(2, 7), c(0, 0), c(1, 12), c(2, 3), c(3, 1)]);
  assert.equal(trips.cat, 3);
  assert.equal(trips.name, 'Three of a Kind');
  assert.deepEqual(trips.tiebreakers, [8, 14, 13]);

  const twoPair = evaluateBestHand([c(0, 12), c(1, 12), c(2, 6), c(3, 6), c(0, 0), c(1, 1), c(2, 1)]);
  assert.equal(twoPair.cat, 2);
  assert.equal(twoPair.name, 'Two Pair');
  assert.deepEqual(twoPair.tiebreakers, [13, 7, 14]);

  const onePair = evaluateBestHand([c(0, 3), c(1, 3), c(2, 12), c(3, 10), c(0, 8), c(1, 4), c(2, 1)]);
  assert.equal(onePair.cat, 1);
  assert.equal(onePair.name, 'One Pair');
  assert.deepEqual(onePair.tiebreakers, [4, 13, 11, 9]);

  const highCard = evaluateBestHand([c(0, 0), c(1, 12), c(2, 9), c(3, 7), c(0, 5), c(1, 3), c(2, 1)]);
  assert.equal(highCard.cat, 0);
  assert.equal(highCard.name, 'High Card');
  assert.deepEqual(highCard.tiebreakers, [14, 13, 10, 8, 6]);

  // Ties and kickers
  const pairA_K = evaluateBestHand([c(0, 0), c(1, 0), c(2, 12), c(3, 5), c(0, 3)]);
  const pairA_Q = evaluateBestHand([c(2, 0), c(3, 0), c(0, 11), c(1, 5), c(2, 3)]);
  const pairA_K_tie = evaluateBestHand([c(2, 0), c(3, 0), c(0, 12), c(1, 5), c(2, 3)]);
  assert.ok(compareHands(pairA_K, pairA_Q) > 0);
  assert.equal(compareHands(pairA_K, pairA_K_tie), 0);

  // Dealer qualification: Pair of 4s or better
  assert.equal(dealerQualifies(highCard), false);
  assert.equal(dealerQualifies(evaluateBestHand([c(0, 2), c(1, 2), c(2, 0), c(3, 12), c(0, 10)])), false); // Pair of 3s
  assert.equal(dealerQualifies(onePair), true); // Pair of 4s
  assert.equal(dealerQualifies(twoPair), true);
});

test('pokerPlugin registers with required metadata and verifiable eligibility', () => {
  clearRegistryForTest();
  ensureBuiltinGames();

  const pk = getGame('poker');
  assert.ok(pk);
  assert.equal(pk.id, 'poker');
  assert.equal(pk.name, "Texas Hold'em");
  assert.equal(pk.emoji, '♠️');
  assert.equal(pk.kind, 'widget');
  assert.equal(pk.cashoutEligible, true);
  assert.equal(pk.hidden, false);
  assert.equal(pk.minPlayers, 1);
  assert.equal(pk.maxPlayers, 6);
  assert.equal(pk.minBet, 10);
  assert.equal(pk.maxBet, 100);
  assert.equal(pk.turnTimeoutSec, 90);
  assert.equal(typeof pk.widgetHtml, 'string');
  assert.ok(pk.widgetHtml.length > 0);
  assert.equal(listVisibleGames().some((g) => g.id === 'poker'), true);
});

test('pokerPlugin solo 4-street Heads-Up Holdem: Pre-Flop -> Flop -> Turn -> River -> Showdown, Fold, All-In, secrecy, and widget checks', () => {
  const { serverSeed, seedHash } = createCommitment();
  const room = { roomId: 'pk000001', mode: 'solo', bet: 20, pot: 40, seedHash, serverSeed };
  const player = { tgId: 101, displayName: 'https://evil.test Alice', seat: 0 };
  const clientSeed = buildRoomClientSeed(room.roomId, [101]);

  let n1 = 0;
  const f1 = { nextInt: (m) => deriveInt(serverSeed, clientSeed, n1++, m) };
  const init = pokerPlugin.createInitialState({ room, players: [player], fair: f1 });
  assert.equal(init.state.street, 'pf');
  assert.equal(init.state.revealedCount, 0);
  assert.equal(init.state.phase, 'play');
  assert.equal(init.state.board.length, 5);
  assert.equal(init.state.dealerCards.length, 2);
  assert.equal(init.state.holeCards[101].length, 2);

  // Secrecy while active
  const activeWidget = pokerPlugin.formatWidgetData({ state: init.state, player, room });
  assert.equal(activeWidget.m, 's');
  assert.equal(activeWidget.ph, 'play');
  assert.equal(activeWidget.bd.length, 0);
  assert.deepEqual(activeWidget.dc, [-1, -1]);
  assert.equal(activeWidget.ss, '');
  assertWidgetValid(pokerPlugin.widgetHtml, activeWidget, 'poker-solo-active');

  const activeSummary = pokerPlugin.formatGroupSummary({ state: init.state, players: [player], room: { ...room, serverSeed: null } });
  const sumStr = JSON.stringify(activeSummary);
  assert.equal(sumStr.includes(formatCard(init.state.dealerCards[0])), false);
  assert.equal(sumStr.includes(serverSeed), false);

  // Strict in-UI rule: no inline gameplay buttons below the Poker widget
  assert.deepEqual(pokerPlugin.getActionButtons({ state: init.state, player }), []);

  // Fold ends hand with payout 0
  const foldRes = pokerPlugin.handleAction({ state: init.state, player, action: 'fold' });
  assert.equal(foldRes.ok, true);
  assert.equal(foldRes.finished, true);
  assert.equal(foldRes.state.phase, 'settled');
  assert.equal(foldRes.state.payout, 0);
  assert.equal(foldRes.state.win, -1);
  assert.equal(foldRes.state.label, 'Folded');
  assert.deepEqual(foldRes.payoutPlan, []);

  // Deterministic 4-street playthrough: Pre-Flop -> Flop -> Turn -> River -> Showdown!
  let cur = {
    ...init.state,
    bet: 10,
    stake: 10,
    pot: 20,
    holeCards: { 101: [c(0, 0), c(0, 12)] }, // A♠ K♠ -> Royal Flush on board
    dealerCards: [c(1, 11), c(2, 11)], // Q♥ Q♦ -> strong pair/trips so dealer calls
    board: [c(0, 11), c(0, 10), c(0, 9), c(1, 1), c(2, 2)], // Q♠ J♠ 10♠ 2♥ 3♦
  };
  let steps = 0;
  while (cur.phase === 'play' && steps < 12) {
    const toCall = Math.max(0, (cur.streetBet || 0) - (cur.playerStreetBet || 0));
    const act = toCall > 0 ? 'call' : (cur.street === 'rv' ? 'bet' : 'check');
    const res = pokerPlugin.handleAction({ state: cur, player, action: act });
    assert.equal(res.ok, true);
    cur = res.state;
    steps += 1;
  }
  assert.equal(cur.phase, 'settled');
  assert.equal(cur.revealedCount, 5);
  assert.equal(cur.win, 1);
  assert.ok(cur.payout >= 20);
  const settledWidget = pokerPlugin.formatWidgetData({ state: cur, player, room });
  assert.equal(settledWidget.ss, serverSeed);
  assert.deepEqual(settledWidget.dc, [c(1, 11), c(2, 11)]);
  assertWidgetValid(pokerPlugin.widgetHtml, settledWidget, 'poker-solo-settled');

  // All-in runs straight to showdown or dealer fold
  const aiRes = pokerPlugin.handleAction({ state: { ...init.state, holeCards: { 101: [c(0, 0), c(0, 12)] }, dealerCards: [c(1, 11), c(2, 11)], board: [c(0, 11), c(0, 10), c(0, 9), c(1, 1), c(2, 2)] }, player, action: 'allin' });
  assert.equal(aiRes.ok, true);
  assert.equal(aiRes.finished, true);
  assert.equal(aiRes.extraWager, 80);

  // Solo timeout
  const toRes = pokerPlugin.handleTimeout({ state: init.state });
  assert.equal(toRes.finished, true);
  assert.equal(toRes.state.phase, 'timeout');
  assert.equal(toRes.state.payout, 0);
});

test('solo Holdem in rooms.js debits extraWager on Bet and handles insufficient funds alert', async () => {
  resetTestEnv();
  clearRegistryForTest();
  ensureBuiltinGames();
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 100;
  setApiMock('sendWidget', async () => ({ message_id: ++mid }));
  setApiMock('editMessageWidgetData', async () => ({ ok: true }));
  setApiMock('editMessageReplyMarkup', async () => ({ ok: true }));
  setApiMock('answerCallbackQuery', async () => true);

  await ensureUser({ tgId: 501, firstName: 'PokerSolo', startedDm: true });
  await db.update(users).set({ balance: 35 }).where(eq(users.tgId, 501)).run();

  const r = await createSoloRoom({ gameId: 'poker', tgId: 501, bet: 20 });
  assert.equal(r.ok, true);
  assert.equal((await getUser(501)).balance, 15); // cannot afford bet (+20)

  apiCalls.length = 0;
  await callbackHandler(
    {
      id: 'cq-pk-low',
      from: { id: 501, first_name: 'PokerSolo' },
      message: { message_id: 101, chat: { id: 501, type: 'private' } },
      data: `g:${r.room.roomId}:bet`,
    },
    { update: { update_id: 700 } },
  );
  const lowToast = apiCalls.find((x) => x.method === 'answerCallbackQuery' && x.params.callback_query_id === 'cq-pk-low');
  assert.ok(lowToast);
  assert.equal(lowToast.params.show_alert, true);
  assert.equal(lowToast.params.text, 'Not enough credits for this bet.');
  assert.equal((await getUser(501)).balance, 15);

  // Fund user and bet -> debits extraWager cleanly
  await db.update(users).set({ balance: 50 }).where(eq(users.tgId, 501)).run();
  const betRes = await handleRoomAction({ roomId: r.room.roomId, tgId: 501, action: 'bet' });
  assert.equal(betRes.ok, true);
  const ledger = await db.select().from(ledgerEntries).where(eq(ledgerEntries.refId, r.room.roomId)).all();
  assert.equal(ledger.some((e) => e.opKey === `room:${r.room.roomId}:extra:501:s0` && e.delta === -20), true);
});

test('group Fixed-Limit Holdem: 2P & 3P secrecy, multi-street Bet/Call opKey safety, fold win, split pot, timeout, and 6P chat_data <= 1024B', async () => {
  resetTestEnv();
  clearRegistryForTest();
  ensureBuiltinGames();
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 200;
  setApiMock('sendRichMessage', async () => ({ message_id: ++mid }));
  setApiMock('sendWidget', async () => ({ message_id: ++mid }));
  setApiMock('editMessageWidgetData', async () => ({ ok: true }));
  setApiMock('editMessageReplyMarkup', async () => ({ ok: true }));
  setApiMock('editMessageText', async () => ({ ok: true }));

  for (let i = 1; i <= 6; i++) {
    await ensureUser({ tgId: 600 + i, firstName: `Player${i}`, startedDm: true });
  }

  // 1) 3-player group game end-to-end across streets with multiple extraWager bets/calls (no opKey collisions!)
  const lobby = await createGroupLobby({ gameId: 'poker', hostTgId: 601, chatId: -100601, bet: 20 });
  assert.equal(lobby.ok, true);
  assert.equal((await joinLobby({ roomId: lobby.room.roomId, tgId: 602 })).ok, true);
  assert.equal((await joinLobby({ roomId: lobby.room.roomId, tgId: 603 })).ok, true);
  const started = await startRoom({ roomId: lobby.room.roomId, actorTgId: 601 });
  assert.equal(started.ok, true);

  // Verify initial widgets sent to all 3 players mask opponents' hole cards & serverSeed
  const sentWidgets = apiCalls.filter((x) => x.method === 'sendWidget');
  assert.equal(sentWidgets.length, 3);
  for (const w of sentWidgets) {
    const d = JSON.parse(w.params.chat_data);
    assert.equal(d.m, 'g');
    assert.equal(d.sr, 'pf');
    assert.equal(d.bd.length, 0);
    assert.equal(d.pc.length, 2);
    assert.equal(d.op.length, 2);
    for (const opp of d.op) {
      assert.deepEqual(opp.c, [-1, -1]);
    }
    assert.equal(d.ss, '');
    assertWidgetValid(pokerPlugin.widgetHtml, d, `poker-3p-pf-${w.params.chat_id}`);
  }

  // Pre-flop: P1 bets (+20), P2 calls (+20), P3 folds!
  assert.equal((await handleRoomAction({ roomId: lobby.room.roomId, tgId: 602, action: 'check' })).ok, false); // not P2's turn
  assert.equal((await handleRoomAction({ roomId: lobby.room.roomId, tgId: 601, action: 'bet' })).ok, true);
  assert.equal((await handleRoomAction({ roomId: lobby.room.roomId, tgId: 602, action: 'check' })).ok, false); // cannot check facing bet
  assert.equal((await handleRoomAction({ roomId: lobby.room.roomId, tgId: 602, action: 'call' })).ok, true);
  const pfFold = await handleRoomAction({ roomId: lobby.room.roomId, tgId: 603, action: 'fold' });
  assert.equal(pfFold.ok, true);
  assert.equal(pfFold.finished, false);

  // Should advance to Flop (3 board cards): Small Blind (602) acts first post-flop in real Texas Hold'em!
  let roomRow = await db.select().from(rooms).where(eq(rooms.roomId, lobby.room.roomId)).get();
  let st = JSON.parse(roomRow.stateJson);
  assert.equal(st.street, 'fl');
  assert.equal(st.revealedCount, 3);
  assert.equal(st.turnTgId, 602);
  assert.equal(st.pot, 100); // 20*3 + 20 + 20

  // Flop: P2 (SB) checks, P1 (D) bets (+20), P2 calls (+20) -> advances to Turn
  assert.equal((await handleRoomAction({ roomId: lobby.room.roomId, tgId: 602, action: 'check' })).ok, true);
  assert.equal((await handleRoomAction({ roomId: lobby.room.roomId, tgId: 601, action: 'bet' })).ok, true);
  assert.equal((await handleRoomAction({ roomId: lobby.room.roomId, tgId: 602, action: 'call' })).ok, true);

  roomRow = await db.select().from(rooms).where(eq(rooms.roomId, lobby.room.roomId)).get();
  st = JSON.parse(roomRow.stateJson);
  assert.equal(st.street, 'tn');
  assert.equal(st.revealedCount, 4);
  assert.equal(st.pot, 140);

  // Turn: P2 bets (+20), P1 raises (+40), P2 calls (+20) -> real Hold'em re-raising -> River!
  assert.equal((await handleRoomAction({ roomId: lobby.room.roomId, tgId: 602, action: 'bet' })).ok, true);
  assert.equal((await handleRoomAction({ roomId: lobby.room.roomId, tgId: 601, action: 'raise' })).ok, true);
  assert.equal((await handleRoomAction({ roomId: lobby.room.roomId, tgId: 602, action: 'call' })).ok, true);

  roomRow = await db.select().from(rooms).where(eq(rooms.roomId, lobby.room.roomId)).get();
  st = JSON.parse(roomRow.stateJson);
  assert.equal(st.street, 'rv');
  assert.equal(st.revealedCount, 5);
  assert.equal(st.pot, 220);

  // River: P2 checks, P1 checks -> Showdown!
  assert.equal((await handleRoomAction({ roomId: lobby.room.roomId, tgId: 602, action: 'check' })).ok, true);
  const showdown = await handleRoomAction({ roomId: lobby.room.roomId, tgId: 601, action: 'check' });
  assert.equal(showdown.ok, true);
  assert.equal(showdown.finished, true);

  // Total credits across P1, P2, P3 must strictly equal 3000
  const b1 = (await getUser(601)).balance;
  const b2 = (await getUser(602)).balance;
  const b3 = (await getUser(603)).balance;
  assert.equal(b1 + b2 + b3, 3000);
  assert.equal(b3, 980); // P3 only lost initial 20 ante before folding

  // Verify multiple extraWager ledger ops succeeded without opKey collision
  const ledger = await db.select().from(ledgerEntries).where(eq(ledgerEntries.refId, lobby.room.roomId)).all();
  assert.equal(ledger.filter((e) => e.kind === 'wager' && e.tgId === 601).length, 4); // initial 20 + pf bet 20 + fl bet 20 + tn raise 40

  // 2) Unit test: Split pot conservation (odd pot = 51 split 2 ways -> 26 + 25)
  const splitPlayers = [
    { tgId: 1, seat: 0, name: 'A' },
    { tgId: 2, seat: 1, name: 'B' },
  ];
  const splitState = {
    roomId: 'pk_split',
    mode: 'group',
    bet: 20,
    pot: 51,
    phase: 'play',
    street: 'rv',
    revealedCount: 5,
    streetBet: 0,
    streetContrib: {},
    totalContrib: { 1: 25, 2: 26 },
    folded: {},
    acted: { 1: true },
    actSeq: 5,
    turnTgId: 2,
    players: splitPlayers,
    holeCards: { 1: [c(0, 1), c(1, 2)], 2: [c(2, 1), c(3, 2)] }, // both play board broadway straight
    board: [c(0, 0), c(1, 12), c(2, 11), c(3, 10), c(0, 9)],
    winnerTgIds: [],
    payouts: {},
    payout: 0,
    label: 'River',
  };
  const splitRes = pokerPlugin.handleAction({ state: splitState, player: splitPlayers[1], action: 'check' });
  assert.equal(splitRes.finished, true);
  assert.deepEqual(
    splitRes.payoutPlan.map((p) => p.amount),
    [26, 25],
  );
  assert.equal(splitRes.payoutPlan.reduce((a, p) => a + p.amount, 0), 51);

  // 3) Timeout test: 3P timeout auto-folds offender and continues; 2P timeout settles immediately
  const to3Res = pokerPlugin.handleTimeout({ state: { ...splitState, players: [...splitPlayers, { tgId: 3, seat: 2, name: 'C' }], holeCards: { 1: [0, 1], 2: [2, 3], 3: [4, 5] }, turnTgId: 1, acted: {} }, timedOutTgId: 1 });
  assert.equal(to3Res.finished, false);
  assert.equal(to3Res.state.folded[1], true);
  assert.equal(to3Res.state.turnTgId, 2);

  // Group timeout via handleRoomTimeout
  const t0 = 1_700_000_000_000;
  const gToLobby = await createGroupLobby({ gameId: 'poker', hostTgId: 604, chatId: -100604, bet: 20, nowMs: t0 });
  await joinLobby({ roomId: gToLobby.room.roomId, tgId: 605, nowMs: t0 + 100 });
  await startRoom({ roomId: gToLobby.room.roomId, actorTgId: 604, nowMs: t0 + 200 });
  const gToClaim = await handleRoomTimeout({ roomId: gToLobby.room.roomId, actorTgId: 605, nowMs: t0 + 95_000 });
  assert.equal(gToClaim.ok, true);
  assert.equal(gToClaim.finished, true);
  assert.equal((await getUser(605)).balance, 1020);

  // 4) 6-player worst-case chat_data <= 1024 B & widget.py check
  const p6 = Array.from({ length: 6 }, (_, i) => ({
    tgId: 700 + i,
    seat: i,
    name: `Player_${i}_LongName`,
  }));
  let n6 = 0;
  const { serverSeed: s6, seedHash: h6 } = createCommitment();
  const f6 = { nextInt: (m) => deriveInt(s6, 'c6', n6++, m) };
  const init6 = pokerPlugin.createInitialState({
    room: { roomId: 'pk666666', mode: 'group', bet: 100, pot: 600, seedHash: h6 },
    players: p6,
    fair: f6,
  });
  const settled6 = {
    ...init6.state,
    phase: 'settled',
    street: 'sd',
    revealedCount: 5,
    winnerTgIds: [700],
    payouts: { 700: 600 },
    payout: 600,
    label: 'Two Pair',
  };
  const d6 = pokerPlugin.formatWidgetData({
    state: settled6,
    player: p6[0],
    room: { roomId: 'pk666666', seedHash: h6, serverSeed: s6 },
  });
  assertWidgetValid(pokerPlugin.widgetHtml, d6, 'poker-6p-settled');
});
