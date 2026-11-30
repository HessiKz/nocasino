import { sanitizeWidgetText, assertWidgetDataSize } from 'lib/sanitize';
import { HTML as DICE_HTML } from 'lib/widgets/dice';

function soloOutcome(diceValue, bet) {
  const v = Number(diceValue);
  if (v === 6) return { mult: 3, payout: bet * 3, label: 'High Six · 3×', win: 1 };
  if (v === 5) return { mult: 2, payout: bet * 2, label: 'Big Five · 2×', win: 1 };
  if (v === 4) return { mult: 1, payout: bet, label: 'Push Four · 1×', win: 0 };
  return { mult: 0, payout: 0, label: 'Low Roll', win: -1 };
}

function nextPendingSeat(players, rolls) {
  return players.find((p) => rolls[String(p.tgId)] == null) ?? null;
}

export const dicePlugin = {
  id: 'dice',
  name: 'Dice Roll',
  emoji: '🎲',
  kind: 'sticker',
  cashoutEligible: false,
  hidden: false,
  minPlayers: 1,
  maxPlayers: 4,
  minBet: 10,
  maxBet: 100,
  turnTimeoutSec: 30,
  widgetHtml: null,
  resultWidgetHtml: DICE_HTML,

  createInitialState({ room, players }) {
    if (!Array.isArray(players) || players.length < 1 || players.length > 4) {
      throw new Error('dice requires 1 to 4 players');
    }
    const sorted = [...players].sort((a, b) => a.seat - b.seat);
    const state = {
      roomId: room.roomId,
      mode: room.mode || (sorted.length === 1 ? 'solo' : 'group'),
      bet: room.bet,
      pot: room.pot ?? room.bet * sorted.length,
      phase: 'roll',
      turnTgId: sorted[0].tgId,
      players: sorted.map((p) => ({
        tgId: p.tgId,
        seat: p.seat,
        name: sanitizeWidgetText(p.displayName || `P${p.seat + 1}`, 16) || `P${p.seat + 1}`,
      })),
      rolls: {},
      winnerTgIds: [],
      payouts: {},
      payout: 0,
      label: '',
      timedOutTgId: null,
    };

    if (sorted.length === 1) {
      return { state, requestDice: '🎲' };
    }
    return { state };
  },

  getActionButtons({ state, player }) {
    if (!state || state.phase !== 'roll') return [];
    if (state.players.length === 1) return [];
    if (player?.tgId !== state.turnTgId) return [];
    return [[{ text: '🎲 Roll', action: 'roll', style: 'primary' }]];
  },

  handleAction({ state, player, action, diceValue }) {
    if (!state || state.phase !== 'roll') {
      return { ok: false, error: 'Game already finished', state };
    }
    if (action !== 'roll') {
      return { ok: false, error: 'Invalid action', state };
    }
    if (!player || player.tgId !== state.turnTgId) {
      return { ok: false, error: 'Not your turn', state };
    }

    if (diceValue == null) {
      return { ok: true, state, requestDice: '🎲' };
    }

    const v = Math.max(1, Math.min(6, Math.trunc(Number(diceValue) || 1)));
    const nextRolls = { ...(state.rolls || {}), [String(player.tgId)]: v };

    if (state.players.length === 1) {
      const outcome = soloOutcome(v, state.bet);
      const payoutPlan =
        outcome.payout > 0
          ? [{ tgId: player.tgId, amount: outcome.payout, reason: `Dice Roll (${outcome.label})` }]
          : [];
      const nextState = {
        ...state,
        phase: 'settled',
        turnTgId: null,
        rolls: nextRolls,
        winnerTgIds: outcome.payout > 0 ? [player.tgId] : [],
        payouts: { [String(player.tgId)]: outcome.payout },
        payout: outcome.payout,
        label: outcome.label,
      };
      return { ok: true, state: nextState, finished: true, payoutPlan };
    }

    const nextActor = nextPendingSeat(state.players, nextRolls);
    if (nextActor) {
      const nextState = {
        ...state,
        rolls: nextRolls,
        turnTgId: nextActor.tgId,
      };
      return { ok: true, state: nextState, finished: false };
    }

    let topRoll = 0;
    for (const p of state.players) {
      const r = nextRolls[String(p.tgId)] ?? 0;
      if (r > topRoll) topRoll = r;
    }
    const winners = state.players.filter((p) => nextRolls[String(p.tgId)] === topRoll);
    const share = Math.floor(state.pot / winners.length);
    const rem = state.pot - share * winners.length;
    const payouts = {};
    const payoutPlan = winners.map((w, idx) => {
      const amount = share + (idx === 0 ? rem : 0);
      payouts[String(w.tgId)] = amount;
      return { tgId: w.tgId, amount, reason: winners.length > 1 ? 'Dice Roll tie split' : 'Dice Roll win' };
    });

    const nextState = {
      ...state,
      phase: 'settled',
      turnTgId: null,
      rolls: nextRolls,
      winnerTgIds: winners.map((w) => w.tgId),
      payouts,
      payout: share + rem,
      label: winners.length > 1 ? `Tie (${topRoll})` : `High ${topRoll}`,
    };
    return { ok: true, state: nextState, finished: true, payoutPlan };
  },

  handleTimeout({ state, timedOutTgId }) {
    if (!state || state.phase !== 'roll') {
      return { state, finished: false, note: 'Already settled' };
    }

    const offenderId = timedOutTgId ?? state.turnTgId ?? state.players[0]?.tgId;
    const remaining = state.players.filter((p) => p.tgId !== offenderId);
    if (remaining.length === 0) {
      return {
        state: { ...state, phase: 'timeout', turnTgId: null, winnerTgIds: [], payouts: {}, payout: 0, timedOutTgId: offenderId },
        finished: true,
        payoutPlan: [],
        note: 'Dice Roll timed out',
      };
    }

    let best = -1;
    let rolledContenders = remaining.filter((p) => state.rolls?.[String(p.tgId)] != null);
    if (rolledContenders.length === 0) {
      rolledContenders = remaining;
    }
    for (const p of rolledContenders) {
      const r = state.rolls?.[String(p.tgId)] ?? 0;
      if (r > best) best = r;
    }
    const winners = rolledContenders.filter((p) => (state.rolls?.[String(p.tgId)] ?? 0) === best);
    const share = Math.floor(state.pot / winners.length);
    const rem = state.pot - share * winners.length;
    const payouts = {};
    const payoutPlan = winners.map((w, idx) => {
      const amount = share + (idx === 0 ? rem : 0);
      payouts[String(w.tgId)] = amount;
      return { tgId: w.tgId, amount, reason: 'Opponent timeout forfeit' };
    });

    return {
      state: {
        ...state,
        phase: 'timeout',
        turnTgId: null,
        winnerTgIds: winners.map((w) => w.tgId),
        payouts,
        payout: share + rem,
        label: 'Timeout Forfeit',
        timedOutTgId: offenderId,
      },
      finished: true,
      payoutPlan,
      note: `${winners.map((w) => w.name).join(', ')} wins by timeout`,
    };
  },

  formatWidgetData({ state, player }) {
    const viewer = player || state.players[0];
    const viewerId = viewer?.tgId;
    const rollVal = viewerId != null ? (state.rolls?.[String(viewerId)] ?? 0) : 0;
    const pay = viewerId != null ? (state.payouts?.[String(viewerId)] ?? 0) : 0;
    const winners = Array.isArray(state.winnerTgIds) ? state.winnerTgIds : [];

    let win = 0;
    let label = state.label || 'Low Roll';
    if (state.players.length === 1) {
      const solo = soloOutcome(rollVal, state.bet);
      win = solo.win;
      label = state.label || solo.label;
    } else if (winners.includes(viewerId)) {
      win = winners.length > 1 ? 0 : 1;
      label = winners.length > 1 ? `Tie (${rollVal})` : 'Group Win';
    } else {
      win = -1;
      label = state.phase === 'timeout' ? 'Forfeit' : `Rolled ${rollVal}`;
    }

    const data = {
      id: state.roomId,
      b: state.bet,
      pot: state.pot,
      pl: sanitizeWidgetText(viewer?.displayName || viewer?.name || 'Player', 16) || 'Player',
      v: rollVal,
      lb: sanitizeWidgetText(label, 20) || 'Roll',
      win,
      pay,
    };
    assertWidgetDataSize(data);
    return data;
  },

  formatGroupSummary({ state, players, room }) {
    const list = players || state.players || [];
    const names = new Map(
      list.map((p) => [p.tgId, sanitizeWidgetText(p.displayName || p.name || `P${p.seat + 1}`, 16)]),
    );

    if (state.phase === 'timeout') {
      const winnerNames = (state.winnerTgIds || []).map((id) => names.get(id) || String(id));
      return {
        title: `🎲 Dice Roll (${room.roomId}) — Timeout`,
        lines: [
          winnerNames.length > 0 ? `Winner: ${winnerNames.join(', ')} (+${state.payout})` : 'Timed out (no payout)',
        ],
        footer: `Pot: ${state.pot} · Fun-Only Credits`,
      };
    }

    if (state.phase === 'settled') {
      const rollLines = list.map((p) => {
        const name = names.get(p.tgId) || `P${p.seat + 1}`;
        const r = state.rolls?.[String(p.tgId)] ?? '-';
        const pay = state.payouts?.[String(p.tgId)] ?? 0;
        return pay > 0 ? `${name}: 🎲 ${r} (+${pay})` : `${name}: 🎲 ${r}`;
      });
      if (state.label) {
        rollLines.push(`Result: ${state.label}`);
      }
      return {
        title: `🎲 Dice Roll (${room.roomId}) — Settled`,
        lines: rollLines,
        footer: `Pot: ${state.pot} · Fun-Only Credits`,
      };
    }

    const activeName = names.get(state.turnTgId) || 'Seat 1';
    const progress = list.map((p) => {
      const name = names.get(p.tgId) || `P${p.seat + 1}`;
      const r = state.rolls?.[String(p.tgId)];
      return r != null ? `${name}: 🎲 ${r}` : `${name}: waiting`;
    });
    return {
      title: `🎲 Dice Roll (${room.roomId})`,
      lines: [`Pot: ${state.pot} · Turn: ${activeName}`, ...progress],
      footer: 'Tap 🎲 Roll below · Fun-Only Credits',
    };
  },
};
