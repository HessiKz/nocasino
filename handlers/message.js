import { api } from 'sdk';
import { withUpdateClaim, pruneProcessed } from 'lib/idempotency';
import { ensureUser, getUser } from 'lib/wallet';
import { sendHomeWidget } from 'lib/home';
import {
  touchGroupMember,
  getGlobalLeaderboard,
  getGroupLeaderboard,
  formatLeaderboardCard,
} from 'lib/leaderboard';
import { ensureBootstrapAdmins, handleAdminCommand } from 'lib/admin';
import {
  createSoloRoom,
  createGroupLobby,
  joinLobby,
  verifyRoom,
} from 'lib/rooms';
import { getGame, listVisibleGames } from 'lib/games/registry';
import { safe, getBotUsername, sendCard } from 'lib/telegram';
import { escapeHtml } from 'lib/sanitize';
import { ensureBuiltinGames } from 'lib/actions';

function isGroupChat(chat) {
  return chat?.type === 'group' || chat?.type === 'supergroup';
}

function formatPlayError(reason, plugin, bet) {
  switch (reason) {
    case 'invalid_bet':
      return plugin
        ? `Invalid bet. Allowed for ${plugin.emoji} ${plugin.name}: ${plugin.minBet}–${plugin.maxBet} credits.`
        : 'Invalid bet amount.';
    case 'min_players_not_met':
      return plugin
        ? `${plugin.emoji} ${plugin.name} requires at least ${plugin.minPlayers} players (use /play ${plugin.id} in a group).`
        : 'Cannot play solo.';
    case 'solo_only':
      return plugin
        ? `${plugin.emoji} ${plugin.name} is a solo game — play it in DM with /play ${plugin.id} ${bet ?? plugin.minBet}.`
        : 'This game is solo-only — play it in DM.';
    case 'insufficient_funds':
      return 'Insufficient credits.';
    case 'open_room_exists':
      return 'You already have an open room. Finish or leave it first.';
    case 'banned':
      return 'Your account is banned.';
    default:
      return `Could not start game (${reason || 'unknown'}).`;
  }
}

async function launchGameCommand({ gameId, betArg, tgId, chatId, threadId, isPrivate }) {
  const plugin = getGame(gameId);
  if (!plugin || plugin.hidden) {
    await replyText(chatId, `Unknown game "${gameId}". Use /play to list games.`, threadId);
    return;
  }

  let bet = plugin.minBet;
  if (betArg !== undefined) {
    const parsedBet = Number(betArg);
    if (!Number.isSafeInteger(parsedBet)) {
      await replyText(
        chatId,
        `Invalid bet. Usage: /play ${plugin.id} <${plugin.minBet}–${plugin.maxBet}>`,
        threadId,
      );
      return;
    }
    bet = parsedBet;
  }

  if (isPrivate) {
    const res = await createSoloRoom({ gameId: plugin.id, tgId, bet });
    if (!res.ok) {
      await replyText(chatId, formatPlayError(res.reason, plugin, bet), threadId);
    }
    return;
  }

  const res = await createGroupLobby({
    gameId: plugin.id,
    hostTgId: tgId,
    chatId,
    threadId: threadId ?? null,
    bet,
  });
  if (res.ok) return;
  if (res.reason === 'dm_required' && res.needsDmUrl) {
    await replyText(chatId, `Start a DM with the bot first to host ${plugin.emoji} ${plugin.name}.`, threadId, {
      reply_markup: {
        inline_keyboard: [[{ text: 'Open Bot DM', url: res.needsDmUrl }]],
      },
    });
    return;
  }
  await replyText(chatId, formatPlayError(res.reason || res.error, plugin, bet), threadId);
}

function formatJoinError(reason) {
  switch (reason) {
    case 'room_not_found':
      return 'Room not found.';
    case 'room_closed':
      return 'Room already started or closed.';
    case 'lobby_expired':
      return 'Room lobby expired.';
    case 'banned':
      return 'Your account is banned.';
    case 'already_joined':
      return 'You have already joined this room.';
    case 'open_room_exists':
      return 'Already in another open room. Finish or leave it first.';
    case 'insufficient_funds':
      return 'Insufficient credits to join this room.';
    case 'room_full_or_closed':
      return 'Room is full or closed.';
    default:
      return `Could not join room (${reason || 'unknown'}).`;
  }
}

function parseCommand(text) {
  if (!text || typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed.startsWith('/')) return null;

  const parts = trimmed.split(/\s+/);
  const rawHead = parts[0];
  const match = rawHead.match(/^\/([a-z0-9_]+)(?:@([a-z0-9_]+))?$/i);
  if (!match) return null;

  return {
    cmd: match[1].toLowerCase(),
    targetBot: match[2] ? match[2].toLowerCase() : null,
    args: parts.slice(1),
  };
}

