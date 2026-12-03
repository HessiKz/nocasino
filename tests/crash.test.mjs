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
  crashPlugin,
  RUNGS,
  TARGETS,
  LIVE_RATE,
  deriveCrashPoint,
  calcLiveMultiplier,
} from 'lib/games/crash';
import {
  createSoloRoom,
  createGroupLobby,
  joinLobby,
  startRoom,
  handleRoomAction,
  handleRoomTimeout,
  retryRoom,
  formatRoomDmCard,
} from 'lib/rooms';
import { ensureBuiltinGames } from 'lib/actions';
import { assertWidgetDataSize } from 'lib/sanitize';
import { createCommitment, buildRoomClientSeed, deriveInt } from 'lib/fairness';
import { HTML as CRASH_HTML, ZLIB_BYTES } from 'lib/widgets/crash';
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

function makeFixedFair(rValue) {
  return {
    nextInt(max) {
      assert.equal(max, 1000000);
      return rValue;
    },
  };
}

test('crashPlugin registers cleanly with required metadata and compiled widget budget <= 4096', () => {
  clearRegistryForTest();
  ensureBuiltinGames();
  clearRegistryForTest();
  registerGame(crashPlugin);

  const g = getGame('crash');
  assert.ok(g);
  assert.equal(g.id, 'crash');
  assert.equal(g.name, 'Crash');
  assert.equal(g.emoji, '🚀');
  assert.equal(g.kind, 'widget');
  assert.equal(g.cashoutEligible, true);
  assert.equal(g.hidden, false);
  assert.equal(g.minPlayers, 1);
  assert.equal(g.maxPlayers, 6);
  assert.equal(g.minBet, 10);
  assert.equal(g.maxBet, 100);
  assert.equal(g.turnTimeoutSec, 90);
  assert.equal(g.widgetHtml, CRASH_HTML);
  assert.equal(ZLIB_BYTES <= 4096, true, `crash widget zlib bytes ${ZLIB_BYTES} exceeds 4096`);
  assert.deepEqual(RUNGS, [1.2, 1.5, 2.0, 3.0, 5.0, 10.0, 25.0]);
  assert.deepEqual(TARGETS, [1.5, 2, 3, 5, 10]);
  assert.equal(LIVE_RATE, 0.14);
});

test('deriveCrashPoint produces valid multipliers between 1.00 and 100 deterministically', () => {
  const { serverSeed } = createCommitment();
  const clientSeed = buildRoomClientSeed('crash01', [101]);
  let nonce = 0;
  const fair = { nextInt: (max) => deriveInt(serverSeed, clientSeed, nonce++, max) };

  const cp = deriveCrashPoint(fair);
  assert.equal(typeof cp, 'number');
  assert.equal(cp >= 1.00 && cp <= 100, true);

  // Instant crash below 3% and capped at 100x
  assert.equal(deriveCrashPoint(makeFixedFair(0)), 1.00);
  assert.equal(deriveCrashPoint(makeFixedFair(29999)), 1.00);
  assert.equal(deriveCrashPoint(makeFixedFair(999999)), 100);
  assert.equal(deriveCrashPoint(makeFixedFair(515000)), 2.00); // floor(97/0.485)/100 = 2.00
});

test('calcLiveMultiplier calculates correct exponential multiplier over elapsed time', () => {
  assert.equal(calcLiveMultiplier(0), 1.00);
  assert.equal(calcLiveMultiplier(-100), 1.00);
  assert.equal(calcLiveMultiplier(1000), 1.15);
  assert.equal(calcLiveMultiplier(5000), 2.01);
  assert.equal(calcLiveMultiplier(100000), 100);
});

