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
  minesPlugin,
  GRID_SIZE,
  MINE_OPTIONS,
  calcMinesMultiplier,
  generateMines,
} from 'lib/games/mines';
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
import { HTML as MINES_HTML, ZLIB_BYTES } from 'lib/widgets/mines';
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

test('minesPlugin registers cleanly with required metadata and compiled widget budget', () => {
  clearRegistryForTest();
  ensureBuiltinGames();
  clearRegistryForTest();
  registerGame(minesPlugin);

  const m = getGame('mines');
  assert.ok(m);
  assert.equal(m.id, 'mines');
  assert.equal(m.name, 'Mines');
  assert.equal(m.emoji, '💣');
  assert.equal(m.kind, 'widget');
  assert.equal(m.cashoutEligible, true);
  assert.equal(m.hidden, false);
  assert.equal(m.minPlayers, 1);
  assert.equal(m.maxPlayers, 1);
  assert.equal(m.minBet, 10);
  assert.equal(m.maxBet, 100);
  assert.equal(m.turnTimeoutSec, 90);
  assert.equal(m.widgetHtml, MINES_HTML);
  assert.equal(ZLIB_BYTES <= 3800, true);
  assert.equal(GRID_SIZE, 25);
  assert.deepEqual(MINE_OPTIONS, [1, 3, 5, 10]);
});

test('calcMinesMultiplier computes exact 97% RTP multipliers and clamps safely', () => {
  assert.equal(calcMinesMultiplier(3, 0), 1);
  assert.equal(calcMinesMultiplier(3, -1), 1);

  // 1 mine, 1 gem: prob = 24/25 -> floor(0.97 / 0.96 * 100) / 100 = 1.01
  assert.equal(calcMinesMultiplier(1, 1), 1.01);
  // 3 mines, 1 gem: prob = 22/25 -> floor(0.97 * 25 / 22 * 100) / 100 = 1.10
  assert.equal(calcMinesMultiplier(3, 1), 1.10);
  // 3 mines, 3 gems: prob = (22/25)*(21/24)*(20/23) = 0.669565... -> 0.97 / prob = 1.4487 -> 1.44
  assert.equal(calcMinesMultiplier(3, 3), 1.44);
  // 5 mines, 1 gem: prob = 20/25 = 0.8 -> 0.97 / 0.8 = 1.2125 -> 1.21
  assert.equal(calcMinesMultiplier(5, 1), 1.21);
  // 10 mines, 1 gem: prob = 15/25 = 0.6 -> 0.97 / 0.6 = 1.6166 -> 1.61
  assert.equal(calcMinesMultiplier(10, 1), 1.61);
  // 10 mines, 15 gems (max clear): capped at 500
  assert.equal(calcMinesMultiplier(10, 15), 500);
});

test('generateMines produces unique sorted indices deterministically via fair.nextInt', () => {
  const { serverSeed } = createCommitment();
  const clientSeed = buildRoomClientSeed('mines001', [101]);

  const runOnce = (count) => {
    let nonce = 0;
    const fair = { nextInt: (max) => deriveInt(serverSeed, clientSeed, nonce++, max) };
    return generateMines(count, fair);
  };

  for (const count of MINE_OPTIONS) {
    const a = runOnce(count);
    const b = runOnce(count);
    assert.deepEqual(a, b);
    assert.equal(a.length, count);
    assert.equal(new Set(a).size, count);
    for (let i = 0; i < a.length; i += 1) {
      assert.equal(Number.isInteger(a[i]) && a[i] >= 0 && a[i] < GRID_SIZE, true);
      if (i > 0) assert.equal(a[i] > a[i - 1], true);
    }
  }
});

