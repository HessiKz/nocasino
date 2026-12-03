import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  registerGame,
  getGame,
  validateActionButtons,
  clearRegistryForTest,
} from 'lib/games/registry';
import {
  safePlugin,
  TOTAL_DIALS,
  VAULTS,
  calcSafeMultiplier,
  generateLocks,
} from 'lib/games/safe';
import { ensureBuiltinGames } from 'lib/actions';
import { assertWidgetDataSize } from 'lib/sanitize';
import { createCommitment, buildRoomClientSeed, deriveInt } from 'lib/fairness';
import { HTML as SAFE_HTML, ZLIB_BYTES } from 'lib/widgets/safe';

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

test('safePlugin registers cleanly with required metadata and compiled widget budget', () => {
  clearRegistryForTest();
  ensureBuiltinGames();


  const g = getGame('safe');
  assert.ok(g);
  assert.equal(g.id, 'safe');
  assert.equal(g.name, 'Crack the Safe');
  assert.equal(g.emoji, '🔐');
  assert.equal(g.kind, 'widget');
  assert.equal(g.cashoutEligible, true);
  assert.equal(g.hidden, false);
  assert.equal(g.minPlayers, 1);
  assert.equal(g.maxPlayers, 1);
  assert.equal(g.minBet, 10);
  assert.equal(g.maxBet, 100);
  assert.equal(g.turnTimeoutSec, 90);
  assert.equal(g.widgetHtml, SAFE_HTML);
  assert.equal(ZLIB_BYTES <= 3800, true);
  assert.equal(TOTAL_DIALS, 4);
  assert.deepEqual(VAULTS, {
    bronze: { label: 'Bronze', pins: 4, alarms: 1 },
    steel: { label: 'Steel', pins: 4, alarms: 2 },
    titan: { label: 'Titanium', pins: 5, alarms: 3 },
  });
});

test('calcSafeMultiplier computes exact 97% RTP multipliers for vaults', () => {
  assert.equal(calcSafeMultiplier('bronze', 0), 1.0);
  assert.equal(calcSafeMultiplier('steel', -1), 1.0);

  // Bronze: pins=4, alarms=1 -> surv = 3/4 = 0.75
  // l1: 0.97 / 0.75 = 1.293 -> 1.29
  // l4: 0.97 / (0.75^4) = 3.065 -> 3.06
  assert.deepEqual(
    [1, 2, 3, 4].map((l) => calcSafeMultiplier('bronze', l)),
    [1.29, 1.72, 2.29, 3.06],
  );

  // Steel: pins=4, alarms=2 -> surv = 2/4 = 0.5
  // l1: 0.97 / 0.5 = 1.94
  // l4: 0.97 / 0.0625 = 15.52
  assert.deepEqual(
    [1, 2, 3, 4].map((l) => calcSafeMultiplier('steel', l)),
    [1.94, 3.88, 7.76, 15.52],
  );

  // Titan: pins=5, alarms=3 -> surv = 2/5 = 0.4
  // l4: 0.97 / (0.4^4) = 37.89
  assert.deepEqual(
    [1, 2, 3, 4].map((l) => calcSafeMultiplier('titan', l)),
    [2.42, 6.06, 15.15, 37.89],
  );
});

test('generateLocks produces 4 deterministic lock rings of unique sorted alarm notches via fair.nextInt', () => {
  const { serverSeed } = createCommitment();
  const clientSeed = buildRoomClientSeed('sf000001', [101]);

  const runOnce = (vaultKey) => {
    let nonce = 0;
    const fair = { nextInt: (max) => deriveInt(serverSeed, clientSeed, nonce++, max) };
    return generateLocks(vaultKey, fair);
  };

  for (const vaultKey of ['bronze', 'steel', 'titan']) {
    const cfg = VAULTS[vaultKey];
    const locks = runOnce(vaultKey);
    assert.equal(locks.length, 4);
    for (const ring of locks) {
      assert.equal(ring.length, cfg.alarms);
      assert.equal(new Set(ring).size, cfg.alarms);
      for (let i = 0; i < ring.length; i++) {
        assert.equal(Number.isInteger(ring[i]) && ring[i] >= 1 && ring[i] <= cfg.pins, true);
        if (i > 0) assert.equal(ring[i] > ring[i - 1], true);
      }
    }
  }
});

test('safePlugin setup -> pick dials -> cashout or alarm flow and widget safety', () => {
  const room = {
    roomId: 'sf000002',
    mode: 'solo',
    bet: 20,
    pot: 20,
    seedHash: 'a'.repeat(64),
    serverSeed: 's'.repeat(64),
    status: 'active',
  };
  const player = { tgId: 101, displayName: 'Safecracker', seat: 0 };
  const clientSeed = buildRoomClientSeed(room.roomId, [101]);
  let nonce = 0;
  const fair = { nextInt: (max) => deriveInt('seed_safe_1', clientSeed, nonce++, max) };

  const init = safePlugin.createInitialState({ room, players: [player], fair });
  assert.equal(init.state.phase, 'setup');
  assert.equal(init.state.settled, false);

  const setupBtns = safePlugin.getActionButtons({ state: init.state, player });
  validateActionButtons(setupBtns);
  assert.equal(setupBtns.length, 1);
  assert.deepEqual(setupBtns[0].map((b) => b.action), ['v:bronze', 'v:steel', 'v:titan']);
  assert.deepEqual(setupBtns[0].map((b) => b.style), ['success', 'primary', 'danger']);

  // Pick vault bronze
  const s2 = safePlugin.handleAction({ state: init.state, player, action: 'v:bronze', fair });
  assert.equal(s2.state.phase, 'play');
  assert.equal(s2.state.vt, 'bronze');
  assert.equal(s2.state.locks.length, 4);
  assert.deepEqual(safePlugin.getActionButtons({ state: s2.state, player }), []);

  // Widget format and size validation before settling
  const widgetData = safePlugin.formatWidgetData({ state: s2.state, room, player });
  assert.deepEqual(widgetData.al, []); // Secret alarms hidden while active!
  assertWidgetValid(SAFE_HTML, widgetData, 'safe setup play');

  // Pick dial 1 (safe pin)
  const safePin1 = [1, 2, 3, 4].find((p) => !s2.state.locks[0].includes(p));
  const s3 = safePlugin.handleAction({ state: s2.state, player, action: `p:${safePin1}`, fair });
  assert.equal(s3.ok, true);
  assert.equal(s3.state.dial, 1);
  assert.deepEqual(safePlugin.getActionButtons({ state: s3.state, player }), []);
  const wd3 = safePlugin.formatWidgetData({ state: s3.state, room, player });
  assertWidgetValid(SAFE_HTML, wd3, 'safe dial 1');

  // Cashout settles and returns [] buttons
  const cash = safePlugin.handleAction({ state: s3.state, player, action: 'cashout', fair });
  assert.equal(cash.ok, true);
  assert.equal(cash.finished, true);
  assert.equal(cash.state.settled, true);
  assert.deepEqual(safePlugin.getActionButtons({ state: cash.state, player }), []);
  const wdSettled = safePlugin.formatWidgetData({ state: cash.state, room: { ...room, status: 'settled' }, player });
  assertWidgetValid(SAFE_HTML, wdSettled, 'safe settled');
});
