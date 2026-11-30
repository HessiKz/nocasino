// schema.js — database tables as named exports. Deploy with `npx tgcloud push`,
// then apply with `npx tgcloud migrate` (deploying never touches the database).
import { table, integer, text, index, sql } from 'sdk/db';

export const users = table('users', {
  // Telegram user ids exceed 32 bits; SQLite INTEGER is 64-bit.
  tgId:      integer('tg_id').primaryKey(),
  firstName: text('first_name').notNull(),
  username:  text('username'),
  lang:      text('lang').default('en'),
  blockedAt: integer('blocked_at', { mode: 'timestamp' }),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
});

// Idempotency claims keyed by update_id (delivery is at-least-once).
export const processedUpdates = table('processed_updates', {
  updateId: integer('update_id').primaryKey(),
  seenAt:   integer('seen_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  bySeen: index('idx_processed_updates_seen').on(t.seenAt),
}));
