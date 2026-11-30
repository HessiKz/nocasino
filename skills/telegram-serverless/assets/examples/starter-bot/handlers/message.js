// handlers/message.js — runs on each `message` update.
// The platform calls the default export with the unwrapped Message; ctx.update is the raw Update.
import { db } from 'sdk';
import { users } from 'schema';
import { withUpdateClaim } from 'lib/idempotency';
import { reply } from 'lib/telegram';

const LANG_KEYBOARD = {
  inline_keyboard: [[
    { text: 'English', callback_data: 'lang:en' },
    { text: 'Deutsch', callback_data: 'lang:de' },
  ]],
};

export default async function (message, ctx) {
  return withUpdateClaim(ctx, async () => {
    // `from` is absent for channel posts and for minimal `tgcloud run` payloads.
    if (!message?.chat || message.from?.is_bot) return;
    const chatId = message.chat.id;
    const user = message.from ? await upsertUser(message.from) : null;
    const text = message.text ?? '';

    if (text.startsWith('/')) return handleCommand(chatId, text, user);
    if (!text || message.chat.type !== 'private') return; // media, service messages, group chatter
    await reply(chatId, `You said: ${text}`);
  });
}

async function upsertUser(from) {
  const [row] = await db.insert(users)
    .values({ tgId: from.id, firstName: from.first_name, username: from.username })
    .onConflictDoUpdate({
      target: users.tgId,
      set: { firstName: from.first_name, username: from.username },
    })
    .returning()
    .run();
  return row;
}

async function handleCommand(chatId, text, user) {
  const [rawCmd] = text.split(/\s+/);
  const cmd = rawCmd.replace(/@\w+$/, ''); // strip @botname used in groups
  switch (cmd) {
    case '/start':
      return reply(chatId, `Hi ${user?.firstName ?? 'there'}! Pick a language:`, {
        reply_markup: LANG_KEYBOARD,
      });
    case '/lang':
      return reply(chatId, `Your language is ${user?.lang ?? 'en'}.`);
    case '/help':
      return reply(chatId, '/start - choose a language\n/lang - show your language\n/help - this text\nSend me text in a private chat and I echo it.');
    default:
      return reply(chatId, 'Unknown command. Try /help.');
  }
}
