import { db } from 'sdk';
import { eq, and, inArray, desc, sql } from 'sdk/db';
import { users, walletOps, ledgerEntries, rooms, roomPlayers } from 'schema';
import {
  START_BALANCE,
  DAILY_AMOUNT,
  COMEBACK_WIN_AMOUNT,
  COMEBACK_CONSOLATION_AMOUNT,
  COMEBACK_COOLDOWN_SEC,
} from 'lib/config';
import { createCommitment, deriveInt } from 'lib/fairness';

const ALLOWED_KINDS = new Set([
  'signup',
  'daily',
  'comeback',
  'wager',
  'payout',
  'refund',
  'admin_credit',
  'admin_debit',
]);

const ALLOWED_ELIGIBILITY = new Set(['verifiable', 'fun_only', 'promo']);

export async function getUser(tgId) {
  return await db.select().from(users).where(eq(users.tgId, tgId)).get();
}

async function finishAppliedOp(op) {
  const inserted = await db
    .insert(ledgerEntries)
    .values({
      opKey: op.opKey,
      tgId: op.tgId,
      delta: op.delta,
      balanceAfter: op.balanceAfter,
      kind: op.kind,
      eligibility: op.eligibility,
      refType: op.refType,
      refId: op.refId,
      actorId: op.actorId ?? null,
      note: op.note ?? '',
      createdAt: op.createdAt,
    })
    .onConflictDoNothing({ target: ledgerEntries.opKey })
    .returning()
    .run();

  let entry = inserted[0] ?? null;
  if (!entry) {
    entry = await db
      .select()
      .from(ledgerEntries)
      .where(eq(ledgerEntries.opKey, op.opKey))
      .get();
  }

  await db
    .update(walletOps)
    .set({ status: 'committed' })
    .where(and(eq(walletOps.opKey, op.opKey), eq(walletOps.status, 'applied')))
    .run();

  return {
    entry,
    balance: entry ? entry.balanceAfter : op.balanceAfter,
  };
}

export async function reconcileAppliedOps(tgId) {
  const stuck = await db
    .select()
    .from(walletOps)
    .where(and(eq(walletOps.tgId, tgId), eq(walletOps.status, 'applied')))
    .all();

  let healed = 0;
  for (const op of stuck) {
    if (op.balanceAfter == null) continue;
    await finishAppliedOp(op);
    healed++;
  }
  return healed;
}

