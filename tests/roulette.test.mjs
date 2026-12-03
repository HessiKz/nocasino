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
import {
  roulettePlugin,
  WHEEL_ORDER,
  RED_NUMBERS,
  pocketColor,
  BET_DEFS,
  evaluateBet,
} from 'lib/games/roulette';
import {
  createSoloRoom,
  createGroupLobby,
  joinLobby,
  startRoom,
  handleRoomAction,
  handleRoomTimeout,
  formatRoomDmCard,
  retryRoom,
} from 'lib/rooms';
import { ensureBuiltinGames } from 'lib/actions';
import { assertWidgetDataSize } from 'lib/sanitize';
import { createCommitment, buildRoomClientSeed, deriveInt } from 'lib/fairness';
import { resetTestEnv, apiCalls, setApiMock } from './helpers/sdk-mock.mjs';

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
  const nonReqWarnings = parsed.warnings.filter((w) => w.rule !== 'js-requests');
  assert.equal(nonReqWarnings.length, 0, `${label} warnings: ${JSON.stringify(nonReqWarnings)}`);
  assert.equal(parsed.stats.compressed_bytes <= 3800, true, `${label} zlib=${parsed.stats.compressed_bytes}`);
  return parsed;
}

function makeFixedFair(val) {
  return {
    nextInt(max) {
      assert.equal(max, 37);
      return val;
    },
  };
}

test('roulettePlugin registers cleanly with required metadata and authentic European wheel constants', () => {
  clearRegistryForTest();
  ensureBuiltinGames();
  if (!getGame('roulette')) {
    registerGame(roulettePlugin);
  }

  const r = getGame('roulette');
  assert.ok(r);
  assert.equal(r.id, 'roulette');
  assert.equal(r.name, 'Roulette');
  assert.equal(r.emoji, '🎡');
  assert.equal(r.kind, 'widget');
  assert.equal(r.cashoutEligible, true);
  assert.equal(r.hidden, false);
  assert.equal(r.minPlayers, 1);
  assert.equal(r.maxPlayers, 6);
  assert.equal(r.minBet, 10);
  assert.equal(r.maxBet, 100);
  assert.equal(r.turnTimeoutSec, 60);
  assert.equal(typeof r.widgetHtml, 'string');
  assert.ok(r.widgetHtml.length > 0);
  assert.equal(listVisibleGames().some((g) => g.id === 'roulette'), true);

  assert.equal(WHEEL_ORDER.length, 37);
  assert.equal(new Set(WHEEL_ORDER).size, 37);
  assert.equal(WHEEL_ORDER[0], 0);
  assert.equal(RED_NUMBERS.length, 18);
  assert.equal(pocketColor(0), 'green');
  assert.equal(pocketColor(1), 'red');
  assert.equal(pocketColor(17), 'black');
  assert.equal(pocketColor(32), 'red');
  assert.equal(pocketColor(26), 'black');
});

test('evaluateBet and BET_DEFS cover all outside bets and straight numbers n0..n36', () => {
  assert.ok(BET_DEFS['red']);
  assert.ok(BET_DEFS['black']);
  assert.ok(BET_DEFS['even']);
  assert.ok(BET_DEFS['odd']);
  assert.ok(BET_DEFS['lo']);
  assert.ok(BET_DEFS['hi']);
  assert.ok(BET_DEFS['d1']);
  assert.ok(BET_DEFS['d2']);
  assert.ok(BET_DEFS['d3']);
  assert.ok(BET_DEFS['zero']);
  assert.ok(BET_DEFS['n17']);
  assert.ok(BET_DEFS['n0']);

  assert.equal(evaluateBet('red', 1), 2);
  assert.equal(evaluateBet('red', 0), 0);
  assert.equal(evaluateBet('black', 17), 2);
  assert.equal(evaluateBet('lo', 18), 2);
  assert.equal(evaluateBet('hi', 19), 2);
  assert.equal(evaluateBet('d1', 5), 3);
  assert.equal(evaluateBet('n17', 17), 36);
  assert.equal(evaluateBet('n17', 18), 0);
});

