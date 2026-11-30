import test from 'node:test';
import assert from 'node:assert/strict';
import { db } from 'sdk';
import { eq } from 'sdk/db';
import { users, walletOps, ledgerEntries, rooms, roomPlayers } from 'schema';
import {
  ensureUser,
  getUser,
  applyCreditOp,
  reconcileAppliedOps,
  getRecentLedger,
  hasOpenRoom,
  claimDaily,
  isComebackEligible,
  prepareComeback,
  playComeback,
} from 'lib/wallet';
import { verifyCommitment } from 'lib/fairness';
import { resetTestEnv } from './helpers/sdk-mock.mjs';

test('ensureUser grants 1000 credits once, preserves hasStartedDm, and records signup ledger row', async () => {
  resetTestEnv();
  const r1 = await ensureUser({ tgId: 10, firstName: 'Alice', username: 'alice', startedDm: true });
  assert.equal(r1.created, true);
  assert.equal(r1.user.balance, 1000);
  assert.equal(r1.user.hasStartedDm, true);

  const r2 = await ensureUser({ tgId: 10, firstName: 'Alice2', username: 'alice2', startedDm: false });
  assert.equal(r2.created, false);
  assert.equal(r2.user.balance, 1000);
  assert.equal(r2.user.firstName, 'Alice2');
  assert.equal(r2.user.username, 'alice2');
  assert.equal(r2.user.hasStartedDm, true);

  const fetched = await getUser(10);
  assert.equal(fetched.tgId, 10);
  assert.equal(await getUser(999999), null);

  const rows = await getRecentLedger(10, 5);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, 'signup');
  assert.equal(rows[0].eligibility, 'promo');
  assert.equal(rows[0].delta, 1000);
  assert.equal(rows[0].balanceAfter, 1000);

  // Group-first user upgrades cleanly when starting DM later
  const g1 = await ensureUser({ tgId: 7512345678, firstName: 'BobGroup', startedDm: false });
  assert.equal(g1.created, true);
  assert.equal(g1.user.hasStartedDm, false);
  const g2 = await ensureUser({ tgId: 7512345678, firstName: 'BobGroup', startedDm: true });
  assert.equal(g2.created, false);
  assert.equal(g2.user.hasStartedDm, true);
});