export async function applyCreditOp({
  opKey,
  tgId,
  delta,
  kind,
  eligibility,
  refType,
  refId,
  actorId = null,
  note = '',
  allowBanned = false,
}) {
  if (!opKey || typeof opKey !== 'string') {
    throw new Error('Invalid opKey');
  }
  if (!Number.isSafeInteger(delta) || delta === 0) {
    throw new Error(`Invalid credit delta: ${delta}`);
  }
  if (!ALLOWED_KINDS.has(kind)) {
    throw new Error(`Invalid credit kind: ${kind}`);
  }
  if (!ALLOWED_ELIGIBILITY.has(eligibility)) {
    throw new Error(`Invalid eligibility: ${eligibility}`);
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const safeNote = note == null ? '' : String(note);

  const claimed = await db
    .insert(walletOps)
    .values({
      opKey,
      tgId,
      delta,
      kind,
      eligibility,
      refType,
      refId,
      actorId,
      note: safeNote,
      status: 'pending',
      balanceAfter: null,
      createdAt: nowSec,
    })
    .onConflictDoNothing({ target: walletOps.opKey })
    .returning()
    .run();

  if (claimed.length === 0) {
    const existing = await db
      .select()
      .from(walletOps)
      .where(eq(walletOps.opKey, opKey))
      .get();

    if (!existing) {
      return { ok: false, reason: 'op_in_progress' };
    }
    if (existing.status === 'committed') {
      const entry = await db
        .select()
        .from(ledgerEntries)
        .where(eq(ledgerEntries.opKey, opKey))
        .get();
      if (entry) {
        return { ok: true, idempotent: true, entry, balance: entry.balanceAfter };
      }
      return { ok: true, idempotent: true, entry: null, balance: existing.balanceAfter };
    }
    if (existing.status === 'applied') {
      const healed = await finishAppliedOp(existing);
      return { ok: true, idempotent: true, entry: healed.entry, balance: healed.balance };
    }
    if (existing.status === 'pending') {
      return { ok: false, reason: 'op_in_progress' };
    }
    return { ok: false, reason: 'op_previously_failed' };
  }

  const conditions = [eq(users.tgId, tgId)];
  if (!allowBanned) {
    conditions.push(eq(users.isBanned, false));
  }
  if (delta < 0) {
    conditions.push(sql`${users.balance} + ${delta} >= 0`);
  }

  const updated = await db
    .update(users)
    .set({
      balance: sql`${users.balance} + ${delta}`,
      updatedAt: nowSec,
    })
    .where(and(...conditions))
    .returning()
    .run();

  if (updated.length === 0) {
    await db
      .update(walletOps)
      .set({ status: 'failed' })
      .where(eq(walletOps.opKey, opKey))
      .run();

    const user = await getUser(tgId);
    if (!user) return { ok: false, reason: 'user_not_found' };
    if (!allowBanned && user.isBanned) return { ok: false, reason: 'banned' };
    return { ok: false, reason: 'insufficient_funds' };
  }

  const newBalance = updated[0].balance;
  await db
    .update(walletOps)
    .set({ status: 'applied', balanceAfter: newBalance })
    .where(eq(walletOps.opKey, opKey))
    .run();

  const { entry } = await finishAppliedOp({
    opKey,
    tgId,
    delta,
    kind,
    eligibility,
    refType,
    refId,
    actorId,
    note: safeNote,
    balanceAfter: newBalance,
    createdAt: nowSec,
  });

  return { ok: true, idempotent: false, entry, balance: newBalance };
}

export async function ensureUser({ tgId, firstName, username = null, startedDm = false }) {
  const nowSec = Math.floor(Date.now() / 1000);
  const safeName = firstName ? String(firstName) : 'Player';
  const safeUsername = username ? String(username) : null;

  const inserted = await db
    .insert(users)
    .values({
      tgId,
      firstName: safeName,
      username: safeUsername,
      balance: 0,
      hasStartedDm: Boolean(startedDm),
      createdAt: nowSec,
      updatedAt: nowSec,
    })
    .onConflictDoNothing({ target: users.tgId })
    .returning()
    .run();

  const created = inserted.length > 0;
  if (!created) {
    const patch = {
      firstName: safeName,
      username: safeUsername,
      updatedAt: nowSec,
    };
    if (startedDm) {
      patch.hasStartedDm = true;
    }
    await db.update(users).set(patch).where(eq(users.tgId, tgId)).run();
  }

  await applyCreditOp({
    opKey: `signup:${tgId}`,
    tgId,
    delta: START_BALANCE,
    kind: 'signup',
    eligibility: 'promo',
    refType: 'system',
    refId: 'welcome',
    note: 'Welcome bonus',
    allowBanned: true,
  });

  const user = await getUser(tgId);
  return { user, created };
}

export async function getRecentLedger(tgId, limit = 5) {
  await reconcileAppliedOps(tgId);
  return await db
    .select()
    .from(ledgerEntries)
    .where(eq(ledgerEntries.tgId, tgId))
    .orderBy(desc(ledgerEntries.id))
    .limit(limit)
    .all();
}

export async function hasOpenRoom(tgId) {
  const seated = await db
    .select({ roomId: roomPlayers.roomId })
    .from(roomPlayers)
    .where(eq(roomPlayers.tgId, tgId))
    .all();
  if (seated.length === 0) return false;

  for (let i = 0; i < seated.length; i += 200) {
    const chunk = seated.slice(i, i + 200).map((r) => r.roomId);
    const open = await db
      .select({ roomId: rooms.roomId })
      .from(rooms)
      .where(and(inArray(rooms.roomId, chunk), inArray(rooms.status, ['lobby', 'active'])))
      .limit(1)
      .get();
    if (open) return true;
  }
  return false;
}

export async function claimDaily(tgId, nowMs = Date.now()) {
  const day = new Date(nowMs).toISOString().slice(0, 10);
  const res = await applyCreditOp({
    opKey: `daily:${tgId}:${day}`,
    tgId,
    delta: DAILY_AMOUNT,
    kind: 'daily',
    eligibility: 'promo',
    refType: 'system',
    refId: day,
    note: 'Daily bonus',
  });

  if (!res.ok) {
    return { ok: false, reason: res.reason, day };
  }
  if (res.idempotent) {
    return { ok: false, reason: 'already_claimed', day };
  }

  await db
    .update(users)
    .set({
      dailyClaimDay: day,
      updatedAt: Math.floor(nowMs / 1000),
    })
    .where(eq(users.tgId, tgId))
    .run();

  return { ok: true, amount: DAILY_AMOUNT, balance: res.balance, day };
}

export async function isComebackEligible(user, nowSec = Math.floor(Date.now() / 1000)) {
  if (!user || user.isBanned || user.balance !== 0) {
    return false;
  }
  if (nowSec - (user.comebackAt || 0) < COMEBACK_COOLDOWN_SEC) {
    return false;
  }
  if (await hasOpenRoom(user.tgId)) {
    return false;
  }
  return true;
}

export async function prepareComeback(tgId, nowSec = Math.floor(Date.now() / 1000)) {
  const user = await getUser(tgId);
  if (!(await isComebackEligible(user, nowSec))) {
    return { eligible: false };
  }
  if (user.comebackSeed && user.comebackSeedHash) {
    return { eligible: true, seedHash: user.comebackSeedHash };
  }

  const { serverSeed, seedHash } = createCommitment();
  const updated = await db
    .update(users)
    .set({
      comebackSeed: serverSeed,
      comebackSeedHash: seedHash,
      updatedAt: nowSec,
    })
    .where(and(eq(users.tgId, tgId), sql`${users.comebackSeed} IS NULL`))
    .returning()
    .run();

  if (updated.length > 0) {
    return { eligible: true, seedHash };
  }
  const refreshed = await getUser(tgId);
  if (refreshed?.comebackSeedHash) {
    return { eligible: true, seedHash: refreshed.comebackSeedHash };
  }
  return { eligible: false };
}

export async function playComeback(tgId, pick, nowSec = Math.floor(Date.now() / 1000)) {
  if (pick !== 'h' && pick !== 't') {
    return { ok: false, reason: 'invalid_pick' };
  }

  const user = await getUser(tgId);
  if (!user) return { ok: false, reason: 'user_not_found' };
  if (user.isBanned) return { ok: false, reason: 'banned' };
  if (user.balance !== 0) return { ok: false, reason: 'non_zero_balance' };
  if (nowSec - (user.comebackAt || 0) < COMEBACK_COOLDOWN_SEC) {
    return { ok: false, reason: 'cooldown' };
  }
  if (await hasOpenRoom(tgId)) {
    return { ok: false, reason: 'open_room' };
  }

  let serverSeed = user.comebackSeed;
  let seedHash = user.comebackSeedHash;
  if (!serverSeed || !seedHash) {
    const prep = await prepareComeback(tgId, nowSec);
    if (!prep.eligible) {
      return { ok: false, reason: 'not_eligible' };
    }
    const refreshed = await getUser(tgId);
    serverSeed = refreshed?.comebackSeed;
    seedHash = refreshed?.comebackSeedHash;
    if (!serverSeed || !seedHash) {
      return { ok: false, reason: 'not_eligible' };
    }
  }

  const bucket = Math.floor(nowSec / COMEBACK_COOLDOWN_SEC);
  const clientSeed = `${tgId}:${pick}:${bucket}`;
  const outcome = deriveInt(serverSeed, clientSeed, 0, 2) === 0 ? 'h' : 't';
  const won = outcome === pick;
  const reward = won ? COMEBACK_WIN_AMOUNT : COMEBACK_CONSOLATION_AMOUNT;

  const credit = await applyCreditOp({
    opKey: `comeback:${tgId}:${bucket}`,
    tgId,
    delta: reward,
    kind: 'comeback',
    eligibility: 'promo',
    refType: 'system',
    refId: String(bucket),
    note: won ? 'Comeback win' : 'Comeback bonus',
  });

  if (!credit.ok) {
    return { ok: false, reason: credit.reason };
  }
  if (credit.idempotent) {
    return { ok: false, reason: 'cooldown' };
  }

  await db
    .update(users)
    .set({
      comebackAt: nowSec,
      comebackSeed: null,
      comebackSeedHash: null,
      updatedAt: nowSec,
    })
    .where(eq(users.tgId, tgId))
    .run();

  return {
    ok: true,
    won,
    pick,
    outcome,
    reward,
    serverSeed,
    seedHash,
    clientSeed,
    balance: credit.balance,
  };
}
