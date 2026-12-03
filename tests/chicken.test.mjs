import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { db } from 'sdk';
import { eq } from 'sdk/db';
import { ledgerEntries, rooms, roomPlayers } from 'schema';
import { ensureUser, getUser } from 'lib/wallet';
import {
  registerGame,
  getGame,
  validateActionButtons,
  clearRegistryForTest,
} from 'lib/games/registry';
import {
  chickenPlugin,
  TOTAL_LANES,
  DIFFICULTIES,
  calcLaneMultiplier,
  generateHazards,
} from 'lib/games/chicken';
import {
  createSoloRoom,
  createGroupLobby,
  handleRoomAction,
  retryRoom,
  formatRoomDmCard,
} from 'lib/rooms';
import { ensureBuiltinGames } from 'lib/actions';
import { assertWidgetDataSize } from 'lib/sanitize';
import { createCommitment, buildRoomClientSeed, deriveInt } from 'lib/fairness';
import { HTML as CHICKEN_HTML, ZLIB_BYTES } from 'lib/widgets/chicken';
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
  assert.deepEqual(
    parsed.warnings.filter((w) => w.rule !== 'js-requests'),
    [],
    `${label} warnings: ${JSON.stringify(parsed.warnings)}`,
  );
  assert.equal(parsed.stats.compressed_bytes <= 3800, true, `${label} zlib=${parsed.stats.compressed_bytes}`);
  return parsed;
}

test('chickenPlugin registers cleanly with required metadata and compiled widget budget', () => {
  clearRegistryForTest();
  ensureBuiltinGames();
  clearRegistryForTest();
  registerGame(chickenPlugin);

  const c = getGame('chicken');
  assert.ok(c);
  assert.equal(c.id, 'chicken');
  assert.equal(c.name, 'Chicken Road');
  assert.equal(c.emoji, '🐔');
  assert.equal(c.kind, 'widget');
  assert.equal(c.cashoutEligible, true);
  assert.equal(c.hidden, false);
  assert.equal(c.minPlayers, 1);
  assert.equal(c.maxPlayers, 1);
  assert.equal(c.minBet, 10);
  assert.equal(c.maxBet, 100);
  assert.equal(c.turnTimeoutSec, 90);
  assert.equal(c.widgetHtml, CHICKEN_HTML);
  assert.equal(ZLIB_BYTES <= 3800, true);
  assert.equal(TOTAL_LANES, 8);
  assert.deepEqual(DIFFICULTIES, { easy: 6, med: 4, hard: 3, dare: 2 });
});

test('calcLaneMultiplier computes exact 97% RTP multipliers per lane and difficulty', () => {
  assert.equal(calcLaneMultiplier('easy', 0), 1.0);
  assert.equal(calcLaneMultiplier('easy', 1), 1.16); // surv = 5/6, prob = 5/6, 0.97 / (5/6) = 1.164 -> 1.16
  assert.equal(calcLaneMultiplier('easy', 8), 4.17); // surv = 5/6, prob = (5/6)^8 = 0.2325 -> 0.97 / 0.2325 = 4.17...
  assert.equal(calcLaneMultiplier('dare', 8), 100);
});

test('generateHazards produces exactly 8 booleans (0 or 1) deterministically', () => {
  const { serverSeed } = createCommitment();
  const clientSeed = buildRoomClientSeed('chicken001', [101]);
  let nonce = 0;
  const fair = { nextInt: (max) => deriveInt(serverSeed, clientSeed, nonce++, max) };

  const hz = generateHazards('easy', fair);
  assert.equal(hz.length, 8);
  assert.equal(typeof hz, 'string'); // stored as '00100000' or similar
  assert.equal(/^[01]{8}$/.test(hz), true);
});

