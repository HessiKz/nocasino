import test from 'node:test';
import assert from 'node:assert/strict';
import { BotApiError, db } from 'sdk';
import { processedUpdates } from 'schema';
import { sanitizeWidgetText, escapeHtml, assertWidgetDataSize } from 'lib/sanitize';
import { safe, isBlocked, getBotUsername, sendCard, editCard, stripReplyMarkup } from 'lib/telegram';
import { claimUpdate, releaseUpdate, withUpdateClaim, pruneProcessed } from 'lib/idempotency';
import { resetTestEnv, apiCalls, setApiMock } from './helpers/sdk-mock.mjs';

test('sanitizeWidgetText strips URLs/control chars and escapeHtml escapes markup (Review Focus #1)', () => {
  const dirty = 'Play at https://evil.io/x t.me/scam www.bad.com <b>hi</b>\n\t!';
  const clean = sanitizeWidgetText(dirty, 40);
  assert.equal(/https?:|t\.me|www\./i.test(clean), false);
  assert.equal(clean.length <= 40, true);
  assert.equal(escapeHtml('<a & "b">'), '&lt;a &amp; &quot;b&quot;&gt;');
  assert.throws(() => assertWidgetDataSize({ x: 'a'.repeat(1025) }));

  // Bare domain/path and UTF-8 multi-byte boundary check
  const bare = sanitizeWidgetText('visit evil.example/promo now', 40);
  assert.equal(/evil\.example/i.test(bare), false);
  assert.throws(() => assertWidgetDataSize({ x: '🪙'.repeat(300) }));
  assert.equal(typeof assertWidgetDataSize({ ok: 1 }), 'string');
});

test('getBotUsername caches api.getMe in bot_meta; safe swallows benign 400 only', async () => {
  resetTestEnv();
  setApiMock('getMe', async () => ({ id: 99, username: 'nocasino_bot' }));
  assert.equal(await getBotUsername(), 'nocasino_bot');
  assert.equal(await getBotUsername(), 'nocasino_bot');
  assert.equal(apiCalls.filter((c) => c.method === 'getMe').length, 1);

  const benign = new BotApiError({ error_code: 400, description: 'Bad Request: message is not modified' }, 'editMessageText');
  assert.equal(await safe(async () => { throw benign; }), null);
  const cantEdit = new BotApiError({ error_code: 400, description: "Bad Request: message can't be edited" }, 'editMessageText');
  assert.equal(await safe(async () => { throw cantEdit; }), null);
  const rateErr = new BotApiError({ error_code: 429, description: 'Too Many Requests' }, 'sendMessage');
  await assert.rejects(() => safe(async () => { throw rateErr; }));

  const blockedErr = new BotApiError({ error_code: 403, description: 'Forbidden: bot was blocked by the user' }, 'sendMessage');
  assert.equal(isBlocked(blockedErr), true);
  assert.equal(isBlocked(benign), false);
});

test('sendCard falls back to HTML sendMessage if sendRichMessage fails', async () => {
  resetTestEnv();
  setApiMock('sendRichMessage', async () => { throw new BotApiError({ error_code: 400, description: 'unsupported' }, 'sendRichMessage'); });
  setApiMock('sendMessage', async () => ({ message_id: 77 }));
  const msg = await sendCard(-1001, { title: '<b>Lobby</b>', lines: ['Pot: 100'] });
  assert.equal(msg.message_id, 77);
  const call = apiCalls.find((c) => c.method === 'sendMessage');
  assert.equal(call.params.parse_mode, 'HTML');
  assert.equal(call.params.text.includes('&lt;b&gt;Lobby&lt;/b&gt;'), true);
});

test('editCard falls back to HTML editMessageText and stripReplyMarkup clears keyboard safely', async () => {
  resetTestEnv();
  setApiMock('editMessageText', async (params) => {
    if (params.rich_message) {
      throw new BotApiError({ error_code: 400, description: 'unsupported' }, 'editMessageText');
    }
    return { message_id: params.message_id };
  });
  const edited = await editCard(-1001, 77, { title: '<Title>', lines: ['Line 1'], footer: 'Foot' });
  assert.equal(edited.message_id, 77);
  const htmlCall = apiCalls.find((c) => c.method === 'editMessageText' && c.params.parse_mode === 'HTML');
  assert.ok(htmlCall);
  assert.equal(htmlCall.params.text.includes('&lt;Title&gt;'), true);

  setApiMock('editMessageReplyMarkup', async () => {
    throw new BotApiError({ error_code: 400, description: 'Bad Request: message is not modified' }, 'editMessageReplyMarkup');
  });
  await stripReplyMarkup(-1001, 77);
  assert.equal(apiCalls.some((c) => c.method === 'editMessageReplyMarkup'), true);
});

