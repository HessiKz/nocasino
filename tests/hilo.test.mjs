import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { db } from 'sdk';
import { eq } from 'sdk/db';
import { ledgerEntries, rooms, roomPlayers, users } from 'schema';
import { ensureUser, getUser } from 'lib/wallet';
import {
  registerGame,
  getGame,
  listVisibleGames,
  validateActionButtons,
  clearRegistryForTest,
} from 'lib/games/registry';
import {
  hiloPlugin,
  MAX_SKIPS,
  MAX_STREAK,
  cardRank,
  formatCard,
  calcStepOdds,
  drawCard,
} from 'lib/games/hilo';
import { createSoloRoom, handleRoomAction, retryRoom, formatRoomDmCard } from 'lib/rooms';
import { assertWidgetDataSize } from 'lib/sanitize';
import { createCommitment, buildRoomClientSeed, deriveInt } from 'lib/fairness';
import { resetTestEnv, apiCalls, setApiMock } from './helpers/sdk-mock.mjs';

const c = (suit, rank1to13) => suit * 13 + (rank1to13 - 1);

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

test('hilo constants, cardRank, formatCard, drawCard, and calcStepOdds (97% RTP)', () => {
  assert.equal(MAX_SKIPS, 2);
  assert.equal(MAX_STREAK, 20);

  assert.equal(cardRank(c(0, 1)), 1);
  assert.equal(cardRank(c(1, 7)), 7);
  assert.equal(cardRank(c(3, 13)), 13);

  assert.equal(formatCard(c(0, 1)), 'A♠');
  assert.equal(formatCard(c(1, 10)), '10♥');
  assert.equal(formatCard(c(2, 11)), 'J♦');
  assert.equal(formatCard(c(3, 12)), 'Q♣');
  assert.equal(formatCard(c(0, 13)), 'K♠');
  assert.equal(formatCard(-1), '?');

  assert.deepEqual(calcStepOdds(1), { hi: 1.05, lo: null, eq: 12.61 });
  assert.deepEqual(calcStepOdds(2), { hi: 1.14, lo: 12.61, eq: 12.61 });
  assert.deepEqual(calcStepOdds(7), { hi: 2.10, lo: 2.10, eq: 12.61 });
  assert.deepEqual(calcStepOdds(13), { hi: null, lo: 1.05, eq: 12.61 });

  let seenMax = null;
  const fakeFair = { nextInt: (max) => { seenMax = max; return 31; } };
  assert.equal(drawCard(fakeFair), 31);
  assert.equal(seenMax, 52);
});

test('hiloPlugin registers cleanly with required metadata', () => {
  clearRegistryForTest();
  registerGame(hiloPlugin);

  const g = getGame('hilo');
  assert.ok(g);
  assert.equal(g.id, 'hilo');
  assert.equal(g.name, 'Higher or Lower');
  assert.equal(g.emoji, '↕️');
  assert.equal(g.kind, 'widget');
  assert.equal(g.cashoutEligible, true);
  assert.equal(g.hidden, false);
  assert.equal(g.minPlayers, 1);
  assert.equal(g.maxPlayers, 1);
  assert.equal(g.minBet, 10);
  assert.equal(g.maxBet, 100);
  assert.equal(g.turnTimeoutSec, 90);
  assert.equal(typeof g.widgetHtml, 'string');
  assert.ok(g.widgetHtml.length > 0);
  assert.equal(listVisibleGames().some((x) => x.id === 'hilo'), true);
});