test('chickenPlugin setup -> play -> hop -> cashout flow and strict secrecy before settlement', () => {
  const room = {
    roomId: 'c0000001',
    mode: 'solo',
    bet: 20,
    pot: 20,
    seedHash: 'a'.repeat(64),
    serverSeed: 's'.repeat(64),
  };
  const player = { tgId: 101, displayName: 'RoadRunner', seat: 0 };
  const clientSeed = buildRoomClientSeed(room.roomId, [101]);
  let nonce = 0;
  const fair = { nextInt: (max) => deriveInt('seed_chicken_1', clientSeed, nonce++, max) };

  const init = chickenPlugin.createInitialState({ room, players: [player], fair });
  assert.equal(init.state.phase, 'setup');
  assert.equal(init.state.settled, false);

  // Setup buttons
  const setupBtns = chickenPlugin.getActionButtons({ state: init.state, player });
  validateActionButtons(setupBtns);
  assert.equal(setupBtns.length, 1);
  assert.deepEqual(setupBtns[0].map((b) => b.action), ['d:easy', 'd:med', 'd:hard', 'd:dare']);
  assert.deepEqual(setupBtns[0].map((b) => b.style), ['success', 'primary', 'primary', 'danger']);

  // Setup widget data
  const setupWidget = chickenPlugin.formatWidgetData({ state: init.state, player, room });
  assert.equal(setupWidget.ph, 'setup');
  assert.equal(setupWidget.hz, '');
  assert.equal(setupWidget.ss, '');
  assertWidgetValid(chickenPlugin.widgetHtml, setupWidget, 'chicken-setup');

  // Choose easy mode -> enters play
  const pickRes = chickenPlugin.handleAction({ state: init.state, player, action: 'd:easy', fair });
  assert.equal(pickRes.ok, true);
  assert.equal(pickRes.finished, false);
  assert.equal(pickRes.state.phase, 'play');
  assert.equal(pickRes.state.df, 'easy');
  assert.equal(pickRes.state.lane, 0);

  // Play buttons are empty (gameplay happens inside the widget UI)
  const playBtns0 = chickenPlugin.getActionButtons({ state: pickRes.state, player });
  validateActionButtons(playBtns0);
  assert.deepEqual(playBtns0, []);

  // Hop 1
  const hop1 = chickenPlugin.handleAction({ state: pickRes.state, player, action: 'hop', fair });
  assert.equal(hop1.ok, true);
  assert.equal(hop1.finished, false);
  assert.equal(hop1.state.lane, 1);

  // Active play buttons remain empty even when lane >= 1
  const playBtns1 = chickenPlugin.getActionButtons({ state: hop1.state, player });
  validateActionButtons(playBtns1);
  assert.deepEqual(playBtns1, []);

  // Secrecy check: hazards & serverSeed NOT leaked while active
  const activeWidget = chickenPlugin.formatWidgetData({ state: hop1.state, player, room });
  assert.equal(activeWidget.hz, '');
  assert.equal(activeWidget.ss, '');
  assertWidgetValid(chickenPlugin.widgetHtml, activeWidget, 'chicken-play');

  // Cash out
  const cashRes = chickenPlugin.handleAction({ state: hop1.state, player, action: 'cashout', fair });
  assert.equal(cashRes.ok, true);
  assert.equal(cashRes.finished, true);
  assert.equal(cashRes.state.settled, true);
  assert.equal(cashRes.state.outcome, 'cashed');
  assert.equal(cashRes.state.payout > 20, true);
  assert.deepEqual(cashRes.payoutPlan, [{ tgId: 101, amount: cashRes.state.payout, reason: `Chicken Road ${cashRes.state.mult.toFixed(2)}×` }]);
  assert.deepEqual(chickenPlugin.getActionButtons({ state: cashRes.state, player }), []);

  // Settled widget data reveals hazards and serverSeed
  const settledWidget = chickenPlugin.formatWidgetData({ state: cashRes.state, player, room: { ...room, status: 'settled' } });
  assert.equal(settledWidget.ph, 'done');
  assert.equal(settledWidget.hz, cashRes.state.hazards);
  assert.equal(settledWidget.ss, room.serverSeed);
  assertWidgetValid(chickenPlugin.widgetHtml, settledWidget, 'chicken-settled');
});

test('chickenPlugin hitting a hazard crashes (0 payout) and reaching lane 8 auto-wins golden egg', () => {
  const room = { roomId: 'c0000002', mode: 'solo', bet: 10, pot: 10, seedHash: 'b'.repeat(64), serverSeed: 'z'.repeat(64) };
  const player = { tgId: 202, displayName: 'BokBok', seat: 0 };
  let nonce = 0;
  // Force a hazard on lane 1 by mocking fair or finding seed where hazard[0] is '1'
  const fair = { nextInt: (max) => deriveInt('seed_crash', 'c_crash', nonce++, max) };

  const init = chickenPlugin.createInitialState({ room, players: [player], fair });
  const picked = chickenPlugin.handleAction({ state: init.state, player, action: 'd:easy', fair });

  // If first lane has hazard, hop hits it; otherwise let's hop until crash or reach 8
  let cur = picked.state;
  let res = null;
  for (let i = 0; i < 8; i += 1) {
    res = chickenPlugin.handleAction({ state: cur, player, action: 'hop', fair });
    cur = res.state;
    if (res.finished) break;
  }

  assert.equal(res.finished, true);
  assert.equal(res.state.settled, true);
  if (res.state.outcome === 'splat') {
    assert.equal(res.state.payout, 0);
    assert.deepEqual(res.payoutPlan, []);
  } else if (res.state.outcome === 'golden') {
    assert.equal(res.state.payout > 10, true);
    assert.equal(res.state.lane, 8);
  }
});

test('chickenPlugin handleTimeout auto-cashes out if lane >= 1, else settles with 0 payout', () => {
  const room = { roomId: 'c0000003', mode: 'solo', bet: 10, pot: 10, seedHash: 'c'.repeat(64) };
  const player = { tgId: 303, displayName: 'Clucker', seat: 0 };
  let nonce = 0;
  const fair = { nextInt: (max) => deriveInt('seed_to', 'c_to', nonce++, max) };

  const init = chickenPlugin.createInitialState({ room, players: [player], fair });
  const toSetup = chickenPlugin.handleTimeout({ state: init.state, players: [player] });
  assert.equal(toSetup.finished, true);
  assert.equal(toSetup.state.settled, true);
  assert.equal(toSetup.state.payout, 0);

  const picked = chickenPlugin.handleAction({ state: init.state, player, action: 'd:easy', fair });
  const hopped = chickenPlugin.handleAction({ state: picked.state, player, action: 'hop', fair });
  const toPlay = chickenPlugin.handleTimeout({ state: hopped.state, players: [player] });
  assert.equal(toPlay.finished, true);
  assert.equal(toPlay.state.settled, true);
  assert.equal(toPlay.state.outcome, 'cashed');
  assert.equal(toPlay.state.payout > 10, true);
});
