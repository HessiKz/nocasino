import test from 'node:test';
import assert from 'node:assert/strict';
import { db } from 'sdk';
import { eq } from 'sdk/db';
import { users, ledgerEntries, groupMembers, rooms } from 'schema';
import { START_BALANCE, DAILY_AMOUNT, COMEBACK_COOLDOWN_SEC, BOOTSTRAP_ADMIN_IDS } from 'lib/config';
import { resetTestEnv } from './helpers/sdk-mock.mjs';

test('config constants match spec', () => {
  assert.equal(START_BALANCE, 1000);
  assert.equal(DAILY_AMOUNT, 200);
  assert.equal(COMEBACK_COOLDOWN_SEC, 21600);
  assert.deepEqual(BOOTSTRAP_ADMIN_IDS, [564873641]);
});

test('schema enforces CHECK(balance >= 0), 64-bit IDs, and negative supergroup IDs', async () => {
  resetTestEnv();
  const bigUser = 7512345678;
  const supergroup = -1001987654321;
  await db.insert(users).values({
    tgId: bigUser, firstName: 'Big', balance: 100, hasStartedDm: true,
    isBanned: false, createdAt: 1, updatedAt: 1,
  }).run();
  const row = await db.select().from(users).where(eq(users.tgId, bigUser)).get();
  assert.equal(row.tgId, bigUser);
  assert.equal(row.hasStartedDm, true);

  await assert.rejects(
    () => db.update(users).set({ balance: -1 }).where(eq(users.tgId, bigUser)).run(),
  );

  await db.insert(groupMembers).values({ chatId: supergroup, tgId: bigUser, lastSeenAt: 10 }).run();
  const gm = await db.select().from(groupMembers).where(eq(groupMembers.chatId, supergroup)).get();
  assert.equal(gm.chatId, supergroup);

  await assert.rejects(
    () => db.insert(ledgerEntries).values({
      opKey: 'bad', tgId: bigUser, delta: 0, balanceAfter: 100,
      kind: 'signup', eligibility: 'promo', refType: 'system', refId: 'x', createdAt: 1,
    }).run(),
  );
  assert.ok(rooms);
});
