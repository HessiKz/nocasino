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
  listVisibleGames,
  validateActionButtons,
  clearRegistryForTest,
} from 'lib/games/registry';
import { plinkoPlugin, PLINKO_ROWS, RISK_TABLES, computePathSlot } from 'lib/games/plinko';
import {
  createSoloRoom,
  createGroupLobby,
  handleRoomAction,
  handleRoomTimeout,
  retryRoom,
  formatRoomDmCard,
} from 'lib/rooms';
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
  assert.deepEqual(
    parsed.warnings.filter((w) => w.rule !== 'js-requests'),
    [],
    `${label} warnings: ${JSON.stringify(parsed.warnings)}`,
  );
  assert.equal(parsed.stats.compressed_bytes <= 3800, true, `${label} zlib=${parsed.stats.compressed_bytes}`);
  return parsed;
}

test('plinkoPlugin registers cleanly with required metadata and constants', () => {
  clearRegistryForTest();
  registerGame(plinkoPlugin);

  const p = getGame('plinko');
  assert.ok(p);
  assert.equal(p.id, 'plinko');
  assert.equal(p.name, 'Plinko');
  assert.equal(p.emoji, '🔺');
  assert.equal(p.kind, 'widget');
  assert.equal(p.cashoutEligible, true);
  assert.equal(p.hidden, false);
  assert.equal(p.minPlayers, 1);
  assert.equal(p.maxPlayers, 1);
  assert.equal(p.minBet, 10);
  assert.equal(p.maxBet, 100);
  assert.equal(p.turnTimeoutSec, 60);
  assert.equal(typeof p.widgetHtml, 'string');
  assert.ok(p.widgetHtml.length > 0);
  assert.equal(listVisibleGames().some((g) => g.id === 'plinko'), true);

  assert.equal(PLINKO_ROWS, 8);
  assert.deepEqual(RISK_TABLES.low, [5.5, 2.0, 1.3, 1.0, 0.5, 1.0, 1.3, 2.0, 5.5]);
  assert.deepEqual(RISK_TABLES.med, [12, 3.0, 1.5, 0.7, 0.4, 0.7, 1.5, 3.0, 12]);
  assert.deepEqual(RISK_TABLES.high, [29, 5.0, 1.5, 0.3, 0.2, 0.3, 1.5, 5.0, 29]);
});

test('computePathSlot maps 8-bit paths accurately across slots 0..8', () => {
  assert.equal(computePathSlot('00000000'), 0);
  assert.equal(computePathSlot('11111111'), 8);
  assert.equal(computePathSlot('01010101'), 4);
  assert.equal(computePathSlot('10000000'), 1);
  assert.equal(computePathSlot('11101111'), 7);
  assert.throws(() => computePathSlot('0101'), /path/i);
  assert.throws(() => computePathSlot('01010102'), /path/i);
});

