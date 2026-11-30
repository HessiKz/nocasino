import { db } from 'sdk';
import { eq } from 'sdk/db';
import { admins, users } from 'schema';
import { BOOTSTRAP_ADMIN_IDS } from 'lib/config';
import { getUser, applyCreditOp, getRecentLedger, reconcileAppliedOps } from 'lib/wallet';
import { sanitizeWidgetText } from 'lib/sanitize';

export async function ensureBootstrapAdmins() {
  const existing = await db.$count(admins);
  if (existing > 0) return;

  const nowSec = Math.floor(Date.now() / 1000);
  for (const id of BOOTSTRAP_ADMIN_IDS) {
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    await db
      .insert(admins)
      .values({ tgId: id, addedBy: id, createdAt: nowSec })
      .onConflictDoNothing({ target: admins.tgId })
      .run();
  }
}

export async function isAdmin(tgId) {
  if (!Number.isSafeInteger(tgId)) return false;
  await ensureBootstrapAdmins();
  const row = await db.select().from(admins).where(eq(admins.tgId, tgId)).get();
  return Boolean(row);
}

function parseTgId(raw) {
  if (raw == null || !/^-?\d+$/.test(String(raw).trim())) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function parsePosInt(raw) {
  if (raw == null || !/^\d+$/.test(String(raw).trim())) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export async function handleAdminCommand(message, args = [], onSelftest = null) {
  const actorId = message?.from?.id;
  if (!(await isAdmin(actorId))) {
    return 'Unauthorized.';
  }

  const sub = String(args[0] || '').toLowerCase();
  const chatType = message?.chat?.type;

  if (sub !== 'selftest' && chatType !== 'private') {
    return 'Admin commands must be run in a private chat.';
  }

  const nowSec = Math.floor(Date.now() / 1000);

  if (sub === 'credit' || sub === 'debit') {
    const targetId = parseTgId(args[1]);
    const amount = parsePosInt(args[2]);
    const reason = sanitizeWidgetText(args.slice(3).join(' ') || `Admin ${sub}`, 64) || `Admin ${sub}`;
    if (!targetId || !amount) {
      return `Usage: /admin ${sub} <tg_id> <amount> <reason>`;
    }

    const opKey = `admin:${sub}:${actorId}:${targetId}:${message?.message_id ?? Date.now()}:${amount}`;
    const res = await applyCreditOp({
      opKey,
      tgId: targetId,
      delta: sub === 'credit' ? amount : -amount,
      kind: sub === 'credit' ? 'admin_credit' : 'admin_debit',
      eligibility: 'promo',
      refType: 'admin',
      refId: String(actorId),
      actorId,
      note: reason,
      allowBanned: true,
    });

    if (!res.ok) {
      return `Failed to ${sub} ${targetId}: ${res.reason}`;
    }
    return `${sub === 'credit' ? 'Credited' : 'Debited'} ${amount} for ${targetId}. New balance: ${res.balance}`;
  }

  if (sub === 'ban') {
    const targetId = parseTgId(args[1]);
    const reason = sanitizeWidgetText(args.slice(2).join(' ') || 'Banned by admin', 80) || 'Banned by admin';
    if (!targetId) {
      return 'Usage: /admin ban <tg_id> <reason>';
    }
    const target = await getUser(targetId);
    if (!target) {
      return `User ${targetId} not found.`;
    }
    await db
      .update(users)
      .set({ isBanned: true, banReason: reason, updatedAt: nowSec })
      .where(eq(users.tgId, targetId))
      .run();
    return `Banned ${targetId}: ${reason}`;
  }

  if (sub === 'unban') {
    const targetId = parseTgId(args[1]);
    if (!targetId) {
      return 'Usage: /admin unban <tg_id>';
    }
    const target = await getUser(targetId);
    if (!target) {
      return `User ${targetId} not found.`;
    }
    await db
      .update(users)
      .set({ isBanned: false, banReason: null, updatedAt: nowSec })
      .where(eq(users.tgId, targetId))
      .run();
    return `Unbanned ${targetId}.`;
  }

  if (sub === 'history') {
    const targetId = parseTgId(args[1]);
    if (!targetId) {
      return 'Usage: /admin history <tg_id> [limit=10]';
    }
    const rawLimit = args[2] != null ? parsePosInt(args[2]) : 10;
    const limit = Math.max(1, Math.min(25, rawLimit || 10));

    await reconcileAppliedOps(targetId);
    const target = await getUser(targetId);
    if (!target) {
      return `User ${targetId} not found.`;
    }
    const entries = await getRecentLedger(targetId, limit);
    const displayName = sanitizeWidgetText(target.firstName || String(target.tgId), 32) || String(target.tgId);
    const header = `User ${targetId} (${displayName}) · Bal: ${target.balance} · Banned: ${target.isBanned ? `yes (${target.banReason || 'n/a'})` : 'no'}`;
    if (entries.length === 0) {
      return `${header}\nNo ledger entries.`;
    }
    const lines = entries.map(
      (e) => `#${e.id} ${e.delta > 0 ? `+${e.delta}` : e.delta} -> ${e.balanceAfter} [${e.kind}/${e.eligibility}] ${e.note || ''}`,
    );
    return `${header}\n${lines.join('\n')}`;
  }

  if (sub === 'add') {
    const targetId = parseTgId(args[1]);
    if (!targetId) {
      return 'Usage: /admin add <tg_id>';
    }
    await db
      .insert(admins)
      .values({ tgId: targetId, addedBy: actorId, createdAt: nowSec })
      .onConflictDoNothing({ target: admins.tgId })
      .run();
    return `Admin added: ${targetId}`;
  }

  if (sub === 'remove') {
    const targetId = parseTgId(args[1]);
    if (!targetId) {
      return 'Usage: /admin remove <tg_id>';
    }
    const total = await db.$count(admins);
    const targetAdmin = await db.select().from(admins).where(eq(admins.tgId, targetId)).get();
    if (!targetAdmin) {
      return `User ${targetId} is not an admin.`;
    }
    if (total <= 1) {
      return 'Cannot remove the last admin.';
    }
    await db.delete(admins).where(eq(admins.tgId, targetId)).run();
    return `Admin removed: ${targetId}`;
  }

  if (sub === 'selftest') {
    const bet = args[1] != null ? (parsePosInt(args[1]) || 10) : 10;
    if (typeof onSelftest !== 'function') {
      return 'Selftest runner unavailable.';
    }
    return await onSelftest({ message, actorId, bet });
  }

  return 'Unknown admin command. Subcommands: credit, debit, ban, unban, history, add, remove, selftest';
}