test('applyCreditOp prevents negative balance, deduplicates opKey, tracks eligibility, and reconciles applied crash', async () => {
  resetTestEnv();
  await ensureUser({ tgId: 11, firstName: 'Bob', startedDm: true });

  // Invalid inputs throw
  await assert.rejects(() =>
    applyCreditOp({
      opKey: 'bad:zero', tgId: 11, delta: 0, kind: 'wager',
      eligibility: 'verifiable', refType: 'room', refId: 'r0',
    }),
  );
  await assert.rejects(() =>
    applyCreditOp({
      opKey: 'bad:kind', tgId: 11, delta: -10, kind: 'unknown',
      eligibility: 'verifiable', refType: 'room', refId: 'r0',
    }),
  );
  await assert.rejects(() =>
    applyCreditOp({
      opKey: 'bad:elig', tgId: 11, delta: -10, kind: 'wager',
      eligibility: 'cashable', refType: 'room', refId: 'r0',
    }),
  );

  // Overdraft blocked without negative balance
  const over = await applyCreditOp({
    opKey: 'wager:r1:11', tgId: 11, delta: -1500, kind: 'wager',
    eligibility: 'verifiable', refType: 'room', refId: 'r1',
  });
  assert.equal(over.ok, false);
  assert.equal(over.reason, 'insufficient_funds');
  assert.equal((await getUser(11)).balance, 1000);

  // Reusing failed opKey returns op_previously_failed
  const overRetry = await applyCreditOp({
    opKey: 'wager:r1:11', tgId: 11, delta: -500, kind: 'wager',
    eligibility: 'verifiable', refType: 'room', refId: 'r1',
  });
  assert.equal(overRetry.ok, false);
  assert.equal(overRetry.reason, 'op_previously_failed');

  // Successful debit + idempotent replay
  const d1 = await applyCreditOp({
    opKey: 'wager:r2:11', tgId: 11, delta: -400, kind: 'wager',
    eligibility: 'verifiable', refType: 'room', refId: 'r2',
  });
  const d2 = await applyCreditOp({
    opKey: 'wager:r2:11', tgId: 11, delta: -400, kind: 'wager',
    eligibility: 'verifiable', refType: 'room', refId: 'r2',
  });
  assert.equal(d1.ok, true);
  assert.equal(d1.idempotent, false);
  assert.equal(d1.balance, 600);
  assert.equal(d1.entry.eligibility, 'verifiable');
  assert.equal(d2.ok, true);
  assert.equal(d2.idempotent, true);
  assert.equal(d2.balance, 600);

  // Fun-only eligibility tracking
  const fun = await applyCreditOp({
    opKey: 'payout:fun:11', tgId: 11, delta: 50, kind: 'payout',
    eligibility: 'fun_only', refType: 'room', refId: 'rfun', note: 'Dice win',
  });
  assert.equal(fun.ok, true);
  assert.equal(fun.balance, 650);
  assert.equal(fun.entry.eligibility, 'fun_only');

  // Simulate mid-flight crash: users.balance already debited to 550 and wallet_ops stuck at status='applied' without ledger_entries row
  await db.update(users).set({ balance: 550 }).where(eq(users.tgId, 11)).run();
  await db.insert(walletOps).values({
    opKey: 'crash:op:11', tgId: 11, delta: -100, kind: 'wager', eligibility: 'verifiable',
    refType: 'room', refId: 'r3', status: 'applied', balanceAfter: 550, createdAt: 100,
  }).run();

  // Duplicate call on stuck 'applied' op self-heals without double-debiting
  const healedInline = await applyCreditOp({
    opKey: 'crash:op:11', tgId: 11, delta: -100, kind: 'wager',
    eligibility: 'verifiable', refType: 'room', refId: 'r3',
  });
  assert.equal(healedInline.ok, true);
  assert.equal(healedInline.idempotent, true);
  assert.equal(healedInline.balance, 550);
  assert.equal((await getUser(11)).balance, 550);

  // Another stuck 'applied' op healed explicitly via reconcileAppliedOps
  await db.update(users).set({ balance: 450 }).where(eq(users.tgId, 11)).run();
  await db.insert(walletOps).values({
    opKey: 'crash:op2:11', tgId: 11, delta: -100, kind: 'wager', eligibility: 'verifiable',
    refType: 'room', refId: 'r4', status: 'applied', balanceAfter: 450, createdAt: 101,
  }).run();
  const healed = await reconcileAppliedOps(11);
  assert.equal(healed, 1);
  assert.equal((await getUser(11)).balance, 450);
  const ledger = await db.select().from(ledgerEntries).where(eq(ledgerEntries.opKey, 'crash:op2:11')).get();
  assert.equal(ledger.balanceAfter, 450);
  assert.equal((await db.select().from(walletOps).where(eq(walletOps.opKey, 'crash:op2:11')).get()).status, 'committed');

  // Pending op returns op_in_progress
  await db.insert(walletOps).values({
    opKey: 'pending:op:11', tgId: 11, delta: -10, kind: 'wager', eligibility: 'verifiable',
    refType: 'room', refId: 'r5', status: 'pending', balanceAfter: null, createdAt: 102,
  }).run();
  const inflight = await applyCreditOp({
    opKey: 'pending:op:11', tgId: 11, delta: -10, kind: 'wager',
    eligibility: 'verifiable', refType: 'room', refId: 'r5',
  });
  assert.equal(inflight.ok, false);
  assert.equal(inflight.reason, 'op_in_progress');

  // Banned user blocked unless allowBanned: true
  await db.update(users).set({ isBanned: true, banReason: 'test' }).where(eq(users.tgId, 11)).run();
  const bannedOp = await applyCreditOp({
    opKey: 'banned:op:11', tgId: 11, delta: 100, kind: 'admin_credit',
    eligibility: 'promo', refType: 'admin', refId: 'a1',
  });
  assert.equal(bannedOp.ok, false);
  assert.equal(bannedOp.reason, 'banned');

  const allowedBanned = await applyCreditOp({
    opKey: 'banned:allow:11', tgId: 11, delta: 100, kind: 'admin_credit',
    eligibility: 'promo', refType: 'admin', refId: 'a1', allowBanned: true,
  });
  assert.equal(allowedBanned.ok, true);
  assert.equal(allowedBanned.balance, 550);

  // Unknown user returns user_not_found
  const missingUser = await applyCreditOp({
    opKey: 'missing:op:999', tgId: 999, delta: 100, kind: 'admin_credit',
    eligibility: 'promo', refType: 'admin', refId: 'a2',
  });
  assert.equal(missingUser.ok, false);
  assert.equal(missingUser.reason, 'user_not_found');
});