test('minesPlugin setup -> play -> reveal gems -> cashout flow and strict secrecy before settlement', () => {
  const room = {
    roomId: 'm0000001',
    mode: 'solo',
    bet: 25,
    pot: 25,
    seedHash: 'a'.repeat(64),
    serverSeed: 's'.repeat(64),
  };
  const player = { tgId: 101, displayName: 'https://evil.test Miner', seat: 0 };
  const clientSeed = buildRoomClientSeed(room.roomId, [101]);
  let nonce = 0;
  const fair = { nextInt: (max) => deriveInt('seed_mines_1', clientSeed, nonce++, max) };

  const init = minesPlugin.createInitialState({ room, players: [player], fair });
  assert.equal(init.state.phase, 'setup');
  assert.equal(init.state.settled, false);
  assert.equal(init.state.players[0].name.includes('evil.test'), false);

  // Setup buttons: 1 row of 4 presets
  const setupBtns = minesPlugin.getActionButtons({ state: init.state, player });
  validateActionButtons(setupBtns);
  assert.equal(setupBtns.length, 1);
  assert.deepEqual(setupBtns[0].map((b) => b.action), ['m:1', 'm:3', 'm:5', 'm:10']);
  assert.deepEqual(setupBtns[0].map((b) => b.style), ['success', 'primary', 'primary', 'danger']);

  // Setup widget data leaks nothing & passes widget.py check
  const setupWidget = minesPlugin.formatWidgetData({ state: init.state, player, room });
  assert.equal(setupWidget.ph, 'setup');
  assert.equal(setupWidget.st, 'pick');
  assert.deepEqual(setupWidget.mn, []);
  assert.equal(setupWidget.ss, '');
  assertWidgetValid(minesPlugin.widgetHtml, setupWidget, 'mines-setup');

  // Cannot tap tile or cashout during setup, cannot choose invalid mine count, wrong player rejected
  assert.equal(minesPlugin.handleAction({ state: init.state, player, action: 't:0', fair }).ok, false);
  assert.equal(minesPlugin.handleAction({ state: init.state, player, action: 'cashout', fair }).ok, false);
  assert.equal(minesPlugin.handleAction({ state: init.state, player, action: 'm:4', fair }).ok, false);
  assert.equal(minesPlugin.handleAction({ state: init.state, player: { tgId: 999 }, action: 'm:3', fair }).ok, false);

  // Choose 3 mines -> enters play phase
  const pickRes = minesPlugin.handleAction({ state: init.state, player, action: 'm:3', fair });
  assert.equal(pickRes.ok, true);
  assert.equal(pickRes.finished, false);
  assert.equal(pickRes.state.phase, 'play');
  assert.equal(pickRes.state.mineCount, 3);
  assert.equal(pickRes.state.mines.length, 3);

  // During play phase: all gameplay happens inside widget UI, so inline buttons are []
  assert.deepEqual(minesPlugin.getActionButtons({ state: pickRes.state, player }), []);

  // Pick a guaranteed safe tile (first index not in mines)
  const safeTiles = [];
  for (let i = 0; i < GRID_SIZE; i += 1) {
    if (!pickRes.state.mines.includes(i)) safeTiles.push(i);
  }

  const rev1 = minesPlugin.handleAction({ state: pickRes.state, player, action: `t:${safeTiles[0]}`, fair });
  assert.equal(rev1.ok, true);
  assert.equal(rev1.finished, false);
  assert.deepEqual(rev1.state.revealed, [safeTiles[0]]);
  assert.equal(rev1.state.mult, calcMinesMultiplier(3, 1));

  // Re-tapping already revealed tile returns polite error
  const dup = minesPlugin.handleAction({ state: rev1.state, player, action: `t:${safeTiles[0]}`, fair });
  assert.equal(dup.ok, false);
  assert.match(dup.error, /already revealed/i);

  // Out-of-bounds tile rejected
  assert.equal(minesPlugin.handleAction({ state: rev1.state, player, action: 't:25', fair }).ok, false);
  assert.equal(minesPlugin.handleAction({ state: rev1.state, player, action: 't:-1', fair }).ok, false);

  // Strict secrecy check during active play: mines & serverSeed MUST NOT leak
  const activeWidget = minesPlugin.formatWidgetData({ state: rev1.state, player, room });
  assert.equal(activeWidget.ph, 'play');
  assert.equal(activeWidget.st, 'play');
  assert.deepEqual(activeWidget.mn, []);
  assert.equal(activeWidget.ss, '');
  assert.equal(activeWidget.li, safeTiles[0]);
  assert.equal(activeWidget.nx, calcMinesMultiplier(3, 2));
  assertWidgetValid(minesPlugin.widgetHtml, activeWidget, 'mines-play');

  const activeSummary = minesPlugin.formatGroupSummary({ state: rev1.state, room });
  assert.equal(activeSummary.lines.join('\n').includes(room.serverSeed), false);
  const dmCardActive = formatRoomDmCard(minesPlugin, { ...room, status: 'active' }, rev1.state, activeWidget, 101);
  assert.equal(dmCardActive.lines.join('\n').includes(room.serverSeed), false);

  // Even after 1st gem revealed: inline buttons stay [] (Cash Out is inside widget UI)
  assert.deepEqual(minesPlugin.getActionButtons({ state: rev1.state, player }), []);

  // Reveal 2 more gems then cash out
  const rev2 = minesPlugin.handleAction({ state: rev1.state, player, action: `t:${safeTiles[1]}`, fair });
  const rev3 = minesPlugin.handleAction({ state: rev2.state, player, action: `t:${safeTiles[2]}`, fair });
  assert.equal(rev3.ok, true);
  assert.equal(rev3.finished, false);
  assert.equal(rev3.state.mult, calcMinesMultiplier(3, 3));

  const cashRes = minesPlugin.handleAction({ state: rev3.state, player, action: 'cashout', fair });
  assert.equal(cashRes.ok, true);
  assert.equal(cashRes.finished, true);
  assert.equal(cashRes.state.settled, true);
  assert.equal(cashRes.state.phase, 'settled');
  assert.equal(cashRes.state.outcome, 'cashed');
  const expectedPay = Math.floor(25 * calcMinesMultiplier(3, 3));
  assert.equal(cashRes.state.payout, expectedPay);
  assert.deepEqual(cashRes.payoutPlan, [{ tgId: 101, amount: expectedPay, reason: `Mines ${calcMinesMultiplier(3, 3).toFixed(2)}×` }]);

  // Settled widget data reveals mines and serverSeed
  const winWidget = minesPlugin.formatWidgetData({ state: cashRes.state, player, room: { ...room, status: 'settled' } });
  assert.equal(winWidget.ph, 'done');
  assert.equal(winWidget.st, 'win');
  assert.deepEqual(winWidget.mn, cashRes.state.mines);
  assert.equal(winWidget.ss, room.serverSeed);
  assert.equal(winWidget.win, 1);
  assertWidgetValid(minesPlugin.widgetHtml, winWidget, 'mines-win');
});

