import { api } from 'sdk';
import { ensureUser, getUser } from 'lib/wallet';
import { handleHomeAction } from 'lib/home';
import {
  createSoloRoom,
  createGroupLobby,
  joinLobby,
  leaveLobby,
  startRoom,
  handleRoomAction,
  handleRoomTimeout,
  retryRoom,
} from 'lib/rooms';
import { getGame, registerGame } from 'lib/games/registry';
import { selftestFlipPlugin } from 'lib/games/selftest-flip';
import { dicePlugin } from 'lib/games/dice';
import { slotsPlugin } from 'lib/games/slots';
import { blackjackPlugin } from 'lib/games/blackjack';
import { pokerPlugin } from 'lib/games/poker';
import { roulettePlugin } from 'lib/games/roulette';
import { plinkoPlugin } from 'lib/games/plinko';
import { crashPlugin } from 'lib/games/crash';
import { minesPlugin } from 'lib/games/mines';
import { chickenPlugin } from 'lib/games/chicken';
import { treasurePlugin } from 'lib/games/treasure';
import { safePlugin } from 'lib/games/safe';
import { hiloPlugin } from 'lib/games/hilo';
import { safe } from 'lib/telegram';

export function ensureBuiltinGames() {
  if (!getGame('_selftest_flip')) {
    registerGame(selftestFlipPlugin);
  }
  if (!getGame('dice')) {
    registerGame(dicePlugin);
  }
  if (!getGame('slots')) {
    registerGame(slotsPlugin);
  }
  if (!getGame('blackjack')) {
    registerGame(blackjackPlugin);
  }
  if (!getGame('poker')) {
    registerGame(pokerPlugin);
  }
  if (!getGame('roulette')) {
    registerGame(roulettePlugin);
  }
  if (!getGame('plinko')) {
    registerGame(plinkoPlugin);
  }
  if (!getGame('crash')) {
    registerGame(crashPlugin);
  }
  if (!getGame('mines')) {
    registerGame(minesPlugin);
  }
  if (!getGame('chicken')) {
    registerGame(chickenPlugin);
  }
  if (!getGame('treasure')) {
    registerGame(treasurePlugin);
  }
  if (!getGame('safe')) {
    registerGame(safePlugin);
  }
  if (!getGame('hilo')) {
    registerGame(hiloPlugin);
  }
}

function formatRoomReason(reason) {
  switch (reason) {
    case 'room_not_found':
      return 'Room not found.';
    case 'room_closed':
    case 'room_not_in_lobby':
      return 'Lobby is no longer open.';
    case 'room_not_active':
    case 'already_settled':
      return 'Game already settled.';
    case 'lobby_expired':
      return 'Lobby expired.';
    case 'banned':
      return 'Account banned.';
    case 'dm_required':
      return 'Open Bot DM first via the Open Bot DM button.';
    case 'already_joined':
      return 'You are already in this lobby.';
    case 'open_room_exists':
    case 'already_in_room':
      return 'Finish your open room first.';
    case 'room_not_settled':
      return 'Room is not settled yet.';
    case 'insufficient_funds':
      return 'Insufficient credits.';
    case 'room_full_or_closed':
      return 'Room is full or closed.';
    case 'not_host':
      return 'Only the host can start the room.';
    case 'not_enough_players':
      return 'Not enough players to start.';
    case 'not_in_room':
      return 'You are not in this room.';
    case 'not_timed_out':
      return 'Turn has not timed out yet.';
    case 'solo_only':
      return 'This game is solo-only — play it in DM.';
    default:
      return reason ? `Action failed (${reason}).` : 'Action failed.';
  }
}

