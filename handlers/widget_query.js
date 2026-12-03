import { api } from 'sdk';
import { withUpdateClaim } from 'lib/idempotency';
import { ensureUser, getUser } from 'lib/wallet';
import { touchGroupMember } from 'lib/leaderboard';
import { safe } from 'lib/telegram';
import { dispatchAction, ensureBuiltinGames } from 'lib/actions';

function isGroupChat(chat) {
  return chat?.type === 'group' || chat?.type === 'supergroup';
}

function formatAnswerData(payload) {
  const json = JSON.stringify(payload);
  if (new TextEncoder().encode(json).length <= 1024) {
    return json;
  }
  if (payload?.ok) {
    return JSON.stringify({ ok: true });
  }
  return JSON.stringify({ ok: false, err: 'Action failed.' });
}

export default async function (wq, ctx) {
  if (!wq?.from || wq.from.is_bot) return;

  ensureBuiltinGames();

  let answered = false;
  let pendingAnswer = null;
  const replyToast = async (text, showAlert = false) => {
    const cleanText = text ? String(text).slice(0, 200) : '';
    if (showAlert) {
      pendingAnswer = { ok: false, err: cleanText || 'Action failed.' };
    } else {
      pendingAnswer = cleanText ? { ok: true, msg: cleanText } : { ok: true };
    }
  };

  const sendAnswer = async (payload) => {
    if (answered || !wq.id) return;
    answered = true;
    await safe(() =>
      api.answerWidgetQuery({
        widget_query_id: wq.id,
        data: formatAnswerData(payload),
      }),
    );
  };

  let threw = false;
  try {
    await withUpdateClaim(ctx, async (markCommitted) => {
      const chat = wq.message?.chat ?? wq.chat;
      const messageId = wq.message?.message_id ?? wq.message_id;
      const tgId = wq.from.id;

      await ensureUser({
        tgId,
        firstName: wq.from.first_name,
        username: wq.from.username ?? null,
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

      if (wq.type?.type && wq.type.type !== 'data') {
        await replyToast('Unsupported widget query type.', true);
        markCommitted();
        return true;
      }

      await dispatchAction({
        chat,
        from: wq.from,
        messageId,
        data: wq.data,
        replyToast,
      });

      markCommitted();
      return true;
    });
  } catch (err) {
    threw = true;
    throw err;
  } finally {
    try {
      const answerPayload = threw
        ? { ok: false, err: 'Internal error.' }
        : (pendingAnswer ?? { ok: true });
      await sendAnswer(answerPayload);
    } catch (ansErr) {
      console.warn('answerWidgetQuery failed', { err: String(ansErr?.message || ansErr) });
    }
  }
}