test('minesPlugin hitting a mine detonates (boom) and clearing all safe tiles auto-wins', () => {
  const room = { roomId: 'm0000002', mode: 'solo', bet: 20, pot: 20, seedHash: 'b'.repeat(64), serverSeed: 'z'.repeat(64) };
  const player = { tgId: 202, displayName: 'Digger', seat: 0 };
  let nonce = 0;
  const fair = { nextInt: (max) => deriveInt('seed_boom', 'c_boom', nonce++, max) };

  const init = minesPlugin.createInitialState({ room, players: [player], fair });
  const picked = minesPlugin.handleAction({ state: init.state, player, action: 'm:5', fair });
  const mineIdx = picked.state.mines[0];

  const boom = minesPlugin.handleAction({ state: picked.state, player, action: `t:${mineIdx}`, fair });
  assert.equal(boom.ok, true);
  assert.equal(boom.finished, true);
  assert.equal(boom.state.settled, true);
  assert.equal(boom.state.hitMine, mineIdx);
  assert.equal(boom.state.payout, 0);
  assert.equal(boom.state.outcome, 'boom');
  assert.deepEqual(boom.payoutPlan, []);
  assert.deepEqual(minesPlugin.getActionButtons({ state: boom.state, player }), []);

  const boomWidget = minesPlugin.formatWidgetData({ state: boom.state, player, room: { ...room, status: 'settled' } });
  assert.equal(boomWidget.ph, 'done');
  assert.equal(boomWidget.st, 'lose');
  assert.equal(boomWidget.hm, mineIdx);
  assert.deepEqual(boomWidget.mn, picked.state.mines);
  assert.equal(boomWidget.ss, room.serverSeed);
  assertWidgetValid(minesPlugin.widgetHtml, boomWidget, 'mines-boom');

  // Clear all 24 safe tiles with 1 mine -> auto-win on final safe tile
  let n2 = 0;
  const fair2 = { nextInt: (max) => deriveInt('seed_clear', 'c_clear', n2++, max) };
  const init2 = minesPlugin.createInitialState({ room, players: [player], fair: fair2 });
  let cur = minesPlugin.handleAction({ state: init2.state, player, action: 'm:1', fair: fair2 }).state;
  const theMine = cur.mines[0];
  let lastRes = null;
  for (let i = 0; i < GRID_SIZE; i += 1) {
    if (i === theMine) continue;
    lastRes = minesPlugin.handleAction({ state: cur, player, action: `t:${i}`, fair: fair2 });
    cur = lastRes.state;
  }
  assert.equal(lastRes.ok, true);
  assert.equal(lastRes.finished, true);
  assert.equal(lastRes.state.settled, true);
  assert.equal(lastRes.state.outcome, 'clear');
  assert.equal(lastRes.state.revealed.length, 24);
  const clearMult = calcMinesMultiplier(1, 24);
  assert.equal(lastRes.state.payout, Math.floor(20 * clearMult));
  assert.deepEqual(lastRes.payoutPlan, [{ tgId: 202, amount: Math.floor(20 * clearMult), reason: `Mines ${clearMult.toFixed(2)}×` }]);
});

