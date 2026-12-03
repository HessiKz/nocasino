import { api, db } from 'sdk';
import { eq, and, asc, sql } from 'sdk/db';
import { rooms, roomPlayers } from 'schema';
import { LOBBY_TTL_MS, LOBBY_EDIT_THROTTLE_MS } from 'lib/config';
import { getUser, applyCreditOp, hasOpenRoom } from 'lib/wallet';
import { createCommitment, buildRoomClientSeed, deriveInt, verifyCommitment } from 'lib/fairness';
import { sanitizeWidgetText, assertWidgetDataSize } from 'lib/sanitize';
import {
  safe,
  isBlocked,
  isMissingOrUneditable,
  isWidgetNotAllowed,
  isWidgetEditFallbackable,
  stripReplyMarkup,
  getBotUsername,
  sendCard,
  editCard,
} from 'lib/telegram';
import { getGame, validateActionButtons } from 'lib/games/registry';

const ROOM_ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

function generateRoomId() {
  const getRandomValues = globalThis.crypto?.getRandomValues;
  if (typeof getRandomValues !== 'function') {
    throw new Error('CSPRNG unavailable');
  }
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  let id = '';
  for (let i = 0; i < bytes.length; i++) {
    id += ROOM_ID_CHARS[bytes[i] % ROOM_ID_CHARS.length];
  }
  return id;
}

