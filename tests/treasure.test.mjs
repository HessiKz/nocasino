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
  treasurePlugin,
  TOTAL_LEVELS,
  EXPEDITIONS,
  calcTreasureMultiplier,
  generateTraps,
} from 'lib/games/treasure';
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
import { HTML as TREASURE_HTML, ZLIB_BYTES } from 'lib/widgets/treasure';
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

test('treasurePlugin registers cleanly with required metadata and compiled widget budget', () => {
  clearRegistryForTest();
  ensureBuiltinGames();
  clearRegistryForTest();
  registerGame(treasurePlugin);

  const g = getGame('treasure');
  assert.ok(g);
  assert.equal(g.id, 'treasure');
  assert.equal(g.name, 'Treasure Hunt');
  assert.equal(g.emoji, '🗺️');
  assert.equal(g.kind, 'widget');
  assert.equal(g.cashoutEligible, true);
  assert.equal(g.hidden, false);
  assert.equal(g.minPlayers, 1);
  assert.equal(g.maxPlayers, 1);
  assert.equal(g.minBet, 10);
  assert.equal(g.maxBet, 100);
  assert.equal(g.turnTimeoutSec, 90);
  assert.equal(g.widgetHtml, TREASURE_HTML);
  assert.equal(ZLIB_BYTES <= 3750, true);
  assert.equal(TOTAL_LEVELS, 5);
  assert.deepEqual(EXPEDITIONS, {
    scout: { label: 'Scout', chests: 4, traps: 1 },
    explorer: { label: 'Explorer', chests: 3, traps: 1 },
    pirate: { label: 'Pirate King', chests: 3, traps: 2 },
  });
});

test('calcTreasureMultiplier computes exact 97% RTP multipliers for all 3 expeditions', () => {
  assert.equal(calcTreasureMultiplier('scout', 0), 1);
  assert.equal(calcTreasureMultiplier('explorer', -1), 1);
  assert.equal(calcTreasureMultiplier('pirate', 0), 1);

  // Scout (3/4 safe per stage)
  assert.deepEqual(
    [1, 2, 3, 4, 5].map((lv) => calcTreasureMultiplier('scout', lv)),
    [1.29, 1.72, 2.29, 3.06, 4.08],
  );
  // Explorer (2/3 safe per stage)
  assert.deepEqual(
    [1, 2, 3, 4, 5].map((lv) => calcTreasureMultiplier('explorer', lv)),
    [1.45, 2.18, 3.27, 4.91, 7.36],
  );
  // Pirate King (1/3 safe per stage, capped at 100)
  assert.deepEqual(
    [1, 2, 3, 4, 5].map((lv) => calcTreasureMultiplier('pirate', lv)),
    [2.91, 8.73, 26.19, 78.57, 100],
  );
});

test('generateTraps produces 5 deterministic levels of unique sorted trap indices via fair.nextInt', () => {
  const { serverSeed } = createCommitment();
  const clientSeed = buildRoomClientSeed('tr000001', [101]);

  const runOnce = (expKey) => {
    let nonce = 0;
    const fair = { nextInt: (max) => deriveInt(serverSeed, clientSeed, nonce++, max) };
    return generateTraps(expKey, fair);
  };

  for (const expKey of ['scout', 'explorer', 'pirate']) {
    const cfg = EXPEDITIONS[expKey];
    const a = runOnce(expKey);
    const b = runOnce(expKey);
    assert.deepEqual(a, b);
    assert.equal(a.length, TOTAL_LEVELS);
    for (let lv = 0; lv < TOTAL_LEVELS; lv += 1) {
      const row = a[lv];
      assert.equal(row.length, cfg.traps);
      assert.equal(new Set(row).size, cfg.traps);
      for (let i = 0; i < row.length; i += 1) {
        assert.equal(Number.isInteger(row[i]) && row[i] >= 0 && row[i] < cfg.chests, true);
        if (i > 0) assert.equal(row[i] > row[i - 1], true);
      }
    }
  }
});