test('crashPlugin Target mode solo flow, payouts, and strict secrecy before settlement', () => {
  const room = {
    roomId: 'c0000001',
    mode: 'solo',
    bet: 50,
    pot: 50,
    seedHash: 'a'.repeat(64),
    serverSeed: 's'.repeat(64),
    status: 'active',
  };
  const player = { tgId: 201, displayName: 'https://evil.test TestUser', seat: 0 };
  // r=515000 -> crashPoint = 2.00
  const init = crashPlugin.createInitialState({ room, players: [player], fair: makeFixedFair(515000) });
  assert.equal(init.state.phase, 'pick');
  assert.equal(init.state.settled, false);
  assert.equal(init.state.players[0].name.includes('evil.test'), false);

  const btns = crashPlugin.getActionButtons({ state: init.state, player });
  validateActionButtons(btns);
  assert.deepEqual(btns[0].map((b) => b.action), ['m:target', 'm:rungs', 'm:live']);

  const wData = crashPlugin.formatWidgetData({ state: init.state, player, room });
  assert.equal(wData.cp, undefined);
  assert.equal(wData.ss, undefined);
  assert.equal(wData.md, 'choose');
  assertWidgetValid(CRASH_HTML, wData, 'crash-target-choose');

  const summaryActive = crashPlugin.formatGroupSummary({ state: init.state, room });
  assert.equal(summaryActive.lines.join('\n').includes(room.serverSeed), false);
  const dmCardActive = formatRoomDmCard(crashPlugin, room, init.state, wData, 201);
  assert.equal(dmCardActive.lines.join('\n').includes(room.serverSeed), false);

  const resMode = crashPlugin.handleAction({ state: init.state, player, action: 'm:target' });
  assert.equal(resMode.ok, true);
  assert.equal(resMode.finished, false);
  assert.equal(resMode.state.players[0].modeState, 'target');

  const targetBtns = crashPlugin.getActionButtons({ state: resMode.state, player });
  validateActionButtons(targetBtns);
  assert.deepEqual(targetBtns, []);

  const resTarget = crashPlugin.handleAction({ state: resMode.state, player, action: 't:2' });
  assert.equal(resTarget.ok, true);
  assert.equal(resTarget.finished, true);
  assert.equal(resTarget.state.settled, true);
  assert.equal(resTarget.state.players[0].target, 2.0);
  assert.equal(resTarget.state.players[0].outcome, 'win');
  assert.equal(resTarget.state.players[0].payout, 100);
  assert.deepEqual(resTarget.payoutPlan, [{ tgId: 201, amount: 100, reason: 'Crash 2.00×' }]);

  const wSettled = crashPlugin.formatWidgetData({ state: resTarget.state, player, room: { ...room, status: 'settled' } });
  assert.equal(wSettled.cp, 2.00);
  assert.equal(wSettled.ss, room.serverSeed);
  assert.equal(wSettled.win, 1);
  assertWidgetValid(CRASH_HTML, wSettled, 'crash-target-win');

  // Target miss when crashPoint < target
  const resMiss = crashPlugin.handleAction({ state: resMode.state, player, action: 't:5' });
  assert.equal(resMiss.ok, true);
  assert.equal(resMiss.finished, true);
  assert.equal(resMiss.state.players[0].outcome, 'lose');
  assert.equal(resMiss.state.players[0].payout, 0);
  assert.deepEqual(resMiss.payoutPlan, []);
});