export async function dispatchAction({ chat, from, messageId, data, replyToast }) {
  ensureBuiltinGames();

  const toast = typeof replyToast === 'function' ? replyToast : async () => {};
  const tgId = from?.id;
  if (!tgId || !data || typeof data !== 'string') {
    await toast('Invalid action.', true);
    return;
  }

  const chatType = chat?.type;
  const chatId = chat?.id ?? tgId;

  await ensureUser({
    tgId,
    firstName: from.first_name,
    username: from.username ?? null,
    startedDm: chatType === 'private',
  });

  const user = await getUser(tgId);
  if (!user || user.isBanned) {
    await toast('Account banned.', true);
    return;
  }

  if (data.startsWith('h:')) {
    await handleHomeAction({
      chatId,
      tgId,
      messageId,
      action: data,
      replyToast: toast,
    });
    return;
  }

  if (data.startsWith('r:')) {
    const parts = data.split(':');
    const op = parts[1];
    const roomId = parts[2];
    if (!roomId) {
      await toast('Invalid room action.', true);
      return;
    }

    if (op === 'j') {
      const res = await joinLobby({ roomId, tgId });
      if (res.ok) {
        await toast('Joined lobby!', false);
      } else {
        await toast(formatRoomReason(res.reason), true);
      }
      return;
    }

    if (op === 's') {
      const res = await startRoom({ roomId, actorTgId: tgId });
      if (res.ok) {
        await toast('Game started!', false);
      } else {
        await toast(formatRoomReason(res.reason), true);
      }
      return;
    }

    if (op === 'l') {
      const res = await leaveLobby({ roomId, tgId });
      if (res.ok) {
        await toast(res.cancelled ? 'Lobby cancelled and refunded.' : 'Left lobby.', false);
      } else {
        await toast(formatRoomReason(res.reason), true);
      }
      return;
    }

    if (op === 'x') {
      const res = await handleRoomTimeout({ roomId, actorTgId: tgId });
      if (res.ok) {
        await toast(res.finished ? 'Timeout claimed!' : 'Turn advanced.', false);
      } else {
        await toast(formatRoomReason(res.reason), true);
      }
      return;
    }

    if (op === 'r') {
      const res = await retryRoom({ roomId, tgId });
      if (res.ok) {
        await toast(res.room?.mode === 'group' ? 'New lobby created!' : 'New round started!', false);
      } else {
        await toast(formatRoomReason(res.reason), true);
      }
      return;
    }

    await toast('Unknown room action.', true);
    return;
  }

  if (data.startsWith('g:')) {
    const firstSep = data.indexOf(':');
    const secondSep = data.indexOf(':', firstSep + 1);
    if (secondSep === -1) {
      await toast('Invalid game action.', true);
      return;
    }
    const roomId = data.slice(firstSep + 1, secondSep);
    const action = data.slice(secondSep + 1);
    if (!roomId || !action) {
      await toast('Invalid game action.', true);
      return;
    }

    const res = await handleRoomAction({ roomId, tgId, action });
    if (res.ok) {
      await toast(res.finished ? 'Round settled!' : 'Move recorded.', false);
    } else {
      const msg =
        res.error === 'insufficient_funds'
          ? 'Not enough credits for this bet.'
          : (res.error || formatRoomReason(res.reason));
      await toast(msg, true);
    }
    return;
  }

  if (data.startsWith('p:')) {
    const parts = data.split(':');
    const gameId = parts[1];
    const plugin = gameId ? getGame(gameId) : null;
    if (!plugin || plugin.hidden) {
      await toast('Game not found.', true);
      return;
    }
    const parsedBet = parts[2] != null && parts[2] !== '' ? Number(parts[2]) : plugin.minBet;
    const bet = Number.isSafeInteger(parsedBet) ? parsedBet : plugin.minBet;

    if (chatType === 'group' || chatType === 'supergroup') {
      const res = await createGroupLobby({
        gameId: plugin.id,
        hostTgId: tgId,
        chatId,
        bet,
      });
      if (res.ok) {
        await toast(`${plugin.emoji} ${plugin.name} lobby opened!`, false);
      } else if (res.reason === 'dm_required' && res.needsDmUrl) {
        await toast('Open Bot DM first.', true);
        await safe(() =>
          api.sendMessage({
            chat_id: chatId,
            text: `Start a DM with the bot first to host ${plugin.emoji} ${plugin.name}.`,
            reply_markup: { inline_keyboard: [[{ text: 'Open Bot DM', url: res.needsDmUrl }]] },
          }),
        );
      } else if (res.reason === 'solo_only' || res.error === 'solo_only') {
        await toast(`${plugin.emoji} ${plugin.name} is a solo game — play it in DM with /play ${plugin.id} ${bet}.`, true);
      } else {
        await toast(formatRoomReason(res.reason), true);
      }
      return;
    }

    const res = await createSoloRoom({
      gameId: plugin.id,
      tgId,
      bet,
    });
    if (res.ok) {
      await toast(`${plugin.emoji} ${plugin.name} played!`, false);
    } else {
      await toast(formatRoomReason(res.reason), true);
    }
    return;
  }

  await toast('Unknown action.', true);
}