test('treasurePlugin setup -> pick safe chests -> cashout flow and strict secrecy before settlement', () => {
  const room = {
    roomId: 'tr000002',
    mode: 'solo',
    bet: 25,
    pot: 25,
    seedHash: 'a'.repeat(64),
    serverSeed: 's'.repeat(64),
    status: 'active',
  };
  const player = { tgId: 101, displayName: 'https://evil.test Lara', seat: 0 };
  const clientSeed = buildRoomClientSeed(room.roomId, [101]);
  let nonce = 0;
  const fair = { nextInt: (max) => deriveInt('seed_tr_1', clientSeed, nonce++, max) };

  const init = treasurePlugin.createInitialState({ room, players: [player], fair });
  assert.equal(init.state.phase, 'setup');
  assert.equal(init.state.settled, false);
  assert.equal(init.state.players[0].name.includes('evil.test'), false);

  // Setup buttons: 1 row of 3 expedition buttons
  const setupBtns = treasurePlugin.getActionButtons({ state: init.state, player });
  validateActionButtons(setupBtns);
  assert.equal(setupBtns.length, 1);
  assert.deepEqual(setupBtns[0].map((b) => b.action), ['e:scout', 'e:explorer', 'e:pirate']);
  assert.deepEqual(setupBtns[0].map((b) => b.style), ['success', 'primary', 'danger']);

  // Setup widget data leaks nothing & passes widget.py check
  const setupWidget = treasurePlugin.formatWidgetData({ state: init.state, player, room });
  assert.equal(setupWidget.ph, 'setup');
  assert.equal(setupWidget.st, 'pick');
  assert.equal(setupWidget.ex, null);
  assert.deepEqual(setupWidget.tr, []);
  assert.equal(setupWidget.ss, '');
  assertWidgetValid(treasurePlugin.widgetHtml, setupWidget, 'treasure-setup');

  // Invalid setup actions rejected
  assert.equal(treasurePlugin.handleAction({ state: init.state, player, action: 'c:0', fair }).ok, false);
  assert.equal(treasurePlugin.handleAction({ state: init.state, player, action: 'cashout', fair }).ok, false);
  assert.equal(treasurePlugin.handleAction({ state: init.state, player, action: 'e:bogus', fair }).ok, false);
  assert.equal(treasurePlugin.handleAction({ state: init.state, player: { tgId: 999 }, action: 'e:scout', fair }).ok, false);

  // Choose scout (4 chests, 1 trap) -> enters play phase
  const playRes = treasurePlugin.handleAction({ state: init.state, player, action: 'e:scout', fair });
  assert.equal(playRes.ok, true);
  assert.equal(playRes.finished, false);
  assert.equal(playRes.state.phase, 'play');
  assert.equal(playRes.state.exp, 'scout');
  assert.equal(playRes.state.level, 0);
  assert.deepEqual(playRes.state.picks, []);
  assert.equal(playRes.state.traps.length, TOTAL_LEVELS);
  assert.equal(playRes.state.mult, 1.0);

  // During play phase: chest picking happens inside widget UI, so inline buttons are []
  assert.deepEqual(treasurePlugin.getActionButtons({ state: playRes.state, player }), []);

  // Pick guaranteed safe chest on Level 1 (index 0) and Level 2 (index 1)
  const safe0 = [0, 1, 2, 3].find((i) => !playRes.state.traps[0].includes(i));
  const pick1 = treasurePlugin.handleAction({ state: playRes.state, player, action: `c:${safe0}`, fair });
  assert.equal(pick1.ok, true);
  assert.equal(pick1.finished, false);
  assert.equal(pick1.state.level, 1);
  assert.deepEqual(pick1.state.picks, [safe0]);
  assert.equal(pick1.state.mult, calcTreasureMultiplier('scout', 1));

  // Strict secrecy during active play: traps & serverSeed MUST NOT leak
  const activeWidget = treasurePlugin.formatWidgetData({ state: pick1.state, player, room });
  assert.equal(activeWidget.ph, 'play');
  assert.equal(activeWidget.st, 'play');
  assert.equal(activeWidget.ex, 'scout');
  assert.equal(activeWidget.cc, 4);
  assert.equal(activeWidget.lv, 1);
  assert.deepEqual(activeWidget.pk, [safe0]);
  assert.deepEqual(activeWidget.tr, []);
  assert.equal(activeWidget.ss, '');
  assert.equal(activeWidget.nx, calcTreasureMultiplier('scout', 2));
  assertWidgetValid(treasurePlugin.widgetHtml, activeWidget, 'treasure-play');

  const activeSummary = treasurePlugin.formatGroupSummary({ state: pick1.state, room });
  assert.equal(activeSummary.lines.join('\n').includes(room.serverSeed), false);
  const dmCardActive = formatRoomDmCard(treasurePlugin, room, pick1.state, activeWidget, 101);
  assert.equal(dmCardActive.lines.join('\n').includes(room.serverSeed), false);

  // Out-of-bounds chest rejected
  assert.equal(treasurePlugin.handleAction({ state: pick1.state, player, action: 'c:4', fair }).ok, false);
  assert.equal(treasurePlugin.handleAction({ state: pick1.state, player, action: 'c:-1', fair }).ok, false);

  // After clearing Level 1: inline buttons stay [] (Take Loot is inside widget UI)
  assert.deepEqual(treasurePlugin.getActionButtons({ state: pick1.state, player }), []);

  // Clear Level 2 then cashout
  const safe1 = [0, 1, 2, 3].find((i) => !pick1.state.traps[1].includes(i));
  const pick2 = treasurePlugin.handleAction({ state: pick1.state, player, action: `c:${safe1}`, fair });
  assert.equal(pick2.ok, true);
  assert.equal(pick2.finished, false);
  assert.equal(pick2.state.level, 2);
  assert.equal(pick2.state.mult, calcTreasureMultiplier('scout', 2));

  const cashRes = treasurePlugin.handleAction({ state: pick2.state, player, action: 'cashout', fair });
  assert.equal(cashRes.ok, true);
  assert.equal(cashRes.finished, true);
  assert.equal(cashRes.state.settled, true);
  assert.equal(cashRes.state.phase, 'settled');
  assert.equal(cashRes.state.outcome, 'cashed');
  const expectedPay = Math.floor(25 * calcTreasureMultiplier('scout', 2));
  assert.equal(cashRes.state.payout, expectedPay);
  assert.deepEqual(cashRes.payoutPlan, [{ tgId: 101, amount: expectedPay, reason: `Treasure Hunt ${calcTreasureMultiplier('scout', 2).toFixed(2)}×` }]);

  // Settled widget data reveals traps and serverSeed
  const winWidget = treasurePlugin.formatWidgetData({ state: cashRes.state, player, room: { ...room, status: 'settled' } });
  assert.equal(winWidget.ph, 'done');
  assert.equal(winWidget.st, 'win');
  assert.deepEqual(winWidget.tr, cashRes.state.traps);
  assert.equal(winWidget.ss, room.serverSeed);
  assert.equal(winWidget.win, 1);
  assertWidgetValid(treasurePlugin.widgetHtml, winWidget, 'treasure-win');
});

