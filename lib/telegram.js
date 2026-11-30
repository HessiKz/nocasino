import { api, db, BotApiError } from 'sdk';
import { eq } from 'sdk/db';
import { botMeta } from 'schema';
import { escapeHtml } from 'lib/sanitize';

const BENIGN_400 = [
  'message is not modified',
  'message to delete not found',
  'message to edit not found',
  'query is too old',
  "message can't be deleted",
  "message can't be edited",
];

function isBotApiError(err) {
  return Boolean(
    err && (err instanceof BotApiError || (typeof err.code === 'number' && 'description' in err)),
  );
}

export async function safe(fn) {
  try {
    return await fn();
  } catch (err) {
    if (!isBotApiError(err)) throw err;
    const description = String(err.description ?? '').toLowerCase();
    if (err.code === 400 && BENIGN_400.some((s) => description.includes(s))) {
      return null;
    }
    if (err.code === 429) {
      console.warn('rate limited', { method: err.method, retryAfter: err.parameters?.retry_after });
    }
    throw err;
  }
}

export function isBlocked(err) {
  return isBotApiError(err) && err.code === 403;
}

const UNEDITABLE_400 = [
  'message to edit not found',
  "message can't be edited",
  'message_id_invalid',
  'message identifier is not specified',
  'message to delete not found',
];

export function isNotModifiedError(err) {
  if (!isBotApiError(err) || err.code !== 400) return false;
  return String(err.description ?? '').toLowerCase().includes('message is not modified');
}

export function isMissingOrUneditable(err) {
  if (!isBotApiError(err) || err.code !== 400) return false;
  const desc = String(err.description ?? '').toLowerCase();
  return UNEDITABLE_400.some((s) => desc.includes(s));
}

export function isWidgetNotAllowed(err) {
  if (!isBotApiError(err) || err.code !== 400) return false;
  return String(err.description ?? '').toUpperCase().includes('INPUT_MEDIA_WIDGET_NOT_ALLOWED');
}

export function isWidgetEditFallbackable(err) {
  if (!isBotApiError(err) || err.code !== 400) return false;
  const desc = String(err.description ?? '');
  const lower = desc.toLowerCase();
  if (lower.includes('message is not modified')) {
    return false;
  }
  return (
    lower.includes('input_media_widget_not_allowed') ||
    lower.includes('message_id_invalid') ||
    lower.includes('message with widget to edit not found') ||
    /widget|media/i.test(desc)
  );
}

export async function getBotUsername() {
  const cached = await db.select().from(botMeta).where(eq(botMeta.key, 'bot_username')).get();
  if (cached?.value) return cached.value;

  const me = await api.getMe();
  const username = me?.username ? String(me.username) : '';
  if (!username) {
    throw new Error('Bot username unavailable from getMe');
  }
  const nowSec = Math.floor(Date.now() / 1000);
  await db
    .insert(botMeta)
    .values({ key: 'bot_username', value: username, updatedAt: nowSec })
    .onConflictDoUpdate({
      target: botMeta.key,
      set: { value: username, updatedAt: nowSec },
    })
    .run();
  return username;
}

function buildCardPayloads({ title, lines = [], footer } = {}) {
  const blocks = [];
  const htmlParts = [];

  if (title) {
    blocks.push({ type: 'heading', size: 3, text: String(title) });
    htmlParts.push(`<b>${escapeHtml(title)}</b>`);
  }
  for (const line of lines) {
    if (line == null || line === '') continue;
    blocks.push({ type: 'paragraph', text: String(line) });
    htmlParts.push(escapeHtml(line));
  }
  if (footer) {
    blocks.push({ type: 'footer', text: String(footer) });
    htmlParts.push(`<i>${escapeHtml(footer)}</i>`);
  }
  if (blocks.length === 0) {
    blocks.push({ type: 'paragraph', text: ' ' });
  }
  return {
    richMessage: { blocks },
    htmlText: htmlParts.join('\n') || ' ',
  };
}

function shouldFallbackToHtml(err) {
  return (
    isBotApiError(err) &&
    err.code >= 400 &&
    err.code < 500 &&
    err.code !== 403 &&
    err.code !== 429
  );
}

export async function sendCard(chatId, { title, lines = [], footer, threadId, replyMarkup } = {}) {
  const { richMessage, htmlText } = buildCardPayloads({ title, lines, footer });
  const richParams = {
    chat_id: chatId,
    rich_message: richMessage,
    ...(threadId != null ? { message_thread_id: threadId } : {}),
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  };
  try {
    return await api.sendRichMessage(richParams);
  } catch (err) {
    if (!shouldFallbackToHtml(err)) {
      throw err;
    }
    const htmlParams = {
      chat_id: chatId,
      text: htmlText,
      parse_mode: 'HTML',
      ...(threadId != null ? { message_thread_id: threadId } : {}),
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    };
    return await api.sendMessage(htmlParams);
  }
}

export async function editCard(
  chatId,
  messageId,
  { title, lines = [], footer, replyMarkup, throwOnMissing = false } = {},
) {
  const { richMessage, htmlText } = buildCardPayloads({ title, lines, footer });
  const richParams = {
    chat_id: chatId,
    message_id: messageId,
    rich_message: richMessage,
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  };
  const runEdit = async (params) => {
    try {
      return await api.editMessageText(params);
    } catch (err) {
      if (isNotModifiedError(err)) {
        return null;
      }
      if (!throwOnMissing && isBotApiError(err) && err.code === 400) {
        const desc = String(err.description ?? '').toLowerCase();
        if (BENIGN_400.some((s) => desc.includes(s))) {
          return null;
        }
      }
      if (isBotApiError(err) && err.code === 429) {
        console.warn('rate limited', { method: err.method, retryAfter: err.parameters?.retry_after });
      }
      throw err;
    }
  };

  try {
    return await runEdit(richParams);
  } catch (err) {
    if (throwOnMissing && isMissingOrUneditable(err)) {
      throw err;
    }
    if (!shouldFallbackToHtml(err)) {
      throw err;
    }
    const htmlParams = {
      chat_id: chatId,
      message_id: messageId,
      text: htmlText,
      parse_mode: 'HTML',
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    };
    return await runEdit(htmlParams);
  }
}

export async function stripReplyMarkup(chatId, messageId) {
  await safe(() =>
    api.editMessageReplyMarkup({
      chat_id: chatId,
      message_id: messageId,
      reply_markup: { inline_keyboard: [] },
    }),
  );
}
