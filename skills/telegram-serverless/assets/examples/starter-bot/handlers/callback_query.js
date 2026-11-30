// handlers/callback_query.js — runs on each `callback_query` update (inline keyboard taps).
import { api, db } from 'sdk';
import { users } from 'schema';
import { withUpdateClaim } from 'lib/idempotency';
import { safe } from 'lib/telegram';

const LANGS = { en: 'English', de: 'Deutsch' };

export default async function (cq, ctx) {
  return withUpdateClaim(ctx, async () => {
    // Answer first so the client stops showing a loading state.
    await safe(() => api.answerCallbackQuery({ callback_query_id: cq.id }));

    const [action, value] = (cq.data ?? '').split(':');
    const chatId = cq.message?.chat?.id;
    const messageId = cq.message?.message_id;
    if (action !== 'lang' || !LANGS[value] || !chatId || !messageId || !cq.from) return;

    await db.insert(users)
      .values({ tgId: cq.from.id, firstName: cq.from.first_name, username: cq.from.username, lang: value })
      .onConflictDoUpdate({ target: users.tgId, set: { lang: value } })
      .run();

    await safe(() => api.editMessageText({
      chat_id: chatId,
      message_id: messageId,
      text: `Language set to ${LANGS[value]}.`,
      reply_markup: { inline_keyboard: [] },
    }));
  });
}