test('treasurePlugin hitting cursed trap loses and clearing all 5 levels wins Grand Relic Crown', () => {
  const room = { roomId: 'tr000003', mode: 'solo', bet: 20, pot: 20, seedHash: 'b'.repeat(64), serverSeed: 'z'.repeat(64) };
  const player = { tgId: 202, displayName: 'Raider', seat: 0 };
  let nonce = 0;
  const fair = { nextInt: (max) => deriveInt('seed_trap', 'c_trap', nonce++, max) };

  const init = treasurePlugin.createInitialState({ room, players: [player], fair });
  const picked = treasurePlugin.handleAction({ state: init.state, player, action: 'e:pirate', fair });
  const trapIdx = picked.state.traps[0][0];

  const trapRes = treasurePlugin.handleAction({ state: picked.state, player, action: `c:${trapIdx}`, fair });
  assert.equal(trapRes.ok, true);
  assert.equal(trapRes.finished, true);
  assert.equal(trapRes.state.settled, true);
  assert.equal(trapRes.state.outcome, 'trap');
  assert.equal(trapRes.state.payout, 0);
  assert.deepEqual(trapRes.state.picks, [trapIdx]);
  assert.deepEqual(trapRes.payoutPlan, []);
  assert.deepEqual(treasurePlugin.getActionButtons({ state: trapRes.state, player }), []);

  const trapWidget = treasurePlugin.formatWidgetData({ state: trapRes.state, player, room: { ...room, status: 'settled' } });
  assert.equal(trapWidget.ph, 'done');
  assert.equal(trapWidget.st, 'lose');
  assert.deepEqual(trapWidget.pk, [trapIdx]);
  assert.deepEqual(trapWidget.tr, picked.state.traps);
  assert.equal(trapWidget.ss, room.serverSeed);
  assertWidgetValid(treasurePlugin.widgetHtml, trapWidget, 'treasure-trap');

  // Clear all 5 levels on Explorer -> Grand Relic Crown auto-win
  let n2 = 0;
  const fair2 = { nextInt: (max) => deriveInt('seed_relic', 'c_relic', n2++, max) };
  const init2 = treasurePlugin.createInitialState({ room, players: [player], fair: fair2 });
  let cur = treasurePlugin.handleAction({ state: init2.state, player, action: 'e:explorer', fair: fair2 }).state;
  let lastRes = null;
  for (let lv = 0; lv < TOTAL_LEVELS; lv += 1) {
    const safeIdx = [0, 1, 2].find((i) => !cur.traps[lv].includes(i));
    lastRes = treasurePlugin.handleAction({ state: cur, player, action: `c:${safeIdx}`, fair: fair2 });
    cur = lastRes.state;
  }
  assert.equal(lastRes.ok, true);
  assert.equal(lastRes.finished, true);
  assert.equal(lastRes.state.settled, true);
  assert.equal(lastRes.state.level, TOTAL_LEVELS);
  assert.equal(lastRes.state.outcome, 'relic');
  const relicMult = calcTreasureMultiplier('explorer', TOTAL_LEVELS);
  const relicPay = Math.floor(20 * relicMult);
  assert.equal(lastRes.state.mult, relicMult);
  assert.equal(lastRes.state.payout, relicPay);
  assert.deepEqual(lastRes.payoutPlan, [{ tgId: 202, amount: relicPay, reason: `Treasure Hunt ${relicMult.toFixed(2)}×` }]);
});