function parseJson(raw, fallback = {}) {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function playerDisplayName(user) {
  return sanitizeWidgetText(user?.firstName || user?.username || String(user?.tgId ?? 'Player'), 20) || 'Player';
}

function gameEligibility(plugin) {
  return plugin?.cashoutEligible ? 'verifiable' : 'fun_only';
}

function makeFair(serverSeed, clientSeed, startNonce = 0) {
  let nonce = startNonce;
  return {
    nextInt(max) {
      const value = deriveInt(serverSeed, clientSeed, nonce, max);
      nonce += 1;
      return value;
    },
    getNonce() {
      return nonce;
    },
  };
}

function buildLobbyKeyboard({ roomId, bet, botUsername }) {
  return {
    inline_keyboard: [
      [
        { text: `Join (${bet})`, callback_data: `r:j:${roomId}`, style: 'primary' },
        { text: 'Start', callback_data: `r:s:${roomId}`, style: 'success' },
        { text: 'Leave', callback_data: `r:l:${roomId}`, style: 'danger' },
      ],
      [
        { text: 'Open Bot DM', url: `https://t.me/${botUsername}?start=j_${roomId}` },
      ],
    ],
  };
}

function buildGameReplyMarkup(plugin, { state, player, room }) {
  const rows = plugin.getActionButtons({ state, player, room }) || [];
  validateActionButtons(rows);
  return {
    inline_keyboard: rows.map((row) =>
      row.map((btn) => ({
        text: btn.text,
        callback_data: `g:${room.roomId}:${btn.action}`,
        ...(btn.style ? { style: btn.style } : {}),
      })),
    ),
  };
}

function buildSettledKeyboard(room) {
  return {
    inline_keyboard: [[{ text: '🔄 Retry (' + room.bet + ')', callback_data: 'r:r:' + room.roomId, style: 'primary' }]],
  };
}

function buildLobbyCardContent({ roomId, plugin, bet, players, maxPlayers, hostName }) {
  const names = players.map((p) => sanitizeWidgetText(p.displayName, 18)).filter(Boolean);
  const modeLabel = plugin.kind === 'widget' ? 'Synced DM Widget' : 'Group Sticker';
  return {
    title: `${plugin.emoji} ${plugin.name} Lobby (${roomId})`,
    lines: [
      `Host: ${hostName} · Bet: ${bet} · Mode: ${modeLabel}`,
      `Players (${players.length}/${maxPlayers}, min ${plugin.minPlayers}): ${names.join(', ') || hostName}`,
    ],
    footer: 'Tap Join or Open Bot DM · Expires in 10m',
  };
}

async function getJoinedPlayers(roomId) {
  return await db
    .select()
    .from(roomPlayers)
    .where(and(eq(roomPlayers.roomId, roomId), eq(roomPlayers.seatStatus, 'joined')))
    .orderBy(asc(roomPlayers.seat), asc(roomPlayers.joinedAt), asc(roomPlayers.tgId))
    .all();
}

async function getAllSeatedPlayers(roomId) {
  return await db
    .select()
    .from(roomPlayers)
    .where(eq(roomPlayers.roomId, roomId))
    .orderBy(asc(roomPlayers.seat), asc(roomPlayers.joinedAt), asc(roomPlayers.tgId))
    .all();
}

async function editLobbyCard(room, plugin) {
  if (room.lobbyMsgId == null || !plugin) return;
  const players = await getJoinedPlayers(room.roomId);
  const host = players.find((p) => p.tgId === room.hostTgId) || players[0];
  const hostName = host ? sanitizeWidgetText(host.displayName, 18) : String(room.hostTgId);
  const botUsername = await getBotUsername();
  const card = buildLobbyCardContent({
    roomId: room.roomId,
    plugin,
    bet: room.bet,
    players,
    maxPlayers: plugin.maxPlayers,
    hostName,
  });
  await safe(() =>
    editCard(room.lobbyChatId, room.lobbyMsgId, {
      ...card,
      replyMarkup: buildLobbyKeyboard({ roomId: room.roomId, bet: room.bet, botUsername }),
    }),
  );
}

export function formatRoomDmCard(plugin, room, state, viewData, viewerTgId) {
  const safeRoom = room?.status === 'settled' ? room : { ...room, serverSeed: null };
  const summary = plugin.formatGroupSummary({ state, room: safeRoom }) || {};
  const lines = Array.isArray(summary.lines) ? [...summary.lines] : [];
  const data = viewData && typeof viewData === 'object' ? viewData : {};

  if (data.turn === 1 && safeRoom?.status === 'active') {
    lines.push('Your turn — choose an action below.');
  }
  if (safeRoom?.status === 'settled') {
    if (Number.isSafeInteger(data.pay) && data.pay > 0) {
      lines.push(`Your payout: +${data.pay} credits`);
    } else if (data.win === -1) {
      lines.push('Result: Lost');
    } else if (data.win === 0 && data.pay === 0 && Number.isSafeInteger(viewerTgId)) {
      lines.push('Result: Settled (0 payout)');
    }
  }

  const commitHash = data.sh || (safeRoom?.seedHash ? String(safeRoom.seedHash).slice(0, 16) : '');
  if (commitHash) {
    lines.push(`Commit: ${commitHash}`);
  }
  if (safeRoom?.status === 'settled' && safeRoom?.serverSeed) {
    lines.push(`Seed: ${safeRoom.serverSeed}`);
  }

  return {
    title: summary.title || `${plugin.emoji} ${plugin.name} (${safeRoom?.roomId || ''})`,
    lines,
    footer: summary.footer || `Bet: ${safeRoom?.bet ?? 0} · Pot: ${safeRoom?.pot ?? 0}`,
  };
}

async function syncPlayerWidgets(plugin, state, players, room) {
  if (plugin.kind !== 'widget') return;
  for (const player of players) {
    if (player.dmWidgetMsgId == null) continue;
    const chatId = player.dmChatId ?? player.tgId;
    const widgetData = plugin.formatWidgetData({ state, player, room });
    const chatDataJson = assertWidgetDataSize(widgetData);
    const replyMarkup =
      room.status === 'settled'
        ? buildSettledKeyboard(room)
        : buildGameReplyMarkup(plugin, { state, player, room });
    try {
      let fellBack = false;
      try {
        await safe(() =>
          api.editMessageWidgetData({
            chat_id: chatId,
            message_id: player.dmWidgetMsgId,
            chat_data: chatDataJson,
          }),
        );
      } catch (err) {
        if (!isWidgetEditFallbackable(err)) {
          throw err;
        }
        fellBack = true;
        await editCard(chatId, player.dmWidgetMsgId, {
          ...formatRoomDmCard(plugin, room, state, widgetData, player.tgId),
          replyMarkup,
        });
      }
      if (!fellBack) {
        await safe(() =>
          api.editMessageReplyMarkup({
            chat_id: chatId,
            message_id: player.dmWidgetMsgId,
            reply_markup: replyMarkup,
          }),
        );
      }
    } catch (err) {
      if (isBlocked(err)) {
        console.warn('player blocked DM widget update', { roomId: room.roomId, tgId: player.tgId });
        continue;
      }
      if (isMissingOrUneditable(err)) {
        console.warn('DM widget missing or uneditable', { roomId: room.roomId, tgId: player.tgId });
        continue;
      }
      throw err;
    }
  }
}

async function deliverStickerResultWidgets(plugin, state, players, settledRoom) {
  if (plugin.kind !== 'sticker' || !plugin.resultWidgetHtml) return;
  const replyMarkup = buildSettledKeyboard(settledRoom);
  for (const player of players) {
    const chatId = player.dmChatId ?? player.tgId;
    if (settledRoom.mode === 'group') {
      const user = await getUser(player.tgId);
      if (!user?.hasStartedDm) continue;
    }
    const widgetData = plugin.formatWidgetData({ state, player, room: settledRoom });
    const chatDataJson = assertWidgetDataSize(widgetData);
    try {
      let sent = null;
      try {
        sent = await api.sendWidget({
          chat_id: chatId,
          html: plugin.resultWidgetHtml,
          width: 0,
          height: 0,
          chat_data: chatDataJson,
          caption: `${plugin.emoji} ${plugin.name} · Room ${settledRoom.roomId}`,
          allow_queries: true,
          reply_markup: replyMarkup,
        });
      } catch (err) {
        if (!isWidgetNotAllowed(err)) {
          throw err;
        }
        sent = await sendCard(chatId, {
          ...formatRoomDmCard(plugin, settledRoom, state, widgetData, player.tgId),
          replyMarkup,
        });
      }
      if (sent?.message_id != null) {
        await db
          .update(roomPlayers)
          .set({ dmWidgetMsgId: sent.message_id })
          .where(and(eq(roomPlayers.roomId, settledRoom.roomId), eq(roomPlayers.tgId, player.tgId)))
          .run();
      }
    } catch (err) {
      if (isBlocked(err)) {
        console.warn('player blocked sticker result widget', { roomId: settledRoom.roomId, tgId: player.tgId });
        continue;
      }
      if (settledRoom.mode === 'group') {
        console.warn('sticker result widget delivery failed', {
          roomId: settledRoom.roomId,
          tgId: player.tgId,
          err: String(err?.message || err),
        });
        continue;
      }
      throw err;
    }
  }
}

async function persistPrivateStates(roomId, players, privateStates) {
  if (!privateStates || typeof privateStates !== 'object') return;
  for (const p of players) {
    if (privateStates[p.tgId] !== undefined) {
      const serialized = JSON.stringify(privateStates[p.tgId]);
      p.privateJson = serialized;
      await db
        .update(roomPlayers)
        .set({ privateJson: serialized })
        .where(and(eq(roomPlayers.roomId, roomId), eq(roomPlayers.tgId, p.tgId)))
        .run();
    }
  }
}

async function settleRoom({
  room,
  plugin,
  players,
  nextState,
  nextNonce,
  payoutPlan,
  privateStates,
  extraWager = 0,
  extraWagerTgId = null,
  nowMs,
}) {
  const plan = Array.isArray(payoutPlan) ? payoutPlan : [];
  const aggregated = new Map();
  for (const item of plan) {
    if (!item || !Number.isSafeInteger(item.tgId)) {
      throw new Error('Invalid payoutPlan tgId');
    }
    if (!Number.isSafeInteger(item.amount) || item.amount < 0) {
      throw new Error(`Invalid payout amount: ${item?.amount}`);
    }
    if (item.amount === 0) continue;
    const prev = aggregated.get(item.tgId);
    aggregated.set(item.tgId, {
      amount: (prev?.amount ?? 0) + item.amount,
      reason: item.reason || prev?.reason || `${plugin.name} payout`,
    });
  }

  const nowSec = Math.floor(nowMs / 1000);
  const settledRows = await db
    .update(rooms)
    .set({
      ...(extraWager > 0 ? { pot: sql`${rooms.pot} + ${extraWager}` } : {}),
      status: 'settled',
      stateJson: JSON.stringify(nextState),
      nonce: nextNonce,
      turnDeadlineMs: null,
      lastLobbyEditMs: nowMs,
      updatedAt: nowSec,
    })
    .where(
      and(
        eq(rooms.roomId, room.roomId),
        eq(rooms.status, 'active'),
        eq(rooms.stateJson, room.stateJson),
        eq(rooms.nonce, room.nonce),
      ),
    )
    .returning()
    .run();

  if (settledRows.length === 0) {
    const latest = await db.select({ status: rooms.status }).from(rooms).where(eq(rooms.roomId, room.roomId)).get();
    return {
      ok: false,
      reason: !latest || latest.status !== 'active' ? 'already_settled' : 'stale_state',
    };
  }

  const settledRoom = settledRows[0];
  if (extraWager > 0 && extraWagerTgId != null) {
    await db
      .update(roomPlayers)
      .set({ wager: sql`${roomPlayers.wager} + ${extraWager}` })
      .where(and(eq(roomPlayers.roomId, room.roomId), eq(roomPlayers.tgId, extraWagerTgId)))
      .run();
  }
  await persistPrivateStates(room.roomId, players, privateStates);
  const eligibility = gameEligibility(plugin);

  for (const [payTgId, info] of aggregated.entries()) {
    await applyCreditOp({
      opKey: `room:${room.roomId}:pay:${payTgId}`,
      tgId: payTgId,
      delta: info.amount,
      kind: 'payout',
      eligibility,
      refType: 'room',
      refId: room.roomId,
      note: sanitizeWidgetText(info.reason, 48) || 'Payout',
      allowBanned: true,
    });
    await db
      .update(roomPlayers)
      .set({ payout: info.amount })
      .where(and(eq(roomPlayers.roomId, room.roomId), eq(roomPlayers.tgId, payTgId)))
      .run();
  }

  await syncPlayerWidgets(plugin, nextState, players, settledRoom);
  await deliverStickerResultWidgets(plugin, nextState, players, settledRoom);

  if (settledRoom.mode === 'group' && settledRoom.lobbyMsgId != null) {
    const summary = plugin.formatGroupSummary({ state: nextState, players, room: settledRoom });
    await safe(() =>
      editCard(settledRoom.lobbyChatId, settledRoom.lobbyMsgId, {
        title: summary.title,
        lines: summary.lines,
        footer: summary.footer,
        replyMarkup: { inline_keyboard: [] },
      }),
    );
  }

  return { ok: true, room: settledRoom };
}

export async function createSoloRoom({ gameId, tgId, bet, allowHidden = false, nowMs = Date.now() }) {
  const plugin = getGame(gameId);
  if (!plugin || (plugin.hidden && !allowHidden)) {
    return { ok: false, reason: 'game_not_found' };
  }
  if (!Number.isSafeInteger(bet) || bet < plugin.minBet || bet > plugin.maxBet) {
    return { ok: false, reason: 'invalid_bet' };
  }
  if (plugin.minPlayers > 1) {
    return { ok: false, reason: 'min_players_not_met' };
  }

  const user = await getUser(tgId);
  if (!user) return { ok: false, reason: 'user_not_found' };
  if (user.isBanned) return { ok: false, reason: 'banned' };
  if (plugin.kind === 'widget' && !user.hasStartedDm) {
    return { ok: false, reason: 'dm_required' };
  }
  if (await hasOpenRoom(tgId)) {
    return { ok: false, reason: 'open_room_exists' };
  }
  if (user.balance < bet) {
    return { ok: false, reason: 'insufficient_funds' };
  }

  const roomId = generateRoomId();
  const nowSec = Math.floor(nowMs / 1000);
  const displayName = playerDisplayName(user);
  const eligibility = gameEligibility(plugin);

  await db
    .insert(rooms)
    .values({
      roomId,
      gameId: plugin.id,
      mode: 'solo',
      hostTgId: tgId,
      lobbyChatId: tgId,
      lobbyThreadId: null,
      lobbyMsgId: null,
      bet,
      pot: 0,
      playerCount: 0,
      status: 'creating',
      lastLobbyEditMs: nowMs,
      createdAt: nowSec,
      updatedAt: nowSec,
    })
    .run();

  await db
    .insert(roomPlayers)
    .values({
      roomId,
      tgId,
      displayName,
      seat: 0,
      seatStatus: 'pending',
      wager: bet,
      dmChatId: tgId,
      joinedAt: nowSec,
    })
    .run();

  const debit = await applyCreditOp({
    opKey: `room:${roomId}:wager:${tgId}`,
    tgId,
    delta: -bet,
    kind: 'wager',
    eligibility,
    refType: 'room',
    refId: roomId,
    note: `${plugin.name} solo wager`,
  });

  if (!debit.ok) {
    await db.delete(roomPlayers).where(and(eq(roomPlayers.roomId, roomId), eq(roomPlayers.tgId, tgId))).run();
    await db.update(rooms).set({ status: 'cancelled', updatedAt: nowSec }).where(eq(rooms.roomId, roomId)).run();
    return { ok: false, reason: debit.reason };
  }

  const { serverSeed, seedHash } = createCommitment();
  const clientSeed = buildRoomClientSeed(roomId, [tgId]);
  const fair = makeFair(serverSeed, clientSeed, 0);
  const playerObj = { tgId, displayName, seat: 0, dmChatId: tgId };
  const roomStub = { roomId, gameId: plugin.id, mode: 'solo', bet, pot: bet, seedHash, clientSeed, status: 'active' };
  const initRes = plugin.createInitialState({ room: roomStub, players: [playerObj], fair, nowMs }) || {};
  const state = initRes.state ?? {};
  const privateState = initRes.privateStates?.[tgId] ?? {};

  await db
    .update(roomPlayers)
    .set({
      seatStatus: 'joined',
      privateJson: JSON.stringify(privateState),
    })
    .where(and(eq(roomPlayers.roomId, roomId), eq(roomPlayers.tgId, tgId)))
    .run();

  const activeRows = await db
    .update(rooms)
    .set({
      pot: bet,
      playerCount: 1,
      status: 'active',
      serverSeed,
      seedHash,
      clientSeed,
      nonce: fair.getNonce(),
      stateJson: JSON.stringify(state),
      turnDeadlineMs: nowMs + plugin.turnTimeoutSec * 1000,
      updatedAt: nowSec,
    })
    .where(eq(rooms.roomId, roomId))
    .returning()
    .run();

  const activeRoom = activeRows[0];

  if (plugin.kind === 'widget' && initRes.finished) {
    const settled = await settleRoom({
      room: activeRoom,
      plugin,
      players: [playerObj],
      nextState: state,
      nextNonce: fair.getNonce(),
      payoutPlan: initRes.payoutPlan || [],
      privateStates: initRes.privateStates,
      nowMs,
    });
    if (!settled.ok) {
      return { ok: false, reason: settled.reason || 'settle_failed' };
    }
    const settledRoom = settled.room;
    const widgetData = plugin.formatWidgetData({ state, player: playerObj, room: settledRoom });
    const chatDataJson = assertWidgetDataSize(widgetData);
    const replyMarkup = buildSettledKeyboard(settledRoom);
    try {
      let sent = null;
      try {
        sent = await api.sendWidget({
          chat_id: tgId,
          html: plugin.widgetHtml,
          width: 0,
          height: 0,
          chat_data: chatDataJson,
          caption: `${plugin.emoji} ${plugin.name} · Room ${roomId}`,
          allow_queries: true,
          reply_markup: replyMarkup,
        });
      } catch (err) {
        if (!isWidgetNotAllowed(err)) {
          throw err;
        }
        sent = await sendCard(tgId, {
          ...formatRoomDmCard(plugin, settledRoom, state, widgetData, tgId),
          replyMarkup,
        });
      }
      if (sent?.message_id != null) {
        await db
          .update(roomPlayers)
          .set({ dmWidgetMsgId: sent.message_id })
          .where(and(eq(roomPlayers.roomId, roomId), eq(roomPlayers.tgId, tgId)))
          .run();
      }
    } catch {
      try {
        const fallbackSent = await sendCard(tgId, {
          ...formatRoomDmCard(plugin, settledRoom, state, widgetData, tgId),
          replyMarkup,
        });
        if (fallbackSent?.message_id != null) {
          await db
            .update(roomPlayers)
            .set({ dmWidgetMsgId: fallbackSent.message_id })
            .where(and(eq(roomPlayers.roomId, roomId), eq(roomPlayers.tgId, tgId)))
            .run();
        }
      } catch {
        // Room already settled and credited; never rethrow to avoid webhook retry double-play
      }
    }
    return { ok: true, room: settledRoom };
  }

  if (plugin.kind === 'widget') {
    const safeRoom = { ...activeRoom, serverSeed: null };
    const widgetData = plugin.formatWidgetData({ state, player: playerObj, room: safeRoom });
    const chatDataJson = assertWidgetDataSize(widgetData);
    const replyMarkup = buildGameReplyMarkup(plugin, { state, player: playerObj, room: safeRoom });

    try {
      let sent = null;
      try {
        sent = await api.sendWidget({
          chat_id: tgId,
          html: plugin.widgetHtml,
          width: 0,
          height: 0,
          chat_data: chatDataJson,
          caption: `${plugin.emoji} ${plugin.name} · Room ${roomId}`,
          allow_queries: true,
          reply_markup: replyMarkup,
        });
      } catch (err) {
        if (!isWidgetNotAllowed(err)) {
          throw err;
        }
        sent = await sendCard(tgId, {
          ...formatRoomDmCard(plugin, safeRoom, state, widgetData, tgId),
          replyMarkup,
        });
      }
      if (sent?.message_id != null) {
        await db
          .update(roomPlayers)
          .set({ dmWidgetMsgId: sent.message_id })
          .where(and(eq(roomPlayers.roomId, roomId), eq(roomPlayers.tgId, tgId)))
          .run();
      }
    } catch {
      await applyCreditOp({
        opKey: `room:${roomId}:refund:${tgId}`,
        tgId,
        delta: bet,
        kind: 'refund',
        eligibility,
        refType: 'room',
        refId: roomId,
        note: 'Solo widget delivery failed',
        allowBanned: true,
      });
      await db.update(rooms).set({ status: 'cancelled', updatedAt: nowSec }).where(eq(rooms.roomId, roomId)).run();
      return { ok: false, reason: 'dm_send_failed' };
    }
  }

  if (plugin.kind === 'sticker' && initRes.requestDice) {
    const soloAction = initRes.requestDice === '🎰' ? 'spin' : 'roll';
    let diceMsg;
    try {
      diceMsg = await api.sendDice({
        chat_id: tgId,
        emoji: initRes.requestDice,
      });
    } catch {
      await applyCreditOp({
        opKey: `room:${roomId}:refund:${tgId}`,
        tgId,
        delta: bet,
        kind: 'refund',
        eligibility,
        refType: 'room',
        refId: roomId,
        note: 'Solo sticker dice failed',
        allowBanned: true,
      });
      await db
        .update(rooms)
        .set({ status: 'cancelled', turnDeadlineMs: null, updatedAt: nowSec })
        .where(eq(rooms.roomId, roomId))
        .run();
      return { ok: false, reason: 'dice_send_failed' };
    }

    const diceValue = diceMsg?.dice?.value ?? 1;
    const actRes = plugin.handleAction({
      state,
      privateState,
      player: playerObj,
      action: soloAction,
      fair,
      diceValue,
      nowMs,
    });
    if (!actRes?.ok || !actRes.finished) {
      await applyCreditOp({
        opKey: `room:${roomId}:refund:${tgId}`,
        tgId,
        delta: bet,
        kind: 'refund',
        eligibility,
        refType: 'room',
        refId: roomId,
        note: 'Solo sticker settle rejected',
        allowBanned: true,
      });
      await db
        .update(rooms)
        .set({ status: 'cancelled', turnDeadlineMs: null, updatedAt: nowSec })
        .where(eq(rooms.roomId, roomId))
        .run();
      return { ok: false, reason: 'sticker_resolve_failed' };
    }

    const settled = await settleRoom({
      room: activeRoom,
      plugin,
      players: [playerObj],
      nextState: actRes.state ?? state,
      nextNonce: fair.getNonce(),
      payoutPlan: actRes.payoutPlan || [],
      privateStates: actRes.privateStates,
      nowMs,
    });
    if (!settled.ok) {
      return { ok: false, reason: settled.reason || 'settle_failed' };
    }
    return { ok: true, room: settled.room };
  }

  return { ok: true, room: activeRoom };
}

export async function createGroupLobby({
  gameId,
  hostTgId,
  chatId,
  threadId = null,
  bet,
  allowHidden = false,
  nowMs = Date.now(),
}) {
  const plugin = getGame(gameId);
  if (!plugin || (plugin.hidden && !allowHidden)) {
    return { ok: false, reason: 'game_not_found' };
  }
  if (plugin.maxPlayers < 2) {
    return { ok: false, reason: 'solo_only', error: 'solo_only' };
  }
  if (!Number.isSafeInteger(bet) || bet < plugin.minBet || bet > plugin.maxBet) {
    return { ok: false, reason: 'invalid_bet' };
  }

  const host = await getUser(hostTgId);
  if (!host) return { ok: false, reason: 'user_not_found' };
  if (host.isBanned) return { ok: false, reason: 'banned' };

  const botUsername = await getBotUsername();
  if (plugin.kind === 'widget' && !host.hasStartedDm) {
    return {
      ok: false,
      reason: 'dm_required',
      needsDmUrl: `https://t.me/${botUsername}?start=dm`,
    };
  }
  if (await hasOpenRoom(hostTgId)) {
    return { ok: false, reason: 'open_room_exists' };
  }
  if (host.balance < bet) {
    return { ok: false, reason: 'insufficient_funds' };
  }

  const roomId = generateRoomId();
  const nowSec = Math.floor(nowMs / 1000);
  const hostName = playerDisplayName(host);
  const lobbyExpiresAtMs = nowMs + LOBBY_TTL_MS;
  const eligibility = gameEligibility(plugin);

  await db
    .insert(rooms)
    .values({
      roomId,
      gameId: plugin.id,
      mode: 'group',
      hostTgId,
      lobbyChatId: chatId,
      lobbyThreadId: threadId ?? null,
      lobbyMsgId: null,
      bet,
      pot: 0,
      playerCount: 0,
      status: 'creating',
      lobbyExpiresAtMs,
      lastLobbyEditMs: nowMs,
      createdAt: nowSec,
      updatedAt: nowSec,
    })
    .run();

  const card = buildLobbyCardContent({
    roomId,
    plugin,
    bet,
    players: [{ displayName: hostName }],
    maxPlayers: plugin.maxPlayers,
    hostName,
  });

  let sentLobby = null;
  try {
    sentLobby = await sendCard(chatId, {
      ...card,
      threadId: threadId ?? undefined,
      replyMarkup: buildLobbyKeyboard({ roomId, bet, botUsername }),
    });
  } catch {
    await db.delete(rooms).where(eq(rooms.roomId, roomId)).run();
    return { ok: false, reason: 'lobby_post_failed' };
  }

  const lobbyMsgId = sentLobby?.message_id ?? null;

  await db
    .insert(roomPlayers)
    .values({
      roomId,
      tgId: hostTgId,
      displayName: hostName,
      seat: 0,
      seatStatus: 'pending',
      wager: bet,
      dmChatId: hostTgId,
      joinedAt: nowSec,
    })
    .run();

  const debit = await applyCreditOp({
    opKey: `room:${roomId}:wager:${hostTgId}`,
    tgId: hostTgId,
    delta: -bet,
    kind: 'wager',
    eligibility,
    refType: 'room',
    refId: roomId,
    note: `${plugin.name} lobby wager`,
  });

  if (!debit.ok) {
    await db.delete(roomPlayers).where(and(eq(roomPlayers.roomId, roomId), eq(roomPlayers.tgId, hostTgId))).run();
    await db.update(rooms).set({ status: 'cancelled', lobbyMsgId, updatedAt: nowSec }).where(eq(rooms.roomId, roomId)).run();
    if (lobbyMsgId != null) {
      await safe(() =>
        editCard(chatId, lobbyMsgId, {
          title: `${plugin.emoji} ${plugin.name} Lobby (${roomId}) — Cancelled`,
          lines: ['Host wager failed; lobby cancelled.'],
          replyMarkup: { inline_keyboard: [] },
        }),
      );
    }
    return { ok: false, reason: debit.reason };
  }

  await db
    .update(roomPlayers)
    .set({ seatStatus: 'joined' })
    .where(and(eq(roomPlayers.roomId, roomId), eq(roomPlayers.tgId, hostTgId)))
    .run();

  const lobbyRows = await db
    .update(rooms)
    .set({
      lobbyMsgId,
      playerCount: 1,
      pot: bet,
      status: 'lobby',
      lastLobbyEditMs: nowMs,
      updatedAt: nowSec,
    })
    .where(eq(rooms.roomId, roomId))
    .returning()
    .run();

  return { ok: true, room: lobbyRows[0] };
}

export async function joinLobby({ roomId, tgId, nowMs = Date.now() }) {
  const room = await db.select().from(rooms).where(eq(rooms.roomId, roomId)).get();
  if (!room) return { ok: false, reason: 'room_not_found' };
  if (room.status !== 'lobby') return { ok: false, reason: 'room_closed' };
  if (room.lobbyExpiresAtMs != null && nowMs >= room.lobbyExpiresAtMs) {
    return { ok: false, reason: 'lobby_expired' };
  }

  const plugin = getGame(room.gameId);
  if (!plugin) return { ok: false, reason: 'game_not_found' };

  const user = await getUser(tgId);
  if (!user) return { ok: false, reason: 'user_not_found' };
  if (user.isBanned) return { ok: false, reason: 'banned' };

  if (plugin.kind === 'widget' && !user.hasStartedDm) {
    const botUsername = await getBotUsername();
    return {
      ok: false,
      reason: 'dm_required',
      needsDmUrl: `https://t.me/${botUsername}?start=j_${roomId}`,
    };
  }

  const existingPlayer = await db
    .select()
    .from(roomPlayers)
    .where(and(eq(roomPlayers.roomId, roomId), eq(roomPlayers.tgId, tgId)))
    .get();
  if (existingPlayer) {
    return { ok: false, reason: 'already_joined' };
  }

  if (await hasOpenRoom(tgId)) {
    return { ok: false, reason: 'open_room_exists' };
  }
  if (user.balance < room.bet) {
    return { ok: false, reason: 'insufficient_funds' };
  }

  const nowSec = Math.floor(nowMs / 1000);
  const seatReserved = await db
    .update(rooms)
    .set({
      playerCount: sql`${rooms.playerCount} + 1`,
      updatedAt: nowSec,
    })
    .where(
      and(
        eq(rooms.roomId, roomId),
        eq(rooms.status, 'lobby'),
        sql`${rooms.playerCount} < ${plugin.maxPlayers}`,
      ),
    )
    .returning()
    .run();

  if (seatReserved.length === 0) {
    return { ok: false, reason: 'room_full_or_closed' };
  }

  const seatIndex = Math.max(0, seatReserved[0].playerCount - 1);
  const inserted = await db
    .insert(roomPlayers)
    .values({
      roomId,
      tgId,
      displayName: playerDisplayName(user),
      seat: seatIndex,
      seatStatus: 'pending',
      wager: room.bet,
      dmChatId: tgId,
      joinedAt: nowSec,
    })
    .onConflictDoNothing({ target: [roomPlayers.roomId, roomPlayers.tgId] })
    .returning()
    .run();

  if (inserted.length === 0) {
    await db
      .update(rooms)
      .set({ playerCount: sql`MAX(0, ${rooms.playerCount} - 1)`, updatedAt: nowSec })
      .where(eq(rooms.roomId, roomId))
      .run();
    return { ok: false, reason: 'already_joined' };
  }

  const eligibility = gameEligibility(plugin);
  const debit = await applyCreditOp({
    opKey: `room:${roomId}:wager:${tgId}`,
    tgId,
    delta: -room.bet,
    kind: 'wager',
    eligibility,
    refType: 'room',
    refId: roomId,
    note: `${plugin.name} lobby wager`,
  });

  if (!debit.ok) {
    await db.delete(roomPlayers).where(and(eq(roomPlayers.roomId, roomId), eq(roomPlayers.tgId, tgId))).run();
    await db
      .update(rooms)
      .set({ playerCount: sql`MAX(0, ${rooms.playerCount} - 1)`, updatedAt: nowSec })
      .where(eq(rooms.roomId, roomId))
      .run();
    return { ok: false, reason: debit.reason };
  }

  const updatedRooms = await db
    .update(rooms)
    .set({
      pot: sql`${rooms.pot} + ${room.bet}`,
      updatedAt: nowSec,
    })
    .where(and(eq(rooms.roomId, roomId), eq(rooms.status, 'lobby')))
    .returning()
    .run();

  if (updatedRooms.length === 0) {
    await db.delete(roomPlayers).where(and(eq(roomPlayers.roomId, roomId), eq(roomPlayers.tgId, tgId))).run();
    await db
      .update(rooms)
      .set({ playerCount: sql`MAX(0, ${rooms.playerCount} - 1)`, updatedAt: nowSec })
      .where(and(eq(rooms.roomId, roomId), eq(rooms.status, 'lobby'), sql`${rooms.playerCount} > 0`))
      .run();
    await applyCreditOp({
      opKey: `room:${roomId}:refund:${tgId}`,
      tgId,
      delta: room.bet,
      kind: 'refund',
      eligibility,
      refType: 'room',
      refId: roomId,
      note: 'Lobby closed mid-join',
      allowBanned: true,
    });
    return { ok: false, reason: 'lobby_closed' };
  }

  await db
    .update(roomPlayers)
    .set({ seatStatus: 'joined' })
    .where(and(eq(roomPlayers.roomId, roomId), eq(roomPlayers.tgId, tgId)))
    .run();

  let updatedRoom = updatedRooms[0];

  if (updatedRoom.lobbyMsgId != null && nowMs - (updatedRoom.lastLobbyEditMs || 0) >= LOBBY_EDIT_THROTTLE_MS) {
    const claimedEdit = await db
      .update(rooms)
      .set({ lastLobbyEditMs: nowMs })
      .where(
        and(
          eq(rooms.roomId, roomId),
          eq(rooms.status, 'lobby'),
          sql`${nowMs} - ${rooms.lastLobbyEditMs} >= ${LOBBY_EDIT_THROTTLE_MS}`,
        ),
      )
      .returning()
      .run();
    if (claimedEdit.length > 0) {
      updatedRoom = claimedEdit[0];
      await editLobbyCard(updatedRoom, plugin);
    }
  }

  return { ok: true, room: updatedRoom };
}

export async function leaveLobby({ roomId, tgId, nowMs = Date.now() }) {
  const room = await db.select().from(rooms).where(eq(rooms.roomId, roomId)).get();
  if (!room) return { ok: false, reason: 'room_not_found' };
  if (room.status !== 'lobby') return { ok: false, reason: 'room_not_in_lobby' };

  const player = await db
    .select()
    .from(roomPlayers)
    .where(and(eq(roomPlayers.roomId, roomId), eq(roomPlayers.tgId, tgId)))
    .get();
  if (!player) return { ok: false, reason: 'not_in_room' };

  const plugin = getGame(room.gameId);
  const eligibility = gameEligibility(plugin);
  const nowSec = Math.floor(nowMs / 1000);

  if (room.hostTgId === tgId) {
    const cancelledRows = await db
      .update(rooms)
      .set({ status: 'cancelled', lastLobbyEditMs: nowMs, updatedAt: nowSec })
      .where(and(eq(rooms.roomId, roomId), eq(rooms.status, 'lobby')))
      .returning()
      .run();
    if (cancelledRows.length === 0) {
      return { ok: false, reason: 'room_not_in_lobby' };
    }

    const joined = await getJoinedPlayers(roomId);
    for (const p of joined) {
      if (p.wager > 0) {
        await applyCreditOp({
          opKey: `room:${roomId}:refund:${p.tgId}`,
          tgId: p.tgId,
          delta: p.wager,
          kind: 'refund',
          eligibility,
          refType: 'room',
          refId: roomId,
          note: 'Lobby cancelled by host',
          allowBanned: true,
        });
      }
    }

    if (room.lobbyMsgId != null) {
      await safe(() =>
        editCard(room.lobbyChatId, room.lobbyMsgId, {
          title: `${plugin?.emoji || '🎲'} ${plugin?.name || room.gameId} (${roomId}) — Cancelled`,
          lines: ['Cancelled — wagers refunded.'],
          replyMarkup: { inline_keyboard: [] },
        }),
      );
    }

    return { ok: true, cancelled: true };
  }

  const deletedRows = await db
    .delete(roomPlayers)
    .where(and(eq(roomPlayers.roomId, roomId), eq(roomPlayers.tgId, tgId)))
    .returning()
    .run();
  if (deletedRows.length === 0) {
    return { ok: false, reason: 'not_in_room' };
  }

  const left = deletedRows[0];
  const updatedRows = await db
    .update(rooms)
    .set({
      playerCount: sql`MAX(0, ${rooms.playerCount} - 1)`,
      pot: left.seatStatus === 'joined' ? sql`MAX(0, ${rooms.pot} - ${left.wager})` : rooms.pot,
      updatedAt: nowSec,
    })
    .where(and(eq(rooms.roomId, roomId), eq(rooms.status, 'lobby')))
    .returning()
    .run();

  if (left.seatStatus === 'joined' && left.wager > 0) {
    await applyCreditOp({
      opKey: `room:${roomId}:refund:${tgId}`,
      tgId,
      delta: left.wager,
      kind: 'refund',
      eligibility,
      refType: 'room',
      refId: roomId,
      note: 'Left lobby',
      allowBanned: true,
    });
  }

  const updatedRoom = updatedRows[0];
  if (updatedRoom && updatedRoom.lobbyMsgId != null && nowMs - (updatedRoom.lastLobbyEditMs || 0) >= LOBBY_EDIT_THROTTLE_MS) {
    const claimedEdit = await db
      .update(rooms)
      .set({ lastLobbyEditMs: nowMs })
      .where(
        and(
          eq(rooms.roomId, roomId),
          eq(rooms.status, 'lobby'),
          sql`${nowMs} - ${rooms.lastLobbyEditMs} >= ${LOBBY_EDIT_THROTTLE_MS}`,
        ),
      )
      .returning()
      .run();
    if (claimedEdit.length > 0 && plugin) {
      await editLobbyCard(claimedEdit[0], plugin);
    }
  }

  return { ok: true, cancelled: false };
}

export async function cancelExpiredLobby({ roomId, actorTgId, isAdmin = false, nowMs = Date.now() }) {
  const room = await db.select().from(rooms).where(eq(rooms.roomId, roomId)).get();
  if (!room) return { ok: false, reason: 'room_not_found' };
  if (room.status !== 'lobby') return { ok: false, reason: 'room_not_in_lobby' };
  if (room.lobbyExpiresAtMs == null || nowMs < room.lobbyExpiresAtMs) {
    return { ok: false, reason: 'not_expired' };
  }

  if (!isAdmin) {
    const seated = await db
      .select()
      .from(roomPlayers)
      .where(and(eq(roomPlayers.roomId, roomId), eq(roomPlayers.tgId, actorTgId)))
      .get();
    if (!seated) {
      return { ok: false, reason: 'not_authorized' };
    }
  }

  const nowSec = Math.floor(nowMs / 1000);
  const cancelledRows = await db
    .update(rooms)
    .set({ status: 'cancelled', lastLobbyEditMs: nowMs, updatedAt: nowSec })
    .where(and(eq(rooms.roomId, roomId), eq(rooms.status, 'lobby')))
    .returning()
    .run();

  if (cancelledRows.length === 0) {
    return { ok: false, reason: 'room_not_in_lobby' };
  }

  const plugin = getGame(room.gameId);
  const eligibility = gameEligibility(plugin);
  const joined = await getJoinedPlayers(roomId);

  for (const p of joined) {
    if (p.wager > 0) {
      await applyCreditOp({
        opKey: `room:${roomId}:refund:${p.tgId}`,
        tgId: p.tgId,
        delta: p.wager,
        kind: 'refund',
        eligibility,
        refType: 'room',
        refId: roomId,
        note: 'Lobby expired',
        allowBanned: true,
      });
    }
  }

  if (room.lobbyMsgId != null) {
    await safe(() =>
      editCard(room.lobbyChatId, room.lobbyMsgId, {
        title: `${plugin?.emoji || '🎲'} ${plugin?.name || room.gameId} (${roomId}) — Expired`,
        lines: ['Expired — wagers refunded.'],
        replyMarkup: { inline_keyboard: [] },
      }),
    );
  }

  return { ok: true };
}

export async function startRoom({ roomId, actorTgId, nowMs = Date.now() }) {
  const room = await db.select().from(rooms).where(eq(rooms.roomId, roomId)).get();
  if (!room) return { ok: false, reason: 'room_not_found' };
  if (room.status !== 'lobby') return { ok: false, reason: 'room_not_in_lobby' };
  if (room.hostTgId !== actorTgId) return { ok: false, reason: 'not_host' };
  if (room.lobbyExpiresAtMs != null && nowMs >= room.lobbyExpiresAtMs) {
    await cancelExpiredLobby({ roomId, actorTgId, isAdmin: true, nowMs });
    return { ok: false, reason: 'lobby_expired' };
  }

  const plugin = getGame(room.gameId);
  if (!plugin) return { ok: false, reason: 'game_not_found' };

  const allSeated = await getAllSeatedPlayers(roomId);
  if (allSeated.some((p) => p.seatStatus !== 'joined')) {
    return { ok: false, reason: 'join_in_progress' };
  }
  if (allSeated.length < plugin.minPlayers) {
    return { ok: false, reason: 'not_enough_players' };
  }

  // Normalize contiguous seats 0..n-1 if a middle seat left before start
  const players = [];
  for (let i = 0; i < allSeated.length; i++) {
    const p = allSeated[i];
    if (p.seat !== i) {
      await db
        .update(roomPlayers)
        .set({ seat: i })
        .where(and(eq(roomPlayers.roomId, roomId), eq(roomPlayers.tgId, p.tgId)))
        .run();
    }
    players.push({ ...p, seat: i });
  }

  const nowSec = Math.floor(nowMs / 1000);
  const { serverSeed, seedHash } = createCommitment();
  const clientSeed = buildRoomClientSeed(roomId, players.map((p) => p.tgId));
  const fair = makeFair(serverSeed, clientSeed, 0);
  const roomStub = { ...room, seedHash, clientSeed, status: 'active' };
  const initRes = plugin.createInitialState({ room: roomStub, players, fair, nowMs }) || {};
  const state = initRes.state ?? {};
  const privateStates = initRes.privateStates || {};
  const turnDeadlineMs = nowMs + plugin.turnTimeoutSec * 1000;

  const startedRows = await db
    .update(rooms)
    .set({
      status: 'active',
      serverSeed,
      seedHash,
      clientSeed,
      nonce: fair.getNonce(),
      stateJson: JSON.stringify(state),
      turnDeadlineMs,
      lastLobbyEditMs: nowMs,
      updatedAt: nowSec,
    })
    .where(and(eq(rooms.roomId, roomId), eq(rooms.status, 'lobby')))
    .returning()
    .run();

  if (startedRows.length === 0) {
    return { ok: false, reason: 'room_not_in_lobby' };
  }

  const activeRoom = startedRows[0];
  const safeRoom = { ...activeRoom, serverSeed: null };

  for (const p of players) {
    if (privateStates[p.tgId] !== undefined) {
      await db
        .update(roomPlayers)
        .set({ privateJson: JSON.stringify(privateStates[p.tgId]) })
        .where(and(eq(roomPlayers.roomId, roomId), eq(roomPlayers.tgId, p.tgId)))
        .run();
    }
  }

  if (plugin.kind === 'widget') {
    const sentWidgets = [];
    for (const p of players) {
      const chatId = p.dmChatId ?? p.tgId;
      const widgetData = plugin.formatWidgetData({ state, player: p, room: safeRoom });
      const chatDataJson = assertWidgetDataSize(widgetData);
      const replyMarkup = buildGameReplyMarkup(plugin, { state, player: p, room: safeRoom });
      let sent = null;
      try {
        try {
          sent = await safe(() =>
            api.sendWidget({
              chat_id: chatId,
              html: plugin.widgetHtml,
              width: 0,
              height: 0,
              chat_data: chatDataJson,
              caption: `${plugin.emoji} ${plugin.name} · Room ${roomId}`,
              allow_queries: true,
              reply_markup: replyMarkup,
            }),
          );
        } catch (err) {
          if (!isWidgetNotAllowed(err)) {
            throw err;
          }
          sent = await safe(() =>
            sendCard(chatId, {
              ...formatRoomDmCard(plugin, safeRoom, state, widgetData, p.tgId),
              replyMarkup,
            }),
          );
        }
      } catch (err) {
        const blocked = isBlocked(err);
        if (!blocked) {
          console.warn('sendWidget failed during startRoom', { roomId, tgId: p.tgId, err: String(err?.message || err) });
        }
        const cancelledRows = await db
          .update(rooms)
          .set({
            status: 'cancelled',
            turnDeadlineMs: null,
            lastLobbyEditMs: nowMs,
            updatedAt: nowSec,
          })
          .where(and(eq(rooms.roomId, roomId), eq(rooms.status, 'active')))
          .returning()
          .run();

        if (cancelledRows.length > 0) {
          const eligibility = gameEligibility(plugin);
          for (const jp of players) {
            if (jp.wager > 0) {
              await applyCreditOp({
                opKey: `room:${roomId}:refund:${jp.tgId}`,
                tgId: jp.tgId,
                delta: jp.wager,
                kind: 'refund',
                eligibility,
                refType: 'room',
                refId: roomId,
                note: blocked ? 'DM blocked on game start' : 'DM widget delivery failed',
                allowBanned: true,
              });
            }
          }
        }

        for (const w of sentWidgets) {
          try {
            await stripReplyMarkup(w.chatId, w.messageId);
          } catch (stripErr) {
            if (!isBlocked(stripErr)) {
              console.warn('stripReplyMarkup failed on rollback', { roomId, err: String(stripErr?.message || stripErr) });
            }
          }
        }

        if (activeRoom.lobbyMsgId != null) {
          try {
            await editCard(activeRoom.lobbyChatId, activeRoom.lobbyMsgId, {
              title: `${plugin.emoji} ${plugin.name} (${roomId}) — Cancelled`,
              lines: ['Cancelled (a player blocked DM)'],
              replyMarkup: { inline_keyboard: [] },
            });
          } catch (cardErr) {
            console.warn('lobby cancel card edit failed', { roomId, err: String(cardErr?.message || cardErr) });
          }
        }

        return {
          ok: false,
          reason: blocked ? 'dm_blocked' : 'dm_send_failed',
          blockedTgId: p.tgId,
        };
      }

      if (sent?.message_id != null) {
        sentWidgets.push({ chatId, messageId: sent.message_id });
        p.dmWidgetMsgId = sent.message_id;
        await db
          .update(roomPlayers)
          .set({ dmWidgetMsgId: sent.message_id })
          .where(and(eq(roomPlayers.roomId, roomId), eq(roomPlayers.tgId, p.tgId)))
          .run();
      }
    }
  }

  if (activeRoom.lobbyMsgId != null) {
    const activeMarkup = plugin.kind === 'sticker'
      ? buildGameReplyMarkup(plugin, { state, player: players[0], room: safeRoom })
      : { inline_keyboard: [[{ text: 'Claim Timeout', callback_data: `r:x:${roomId}`, style: 'danger' }]] };

    const lines = plugin.kind === 'widget'
      ? [`In Progress — check your DM`, `Players: ${players.map((p) => sanitizeWidgetText(p.displayName, 16)).join(', ')}`]
      : (plugin.formatGroupSummary({ state, players, room: safeRoom }).lines || ['In Progress']);

    await safe(() =>
      editCard(activeRoom.lobbyChatId, activeRoom.lobbyMsgId, {
        title: `${plugin.emoji} ${plugin.name} (${roomId}) — In Progress`,
        lines,
        footer: `Hash: ${seedHash.slice(0, 16)}`,
        replyMarkup: activeMarkup,
      }),
    );
  }

  return { ok: true, room: activeRoom };
}

export async function handleRoomAction({ roomId, tgId, action, nowMs = Date.now() }) {
  const room = await db.select().from(rooms).where(eq(rooms.roomId, roomId)).get();
  if (!room) return { ok: false, error: 'Room not found' };
  if (room.status !== 'active') return { ok: false, error: 'Room is not active' };

  const plugin = getGame(room.gameId);
  if (!plugin) return { ok: false, error: 'Game not found' };

  const players = await getJoinedPlayers(roomId);
  const actor = players.find((p) => p.tgId === tgId);
  if (!actor) return { ok: false, error: 'You are not in this room' };

  const state = parseJson(room.stateJson, {});
  const privateState = parseJson(actor.privateJson, {});
  const fair = makeFair(room.serverSeed, room.clientSeed, room.nonce || 0);

  let res = plugin.handleAction({ state, privateState, player: actor, action, fair, nowMs });
  if (!res || !res.ok) {
    return { ok: false, error: res?.error || 'Action rejected', finished: false };
  }

  if (res.requestDice) {
    const targetChatId = room.mode === 'group' ? room.lobbyChatId : (actor.dmChatId ?? actor.tgId);
    const diceParams = {
      chat_id: targetChatId,
      emoji: res.requestDice,
      ...(room.mode === 'group' && room.lobbyThreadId != null ? { message_thread_id: room.lobbyThreadId } : {}),
    };
    const diceMsg = await api.sendDice(diceParams);
    const diceValue = diceMsg?.dice?.value ?? null;
    res = plugin.handleAction({
      state: res.state ?? state,
      privateState,
      player: actor,
      action,
      fair,
      diceValue,
      nowMs,
    });
    if (!res || !res.ok) {
      return { ok: false, error: res?.error || 'Dice action failed', finished: false };
    }
  }

  const nextState = res.state ?? state;
  const nextNonce = fair.getNonce();
  const nowSec = Math.floor(nowMs / 1000);
  const currentNonce = room.nonce || 0;
  const extraWager = Number.isSafeInteger(res.extraWager) && res.extraWager > 0 ? res.extraWager : 0;
  const extraKey = res.extraWagerKey ? String(res.extraWagerKey) : String(currentNonce);
  const extraNote = res.extraWagerNote ? String(res.extraWagerNote) : 'extra bet';
  const eligibility = gameEligibility(plugin);

  if (extraWager > 0) {
    const freshUser = await getUser(tgId);
    if (!freshUser || freshUser.balance < extraWager) {
      return { ok: false, error: 'insufficient_funds', reason: 'insufficient_funds' };
    }
    const extraOp = await applyCreditOp({
      opKey: `room:${roomId}:extra:${tgId}:${extraKey}`,
      tgId,
      delta: -extraWager,
      kind: 'wager',
      eligibility,
      refType: 'room',
      refId: roomId,
      note: `${plugin.name} ${extraNote}`,
    });
    if (!extraOp.ok) {
      return { ok: false, error: 'insufficient_funds', reason: extraOp.reason };
    }
  }

  const refundExtra = async () => {
    if (extraWager > 0) {
      await applyCreditOp({
        opKey: `room:${roomId}:extra_refund:${tgId}:${extraKey}`,
        tgId,
        delta: extraWager,
        kind: 'refund',
        eligibility,
        refType: 'room',
        refId: roomId,
        note: `${plugin.name} ${extraNote} CAS rollback`,
        allowBanned: true,
      });
    }
  };

  if (res.finished) {
    const settled = await settleRoom({
      room,
      plugin,
      players,
      nextState,
      nextNonce,
      payoutPlan: res.payoutPlan || [],
      privateStates: res.privateStates,
      extraWager,
      extraWagerTgId: tgId,
      nowMs,
    });
    if (!settled.ok) {
      await refundExtra();
      const alreadySettled = settled.reason === 'already_settled';
      return {
        ok: false,
        reason: settled.reason,
        error: alreadySettled ? 'Room already settled' : 'Room state changed, retry.',
        finished: alreadySettled,
      };
    }
    return { ok: true, finished: true };
  }

  const updatedRows = await db
    .update(rooms)
    .set({
      ...(extraWager > 0 ? { pot: sql`${rooms.pot} + ${extraWager}` } : {}),
      stateJson: JSON.stringify(nextState),
      nonce: nextNonce,
      turnDeadlineMs: nowMs + plugin.turnTimeoutSec * 1000,
      updatedAt: nowSec,
    })
    .where(
      and(
        eq(rooms.roomId, roomId),
        eq(rooms.status, 'active'),
        eq(rooms.stateJson, room.stateJson),
        eq(rooms.nonce, room.nonce),
      ),
    )
    .returning()
    .run();

  if (updatedRows.length === 0) {
    await refundExtra();
    const latest = await db.select({ status: rooms.status }).from(rooms).where(eq(rooms.roomId, roomId)).get();
    const alreadySettled = !latest || latest.status !== 'active';
    return {
      ok: false,
      reason: alreadySettled ? 'already_settled' : 'stale_state',
      error: alreadySettled ? 'Room is no longer active' : 'Room state changed, retry.',
      finished: alreadySettled,
    };
  }

  if (extraWager > 0) {
    await db
      .update(roomPlayers)
      .set({ wager: sql`${roomPlayers.wager} + ${extraWager}` })
      .where(and(eq(roomPlayers.roomId, roomId), eq(roomPlayers.tgId, tgId)))
      .run();
  }

  await persistPrivateStates(roomId, players, res.privateStates);
  await syncPlayerWidgets(plugin, nextState, players, { ...updatedRows[0], serverSeed: null });

  if (plugin.kind === 'sticker' && updatedRows[0].mode === 'group' && updatedRows[0].lobbyMsgId != null) {
    const safeRoom = { ...updatedRows[0], serverSeed: null };
    const summary = plugin.formatGroupSummary({ state: nextState, players, room: safeRoom });
    const nextTurnPlayer = players.find((p) => p.tgId === nextState.turnTgId) || players[0];
    const nextMarkup = buildGameReplyMarkup(plugin, { state: nextState, player: nextTurnPlayer, room: safeRoom });
    await safe(() =>
      editCard(safeRoom.lobbyChatId, safeRoom.lobbyMsgId, {
        title: summary.title,
        lines: summary.lines,
        footer: summary.footer,
        replyMarkup: nextMarkup,
      }),
    );
  }

  return { ok: true, finished: false };
}

export async function handleRoomTimeout({ roomId, actorTgId, nowMs = Date.now() }) {
  const room = await db.select().from(rooms).where(eq(rooms.roomId, roomId)).get();
  if (!room) return { ok: false, reason: 'room_not_found' };
  if (room.status !== 'active') return { ok: false, reason: 'room_not_active' };
  if (room.mode !== 'group') return { ok: false, reason: 'solo_timeout_unsupported' };
  if (room.turnDeadlineMs == null || nowMs < room.turnDeadlineMs) {
    return { ok: false, reason: 'not_timed_out' };
  }

  const players = await getJoinedPlayers(roomId);
  const actor = players.find((p) => p.tgId === actorTgId);
  if (!actor) return { ok: false, reason: 'not_in_room' };

  const plugin = getGame(room.gameId);
  if (!plugin) return { ok: false, reason: 'game_not_found' };

  const state = parseJson(room.stateJson, {});
  const timedOutTgId =
    state.turnTgId ??
    state.players?.[0]?.tgId ??
    players.find((p) => p.tgId !== actorTgId)?.tgId ??
    players[0]?.tgId;

  const fair = makeFair(room.serverSeed, room.clientSeed, room.nonce || 0);
  const res = plugin.handleTimeout({ state, timedOutTgId, players, room, fair, nowMs }) || {};
  const nextState = res.state ?? state;
  const nextNonce = fair.getNonce();

  if (res.finished) {
    const settled = await settleRoom({
      room,
      plugin,
      players,
      nextState,
      nextNonce,
      payoutPlan: res.payoutPlan || [],
      privateStates: res.privateStates,
      nowMs,
    });
    if (!settled.ok) {
      return { ok: false, finished: settled.reason === 'already_settled', reason: settled.reason };
    }
    return { ok: true, finished: true };
  }

  const nowSec = Math.floor(nowMs / 1000);
  const updatedRows = await db
    .update(rooms)
    .set({
      stateJson: JSON.stringify(nextState),
      nonce: nextNonce,
      turnDeadlineMs: nowMs + plugin.turnTimeoutSec * 1000,
      updatedAt: nowSec,
    })
    .where(
      and(
        eq(rooms.roomId, roomId),
        eq(rooms.status, 'active'),
        eq(rooms.stateJson, room.stateJson),
        eq(rooms.nonce, room.nonce),
      ),
    )
    .returning()
    .run();

  if (updatedRows.length === 0) {
    const latest = await db.select({ status: rooms.status }).from(rooms).where(eq(rooms.roomId, roomId)).get();
    return {
      ok: false,
      reason: !latest || latest.status !== 'active' ? 'room_not_active' : 'stale_state',
    };
  }

  await persistPrivateStates(roomId, players, res.privateStates);
  await syncPlayerWidgets(plugin, nextState, players, { ...updatedRows[0], serverSeed: null });
  return { ok: true, finished: false };
}

export async function verifyRoom(roomId) {
  const room = await db.select().from(rooms).where(eq(rooms.roomId, roomId)).get();
  if (!room) return { ok: false, reason: 'room_not_found' };
  if (room.status !== 'settled') return { ok: false, reason: 'room_not_settled' };
  if (!room.serverSeed || !room.seedHash || !room.clientSeed) {
    return { ok: false, reason: 'no_fairness_data' };
  }

  const check = verifyCommitment({
    serverSeed: room.serverSeed,
    seedHash: room.seedHash,
    clientSeed: room.clientSeed,
    nonce: 0,
    max: 2,
  });

  const summary = [
    check.valid ? `Verified room ${room.roomId}` : `Verification FAILED for room ${room.roomId}`,
    `Game: ${room.gameId} · Nonces used: ${room.nonce}`,
    `Seed Hash: ${room.seedHash}`,
    `Server Seed: ${room.serverSeed}`,
    `Client Seed: ${room.clientSeed}`,
  ].join('\n');

  return { ok: check.valid, summary };
}

export async function retryRoom({ roomId, tgId, nowMs = Date.now() }) {
  const room = await db.select().from(rooms).where(eq(rooms.roomId, roomId)).get();
  if (!room || room.status !== 'settled') {
    return { ok: false, reason: 'room_not_settled' };
  }

  const player = await db
    .select()
    .from(roomPlayers)
    .where(and(eq(roomPlayers.roomId, roomId), eq(roomPlayers.tgId, tgId)))
    .get();
  if (!player) {
    return { ok: false, reason: 'not_in_room' };
  }

  const user = await getUser(tgId);
  if (!user || user.isBanned) {
    return { ok: false, reason: 'banned' };
  }

  if (await hasOpenRoom(tgId)) {
    return { ok: false, reason: 'already_in_room' };
  }

  const res =
    room.mode === 'group'
      ? await createGroupLobby({
          gameId: room.gameId,
          hostTgId: tgId,
          chatId: room.lobbyChatId,
          threadId: room.lobbyThreadId ?? null,
          bet: room.bet,
          allowHidden: true,
          nowMs,
        })
      : await createSoloRoom({
          gameId: room.gameId,
          tgId,
          bet: room.bet,
          allowHidden: true,
          nowMs,
        });

  if (res.ok && player.dmWidgetMsgId != null) {
    const dmChatId = player.dmChatId ?? player.tgId;
    await safe(() => stripReplyMarkup(dmChatId, player.dmWidgetMsgId));
  }

  return res;
}
