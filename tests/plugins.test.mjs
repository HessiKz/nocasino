import test from 'node:test';
import assert from 'node:assert/strict';
import {
  registerGame,
  getGame,
  listVisibleGames,
  listAllGames,
  validateActionButtons,
  clearRegistryForTest,
} from 'lib/games/registry';
import { selftestFlipPlugin } from 'lib/games/selftest-flip';
import {
  createCommitment,
  buildRoomClientSeed,
  deriveInt,
  verifyCommitment,
} from 'lib/fairness';
import { assertWidgetDataSize } from 'lib/sanitize';

test('registry rejects sticker plugin with cashoutEligible=true and rejects style="disabled"', () => {
  clearRegistryForTest();
  assert.throws(() => registerGame({
    ...selftestFlipPlugin, id: 'bad_slot', kind: 'sticker', cashoutEligible: true, widgetHtml: null,
  }), /cashoutEligible/);

  assert.throws(() => validateActionButtons([[{ text: 'X', action: 'x', style: 'disabled' }]]), /style/);
  assert.doesNotThrow(() => validateActionButtons([[{ text: 'Heads', action: 'h', style: 'primary' }]]));
});

test('registry validates full plugin descriptor, duplicates, sticker rules, and button rules', () => {
  clearRegistryForTest();

  // Valid visible sticker plugin with cashoutEligible: false and widgetHtml: null
  const dicePlugin = {
    ...selftestFlipPlugin,
    id: 'fun_dice',
    name: 'Fun Dice',
    emoji: '🎲',
    kind: 'sticker',
    cashoutEligible: false,
    hidden: false,
    widgetHtml: null,
  };
  registerGame(dicePlugin);
  assert.equal(getGame('fun_dice').id, 'fun_dice');
  assert.equal(getGame('missing_game'), null);

  // Duplicate id rejected
  assert.throws(() => registerGame(dicePlugin), /duplicate|already/i);

  // Invalid id format
  assert.throws(() => registerGame({ ...dicePlugin, id: 'Bad-Id' }), /id/);
  assert.throws(() => registerGame({ ...dicePlugin, id: 'a' }), /id/);

  // Widget without widgetHtml rejected; sticker with widgetHtml rejected
  assert.throws(() => registerGame({
    ...selftestFlipPlugin, id: 'bad_widget', kind: 'widget', widgetHtml: '',
  }), /widgetHtml/);
  assert.throws(() => registerGame({
    ...dicePlugin, id: 'bad_sticker', widgetHtml: '<div>nope</div>',
  }), /widgetHtml/);

  // Bounds checks
  assert.throws(() => registerGame({ ...dicePlugin, id: 'bad_p1', minPlayers: 0 }), /minPlayers/);
  assert.throws(() => registerGame({ ...dicePlugin, id: 'bad_p2', minPlayers: 3, maxPlayers: 2 }), /maxPlayers/);
  assert.throws(() => registerGame({ ...dicePlugin, id: 'bad_p3', maxPlayers: 9 }), /maxPlayers/);
  assert.throws(() => registerGame({ ...dicePlugin, id: 'bad_b1', minBet: 0 }), /minBet/);
  assert.throws(() => registerGame({ ...dicePlugin, id: 'bad_b2', minBet: 50, maxBet: 10 }), /maxBet/);
  assert.throws(() => registerGame({ ...dicePlugin, id: 'bad_to', turnTimeoutSec: 5 }), /turnTimeoutSec/);

  // Missing required method
  assert.throws(() => registerGame({ ...dicePlugin, id: 'bad_fn', handleAction: null }), /handleAction/);

  // Action button validation
  assert.doesNotThrow(() => validateActionButtons([
    [
      { text: 'Primary', action: 'act_1', style: 'primary' },
      { text: 'Success', action: 'act_2', style: 'success' },
      { text: 'Danger', action: 'act_3', style: 'danger' },
      { text: 'Plain', action: 'act_4' },
    ],
  ]));
  assert.throws(() => validateActionButtons([[{ text: 'Bad', action: 'x', style: 'secondary' }]]), /style/);
  assert.throws(() => validateActionButtons([[{ text: 'TooLong', action: 'a'.repeat(21) }]]), /action/);
  assert.throws(() => validateActionButtons([[{ text: 'NonAscii', action: '🎲' }]]), /action/);
});