test('treasurePlugin handleTimeout auto-cashes out when level >= 1, else settles with 0 payout', () => {
  const room = { roomId: 'tr000004', mode: 'solo', bet: 20, pot: 20, seedHash: 'c'.repeat(64) };
  const player = { tgId: 303, displayName: 'Timer', seat: 0 };
  let nonce = 0;
  const fair = { nextInt: (max) => deriveInt('seed_to', 'c_to', nonce++, max) };

  const init = treasurePlugin.createInitialState({ room, players: [player], fair });

  // Timeout during setup -> 0 payout
  const toSetup = treasurePlugin.handleTimeout({ state: init.state, players: [player] });
  assert.equal(toSetup.finished, true);
  assert.equal(toSetup.state.settled, true);
  assert.equal(toSetup.state.payout, 0);
  assert.deepEqual(toSetup.payoutPlan, []);

  // Timeout during play at level 0 -> 0 payout
  const play0 = treasurePlugin.handleAction({ state: init.state, player, action: 'e:explorer', fair }).state;
  const toPlay0 = treasurePlugin.handleTimeout({ state: play0, players: [player] });
  assert.equal(toPlay0.finished, true);
  assert.equal(toPlay0.state.settled, true);
  assert.equal(toPlay0.state.payout, 0);
  assert.deepEqual(toPlay0.payoutPlan, []);

  // Timeout during play after clearing 2 levels -> auto-cashes out!
  const safe0 = [0, 1, 2].find((i) => !play0.traps[0].includes(i));
  const play1 = treasurePlugin.handleAction({ state: play0, player, action: `c:${safe0}`, fair }).state;
  const safe1 = [0, 1, 2].find((i) => !play1.traps[1].includes(i));
  const play2 = treasurePlugin.handleAction({ state: play1, player, action: `c:${safe1}`, fair }).state;
  const toPlay2 = treasurePlugin.handleTimeout({ state: play2, players: [player] });
  assert.equal(toPlay2.finished, true);
  assert.equal(toPlay2.state.settled, true);
  assert.equal(toPlay2.state.outcome, 'cashed');
  const expectedPay = Math.floor(20 * calcTreasureMultiplier('explorer', 2));
  assert.equal(toPlay2.state.payout, expectedPay);
  assert.deepEqual(toPlay2.payoutPlan, [{ tgId: 303, amount: expectedPay, reason: `Treasure Hunt ${calcTreasureMultiplier('explorer', 2).toFixed(2)}×` }]);
});