async function replyText(chatId, text, threadId, extra = {}) {
  return await safe(() =>
    api.sendMessage({
      chat_id: chatId,
      text,
      ...(threadId != null ? { message_thread_id: threadId } : {}),
      ...extra,
    }),
  );
}

export default async function (message, ctx) {
  if (!message?.from || message.from.is_bot || !message.chat) return;

  ensureBuiltinGames();

  const chat = message.chat;
  const chatId = chat.id;
  const threadId = message.message_thread_id ?? undefined;
  const tgId = message.from.id;
  const isPrivate = chat.type === 'private';
  const isGroup = isGroupChat(chat);

  await withUpdateClaim(ctx, async (markCommitted) => {
    await ensureUser({
      tgId,
      firstName: message.from.first_name,
      username: message.from.username ?? null,
      startedDm: isPrivate,
    });

    if (isGroup) {
      await touchGroupMember(chatId, tgId);
    }

    const parsed = parseCommand(message.text);
    if (!parsed) {
      markCommitted();
      return;
    }

    if (parsed.targetBot) {
      const botUsername = (await getBotUsername()).toLowerCase();
      if (parsed.targetBot !== botUsername) {
        markCommitted();
        return;
      }
    }

    const { cmd, args } = parsed;
    const user = await getUser(tgId);
    if (user?.isBanned && cmd !== 'admin') {
      await replyText(chatId, 'Your account is banned.', threadId);
      markCommitted();
      return;
    }

    if (cmd === 'start' || cmd === 'home') {
      if (!isPrivate) {
        const botUsername = await getBotUsername();
        await replyText(chatId, 'Open your private chat with me for Home and wallet controls.', threadId, {
          reply_markup: {
            inline_keyboard: [[{ text: 'Open Bot DM', url: `https://t.me/${botUsername}?start=home` }]],
          },
        });
        markCommitted();
        return;
      }

      if (cmd === 'start' && args[0] && args[0].startsWith('j_')) {
        const roomId = args[0].slice(2).trim();
        if (roomId) {
          const joinRes = await joinLobby({ roomId, tgId });
          if (joinRes.ok) {
            await replyText(
              chatId,
              `Joined room ${roomId} (bet: ${joinRes.room.bet}). Waiting for host to start.`,
            );
          } else {
            await replyText(chatId, formatJoinError(joinRes.reason));
          }
        }
      }

      await sendHomeWidget(chatId, tgId);
      markCommitted();
      return;
    }

    if (cmd === 'play') {
      if (args.length > 0) {
        const gameId = args[0].trim().toLowerCase();
        await launchGameCommand({
          gameId,
          betArg: args[1],
          tgId,
          chatId,
          threadId,
          isPrivate,
        });
        markCommitted();
        return;
      }

      const visible = listVisibleGames();
      if (visible.length === 0) {
        await replyText(chatId, 'No games are enabled yet — coming soon!', threadId);
      } else {
        const visibleSubset = visible.slice(0, 12);
        const lines = visibleSubset.map((g) => `${g.emoji} ${g.name} (${g.minBet}–${g.maxBet}) · /play ${g.id} ${g.minBet}`);
        const quickButtons = isPrivate
          ? visibleSubset.map((g) => {
              const shortName =
                g.id === 'dice'
                  ? 'Dice'
                  : g.id === 'slots'
                    ? 'Slots'
                    : g.id === 'blackjack'
                      ? 'BJ'
                      : g.id === 'poker'
                        ? 'Poker'
                        : g.id === 'roulette'
                          ? 'Roulette'
                          : g.id === 'plinko'
                            ? 'Plinko'
                            : g.id === 'crash'
                              ? 'Crash'
                              : g.id === 'mines'
                                ? 'Mines'
                                : g.id === 'chicken'
                                  ? 'Chicken'
                                  : g.id === 'treasure'
                                    ? 'Treasure'
                                    : g.id === 'safe'
                                      ? 'Safe'
                                      : g.id === 'hilo'
                                        ? 'Hi-Lo'
                                        : g.name;
              return {
                text: `${g.emoji} ${shortName}`,
                callback_data: `p:${g.id}:${g.minBet}`,
                style: 'primary',
              };
            })
          : [];
        const chunkSz = quickButtons.length > 6 ? 3 : 2;
        const quickRows = [];
        for (let i = 0; i < quickButtons.length; i += chunkSz) {
          quickRows.push(quickButtons.slice(i, i + chunkSz));
        }
        await replyText(
          chatId,
          `Available games:\n${lines.join('\n')}\n\nUsage: /play <game> [bet]`,
          threadId,
          quickRows.length > 0 ? { reply_markup: { inline_keyboard: quickRows } } : {},
        );
      }
      markCommitted();
      return;
    }

    if (
      cmd === 'dice' ||
      cmd === 'slots' ||
      cmd === 'blackjack' ||
      cmd === 'bj' ||
      cmd === 'poker' ||
      cmd === 'holdem' ||
      cmd === 'roulette' ||
      cmd === 'rl' ||
      cmd === 'plinko' ||
      cmd === 'crash' ||
      cmd === 'mines' ||
      cmd === 'chicken' ||
      cmd === 'chicken_road' ||
      cmd === 'road' ||
      cmd === 'treasure' ||
      cmd === 'hunt' ||
      cmd === 'safe' ||
      cmd === 'vault' ||
      cmd === 'hilo' ||
      cmd === 'higher' ||
      cmd === 'hl'
    ) {
      const resolvedGameId =
        cmd === 'bj'
          ? 'blackjack'
          : cmd === 'holdem'
            ? 'poker'
            : cmd === 'rl'
              ? 'roulette'
              : cmd === 'chicken_road' || cmd === 'road'
                ? 'chicken'
                : cmd === 'hunt'
                  ? 'treasure'
                  : cmd === 'vault'
                    ? 'safe'
                    : cmd === 'higher' || cmd === 'hl'
                      ? 'hilo'
                      : cmd;
      await launchGameCommand({
        gameId: resolvedGameId,
        betArg: args[0],
        tgId,
        chatId,
        threadId,
        isPrivate,
      });
      markCommitted();
      return;
    }

    if (cmd === 'top') {
      if (isGroup) {
        const { entries, callerRank } = await getGroupLeaderboard(chatId, tgId, 10);
        const card = formatLeaderboardCard('🏆 Group Top 10', entries, callerRank);
        await safe(() => sendCard(chatId, { ...card, threadId }));
      } else {
        const { entries, callerRank } = await getGlobalLeaderboard(tgId, 10);
        const card = formatLeaderboardCard('🏆 Global Top 10', entries, callerRank);
        await safe(() => sendCard(chatId, card));
      }
      markCommitted();
      return;
    }

    if (cmd === 'verify') {
      const roomId = args[0]?.trim();
      if (!roomId) {
        await replyText(chatId, 'Usage: /verify <roomId>', threadId);
        markCommitted();
        return;
      }
      const res = await verifyRoom(roomId);
      if (res.ok) {
        await replyText(chatId, res.summary, threadId);
      } else {
        const reasonText =
          res.reason === 'room_not_found'
            ? 'Room not found.'
            : res.reason === 'room_not_settled'
              ? 'Room is not settled yet; seeds remain hidden until settlement.'
              : `Verification unavailable (${res.reason}).`;
        await replyText(chatId, reasonText, threadId);
      }
      markCommitted();
      return;
    }

    if (cmd === 'admin') {
      await ensureBootstrapAdmins();
      const response = await handleAdminCommand(message, args, async ({ actorId, bet }) => {
        if (isPrivate) {
          const res = await createSoloRoom({
            gameId: '_selftest_flip',
            tgId: actorId,
            bet,
            allowHidden: true,
          });
          return res.ok ? `Selftest solo room ${res.room.roomId} started (bet ${bet}).` : `Selftest failed: ${res.reason}`;
        }

        const res = await createGroupLobby({
          gameId: '_selftest_flip',
          hostTgId: actorId,
          chatId,
          threadId: threadId ?? null,
          bet,
          allowHidden: true,
        });
        if (res.ok) {
          return `Selftest lobby ${res.room.roomId} opened (bet ${bet}).`;
        }
        if (res.reason === 'dm_required' && res.needsDmUrl) {
          await replyText(chatId, 'Start a DM with the bot first to run selftest.', threadId, {
            reply_markup: {
              inline_keyboard: [[{ text: 'Open Bot DM', url: res.needsDmUrl }]],
            },
          });
          return null;
        }
        return `Selftest failed: ${res.reason}`;
      });

      if (response) {
        await replyText(chatId, escapeHtml(response), threadId, { parse_mode: 'HTML' });
      }
      if ((ctx?.update?.update_id ?? 0) % 200 === 0) {
        await pruneProcessed();
      }
      markCommitted();
      return;
    }

    markCommitted();
  });
}
