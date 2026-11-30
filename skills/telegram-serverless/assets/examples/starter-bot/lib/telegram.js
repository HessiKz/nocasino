// lib/telegram.js — small Bot API hardening helpers.
import { api, BotApiError } from 'sdk';

const BENIGN_400 = [
  'message is not modified',
  'message to delete not found',
  'message to edit not found',
  'query is too old',
  "message can't be deleted",
];

function isBotApiError(e) {
  return e instanceof BotApiError || (e && typeof e.code === 'number' && 'description' in e);
}

/**
 * Run a Bot API call, tolerating known-benign 400s. Other errors (including 429) are
 * logged without bodies and rethrown so the handler fails visibly.
 */
export async function safe(call) {
  try {
    return await call();
  } catch (e) {
    if (!isBotApiError(e)) throw e;
    const description = (e.description ?? '').toLowerCase();
    if (e.code === 400 && BENIGN_400.some((s) => description.includes(s))) return undefined;
    if (e.code === 429) {
      // Timers are undocumented in the runtime; do not spin-wait here.
      console.warn('rate limited', { method: e.method, retryAfter: e.parameters?.retry_after });
    }
    throw e;
  }
}

/** True when the user blocked the bot or the bot was removed from the chat. */
export function isBlocked(e) {
  return isBotApiError(e) && e.code === 403;
}

/** Split long text at paragraph boundaries below the 4096-character limit. */
export function chunkText(text, max = 4000) {
  const out = [];
  let rest = String(text ?? '');
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n\n', max);
    if (cut < max * 0.5) cut = rest.lastIndexOf('\n', max);
    if (cut < max * 0.5) cut = max;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}

/** Send text, chunked. `extra` is merged into every sendMessage call. */
export async function reply(chatId, text, extra = {}) {
  let last;
  for (const part of chunkText(text)) {
    last = await safe(() => api.sendMessage({ chat_id: chatId, text: part, ...extra }));
  }
  return last;
}
