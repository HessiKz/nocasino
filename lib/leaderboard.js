import { db } from 'sdk';
import { eq, and, asc, desc, or, gt, lt, sql } from 'sdk/db';
import { users, groupMembers } from 'schema';
import { sanitizeWidgetText } from 'lib/sanitize';

function mapEntry(row) {
  return {
    tgId: row.tgId,
    firstName: row.firstName,
    username: row.username ?? null,
    balance: row.balance,
  };
}

export async function touchGroupMember(chatId, tgId, nowSec = Math.floor(Date.now() / 1000)) {
  await db
    .insert(groupMembers)
    .values({
      chatId,
      tgId,
      lastSeenAt: nowSec,
    })
    .onConflictDoUpdate({
      target: [groupMembers.chatId, groupMembers.tgId],
      set: { lastSeenAt: nowSec },
    })
    .run();
}

export async function getGlobalLeaderboard(callerTgId, limit = 10) {
  const safeLimit = Math.max(1, Math.min(50, Math.floor(Number(limit) || 10)));
  const rows = await db
    .select({
      tgId: users.tgId,
      firstName: users.firstName,
      username: users.username,
      balance: users.balance,
    })
    .from(users)
    .where(eq(users.isBanned, false))
    .orderBy(desc(users.balance), asc(users.tgId))
    .limit(safeLimit)
    .all();

  const entries = rows.map(mapEntry);

  let callerRank = null;
  if (callerTgId != null) {
    const caller = await db
      .select({
        tgId: users.tgId,
        balance: users.balance,
        isBanned: users.isBanned,
      })
      .from(users)
      .where(eq(users.tgId, callerTgId))
      .get();

    if (caller && !caller.isBanned) {
      const ahead = await db.$count(
        users,
        and(
          eq(users.isBanned, false),
          or(
            gt(users.balance, caller.balance),
            and(eq(users.balance, caller.balance), lt(users.tgId, caller.tgId)),
          ),
        ),
      );
      callerRank = 1 + ahead;
    }
  }

  return { entries, callerRank };
}

export async function getGroupLeaderboard(chatId, callerTgId, limit = 10) {
  const safeLimit = Math.max(1, Math.min(50, Math.floor(Number(limit) || 10)));
  const rawRows = await db.all(
    sql`SELECT u.tg_id AS tgId, u.first_name AS firstName, u.username AS username, u.balance AS balance
        FROM group_members gm
        INNER JOIN users u ON u.tg_id = gm.tg_id
        WHERE gm.chat_id = ${chatId} AND u.is_banned = 0
        ORDER BY u.balance DESC, u.tg_id ASC
        LIMIT ${safeLimit}`,
  );

  const entries = rawRows.map(mapEntry);

  let callerRank = null;
  if (callerTgId != null) {
    const callerRow = await db.get(
      sql`SELECT u.tg_id AS tgId, u.balance AS balance
          FROM group_members gm
          INNER JOIN users u ON u.tg_id = gm.tg_id
          WHERE gm.chat_id = ${chatId} AND gm.tg_id = ${callerTgId} AND u.is_banned = 0
          LIMIT 1`,
    );

    if (callerRow) {
      const aheadRow = await db.get(
        sql`SELECT COUNT(*) AS c
            FROM group_members gm
            INNER JOIN users u ON u.tg_id = gm.tg_id
            WHERE gm.chat_id = ${chatId}
              AND u.is_banned = 0
              AND (u.balance > ${callerRow.balance} OR (u.balance = ${callerRow.balance} AND u.tg_id < ${callerRow.tgId}))`,
      );
      callerRank = 1 + Number(aheadRow?.c ?? 0);
    }
  }

  return { entries, callerRank };
}

export function formatLeaderboardCard(title, entries, callerRank) {
  const lines = [];
  if (!Array.isArray(entries) || entries.length === 0) {
    lines.push('No ranked players yet.');
  } else {
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const name = sanitizeWidgetText(e.firstName || 'Player', 20) || 'Player';
      const handle = e.username ? ` (@${sanitizeWidgetText(e.username, 20)})` : '';
      lines.push(`#${i + 1} ${name}${handle} — ${e.balance}`);
    }
  }
  const footer = callerRank != null ? `Your rank: #${callerRank}` : 'Unranked';
  return { title, lines, footer };
}