test('hiloPlugin createInitialState, dynamic buttons on Ace/7/King, and win streak compounding', () => {
  const { serverSeed, seedHash } = createCommitment();
  const room = { roomId: 'hl000001', mode: 'solo', bet: 20, pot: 20, seedHash, status: 'active', serverSeed };
  const player = { tgId: 101, displayName: 'Player', seat: 0 };
  const clientSeed = buildRoomClientSeed(room.roomId, [101]);

  let nonce1 = 0;
  const init1 = hiloPlugin.createInitialState({
    room,
    players: [player],
    fair: { nextInt: (max) => deriveInt(serverSeed, clientSeed, nonce1++, max) },
  });
  let nonce2 = 0;
  const init2 = hiloPlugin.createInitialState({
    room,
    players: [player],
    fair: { nextInt: (max) => deriveInt(serverSeed, clientSeed, nonce2++, max) },
  });

  assert.deepEqual(init1.state, init2.state);
  assert.equal(init1.state.history.length, 1);
  assert.equal(init1.state.streak, 0);
  assert.equal(init1.state.skipsLeft, 2);
  assert.equal(init1.state.mult, 1.0);
  assert.equal(init1.state.settled, false);
  assert.equal(init1.state.lastGuess, null);
  assert.equal(init1.state.lastWon, null);
  assert.equal(init1.state.payout, 0);
  assert.equal(init1.state.turnTgId, 101);

  // Ace: getActionButtons always returns [], 'lo' action rejected
  const aceState = { ...init1.state, current: c(0, 1), history: [c(0, 1)] };
  const aceBtns = hiloPlugin.getActionButtons({ state: aceState, player });
  validateActionButtons(aceBtns);
  assert.deepEqual(aceBtns, []);
  assert.equal(
    hiloPlugin.handleAction({ state: aceState, player, action: 'lo', fair: { nextInt: () => c(0, 5) } }).ok,
    false,
  );

  // King: getActionButtons returns [], 'hi' action rejected
  const kingState = { ...init1.state, current: c(0, 13), history: [c(0, 13)] };
  const kingBtns = hiloPlugin.getActionButtons({ state: kingState, player });
  validateActionButtons(kingBtns);
  assert.deepEqual(kingBtns, []);
  assert.equal(
    hiloPlugin.handleAction({ state: kingState, player, action: 'hi', fair: { nextInt: () => c(0, 5) } }).ok,
    false,
  );

  // 7: hi=2.10, lo=2.10, eq=12.61 -> call 'hi', draw 10 (rank 10 > 7) -> streak 1, mult 2.10
  const sevenState = { ...init1.state, current: c(0, 7), history: [c(0, 7)] };
  const sevenBtns = hiloPlugin.getActionButtons({ state: sevenState, player });
  validateActionButtons(sevenBtns);
  assert.deepEqual(sevenBtns, []);

  const r1 = hiloPlugin.handleAction({
    state: sevenState,
    player,
    action: 'hi',
    fair: { nextInt: () => c(1, 10) },
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.finished, false);
  assert.equal(r1.state.streak, 1);
  assert.equal(r1.state.mult, 2.1);
  assert.equal(r1.state.prevCard, c(0, 7));
  assert.equal(r1.state.current, c(1, 10));
  assert.equal(r1.state.lastGuess, 'hi');
  assert.equal(r1.state.lastWon, true);
  assert.deepEqual(r1.state.history, [c(0, 7), c(1, 10)]);

  // getActionButtons remains [] with streak >= 1 (in-widget controls handle Cash Out & Skip)
  const streak1Btns = hiloPlugin.getActionButtons({ state: r1.state, player });
  validateActionButtons(streak1Btns);
  assert.deepEqual(streak1Btns, []);

  // From 10 (lo mult = 1.40), call 'lo', draw 5 (rank 5 < 10) -> mult = floor(2.1 * 1.4 * 100) / 100 = 2.94
  const r2 = hiloPlugin.handleAction({
    state: r1.state,
    player,
    action: 'lo',
    fair: { nextInt: () => c(2, 5) },
  });
  assert.equal(r2.ok, true);
  assert.equal(r2.finished, false);
  assert.equal(r2.state.streak, 2);
  assert.equal(r2.state.mult, 2.94);

  // Cashout settles with floor(20 * 2.94) = 58
  const co = hiloPlugin.handleAction({
    state: r2.state,
    player,
    action: 'cashout',
    fair: { nextInt: () => 0 },
  });
  assert.equal(co.ok, true);
  assert.equal(co.finished, true);
  assert.equal(co.state.settled, true);
  assert.equal(co.state.outcome, 'cashed');
  assert.equal(co.state.payout, 58);
  assert.deepEqual(co.payoutPlan, [{ tgId: 101, amount: 58, reason: 'Higher or Lower 2.94×' }]);
  assert.deepEqual(hiloPlugin.getActionButtons({ state: co.state, player }), []);
});

test('hiloPlugin exact Same (eq) 12.61x win, skips limit, cashout gate, bust, history cap, and auto-cashout cap', () => {
  const player = { tgId: 202, displayName: 'HighRoller', seat: 0 };
  const base = {
    roomId: 'hl000002',
    bet: 10,
    current: c(0, 8),
    prevCard: null,
    history: [c(0, 8)],
    streak: 0,
    skipsLeft: MAX_SKIPS,
    mult: 1.0,
    settled: false,
    outcome: null,
    lastGuess: null,
    lastWon: null,
    payout: 0,
    turnTgId: 202,
  };

  // Cashout rejected at streak 0
  assert.equal(hiloPlugin.handleAction({ state: base, player, action: 'cashout', fair: { nextInt: () => 0 } }).ok, false);

  // Skip works up to MAX_SKIPS (2) times without altering streak/mult
  const sk1 = hiloPlugin.handleAction({ state: base, player, action: 'skip', fair: { nextInt: () => c(1, 4) } });
  assert.equal(sk1.ok, true);
  assert.equal(sk1.finished, false);
  assert.equal(sk1.state.skipsLeft, 1);
  assert.equal(sk1.state.streak, 0);
  assert.equal(sk1.state.mult, 1.0);
  assert.equal(sk1.state.current, c(1, 4));
  assert.equal(sk1.state.lastGuess, 'skip');

  const sk2 = hiloPlugin.handleAction({ state: sk1.state, player, action: 'skip', fair: { nextInt: () => c(2, 6) } });
  assert.equal(sk2.ok, true);
  assert.equal(sk2.state.skipsLeft, 0);

  // 3rd skip rejected, getActionButtons remains []
  const skBtns = hiloPlugin.getActionButtons({ state: sk2.state, player });
  validateActionButtons(skBtns);
  assert.deepEqual(skBtns, []);
  assert.equal(hiloPlugin.handleAction({ state: sk2.state, player, action: 'skip', fair: { nextInt: () => 0 } }).ok, false);

  // Exact match 'eq' -> 12.61x
  const eqWin = hiloPlugin.handleAction({
    state: sk2.state,
    player,
    action: 'eq',
    fair: { nextInt: () => c(3, 6) },
  });
  assert.equal(eqWin.ok, true);
  assert.equal(eqWin.finished, false);
  assert.equal(eqWin.state.streak, 1);
  assert.equal(eqWin.state.mult, 12.61);

  // History capped at 6 cards
  const longState = {
    ...eqWin.state,
    history: [c(0, 2), c(0, 3), c(0, 4), c(0, 5), c(0, 6), c(3, 6)],
    current: c(3, 6),
  };
  const nextWin = hiloPlugin.handleAction({
    state: longState,
    player,
    action: 'hi',
    fair: { nextInt: () => c(0, 9) },
  });
  assert.equal(nextWin.state.history.length, 6);
  assert.equal(nextWin.state.history[5], c(0, 9));

  // Auto-cashout on mult >= 100
  const nearCap = {
    ...base,
    current: c(0, 7),
    streak: 4,
    mult: 60.0,
  };
  const capRes = hiloPlugin.handleAction({
    state: nearCap,
    player,
    action: 'hi',
    fair: { nextInt: () => c(1, 10) }, // 60 * 2.1 = 126 -> capped at 100
  });
  assert.equal(capRes.ok, true);
  assert.equal(capRes.finished, true);
  assert.equal(capRes.state.settled, true);
  assert.equal(capRes.state.mult, 100);
  assert.equal(capRes.state.payout, 1000);
  assert.equal(capRes.state.outcome, 'cashed');

  // Auto-cashout on streak === MAX_STREAK (20)
  const streak19 = {
    ...base,
    current: c(0, 2),
    streak: 19,
    mult: 12.0,
  };
  const maxStreakRes = hiloPlugin.handleAction({
    state: streak19,
    player,
    action: 'hi',
    fair: { nextInt: () => c(0, 10) }, // 12 * 1.14 = 13.68 < 100, but streak hits 20
  });
  assert.equal(maxStreakRes.ok, true);
  assert.equal(maxStreakRes.finished, true);
  assert.equal(maxStreakRes.state.settled, true);
  assert.equal(maxStreakRes.state.streak, 20);
  assert.equal(maxStreakRes.state.payout, 136);

  // Bust (miss) resets payout to 0
  const bustRes = hiloPlugin.handleAction({
    state: eqWin.state, // current 6♦, streak 1, mult 12.61
    player,
    action: 'hi',
    fair: { nextInt: () => c(0, 6) }, // same rank 6 is NOT strictly higher -> miss!
  });
  assert.equal(bustRes.ok, true);
  assert.equal(bustRes.finished, true);
  assert.equal(bustRes.state.settled, true);
  assert.equal(bustRes.state.payout, 0);
  assert.equal(bustRes.state.outcome, 'miss');
  assert.equal(bustRes.state.lastWon, false);
  assert.deepEqual(bustRes.payoutPlan, []);

  // Wrong player & settled rejection
  assert.equal(hiloPlugin.handleAction({ state: eqWin.state, player: { tgId: 999 }, action: 'hi', fair: { nextInt: () => 0 } }).ok, false);
  assert.equal(hiloPlugin.handleAction({ state: bustRes.state, player, action: 'hi', fair: { nextInt: () => 0 } }).ok, false);
});

test('hiloPlugin handleTimeout auto-cashes at streak >= 1 and busts at streak 0', () => {
  const s0 = {
    roomId: 'hl000003',
    bet: 25,
    current: c(0, 5),
    history: [c(0, 5)],
    streak: 0,
    skipsLeft: 2,
    mult: 1.0,
    settled: false,
    turnTgId: 303,
  };
  const to0 = hiloPlugin.handleTimeout({ state: s0 });
  assert.equal(to0.finished, true);
  assert.equal(to0.state.settled, true);
  assert.equal(to0.state.payout, 0);
  assert.deepEqual(to0.payoutPlan, []);

  const s2 = {
    ...s0,
    streak: 2,
    mult: 2.4,
  };
  const to2 = hiloPlugin.handleTimeout({ state: s2 });
  assert.equal(to2.finished, true);
  assert.equal(to2.state.settled, true);
  assert.equal(to2.state.outcome, 'cashed');
  assert.equal(to2.state.payout, 60);
  assert.deepEqual(to2.payoutPlan, [{ tgId: 303, amount: 60, reason: 'Higher or Lower timeout cashout 2.40×' }]);
});

test('hiloPlugin formatWidgetData secrecy, widget.py validation across states, and formatGroupSummary', () => {
  const activeRoom = {
    roomId: 'hl000004',
    bet: 20,
    pot: 20,
    status: 'active',
    seedHash: 'a'.repeat(64),
    serverSeed: 'SECRET_SEED_SHOULD_NOT_LEAK',
  };
  const playState = {
    roomId: 'hl000004',
    bet: 20,
    current: c(1, 7),
    prevCard: null,
    history: [c(1, 7)],
    streak: 0,
    skipsLeft: 2,
    mult: 1.0,
    settled: false,
    outcome: null,
    lastGuess: null,
    lastWon: null,
    payout: 0,
    turnTgId: 404,
  };

  const wPlay = hiloPlugin.formatWidgetData({ state: playState, room: activeRoom });
  assert.equal(wPlay.rid, 'hl000004');
  assert.equal(wPlay.st, 'play');
  assert.equal(wPlay.ss, '');
  assert.equal(JSON.stringify(wPlay).includes('SECRET_SEED'), false);
  assertWidgetValid(hiloPlugin.widgetHtml, wPlay, 'hilo-play');

  const streakState = {
    ...playState,
    prevCard: c(1, 7),
    current: c(0, 11),
    history: [c(1, 7), c(0, 11)],
    streak: 1,
    mult: 2.1,
    lastGuess: 'hi',
    lastWon: true,
  };
  const wStreak = hiloPlugin.formatWidgetData({ state: streakState, room: activeRoom });
  assert.equal(wStreak.st, 'play');
  assert.equal(wStreak.sk, 1);
  assert.equal(wStreak.hi, 6.3);
  assert.equal(wStreak.lo, 1.26);
  assertWidgetValid(hiloPlugin.widgetHtml, wStreak, 'hilo-streak');

  const settledRoom = { ...activeRoom, status: 'settled' };
  const winState = {
    ...streakState,
    settled: true,
    outcome: 'cashed',
    payout: 42,
  };
  const wWin = hiloPlugin.formatWidgetData({ state: winState, room: settledRoom });
  assert.equal(wWin.st, 'win');
  assert.equal(wWin.pay, 42);
  assert.equal(wWin.ss, 'SECRET_SEED_SHOULD_NOT_LEAK');
  assertWidgetValid(hiloPlugin.widgetHtml, wWin, 'hilo-win');

  const loseState = {
    ...streakState,
    prevCard: c(0, 11),
    current: c(2, 13),
    history: [c(1, 7), c(0, 11), c(2, 13)],
    settled: true,
    outcome: 'miss',
    lastGuess: 'lo',
    lastWon: false,
    payout: 0,
  };
  const wLose = hiloPlugin.formatWidgetData({ state: loseState, room: settledRoom });
  assert.equal(wLose.st, 'lose');
  assert.equal(wLose.pay, 0);
  assert.equal(wLose.ss, 'SECRET_SEED_SHOULD_NOT_LEAK');
  assertWidgetValid(hiloPlugin.widgetHtml, wLose, 'hilo-lose');

  // formatGroupSummary must be safe when players is omitted, and formatRoomDmCard compatible
  const sum = hiloPlugin.formatGroupSummary({ state: streakState, room: activeRoom });
  assert.ok(sum.title.includes('Higher or Lower'));
  assert.equal(Array.isArray(sum.lines), true);
  const dmCard = formatRoomDmCard(hiloPlugin, settledRoom, winState, wWin, 404);
  assert.ok(dmCard.lines.some((l) => l.includes('+42')));
});

test('rooms.js solo lifecycle integration: createSoloRoom, play, cashout, ledger & retry', async () => {
  resetTestEnv();
  clearRegistryForTest();
  registerGame(hiloPlugin);

  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 100;
  setApiMock('sendWidget', async () => ({ message_id: ++mid }));
  setApiMock('editMessageWidgetData', async () => ({ ok: true }));
  setApiMock('editMessageReplyMarkup', async () => ({ ok: true }));

  await ensureUser({ tgId: 707, firstName: 'StreakKing', startedDm: true });

  // Stub createInitialState briefly so first card is deterministic 7♠ (rank 7 -> 2.10x hi/lo)
  const origInit = hiloPlugin.createInitialState;
  hiloPlugin.createInitialState = ({ room, players }) => ({
    state: {
      roomId: room.roomId,
      bet: room.bet,
      current: c(0, 7),
      prevCard: null,
      history: [c(0, 7)],
      streak: 0,
      skipsLeft: 2,
      mult: 1.0,
      settled: false,
      outcome: null,
      lastGuess: null,
      lastWon: null,
      payout: 0,
      turnTgId: players[0].tgId,
    },
  });

  try {
    const created = await createSoloRoom({ gameId: 'hilo', tgId: 707, bet: 20 });
    assert.equal(created.ok, true);
    assert.equal((await getUser(707)).balance, 980);

    // Ensure initial widget was sent with valid chat_data
    const wSend = apiCalls.find((x) => x.method === 'sendWidget');
    assert.ok(wSend);
    const initData = JSON.parse(wSend.params.chat_data);
    assert.equal(initData.ss, '');

    // Keep skipping/guessing until we either win or lose, or test skip + cashout deterministically
    const skRes = await handleRoomAction({ roomId: created.room.roomId, tgId: 707, action: 'skip' });
    assert.equal(skRes.ok, true);
    assert.equal(skRes.finished, false);

    // Inspect room state after skip, pick guaranteed valid call or force favorable card on next room
    const roomAfterSkip = await db.select().from(rooms).where(eq(rooms.roomId, created.room.roomId)).get();
    const stateAfterSkip = JSON.parse(roomAfterSkip.stateJson);
    assert.equal(stateAfterSkip.skipsLeft, 1);

    // Pick higher if rank <= 7 else lower to test handleRoomAction flow cleanly
    const rRank = cardRank(stateAfterSkip.current);
    const guess = rRank <= 7 ? 'hi' : 'lo';
    const actRes = await handleRoomAction({ roomId: created.room.roomId, tgId: 707, action: guess });
    assert.equal(actRes.ok, true);

    if (!actRes.finished) {
      const cashRes = await handleRoomAction({ roomId: created.room.roomId, tgId: 707, action: 'cashout' });
      assert.equal(cashRes.ok, true);
      assert.equal(cashRes.finished, true);
      assert.ok((await getUser(707)).balance > 1000);
    }

    const ledger = await db.select().from(ledgerEntries).where(eq(ledgerEntries.refId, created.room.roomId)).all();
    assert.equal(ledger.some((e) => e.kind === 'wager' && e.delta === -20 && e.eligibility === 'verifiable'), true);

    const ret = await retryRoom({ roomId: created.room.roomId, tgId: 707 });
    assert.equal(ret.ok, true);
  } finally {
    hiloPlugin.createInitialState = origInit;
  }
});