test('minesPlugin handleTimeout auto-cashes out when gems >= 1, else settles with 0 payout', () => {
  const room = { roomId: 'm0000003', mode: 'solo', bet: 20, pot: 20, seedHash: 'c'.repeat(64) };
  const player = { tgId: 303, displayName: 'Timer', seat: 0 };
  let nonce = 0;
  const fair = { nextInt: (max) => deriveInt('seed_to', 'c_to', nonce++, max) };

  const init = minesPlugin.createInitialState({ room, players: [player], fair });

  // Timeout during setup -> 0 payout
  const toSetup = minesPlugin.handleTimeout({ state: init.state, players: [player] });
  assert.equal(toSetup.finished, true);
  assert.equal(toSetup.state.settled, true);
  assert.equal(toSetup.state.payout, 0);
  assert.deepEqual(toSetup.payoutPlan, []);

  // Timeout during play with 0 revealed -> 0 payout
  const play0 = minesPlugin.handleAction({ state: init.state, player, action: 'm:3', fair }).state;
  const toPlay0 = minesPlugin.handleTimeout({ state: play0, players: [player] });
  assert.equal(toPlay0.finished, true);
  assert.equal(toPlay0.state.settled, true);
  assert.equal(toPlay0.state.payout, 0);
  assert.deepEqual(toPlay0.payoutPlan, []);

  // Timeout during play with 2 gems revealed -> auto-cashes out!
  const safe = [];
  for (let i = 0; i < GRID_SIZE; i += 1) {
    if (!play0.mines.includes(i)) safe.push(i);
  }
  const play1 = minesPlugin.handleAction({ state: play0, player, action: `t:${safe[0]}`, fair }).state;
  const play2 = minesPlugin.handleAction({ state: play1, player, action: `t:${safe[1]}`, fair }).state;
  const toPlay2 = minesPlugin.handleTimeout({ state: play2, players: [player] });
  assert.equal(toPlay2.finished, true);
  assert.equal(toPlay2.state.settled, true);
  assert.equal(toPlay2.state.outcome, 'cashed');
  const expectedPay = Math.floor(20 * calcMinesMultiplier(3, 2));
  assert.equal(toPlay2.state.payout, expectedPay);
  assert.deepEqual(toPlay2.payoutPlan, [{ tgId: 303, amount: expectedPay, reason: `Mines ${calcMinesMultiplier(3, 2).toFixed(2)}×` }]);
});

