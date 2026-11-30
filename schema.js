import { table, integer, text, index, primaryKey, check, sql } from 'sdk/db';

export const processedUpdates = table('processed_updates', {
  updateId: integer('update_id').primaryKey(),
  seenAt: integer('seen_at').notNull(),
}, (t) => ({
  bySeen: index('idx_processed_updates_seen').on(t.seenAt),
}));

export const botMeta = table('bot_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const users = table('users', {
  tgId: integer('tg_id').primaryKey(),
  firstName: text('first_name').notNull(),
  username: text('username'),
  balance: integer('balance').notNull().default(0),
  hasStartedDm: integer('has_started_dm', { mode: 'boolean' }).notNull().default(false),
  homeWidgetChatId: integer('home_widget_chat_id'),
  homeWidgetMsgId: integer('home_widget_msg_id'),
  isBanned: integer('is_banned', { mode: 'boolean' }).notNull().default(false),
  banReason: text('ban_reason'),
  dailyClaimDay: text('daily_claim_day'),
  comebackAt: integer('comeback_at'),
  comebackSeed: text('comeback_seed'),
  comebackSeedHash: text('comeback_seed_hash'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
}, (t) => ({
  balanceNonNeg: check('chk_users_balance_nonneg', sql`balance >= 0`),
  leaderboardIdx: index('idx_users_leaderboard').on(t.isBanned, t.balance, t.tgId),
}));

export const walletOps = table('wallet_ops', {
  opKey: text('op_key').primaryKey(),
  tgId: integer('tg_id').notNull(),
  delta: integer('delta').notNull(),
  kind: text('kind').notNull(),
  eligibility: text('eligibility').notNull(),
  refType: text('ref_type').notNull(),
  refId: text('ref_id').notNull(),
  actorId: integer('actor_id'),
  note: text('note'),
  status: text('status').notNull(),
  balanceAfter: integer('balance_after'),
  createdAt: integer('created_at').notNull(),
}, (t) => ({
  userStatusIdx: index('idx_wallet_ops_user_status').on(t.tgId, t.status),
}));

export const ledgerEntries = table('ledger_entries', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  opKey: text('op_key').notNull().unique(),
  tgId: integer('tg_id').notNull(),
  delta: integer('delta').notNull(),
  balanceAfter: integer('balance_after').notNull(),
  kind: text('kind').notNull(),
  eligibility: text('eligibility').notNull(),
  refType: text('ref_type').notNull(),
  refId: text('ref_id').notNull(),
  actorId: integer('actor_id'),
  note: text('note'),
  createdAt: integer('created_at').notNull(),
}, (t) => ({
  deltaNonZero: check('chk_ledger_delta_nonzero', sql`delta != 0`),
  balanceNonNeg: check('chk_ledger_bal_nonneg', sql`balance_after >= 0`),
  userRecentIdx: index('idx_ledger_user_recent').on(t.tgId, t.id),
}));

export const admins = table('admins', {
  tgId: integer('tg_id').primaryKey(),
  addedBy: integer('added_by').notNull(),
  createdAt: integer('created_at').notNull(),
});

export const groupMembers = table('group_members', {
  chatId: integer('chat_id').notNull(),
  tgId: integer('tg_id').notNull(),
  lastSeenAt: integer('last_seen_at').notNull(),
}, (t) => ({
  pk: primaryKey({ columns: [t.chatId, t.tgId] }),
  chatSeenIdx: index('idx_group_members_chat').on(t.chatId, t.lastSeenAt),
}));

export const rooms = table('rooms', {
  roomId: text('room_id').primaryKey(),
  gameId: text('game_id').notNull(),
  mode: text('mode').notNull(),
  hostTgId: integer('host_tg_id').notNull(),
  lobbyChatId: integer('lobby_chat_id').notNull(),
  lobbyThreadId: integer('lobby_thread_id'),
  lobbyMsgId: integer('lobby_msg_id'),
  bet: integer('bet').notNull(),
  pot: integer('pot').notNull().default(0),
  playerCount: integer('player_count').notNull().default(0),
  status: text('status').notNull(),
  serverSeed: text('server_seed'),
  seedHash: text('seed_hash'),
  clientSeed: text('client_seed'),
  nonce: integer('nonce').notNull().default(0),
  stateJson: text('state_json').notNull().default('{}'),
  lobbyExpiresAtMs: integer('lobby_expires_at_ms'),
  turnDeadlineMs: integer('turn_deadline_ms'),
  lastLobbyEditMs: integer('last_lobby_edit_ms').notNull().default(0),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
}, (t) => ({
  statusChatIdx: index('idx_rooms_status_chat').on(t.lobbyChatId, t.status),
}));

export const roomPlayers = table('room_players', {
  roomId: text('room_id').notNull(),
  tgId: integer('tg_id').notNull(),
  displayName: text('display_name').notNull(),
  seat: integer('seat').notNull(),
  seatStatus: text('seat_status').notNull(),
  wager: integer('wager').notNull(),
  payout: integer('payout').notNull().default(0),
  dmChatId: integer('dm_chat_id'),
  dmWidgetMsgId: integer('dm_widget_msg_id'),
  privateJson: text('private_json').notNull().default('{}'),
  joinedAt: integer('joined_at').notNull(),
}, (t) => ({
  pk: primaryKey({ columns: [t.roomId, t.tgId] }),
  userRoomIdx: index('idx_room_players_user').on(t.tgId, t.roomId),
}));