test('plinkoPlugin createInitialState, buttons, risk selection, payouts, determinism, and serverSeed secrecy', () => {
  const { serverSeed, seedHash } = createCommitment();
  const room = { roomId: 'plk00001', mode: 'solo', bet: 25, pot: 25, seedHash, serverSeed };
  const player = { tgId: 101, displayName: 'https://evil.test Alice', seat: 0 };

  const init = plinkoPlugin.createInitialState({ room, players: [player] });
  assert.equal(init.state.bet, 25);
  assert.equal(init.state.risk, null);
  assert.equal(init.state.path, null);
  assert.equal(init.state.slot, null);
  assert.equal(init.state.mult, null);
  assert.equal(init.state.payout, 0);
  assert.equal(init.state.settled, false);
  assert.equal(init.state.turnTgId, 101);
  assert.equal(init.state.players[0].name.includes('evil.test'), false);

  // No inline gameplay buttons: risk lanes are tapped inside the widget
  const btns = plinkoPlugin.getActionButtons({ state: init.state, player });
  assert.deepEqual(btns, []);

  // Active widget data strictly hides serverSeed
  const activeData = plinkoPlugin.formatWidgetData({ state: init.state, player, room });
  assert.equal(activeData.rid, 'plk00001');
  assert.equal(activeData.bet, 25);
  assert.equal(activeData.st, 'pick');
  assert.equal(activeData.rk, null);
  assert.equal(activeData.pt, null);
  assert.equal(activeData.sl, null);
  assert.equal(activeData.mx, null);
  assert.equal(activeData.pay, 0);
  assert.equal(activeData.win, null);
  assert.equal(activeData.turn, 1);
  assert.equal(activeData.ss, '');
  assert.ok(activeData.sh.length > 0);
  assertWidgetValid(plinkoPlugin.widgetHtml, activeData, 'plinko-pick');

  // Group summary safe when players omitted
  const activeSummary = plinkoPlugin.formatGroupSummary({ state: init.state, room: { ...room, serverSeed: null } });
  assert.ok(activeSummary.title.includes('Plinko'));
  assert.ok(Array.isArray(activeSummary.lines) && activeSummary.lines.length > 0);

  // Reject wrong player and invalid actions
  assert.equal(plinkoPlugin.handleAction({ state: init.state, player: { tgId: 999 }, action: 'low', fair: { nextInt: () => 0 } }).ok, false);
  assert.equal(plinkoPlugin.handleAction({ state: init.state, player, action: 'extreme', fair: { nextInt: () => 0 } }).ok, false);

  // Determinism with real fairness engine
  const clientSeed = buildRoomClientSeed(room.roomId, [101]);
  let n1 = 0;
  const fair1 = { nextInt: (max) => deriveInt(serverSeed, clientSeed, n1++, max) };
  const res1 = plinkoPlugin.handleAction({ state: init.state, player, action: 'med', fair: fair1 });

  let n2 = 0;
  const fair2 = { nextInt: (max) => deriveInt(serverSeed, clientSeed, n2++, max) };
  const res2 = plinkoPlugin.handleAction({ state: init.state, player, action: 'med', fair: fair2 });

  assert.equal(res1.ok, true);
  assert.equal(res1.finished, true);
  assert.deepEqual(res1.state, res2.state);
  assert.deepEqual(res1.payoutPlan, res2.payoutPlan);
  assert.equal(n1, 8);
  assert.equal(res1.state.path.length, 8);
  assert.match(res1.state.path, /^[01]{8}$/);
  assert.equal(res1.state.slot, computePathSlot(res1.state.path));
  assert.equal(res1.state.settled, true);

  // Buttons empty and further actions rejected after settlement
  assert.deepEqual(plinkoPlugin.getActionButtons({ state: res1.state, player }), []);
  assert.equal(plinkoPlugin.handleAction({ state: res1.state, player, action: 'high', fair: fair1 }).ok, false);

  // Explicit win (slot 0 -> 29x on high, bet 25 -> payout 725)
  const seqLeft = [0, 0, 0, 0, 0, 0, 0, 0];
  let idxL = 0;
  const winRes = plinkoPlugin.handleAction({
    state: init.state,
    player,
    action: 'high',
    fair: { nextInt: (max) => { assert.equal(max, 2); return seqLeft[idxL++]; } },
  });
  assert.equal(winRes.ok, true);
  assert.equal(winRes.finished, true);
  assert.equal(winRes.state.path, '00000000');
  assert.equal(winRes.state.slot, 0);
  assert.equal(winRes.state.mult, 29);
  assert.equal(winRes.state.payout, 725);
  assert.deepEqual(winRes.payoutPlan, [{ tgId: 101, amount: 725, note: 'Plinko high 29x' }]);

  const winData = plinkoPlugin.formatWidgetData({ state: winRes.state, player, room: { ...room, status: 'settled' } });
  assert.equal(winData.st, 'win');
  assert.equal(winData.rk, 'high');
  assert.equal(winData.pt, '00000000');
  assert.equal(winData.sl, 0);
  assert.equal(winData.mx, 29);
  assert.equal(winData.pay, 725);
  assert.equal(winData.win, true);
  assert.equal(winData.ss, serverSeed);
  assertWidgetValid(plinkoPlugin.widgetHtml, winData, 'plinko-win');

  // Explicit even (slot 3 on low -> 1.0x, payout === bet)
  const seqEven = [1, 1, 1, 0, 0, 0, 0, 0];
  let idxE = 0;
  const evenRes = plinkoPlugin.handleAction({
    state: init.state,
    player,
    action: 'low',
    fair: { nextInt: () => seqEven[idxE++] },
  });
  assert.equal(evenRes.state.slot, 3);
  assert.equal(evenRes.state.mult, 1.0);
  assert.equal(evenRes.state.payout, 25);
  const evenData = plinkoPlugin.formatWidgetData({ state: evenRes.state, player, room: { ...room, status: 'settled' } });
  assert.equal(evenData.st, 'even');
  assert.equal(evenData.win, true);
  assertWidgetValid(plinkoPlugin.widgetHtml, evenData, 'plinko-even');

  // Explicit lose (slot 4 on high -> 0.2x, bet 25 -> floor(5) = 5 < 25)
  const seqCenter = [0, 1, 0, 1, 0, 1, 0, 1];
  let idxC = 0;
  const loseRes = plinkoPlugin.handleAction({
    state: init.state,
    player,
    action: 'high',
    fair: { nextInt: () => seqCenter[idxC++] },
  });
  assert.equal(loseRes.state.slot, 4);
  assert.equal(loseRes.state.mult, 0.2);
  assert.equal(loseRes.state.payout, 5);
  assert.deepEqual(loseRes.payoutPlan, [{ tgId: 101, amount: 5, note: 'Plinko high 0.2x' }]);

  const loseData = plinkoPlugin.formatWidgetData({ state: loseRes.state, player, room: { ...room, status: 'settled' } });
  assert.equal(loseData.st, 'lose');
  assert.equal(loseData.win, false);
  assert.equal(loseData.pay, 5);
  assertWidgetValid(plinkoPlugin.widgetHtml, loseData, 'plinko-lose');

  // Zero payout case omits payoutPlan entry
  const zeroBetInit = plinkoPlugin.createInitialState({ room: { ...room, bet: 1 }, players: [player] });
  let idxZ = 0;
  const zeroRes = plinkoPlugin.handleAction({
    state: zeroBetInit.state,
    player,
    action: 'high',
    fair: { nextInt: () => seqCenter[idxZ++] },
  });
  assert.equal(zeroRes.state.payout, 0);
  assert.deepEqual(zeroRes.payoutPlan, []);

  // formatRoomDmCard compatibility
  const dmCardActive = formatRoomDmCard(plinkoPlugin, { ...room, status: 'active' }, init.state, activeData, 101);
  assert.ok(dmCardActive.title.includes('Plinko'));
  assert.equal(dmCardActive.lines.some((l) => l.includes(serverSeed)), false);
  const dmCardSettled = formatRoomDmCard(plinkoPlugin, { ...room, status: 'settled' }, winRes.state, winData, 101);
  assert.equal(dmCardSettled.lines.some((l) => l.includes(serverSeed)), true);

  // Timeout
  const toRes = plinkoPlugin.handleTimeout({ state: init.state });
  assert.equal(toRes.finished, true);
  assert.equal(toRes.state.settled, true);
  assert.deepEqual(toRes.payoutPlan, []);
});