test('minesPlugin end-to-end integration with rooms.js (createSoloRoom, handleRoomAction, retryRoom, group rejection)', async () => {
  resetTestEnv();
  clearRegistryForTest();
  ensureBuiltinGames();
  clearRegistryForTest();
  registerGame(minesPlugin);

  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 100;
  setApiMock('sendWidget', async () => ({ message_id: ++mid }));
  setApiMock('sendRichMessage', async () => ({ message_id: ++mid }));
  setApiMock('editMessageWidgetData', async () => ({ ok: true }));
  setApiMock('editMessageReplyMarkup', async () => ({ ok: true }));

  await ensureUser({ tgId: 801, firstName: 'MinesPro', startedDm: true });

  // Group lobby rejected (1P solo-only)
  const grp = await createGroupLobby({ gameId: 'mines', hostTgId: 801, chatId: -100801, bet: 20 });
  assert.equal(grp.ok, false);
  assert.equal(grp.error, 'solo_only');

  // Create solo room -> debits 20 credits
  const created = await createSoloRoom({ gameId: 'mines', tgId: 801, bet: 20 });
  assert.equal(created.ok, true);
  assert.equal((await getUser(801)).balance, 980);

  const sendCall = apiCalls.find((c) => c.method === 'sendWidget');
  assert.ok(sendCall);
  const initData = JSON.parse(sendCall.params.chat_data);
  assert.equal(initData.ph, 'setup');
  assert.deepEqual(initData.mn, []);
  assert.equal(initData.ss, '');

  // Pick 3 mines
  const pickAct = await handleRoomAction({ roomId: created.room.roomId, tgId: 801, action: 'm:3' });
  assert.equal(pickAct.ok, true);
  assert.equal(pickAct.finished, false);

  const roomRow = await db.select().from(rooms).where(eq(rooms.roomId, created.room.roomId)).get();
  const parsedState = JSON.parse(roomRow.stateJson);
  assert.equal(parsedState.phase, 'play');
  assert.equal(parsedState.mines.length, 3);

  // Find a safe tile and reveal it, then cash out
  let safeTile = 0;
  while (parsedState.mines.includes(safeTile)) safeTile += 1;

  const revAct = await handleRoomAction({ roomId: created.room.roomId, tgId: 801, action: `t:${safeTile}` });
  assert.equal(revAct.ok, true);
  assert.equal(revAct.finished, false);

  // Verify editMessageWidgetData did NOT leak mines or serverSeed while active
  const activeEdits = apiCalls.filter((c) => c.method === 'editMessageWidgetData');
  for (const ed of activeEdits) {
    const payload = JSON.parse(ed.params.chat_data);
    assert.deepEqual(payload.mn, []);
    assert.equal(payload.ss, '');
  }

  const cashAct = await handleRoomAction({ roomId: created.room.roomId, tgId: 801, action: 'cashout' });
  assert.equal(cashAct.ok, true);
  assert.equal(cashAct.finished, true);

  const expectedPay = Math.floor(20 * calcMinesMultiplier(3, 1));
  assert.equal((await getUser(801)).balance, 980 + expectedPay);
  const rp = await db.select().from(roomPlayers).where(eq(roomPlayers.roomId, created.room.roomId)).get();
  assert.equal(rp.payout, expectedPay);
  const ledger = await db.select().from(ledgerEntries).where(eq(ledgerEntries.refId, created.room.roomId)).all();
  assert.equal(ledger.some((e) => e.kind === 'payout' && e.delta === expectedPay && e.eligibility === 'verifiable'), true);

  // Retry works cleanly on settled room
  const ret = await retryRoom({ roomId: created.room.roomId, tgId: 801 });
  assert.equal(ret.ok, true);
});
