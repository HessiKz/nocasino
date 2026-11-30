import { sanitizeWidgetText, assertWidgetDataSize } from 'lib/sanitize';
import { HTML as SELFTEST_FLIP_HTML } from 'lib/widgets/selftest-flip';

function sideLabel(side) {
  if (side === 'h') return 'Heads';
  if (side === 't') return 'Tails';
  return '-';
}

export const selftestFlipPlugin = {
  id: '_selftest_flip',
  name: 'Self-Test Flip',
  emoji: '🪙',
  kind: 'widget',
  cashoutEligible: true,
  hidden: true,
  minPlayers: 1,
  maxPlayers: 2,
  minBet: 10,
  maxBet: 100,
  turnTimeoutSec: 30,
  widgetHtml: SELFTEST_FLIP_HTML,

  createInitialState({ room, players }) {
    if (!Array.isArray(players) || players.length < 1 || players.length > 2) {
      throw new Error('_selftest_flip requires 1 or 2 players');
    }
    const sorted = [...players].sort((a, b) => a.seat - b.seat);
    return {
      state: {
        roomId: room.roomId,
        mode: room.mode || (sorted.length === 1 ? 'solo' : 'group'),
        bet: room.bet,
        pot: room.pot ?? room.bet * sorted.length,
        phase: 'pick',
        players: sorted.map((p) => ({
          tgId: p.tgId,
          seat: p.seat,
          name: sanitizeWidgetText(p.displayName || `P${p.seat + 1}`, 16),
        })),
        pick: null,
        outcome: null,
        winnerTgId: null,
        payout: 0,
        timedOutTgId: null,
      },
    };
  },

  getActionButtons({ state, player }) {
    if (!state || state.phase !== 'pick') return [];
    const active = state.players[0];
    if (!active || player?.tgId !== active.tgId) return [];
    return [
      [
        { text: 'Heads', action: 'h', style: 'primary' },
        { text: 'Tails', action: 't', style: 'primary' },
      ],
    ];
  },

  handleAction({ state, player, action, fair }) {
    if (!state || state.phase !== 'pick') {
      return { ok: false, error: 'Game already finished', state };
    }
    const seat0 = state.players[0];
    if (!seat0 || player?.tgId !== seat0.tgId) {
      return { ok: false, error: 'Not your turn', state };
    }
    if (action !== 'h' && action !== 't') {
      return { ok: false, error: 'Invalid choice', state };
    }

    const roll = fair.nextInt(2);
    const outcome = roll === 0 ? 'h' : 't';

    let winnerTgId = null;
    let payout = 0;
    let payoutPlan = [];

    if (state.players.length === 1) {
      const won = outcome === action;
      payout = won ? state.bet * 2 : 0;
      winnerTgId = won ? seat0.tgId : null;
      if (won) {
        payoutPlan = [{ tgId: seat0.tgId, amount: payout, reason: 'Self-Test Flip win' }];
      }
    } else {
      const seat1 = state.players[1];
      const winner = outcome === action ? seat0 : seat1;
      winnerTgId = winner.tgId;
      payout = state.pot;
      payoutPlan = [{ tgId: winner.tgId, amount: payout, reason: 'Self-Test Flip win' }];
    }

    const nextState = {
      ...state,
      phase: 'settled',
      pick: action,
      outcome,
      winnerTgId,
      payout,
    };

    return {
      ok: true,
      state: nextState,
      finished: true,
      payoutPlan,
    };
  },

  handleTimeout({ state, timedOutTgId }) {
    if (!state || state.phase !== 'pick') {
      return { state, finished: false, note: 'Already settled' };
    }

    if (state.players.length === 2) {
      const offenderId = timedOutTgId ?? state.players[0].tgId;
      const winner = state.players.find((p) => p.tgId !== offenderId) || state.players[1];
      const payout = state.pot;
      const nextState = {
        ...state,
        phase: 'timeout',
        winnerTgId: winner.tgId,
        payout,
        timedOutTgId: offenderId,
      };
      return {
        state: nextState,
        finished: true,
        payoutPlan: [{ tgId: winner.tgId, amount: payout, reason: 'Opponent timeout forfeit' }],
        note: `${winner.name} wins by timeout`,
      };
    }

    const nextState = {
      ...state,
      phase: 'timeout',
      winnerTgId: null,
      payout: 0,
      timedOutTgId: timedOutTgId ?? state.players[0].tgId,
    };
    return {
      state: nextState,
      finished: true,
      payoutPlan: [],
      note: 'Solo flip timed out',
    };
  },

  formatWidgetData({ state, player, room }) {
    const seat0 = state.players[0];
    const seat1 = state.players[1];
    const isSeat0 = player?.tgId === seat0?.tgId;
    const youPick = state.pick
      ? (isSeat0 ? state.pick : (state.pick === 'h' ? 't' : 'h'))
      : null;

    const data = {
      id: state.roomId,
      ph: state.phase,
      b: state.bet,
      pot: state.pot,
      p0: seat0 ? seat0.name : '',
      p1: seat1 ? seat1.name : '',
      turn: state.phase === 'pick' ? (isSeat0 ? 1 : 0) : 0,
      pk: youPick || '',
      out: state.outcome || '',
      win: state.winnerTgId === null ? 0 : (state.winnerTgId === player?.tgId ? 1 : -1),
      pay: state.winnerTgId === player?.tgId ? state.payout : 0,
      sh: room?.seedHash ? String(room.seedHash).slice(0, 16) : '',
      ss: (state.phase !== 'pick' && room?.serverSeed) ? String(room.serverSeed) : '',
    };

    assertWidgetDataSize(data);
    return data;
  },

  formatGroupSummary({ state, players, room }) {
    const names = new Map(
      (players || state.players).map((p) => [p.tgId, sanitizeWidgetText(p.displayName || p.name || `P${p.seat + 1}`, 16)]),
    );
    const winnerName = state.winnerTgId != null ? (names.get(state.winnerTgId) || String(state.winnerTgId)) : null;

    if (state.phase === 'timeout') {
      return {
        title: `🪙 Self-Test Flip (${room.roomId}) — Timeout`,
        lines: [
          winnerName ? `Winner: ${winnerName} (+${state.payout})` : 'No payout (solo timeout)',
        ],
        footer: `Pot: ${state.pot}`,
      };
    }

    if (state.phase === 'settled') {
      return {
        title: `🪙 Self-Test Flip (${room.roomId}) — Settled`,
        lines: [
          `Seat 1 picked ${sideLabel(state.pick)} · Flip: ${sideLabel(state.outcome)}`,
          winnerName ? `Winner: ${winnerName} (+${state.payout})` : 'No winner (house)',
        ],
        footer: `Verify: /verify ${room.roomId}`,
      };
    }

    return {
      title: `🪙 Self-Test Flip (${room.roomId})`,
      lines: [
        `Pot: ${state.pot} · Waiting for ${names.get(state.players[0]?.tgId) || 'Seat 1'}`,
      ],
      footer: room.seedHash ? `Hash: ${String(room.seedHash).slice(0, 16)}` : undefined,
    };
  },
};