test('withUpdateClaim deduplicates update_id and honors commit guard on errors', async () => {
  resetTestEnv();
  let runs = 0;
  await withUpdateClaim({ update: { update_id: 500 } }, async () => { runs++; });
  await withUpdateClaim({ update: { update_id: 500 } }, async () => { runs++; });
  assert.equal(runs, 1);

  await assert.rejects(() =>
    withUpdateClaim({ update: { update_id: 501 } }, async (markCommitted) => {
      markCommitted();
      throw new Error('post-commit ui failure');
    }),
  );
  // Must NOT re-run because financial work was marked committed
  await withUpdateClaim({ update: { update_id: 501 } }, async () => { runs += 10; });
  assert.equal(runs, 1);

  // Pre-commit error releases claim so retry can run
  await assert.rejects(() =>
    withUpdateClaim({ update: { update_id: 502 } }, async () => {
      throw new Error('pre-commit transient failure');
    }),
  );
  await withUpdateClaim({ update: { update_id: 502 } }, async () => { runs++; });
  assert.equal(runs, 2);

  // pruneProcessed removes old claims only
  assert.equal(await claimUpdate(600, 100), true);
  assert.equal(await claimUpdate(601, 1000), true);
  await pruneProcessed(500, 1000);
  const remaining = await db.select().from(processedUpdates).all();
  const remainingIds = remaining.map((r) => r.updateId);
  assert.equal(remainingIds.includes(600), false);
  assert.equal(remainingIds.includes(601), true);
  await releaseUpdate(601);
  assert.equal(await claimUpdate(601, 1000), true);
});

test('sanitizeWidgetText neutralizes all check_state URL and link-markup patterns while keeping decimals', () => {
  const cases = [
    ['Play at t.me/scam <b>x</b>', 40, /t\.me|\/\//i],
    ['tg://resolve?domain=scam', 40, /tg:|\/\//i],
    ['Check //evil.com/path', 40, /evil\.com|\/\//i],
    ['javascript:alert(1)', 40, /javascript\s*:/i],
    ['<a href="x">click</a>', 40, /<\s*a\b|href\s*=/i],
    ['Visit example.com now', 40, /example\.com/i],
    ['Visit t.me/ now', 40, /t\.me|\//i],
  ];
  for (const [input, maxLen, forbidden] of cases) {
    const out = sanitizeWidgetText(input, maxLen);
    assert.equal(forbidden.test(out), false, `Expected "${out}" not to match ${forbidden}`);
    assert.equal(/<\s*a\b|href\s*=|\bjavascript\s*:|\/\//i.test(out), false, `Unsafe pattern in "${out}"`);
  }
  assert.equal(sanitizeWidgetText('Score 1.5x', 40), 'Score 1.5x');
});

test('sendCard and editCard rethrow BotApiError 5xx without HTML fallback', async () => {
  resetTestEnv();
  setApiMock('sendRichMessage', async () => {
    throw new BotApiError({ error_code: 500, description: 'Internal Server Error' }, 'sendRichMessage');
  });
  setApiMock('sendMessage', async () => ({ message_id: 88 }));
  await assert.rejects(
    () => sendCard(-1001, { title: 'Lobby', lines: ['Pot: 100'] }),
    (err) => err instanceof BotApiError && err.code === 500,
  );
  assert.equal(apiCalls.some((c) => c.method === 'sendMessage'), false);

  resetTestEnv();
  setApiMock('editMessageText', async (params) => {
    if (params.rich_message) {
      throw new BotApiError({ error_code: 502, description: 'Bad Gateway' }, 'editMessageText');
    }
    return { message_id: params.message_id };
  });
  await assert.rejects(
    () => editCard(-1001, 77, { title: 'Lobby', lines: ['Updated'] }),
    (err) => err instanceof BotApiError && err.code === 502,
  );
  assert.equal(apiCalls.filter((c) => c.method === 'editMessageText').length, 1);
});

test('withUpdateClaim preserves original error if releaseUpdate fails', async () => {
  resetTestEnv();
  const origDelete = db.delete.bind(db);
  db.delete = () => ({
    where() {
      return {
        async run() {
          throw new Error('db cleanup failure');
        },
      };
    },
  });
  try {
    await assert.rejects(
      () =>
        withUpdateClaim({ update: { update_id: 503 } }, async () => {
          throw new Error('original work failure');
        }),
      (err) => err.message === 'original work failure',
    );
  } finally {
    db.delete = origDelete;
  }
});
