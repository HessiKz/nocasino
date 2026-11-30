import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sha256Hex,
  generateServerSeed,
  createCommitment,
  buildRoomClientSeed,
  deriveUnitFloat,
  deriveInt,
  verifyCommitment,
} from 'lib/fairness';

test('pure-JS sha256Hex matches NIST FIPS 180-4 test vectors', () => {
  assert.equal(
    sha256Hex(''),
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  );
  assert.equal(
    sha256Hex('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
  // 56-byte (448-bit) 2-block NIST FIPS 180-4 vector
  assert.equal(
    sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'),
    '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
  );
  // 112-byte (896-bit) multi-block NIST FIPS 180-4 vector
  assert.equal(
    sha256Hex('abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu'),
    'cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1',
  );
  // Deterministic on UTF-8 multi-byte and ASCII inputs
  assert.equal(sha256Hex('nocasino:test:0'), sha256Hex('nocasino:test:0'));
  assert.equal(sha256Hex('nocasino:🎰:0'), sha256Hex('nocasino:🎰:0'));
  assert.notEqual(sha256Hex('nocasino:🎰:0'), sha256Hex('nocasino:🎲:0'));
});

test('generateServerSeed fails closed when CSPRNG is unavailable', () => {
  const originalDesc = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  try {
    Object.defineProperty(globalThis, 'crypto', {
      value: undefined,
      configurable: true,
    });
    assert.throws(() => generateServerSeed(), /CSPRNG unavailable/);
    assert.throws(() => createCommitment(), /CSPRNG unavailable/);

    Object.defineProperty(globalThis, 'crypto', {
      value: {},
      configurable: true,
    });
    assert.throws(() => generateServerSeed(), /CSPRNG unavailable/);
  } finally {
    if (originalDesc) {
      Object.defineProperty(globalThis, 'crypto', originalDesc);
    }
  }
});

test('commitment, canonical clientSeed, deterministic derivation, range, and verification', () => {
  const { serverSeed, seedHash } = createCommitment();
  assert.match(serverSeed, /^[0-9a-f]{64}$/);
  assert.match(seedHash, /^[0-9a-f]{64}$/);
  assert.equal(seedHash, sha256Hex(serverSeed));
  assert.notEqual(generateServerSeed(), serverSeed);

  // 64-bit numeric sorting without mutating caller array
  const ids = [7512345678, 42, 9007199254740991];
  assert.equal(buildRoomClientSeed('ab12cd34', ids), 'ab12cd34:42,7512345678,9007199254740991');
  assert.deepEqual(ids, [7512345678, 42, 9007199254740991]);
  assert.equal(buildRoomClientSeed('ab12cd34', [7512345678, 42]), 'ab12cd34:42,7512345678');

  const f = deriveUnitFloat(serverSeed, 'ab12cd34:42', 0);
  assert.equal(f >= 0 && f < 1, true);
  assert.equal(f, deriveUnitFloat(serverSeed, 'ab12cd34:42', 0));
  const expectedFloat = parseInt(sha256Hex(`${serverSeed}:ab12cd34:42:0`).slice(0, 13), 16) / 0x10000000000000;
  assert.equal(f, expectedFloat);

  const val = deriveInt(serverSeed, 'ab12cd34:42', 0, 2);
  assert.equal(val === 0 || val === 1, true);
  assert.equal(val, deriveInt(serverSeed, 'ab12cd34:42', 0, 2));

  assert.deepEqual(
    verifyCommitment({ serverSeed, seedHash, clientSeed: 'ab12cd34:42', nonce: 0, max: 2 }),
    { valid: true, value: val },
  );
  assert.equal(
    verifyCommitment({ serverSeed: '0'.repeat(64), seedHash, clientSeed: 'ab12cd34:42', nonce: 0, max: 2 }).valid,
    false,
  );

  // Uniform range check across 300 nonces for max=6
  const counts = new Array(6).fill(0);
  for (let nonce = 0; nonce < 300; nonce++) {
    const roll = deriveInt(serverSeed, 'ab12cd34:42', nonce, 6);
    assert.equal(Number.isInteger(roll) && roll >= 0 && roll < 6, true);
    counts[roll]++;
  }
  for (let i = 0; i < 6; i++) {
    assert.ok(counts[i] > 15, `expected bucket ${i} to be well-populated, got ${counts[i]}`);
  }

  // Invalid max checks
  assert.throws(() => deriveInt(serverSeed, 'c', 0, 0));
  assert.throws(() => deriveInt(serverSeed, 'c', 0, -3));
  assert.throws(() => deriveInt(serverSeed, 'c', 0, 1.5));
  assert.throws(() => deriveInt(serverSeed, 'c', 0, NaN));
});