test('crashPlugin Push-Your-Luck Rungs mode climb, cashout, crash, and 25x top-rung auto-win', () => {
  const room = {
    roomId: 'c0000002',
    mode: 'solo',
    bet: 30,
    pot: 30,
    seedHash: 'a'.repeat(64),
    serverSeed: 's'.repeat(64),
    status: 'active',
  };
  const player = { tgId: 202, displayName: 'RungUser', seat: 0 };

  // r=515000 -> crashPoint = 2.00: safe up to rungIdx 2 (2.0x), crashes on rungIdx 3 (3.0x)
  const init = crashPlugin.createInitialState({ room, players: [player], fair: makeFixedFair(515000) });
  const rMode = crashPlugin.handleAction({ state: init.state, player, action: 'm:rungs' });
  assert.equal(rMode.ok, true);
  assert.equal(rMode.finished, false);
  assert.equal(rMode.state.players[0].modeState, 'rungs');
  assert.equal(rMode.state.players[0].rungIdx, -1);

  // Cannot cashout before climbing
  assert.equal(crashPlugin.handleAction({ state: rMode.state, player, action: 'cashout' }).ok, false);

  const c1 = crashPlugin.handleAction({ state: rMode.state, player, action: 'climb' });
  assert.equal(c1.ok, true);
  assert.equal(c1.finished, false);
  assert.equal(c1.state.players[0].rungIdx, 0); // 1.2x
  assert.equal(c1.state.players[0].mult, 1.2);

  const rungBtns = crashPlugin.getActionButtons({ state: c1.state, player });
  validateActionButtons(rungBtns);
  assert.deepEqual(rungBtns, []);

  const wRung = crashPlugin.formatWidgetData({ state: c1.state, player, room });
  assert.equal(wRung.cp, undefined);
  assert.equal(wRung.ss, undefined);
  assert.equal(wRung.rg, 0);
  assert.equal(wRung.nx, 1.5);
  assertWidgetValid(CRASH_HTML, wRung, 'crash-rungs-climb');

  // Cash out at 1.5x (rung 1)
  const c2 = crashPlugin.handleAction({ state: c1.state, player, action: 'climb' });
  assert.equal(c2.state.players[0].rungIdx, 1);
  const cash = crashPlugin.handleAction({ state: c2.state, player, action: 'cashout' });
  assert.equal(cash.ok, true);
  assert.equal(cash.finished, true);
  assert.equal(cash.state.settled, true);
  assert.equal(cash.state.players[0].payout, 45);
  assert.deepEqual(cash.payoutPlan, [{ tgId: 202, amount: 45, reason: 'Crash 1.50×' }]);

  // Crash when climbing past crashPoint (2.0x -> 3.0x)
  const c3 = crashPlugin.handleAction({ state: c2.state, player, action: 'climb' }); // 2.0x ok
  assert.equal(c3.finished, false);
  const c4 = crashPlugin.handleAction({ state: c3.state, player, action: 'climb' }); // 3.0x > 2.0x -> crash!
  assert.equal(c4.ok, true);
  assert.equal(c4.finished, true);
  assert.equal(c4.state.players[0].outcome, 'lose');
  assert.equal(c4.state.players[0].payout, 0);
  assert.deepEqual(c4.payoutPlan, []);

  // Climbing all 7 rungs up to 25.0x auto-wins when crashPoint >= 25
  const initHigh = crashPlugin.createInitialState({ room, players: [player], fair: makeFixedFair(999999) }); // cp = 100
  let cur = crashPlugin.handleAction({ state: initHigh.state, player, action: 'm:rungs' }).state;
  let lastRes = null;
  for (let i = 0; i < RUNGS.length; i += 1) {
    lastRes = crashPlugin.handleAction({ state: cur, player, action: 'climb' });
    cur = lastRes.state;
  }
  assert.equal(lastRes.finished, true);
  assert.equal(lastRes.state.players[0].outcome, 'win');
  assert.equal(lastRes.state.players[0].payout, 750);
});

test('crashPlugin Live-Clock Cashout mode uses injected nowMs (never Date.now()) for launch and cashout', () => {
  const room = {
    roomId: 'c0000003',
    mode: 'solo',
    bet: 20,
    pot: 20,
    seedHash: 'b'.repeat(64),
    serverSeed: 'z'.repeat(64),
    status: 'active',
  };
  const player = { tgId: 203, displayName: 'LivePilot', seat: 0 };
  const t0 = 1_700_000_000_000;

  // r=515000 -> crashPoint = 2.00
  const init = crashPlugin.createInitialState({ room, players: [player], fair: makeFixedFair(515000) });
  const livePick = crashPlugin.handleAction({ state: init.state, player, action: 'm:live', nowMs: t0 });
  assert.equal(livePick.ok, true);
  assert.equal(livePick.finished, false);
  assert.equal(livePick.state.launchAtMs, t0);
  assert.equal(livePick.state.phase, 'fly');

  const liveBtns = crashPlugin.getActionButtons({ state: livePick.state, player });
  validateActionButtons(liveBtns);
  assert.deepEqual(liveBtns, []);

  const liveWidget = crashPlugin.formatWidgetData({ state: livePick.state, player, room });
  assert.equal(liveWidget.st, 'fly');
  assert.equal(liveWidget.md, 'live');
  assert.equal(liveWidget.lt, t0);
  assert.equal(liveWidget.cp, undefined);
  assertWidgetValid(CRASH_HTML, liveWidget, 'crash-live-fly');

  // Cash out 4000ms after launch -> exp(0.14 * 4) = 1.75x <= 2.00x -> Win!
  const cashOk = crashPlugin.handleAction({ state: livePick.state, player, action: 'cashout', nowMs: t0 + 4000 });
  assert.equal(cashOk.ok, true);
  assert.equal(cashOk.finished, true);
  assert.equal(cashOk.state.settled, true);
  assert.equal(cashOk.state.players[0].outcome, 'win');
  assert.equal(cashOk.state.players[0].mult, calcLiveMultiplier(4000));
  assert.equal(cashOk.state.players[0].payout, Math.floor(20 * calcLiveMultiplier(4000)));
  assert.equal(cashOk.payoutPlan[0].amount, cashOk.state.players[0].payout);

  // Cash out 6000ms after launch -> exp(0.14 * 6) = 2.31x > 2.00x -> Crashed!
  const cashLate = crashPlugin.handleAction({ state: livePick.state, player, action: 'cashout', nowMs: t0 + 6000 });
  assert.equal(cashLate.ok, true);
  assert.equal(cashLate.finished, true);
  assert.equal(cashLate.state.settled, true);
  assert.equal(cashLate.state.players[0].outcome, 'lose');
  assert.equal(cashLate.state.players[0].payout, 0);
  assert.deepEqual(cashLate.payoutPlan, []);
});