test('treasurePlugin end-to-end integration with rooms.js (createSoloRoom, handleRoomAction, retryRoom, group rejection)', async () => {
  resetTestEnv();
  clearRegistryForTest();
  ensureBuiltinGames();
  clearRegistryForTest();
  registerGame(treasurePlugin);

  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 100;
  setApiMock('sendWidget', async () => ({ message_id: ++mid }));
  setApiMock('sendRichMessage', async () => ({ message_id: ++mid }));
  setApiMock('editMessageWidgetData', async () => ({ ok: true }));
  setApiMock('editMessageReplyMarkup', async () => ({ ok: true }));

  await ensureUser({ tgId: 801, firstName: 'Hunter', startedDm: true });

  // Group lobby rejected (1P solo-only)
  const grp = await createGroupLobby({ gameId: 'treasure', hostTgId: 801, chatId: -100801, bet: 20 });
  assert.equal(grp.ok, false);
  assert.equal(grp.error, 'solo_only');

  // Create solo room -> debits 20 credits
  const created = await createSoloRoom({ gameId: 'treasure', tgId: 801, bet: 20 });
  assert.equal(created.ok, true);
  assert.equal((await getUser(801)).balance, 980);

  const sendCall = apiCalls.find((c) => c.method === 'sendWidget');
  assert.ok(sendCall);
  const initData = JSON.parse(sendCall.params.chat_data);
  assert.equal(initData.ph, 'setup');
  assert.deepEqual(initData.tr, []);
  assert.equal(initData.ss, '');

  // Pick Explorer expedition
  const pickAct = await handleRoomAction({ roomId: created.room.roomId, tgId: 801, action: 'e:explorer' });
  assert.equal(pickAct.ok, true);
  assert.equal(pickAct.finished, false);

  const roomRow = await db.select().from(rooms).where(eq(rooms.roomId, created.room.roomId)).get();
  const parsedState = JSON.parse(roomRow.stateJson);
  assert.equal(parsedState.phase, 'play');
  assert.equal(parsedState.traps.length, TOTAL_LEVELS);

  // Pick a safe chest on Level 1, then cash out
  const safeChest = [0, 1, 2].find((i) => !parsedState.traps[0].includes(i));
  const revAct = await handleRoomAction({ roomId: created.room.roomId, tgId: 801, action: `c:${safeChest}` });
  assert.equal(revAct.ok, true);
  assert.equal(revAct.finished, false);

  // Verify editMessageWidgetData did NOT leak traps or serverSeed while active
  const activeEdits = apiCalls.filter((c) => c.method === 'editMessageWidgetData');
  for (const ed of activeEdits) {
    const payload = JSON.parse(ed.params.chat_data);
    assert.deepEqual(payload.tr, []);
    assert.equal(payload.ss, '');
  }

  const cashAct = await handleRoomAction({ roomId: created.room.roomId, tgId: 801, action: 'cashout' });
  assert.equal(cashAct.ok, true);
  assert.equal(cashAct.finished, true);

  const expectedPay = Math.floor(20 * calcTreasureMultiplier('explorer', 1));
  assert.equal((await getUser(801)).balance, 980 + expectedPay);
  const rp = await db.select().from(roomPlayers).where(eq(roomPlayers.roomId, created.room.roomId)).get();
  assert.equal(rp.payout, expectedPay);
  const ledger = await db.select().from(ledgerEntries).where(eq(ledgerEntries.refId, created.room.roomId)).all();
  assert.equal(ledger.some((e) => e.kind === 'payout' && e.delta === expectedPay && e.eligibility === 'verifiable'), true);

  // Retry works cleanly on settled room
  const ret = await retryRoom({ roomId: created.room.roomId, tgId: 801 });
  assert.equal(ret.ok, true);
});