test('claimDaily grants once per UTC day and resets on next UTC day', async () => {
  resetTestEnv();
  await ensureUser({ tgId: 12, firstName: 'Cara', startedDm: true });
  const day1 = Date.UTC(2026, 10, 30, 10, 0, 0);
  const c1 = await claimDaily(12, day1);
  assert.equal(c1.ok, true);
  assert.equal(c1.amount, 200);
  assert.equal(c1.balance, 1200);
  assert.equal(c1.day, '2026-11-30');
  assert.equal((await getUser(12)).dailyClaimDay, '2026-11-30');

  const c2 = await claimDaily(12, day1 + 60_000);
  assert.equal(c2.ok, false);
  assert.equal(c2.reason, 'already_claimed');
  assert.equal(c2.day, '2026-11-30');

  const day2 = Date.UTC(2026, 11, 1, 0, 0, 1);
  const c3 = await claimDaily(12, day2);
  assert.equal(c3.ok, true);
  assert.equal(c3.balance, 1400);
  assert.equal(c3.day, '2026-12-01');
});

test('comeback round enforces balance === 0, 0 open rooms, 6h cooldown, pre-commits seedHash, and pays 150 or 50', async () => {
  resetTestEnv();
  await ensureUser({ tgId: 13, firstName: 'Dan', startedDm: true });
  const nowSec = 1_796_000_000;

  // Non-zero balance is ineligible
  assert.equal(await isComebackEligible(await getUser(13), nowSec), false);
  assert.deepEqual(await prepareComeback(13, nowSec), { eligible: false });

  // Drain to 0
  await applyCreditOp({
    opKey: 'drain:13', tgId: 13, delta: -1000, kind: 'wager',
    eligibility: 'verifiable', refType: 'room', refId: 'd',
  });

  // Open room blocks comeback eligibility
  await db.insert(rooms).values({
    roomId: 'open1234', gameId: '_selftest_flip', mode: 'solo', hostTgId: 13,
    lobbyChatId: 13, bet: 10, pot: 10, playerCount: 1, status: 'active',
    createdAt: nowSec, updatedAt: nowSec,
  }).run();
  await db.insert(roomPlayers).values({
    roomId: 'open1234', tgId: 13, displayName: 'Dan', seat: 0,
    seatStatus: 'joined', wager: 10, joinedAt: nowSec,
  }).run();
  assert.equal(await hasOpenRoom(13), true);
  assert.equal(await isComebackEligible(await getUser(13), nowSec), false);
  assert.equal((await playComeback(13, 'h', nowSec)).reason, 'open_room');

  // Settled room no longer blocks comeback
  await db.update(rooms).set({ status: 'settled' }).where(eq(rooms.roomId, 'open1234')).run();
  assert.equal(await hasOpenRoom(13), false);

  // Pre-commit seedHash before pick (idempotent across refreshes)
  const prep1 = await prepareComeback(13, nowSec);
  const prep2 = await prepareComeback(13, nowSec + 1);
  assert.equal(prep1.eligible, true);
  assert.equal(prep1.seedHash.length, 64);
  assert.equal(prep2.seedHash, prep1.seedHash);

  // Resolve comeback
  const res = await playComeback(13, 'h', nowSec + 5);
  assert.equal(res.ok, true);
  assert.equal(res.seedHash, prep1.seedHash);
  const verified = verifyCommitment({
    serverSeed: res.serverSeed,
    seedHash: res.seedHash,
    clientSeed: res.clientSeed,
    nonce: 0,
    max: 2,
  });
  assert.equal(verified.valid, true);
  assert.equal(res.outcome, verified.value === 0 ? 'h' : 't');
  assert.equal(res.won, res.outcome === 'h');
  assert.equal(res.reward, res.won ? 150 : 50);
  assert.equal(res.balance, res.reward);

  const afterUser = await getUser(13);
  assert.equal(afterUser.comebackSeed, null);
  assert.equal(afterUser.comebackSeedHash, null);
  assert.equal(afterUser.comebackAt, nowSec + 5);

  // Cooldown blocks immediate second comeback even if drained again
  await applyCreditOp({
    opKey: 'drain2:13', tgId: 13, delta: -res.reward, kind: 'wager',
    eligibility: 'verifiable', refType: 'room', refId: 'd2',
  });
  const blocked = await playComeback(13, 't', nowSec + 60);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'cooldown');

  // After 6h cooldown expires, eligible again
  const laterSec = nowSec + 5 + 21600;
  const prepLater = await prepareComeback(13, laterSec);
  assert.equal(prepLater.eligible, true);
  assert.notEqual(prepLater.seedHash, prep1.seedHash);
  const resLater = await playComeback(13, 't', laterSec + 1);
  assert.equal(resLater.ok, true);
});