test('hidden _selftest_flip is excluded from listVisibleGames and resolves solo, 2P, and timeout', () => {
  clearRegistryForTest();
  registerGame(selftestFlipPlugin);
  assert.equal(listVisibleGames().length, 0);
  assert.equal(listAllGames().length, 1);
  assert.equal(getGame('_selftest_flip').hidden, true);

  const visiblePlugin = {
    ...selftestFlipPlugin,
    id: 'coin_flip',
    name: 'Coin Flip',
    hidden: false,
  };
  registerGame(visiblePlugin);
  assert.equal(listVisibleGames().length, 1);
  assert.equal(listVisibleGames()[0].id, 'coin_flip');
  assert.equal(listAllGames().length, 2);

  const { serverSeed, seedHash } = createCommitment();
  const room = { roomId: 'rm000001', mode: 'group', bet: 50, pot: 100, seedHash };
  const players = [
    { tgId: 1, displayName: 'A', seat: 0 },
    { tgId: 2, displayName: 'B', seat: 1 },
  ];
  const fair = {
    nextInt: (max) => deriveInt(serverSeed, buildRoomClientSeed(room.roomId, [1, 2]), 0, max),
  };

  const { state } = selftestFlipPlugin.createInitialState({ room, players, fair });
  const btnsP1 = selftestFlipPlugin.getActionButtons({ state, player: players[0], room });
  const btnsP2 = selftestFlipPlugin.getActionButtons({ state, player: players[1], room });
  assert.equal(btnsP1[0].length, 2);
  assert.equal(btnsP2.length, 0);
  validateActionButtons(btnsP1);

  const wrong = selftestFlipPlugin.handleAction({ state, player: players[1], action: 'h', fair });
  assert.equal(wrong.ok, false);

  const badAction = selftestFlipPlugin.handleAction({ state, player: players[0], action: 'z', fair });
  assert.equal(badAction.ok, false);

  const res = selftestFlipPlugin.handleAction({ state, player: players[0], action: 'h', fair });
  assert.equal(res.ok, true);
  assert.equal(res.finished, true);
  assert.equal(res.payoutPlan.length, 1);
  assert.equal(res.payoutPlan[0].amount, 100);

  // Verify commit-reveal matches 2P result
  const verified = verifyCommitment({
    serverSeed,
    seedHash,
    clientSeed: buildRoomClientSeed(room.roomId, [1, 2]),
    nonce: 0,
    max: 2,
  });
  assert.equal(verified.valid, true);
  const expectedOutcome = verified.value === 0 ? 'h' : 't';
  assert.equal(res.state.outcome, expectedOutcome);
  const expectedWinnerTgId = expectedOutcome === 'h' ? 1 : 2;
  assert.equal(res.payoutPlan[0].tgId, expectedWinnerTgId);

  // No further actions or buttons after settlement
  assert.equal(selftestFlipPlugin.getActionButtons({ state: res.state, player: players[0], room }).length, 0);
  assert.equal(selftestFlipPlugin.handleAction({ state: res.state, player: players[0], action: 't', fair }).ok, false);

  const timedOut = selftestFlipPlugin.handleTimeout({ state, timedOutTgId: 1, fair });
  assert.equal(timedOut.finished, true);
  assert.equal(timedOut.payoutPlan[0].tgId, 2);
  assert.equal(timedOut.payoutPlan[0].amount, 100);
});

test('_selftest_flip 1P solo determinism, win/loss payouts, widget data sanitization, and group summary', () => {
  const { serverSeed, seedHash } = createCommitment();
  const room = { roomId: 'solo0001', mode: 'solo', bet: 25, pot: 25, seedHash };
  const players = [{ tgId: 42, displayName: 'https://evil.test Alice', seat: 0 }];
  const clientSeed = buildRoomClientSeed(room.roomId, [42]);
  const fair = {
    nextInt: (max) => deriveInt(serverSeed, clientSeed, 0, max),
  };

  const expectedSide = deriveInt(serverSeed, clientSeed, 0, 2) === 0 ? 'h' : 't';
  const losingSide = expectedSide === 'h' ? 't' : 'h';

  const { state } = selftestFlipPlugin.createInitialState({ room, players, fair });

  // Winning pick pays 2 * bet
  const winRes = selftestFlipPlugin.handleAction({ state, player: players[0], action: expectedSide, fair });
  assert.equal(winRes.ok, true);
  assert.equal(winRes.finished, true);
  assert.equal(winRes.payoutPlan.length, 1);
  assert.equal(winRes.payoutPlan[0].tgId, 42);
  assert.equal(winRes.payoutPlan[0].amount, 50);

  // Losing pick pays 0
  const loseRes = selftestFlipPlugin.handleAction({ state, player: players[0], action: losingSide, fair });
  assert.equal(loseRes.ok, true);
  assert.equal(loseRes.finished, true);
  const totalPayout = loseRes.payoutPlan.reduce((sum, p) => sum + p.amount, 0);
  assert.equal(totalPayout, 0);

  // Widget data stays <= 1024 bytes and sanitizes URLs
  const widgetData = selftestFlipPlugin.formatWidgetData({
    state: winRes.state,
    player: players[0],
    room: { ...room, serverSeed },
  });
  const json = assertWidgetDataSize(widgetData);
  assert.equal(json.includes('https://evil.test'), false);

  // Group summary returns expected structure
  const summary = selftestFlipPlugin.formatGroupSummary({
    state: winRes.state,
    players,
    room,
  });
  assert.equal(typeof summary.title, 'string');
  assert.equal(Array.isArray(summary.lines), true);
  assert.ok(summary.lines.length > 0);
});
