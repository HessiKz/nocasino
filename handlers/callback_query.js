import { api } from 'sdk';
import { withUpdateClaim } from 'lib/idempotency';
import { ensureUser, getUser } from 'lib/wallet';
import { touchGroupMember } from 'lib/leaderboard';
import { safe } from 'lib/telegram';
import { dispatchAction, ensureBuiltinGames } from 'lib/actions';

function isGroupChat(chat) {
  return chat?.type === 'group' || chat?.type === 'supergroup';
}

export default async function (cq, ctx) {
  if (!cq?.from || cq.from.is_bot) return;

  ensureBuiltinGames();

  let answered = false;
  const replyToast = async (text, showAlert = false) => {
    if (answered || !cq.id) return;
    answered = true;
    await safe(() =>
      api.answerCallbackQuery({
        callback_query_id: cq.id,
        ...(text ? { text: String(text).slice(0, 200) } : {}),
        ...(showAlert ? { show_alert: true } : {}),
      }),
    );
  };

  try {
    await withUpdateClaim(ctx, async (markCommitted) => {
      const chat = cq.message?.chat;
      const messageId = cq.message?.message_id;
      const tgId = cq.from.id;

      await ensureUser({
        tgId,
        firstName: cq.from.first_name,
        username: cq.from.username ?? null,
        startedDm: chat?.type === 'private',
      });

      if (isGroupChat(chat)) {
        await touchGroupMember(chat.id, tgId);
      }

      const user = await getUser(tgId);
      if (!user || user.isBanned) {
        await replyToast('Account banned.', true);
        markCommitted();
        return true;
      }

      await dispatchAction({
        chat,
        from: cq.from,
        messageId,
        data: cq.data,
        replyToast,
      });

      markCommitted();
      return true;
    });
  } finally {
    if (!answered) {
      try {
        await replyToast('', false);
      } catch (toastErr) {
        console.warn('fallback replyToast failed', { err: String(toastErr?.message || toastErr) });
      }
    }
  }
}