test('crashPlugin rooms.js integration: solo Live-Clock cashout AND 2P group Target mode with timeout', async () => {
  resetTestEnv();
  clearRegistryForTest();
  ensureBuiltinGames();
  clearRegistryForTest();
  registerGame(crashPlugin);

  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 100;
  setApiMock('sendWidget', async () => ({ message_id: ++mid }));
  setApiMock('sendRichMessage', async () => ({ message_id: ++mid }));
  setApiMock('editMessageWidgetData', async () => ({ ok: true }));
  setApiMock('editMessageReplyMarkup', async () => ({ ok: true }));
  setApiMock('editMessageText', async () => ({ ok: true }));

  await ensureUser({ tgId: 701, firstName: 'Pilot1', startedDm: true });
  await ensureUser({ tgId: 702, firstName: 'Pilot2', startedDm: true });
  await ensureUser({ tgId: 703, firstName: 'LiveSolo', startedDm: true });

  // 1) Solo Live-Clock Cashout via rooms.js with deterministic injected nowMs
  const t0 = 1_700_000_000_000;
  const solo = await createSoloRoom({ gameId: 'crash', tgId: 703, bet: 20, nowMs: t0 });
  assert.equal(solo.ok, true);
  assert.equal((await getUser(703)).balance, 980);

  // Force crashPoint high enough so Live-Clock 3s cashout wins cleanly
  const soloRow = await db.select().from(rooms).where(eq(rooms.roomId, solo.room.roomId)).get();
  const soloState = JSON.parse(soloRow.stateJson);
  soloState.crashPoint = 5.0;
  await db.update(rooms).set({ stateJson: JSON.stringify(soloState) }).where(eq(rooms.roomId, solo.room.roomId)).run();

  const liveStart = await handleRoomAction({ roomId: solo.room.roomId, tgId: 703, action: 'm:live', nowMs: t0 + 100 });
  assert.equal(liveStart.ok, true);
  assert.equal(liveStart.finished, false);

  const liveCash = await handleRoomAction({ roomId: solo.room.roomId, tgId: 703, action: 'cashout', nowMs: t0 + 3100 });
  assert.equal(liveCash.ok, true);
  assert.equal(liveCash.finished, true);

  const expectedLiveMult = calcLiveMultiplier(3000);
  const expectedLivePay = Math.floor(20 * expectedLiveMult);
  assert.equal((await getUser(703)).balance, 980 + expectedLivePay);
  const soloRp = await db.select().from(roomPlayers).where(eq(roomPlayers.roomId, solo.room.roomId)).get();
  assert.equal(soloRp.payout, expectedLivePay);
  const soloLedger = await db.select().from(ledgerEntries).where(eq(ledgerEntries.refId, solo.room.roomId)).all();
  assert.equal(soloLedger.some((e) => e.kind === 'payout' && e.delta === expectedLivePay), true);

  const ret = await retryRoom({ roomId: solo.room.roomId, tgId: 703, nowMs: t0 + 4000 });
  assert.equal(ret.ok, true);

  // 2) 2P Group Target mode via rooms.js: waits for both players before settling
  apiCalls.length = 0;
  const lobby = await createGroupLobby({ gameId: 'crash', hostTgId: 701, chatId: -100701, bet: 30, nowMs: t0 });
  assert.equal(lobby.ok, true);
  assert.equal((await joinLobby({ roomId: lobby.room.roomId, tgId: 702, nowMs: t0 + 50 })).ok, true);
  assert.equal((await startRoom({ roomId: lobby.room.roomId, actorTgId: 701, nowMs: t0 + 100 })).ok, true);

  // Force crashPoint = 3.0 so P1 (target 2x) wins and P2 (target 5x) loses
  const grpRow = await db.select().from(rooms).where(eq(rooms.roomId, lobby.room.roomId)).get();
  const grpState = JSON.parse(grpRow.stateJson);
  grpState.crashPoint = 3.0;
  await db.update(rooms).set({ stateJson: JSON.stringify(grpState) }).where(eq(rooms.roomId, lobby.room.roomId)).run();

  assert.equal((await handleRoomAction({ roomId: lobby.room.roomId, tgId: 701, action: 'm:target', nowMs: t0 + 200 })).ok, true);
  assert.equal((await handleRoomAction({ roomId: lobby.room.roomId, tgId: 702, action: 'm:target', nowMs: t0 + 210 })).ok, true);

  const p1Pick = await handleRoomAction({ roomId: lobby.room.roomId, tgId: 701, action: 't:2', nowMs: t0 + 300 });
  assert.equal(p1Pick.ok, true);
  assert.equal(p1Pick.finished, false); // still waiting for P2

  // Secrecy check: editMessageWidgetData while active must NOT leak cp or ss
  const activeEdits = apiCalls.filter((c) => c.method === 'editMessageWidgetData');
  assert.equal(activeEdits.length > 0, true);
  for (const ed of activeEdits) {
    const payload = JSON.parse(ed.params.chat_data);
    assert.equal(payload.cp, undefined);
    assert.equal(payload.ss, undefined);
  }

  const p2Pick = await handleRoomAction({ roomId: lobby.room.roomId, tgId: 702, action: 't:5', nowMs: t0 + 400 });
  assert.equal(p2Pick.ok, true);
  assert.equal(p2Pick.finished, true);

  assert.equal((await getUser(701)).balance, 970 + 60); // won 2x on 30
  assert.equal((await getUser(702)).balance, 970); // lost 5x > 3.0x

  // 3) 2P Group timeout auto-cashes out climbed rungs and forfeits unpicked players
  const lobby2 = await createGroupLobby({ gameId: 'crash', hostTgId: 701, chatId: -100702, bet: 20, nowMs: t0 + 1000 });
  assert.equal(lobby2.ok, true);
  assert.equal((await joinLobby({ roomId: lobby2.room.roomId, tgId: 702, nowMs: t0 + 1050 })).ok, true);
  assert.equal((await startRoom({ roomId: lobby2.room.roomId, actorTgId: 701, nowMs: t0 + 1100 })).ok, true);

  const grp2Row = await db.select().from(rooms).where(eq(rooms.roomId, lobby2.room.roomId)).get();
  const grp2State = JSON.parse(grp2Row.stateJson);
  grp2State.crashPoint = 5.0;
  await db.update(rooms).set({ stateJson: JSON.stringify(grp2State) }).where(eq(rooms.roomId, lobby2.room.roomId)).run();

  await handleRoomAction({ roomId: lobby2.room.roomId, tgId: 701, action: 'm:rungs', nowMs: t0 + 1200 });
  await handleRoomAction({ roomId: lobby2.room.roomId, tgId: 701, action: 'climb', nowMs: t0 + 1300 }); // 1.2x

  const bal701BeforeTo = (await getUser(701)).balance;
  const toRes = await handleRoomTimeout({ roomId: lobby2.room.roomId, actorTgId: 701, nowMs: t0 + 100_000 });
  assert.equal(toRes.ok, true);
  assert.equal(toRes.finished, true);
  assert.equal((await getUser(701)).balance, bal701BeforeTo + 24); // auto-cashed 20 * 1.2 = 24
});