test('plinkoPlugin integrates end-to-end with rooms.js (createSoloRoom, handleRoomAction, timeout, retry, solo_only)', async () => {
  resetTestEnv();
  clearRegistryForTest();
  registerGame(plinkoPlugin);
  setApiMock('getMe', async () => ({ id: 1, username: 'nocasino_bot' }));
  let mid = 100;
  setApiMock('sendWidget', async () => ({ message_id: ++mid }));
  setApiMock('sendRichMessage', async () => ({ message_id: ++mid }));
  setApiMock('editMessageWidgetData', async () => ({ ok: true }));
  setApiMock('editMessageReplyMarkup', async () => ({ ok: true }));
  setApiMock('sendMessage', async () => ({ message_id: ++mid }));

  await ensureUser({ tgId: 701, firstName: 'Plinker', startedDm: true });

  // Group lobby rejected (1P-only)
  const grp = await createGroupLobby({ gameId: 'plinko', hostTgId: 701, chatId: -100701, bet: 20 });
  assert.equal(grp.ok, false);
  assert.equal(grp.error, 'solo_only');

  // Create solo room
  apiCalls.length = 0;
  const created = await createSoloRoom({ gameId: 'plinko', tgId: 701, bet: 20 });
  assert.equal(created.ok, true);
  assert.equal((await getUser(701)).balance, 980);

  const sendW = apiCalls.find((c) => c.method === 'sendWidget');
  assert.ok(sendW);
  const sendData = JSON.parse(sendW.params.chat_data);
  assert.equal(sendData.st, 'pick');
  assert.equal(sendData.ss, '');
  const kb = (sendW.params.reply_markup?.inline_keyboard || []).flat();
  assert.equal(kb.some((b) => /:(low|med|high)$/.test(b.callback_data || '')), false);

  // Drop ball via handleRoomAction
  apiCalls.length = 0;
  const act = await handleRoomAction({ roomId: created.room.roomId, tgId: 701, action: 'med' });
  assert.equal(act.ok, true);
  assert.equal(act.finished, true);

  const settledRoom = await db.select().from(rooms).where(eq(rooms.roomId, created.room.roomId)).get();
  assert.equal(settledRoom.status, 'settled');
  const settledState = JSON.parse(settledRoom.stateJson);
  assert.equal(settledState.settled, true);
  assert.equal(settledState.risk, 'med');
  assert.match(settledState.path, /^[01]{8}$/);

  const rp = await db.select().from(roomPlayers).where(eq(roomPlayers.roomId, created.room.roomId)).get();
  assert.equal(rp.payout, settledState.payout);
  assert.equal((await getUser(701)).balance, 980 + settledState.payout);

  const ledger = await db.select().from(ledgerEntries).where(eq(ledgerEntries.refId, created.room.roomId)).all();
  assert.equal(ledger.some((e) => e.kind === 'wager' && e.delta === -20 && e.eligibility === 'verifiable'), true);
  if (settledState.payout > 0) {
    assert.equal(ledger.some((e) => e.kind === 'payout' && e.delta === settledState.payout && e.eligibility === 'verifiable'), true);
  }

  const editW = apiCalls.find((c) => c.method === 'editMessageWidgetData');
  assert.ok(editW);
  const editData = JSON.parse(editW.params.chat_data);
  assert.equal(editData.ss, settledRoom.serverSeed);

  // Retry room works cleanly on settled solo room
  const retried = await retryRoom({ roomId: created.room.roomId, tgId: 701, nowMs: 1_000_000 });
  assert.equal(retried.ok, true);
  assert.notEqual(retried.room.roomId, created.room.roomId);
  const toRes = await handleRoomTimeout({ roomId: retried.room.roomId, actorTgId: 701, nowMs: 1_000_000 + 61_000 });
  assert.equal(toRes.ok, false);
  assert.equal(toRes.reason, 'solo_timeout_unsupported');
});