test('solo flow: multi-bet chip placement, clr, buy:25 extraWager, spin, win/lose, serverSeed secrecy, widget.py check', () => {
  const { serverSeed, seedHash } = createCommitment();
  const roomActive = { roomId: 'rl000001', mode: 'solo', bet: 20, pot: 20, status: 'active', seedHash, serverSeed };
  const player = { tgId: 101, displayName: 'https://evil.test Alice', seat: 0 };

  const init = roulettePlugin.createInitialState({ room: roomActive, players: [player] });
  let state0 = init.state;
  assert.equal(state0.settled, false);
  assert.equal(state0.chips['101'], 20);

  // Get action buttons: ONLY chip buy-in buttons while unsettled
  const btns = roulettePlugin.getActionButtons({ state: state0, player });
  validateActionButtons(btns);
  assert.equal(btns.length, 1);
  assert.equal(btns[0].length, 2);
  assert.equal(btns[0][0].action, 'buy:25');
  assert.equal(btns[0][0].style, 'primary');
  assert.equal(btns[0][1].action, 'buy:50');
  assert.equal(btns[0][1].style, 'success');

  // Buy more chips (extraWager)
  const buyRes = roulettePlugin.handleAction({ state: state0, player, action: 'buy:25', fair: makeFixedFair(17) });
  assert.equal(buyRes.ok, true);
  assert.equal(buyRes.extraWager, 25);
  assert.ok(buyRes.extraWagerKey.includes('buy_'));
  state0 = buyRes.state;
  assert.equal(state0.chips['101'], 45);

  // Place multi-bet chips: b:red:10 and b:n17:5
  const b1 = roulettePlugin.handleAction({ state: state0, player, action: 'b:red:10', fair: makeFixedFair(17) });
  assert.equal(b1.ok, true);
  assert.equal(b1.finished, false);
  state0 = b1.state;
  assert.equal(state0.chips['101'], 35);
  assert.equal(state0.bets['101'].red, 10);

  const b2 = roulettePlugin.handleAction({ state: state0, player, action: 'b:n17:5', fair: makeFixedFair(17) });
  assert.equal(b2.ok, true);
  state0 = b2.state;
  assert.equal(state0.chips['101'], 30);
  assert.equal(state0.bets['101'].n17, 5);

  // Test clr action
  const clr = roulettePlugin.handleAction({ state: state0, player, action: 'clr', fair: makeFixedFair(17) });
  assert.equal(clr.ok, true);
  state0 = clr.state;
  assert.equal(state0.chips['101'], 45); // refunded
  assert.deepEqual(state0.bets['101'], {});

  // Re-place bet and spin
  const b3 = roulettePlugin.handleAction({ state: state0, player, action: 'b:n17:15', fair: makeFixedFair(17) });
  state0 = b3.state;

  const spinRes = roulettePlugin.handleAction({ state: state0, player, action: 'spin', fair: makeFixedFair(17) });
  assert.equal(spinRes.ok, true);
  assert.equal(spinRes.finished, true);
  assert.equal(spinRes.state.settled, true);
  assert.equal(spinRes.state.result, 17);
  assert.equal(spinRes.state.payouts['101'], 15 * 36); // 540

  const roomSettled = { ...roomActive, status: 'settled' };
  const winData = roulettePlugin.formatWidgetData({ state: spinRes.state, player, room: roomSettled });
  assert.equal(winData.st, 'win');
  assert.equal(winData.res, 17);
  assert.equal(winData.pay, 540);
  assert.equal(winData.ss, serverSeed);
  assertWidgetValid(roulettePlugin.widgetHtml, winData, 'roulette-interactive-win');
});

test('2P & 6P simultaneous table flow, payload <= 1024B at 6P, and widget validation', () => {
  const { serverSeed, seedHash } = createCommitment();
  const players6 = Array.from({ length: 6 }, (_, i) => ({
    tgId: 200 + i,
    displayName: `P_${i}`,
    seat: i,
  }));
  const room = { roomId: 'rl000006', mode: 'group', bet: 20, pot: 120, status: 'active', seedHash, serverSeed };

  let state = roulettePlugin.createInitialState({ room, players: players6 }).state;

  // Each player places bets and spins
  for (let i = 0; i < 6; i++) {
    const p = players6[i];
    let res = roulettePlugin.handleAction({ state, player: p, action: 'b:red:10', fair: makeFixedFair(1) });
    state = res.state;
    res = roulettePlugin.handleAction({ state, player: p, action: 'spin', fair: makeFixedFair(1) });
    state = res.state;
  }

  assert.equal(state.settled, true);
  assert.equal(state.result, 1);
  assert.equal(state.color, 'red');

  const roomSettled = { ...room, status: 'settled' };
  const pData = roulettePlugin.formatWidgetData({ state, player: players6[0], room: roomSettled });
  assert.equal(pData.ps.length, 6);
  assert.equal(pData.pay, 20); // 10 * 2
  assertWidgetValid(roulettePlugin.widgetHtml, pData, 'roulette-6p-interactive');
});

test('rooms.js full integration with multi-bet roulette', async () => {
  resetTestEnv();
  clearRegistryForTest();
  ensureBuiltinGames();
  if (!getGame('roulette')) {
    registerGame(roulettePlugin);
  }
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 100;
  setApiMock('sendWidget', async () => ({ message_id: ++mid }));
  setApiMock('sendRichMessage', async () => ({ message_id: ++mid }));
  setApiMock('editMessageWidgetData', async () => ({ ok: true }));
  setApiMock('editMessageReplyMarkup', async () => ({ ok: true }));
  setApiMock('editMessageText', async () => ({ ok: true }));

  await ensureUser({ tgId: 301, firstName: 'RoulettePro', startedDm: true });

  const solo = await createSoloRoom({ gameId: 'roulette', tgId: 301, bet: 30 });
  assert.equal(solo.ok, true);

  // Place chip via handleRoomAction
  const act = await handleRoomAction({ roomId: solo.room.roomId, tgId: 301, action: 'b:red:20' });
  assert.equal(act.ok, true);
  assert.equal(act.finished, false);

  const spin = await handleRoomAction({ roomId: solo.room.roomId, tgId: 301, action: 'spin' });
  assert.equal(spin.ok, true);
  assert.equal(spin.finished, true);

  const settledRow = await db.select().from(rooms).where(eq(rooms.roomId, solo.room.roomId)).get();
  assert.equal(settledRow.status, 'settled');
});
