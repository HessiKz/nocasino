import { sanitizeWidgetText, assertWidgetDataSize } from 'lib/sanitize';
import { HTML as SLOTS_HTML } from 'lib/widgets/slots';

const SYMBOLS = ['bar', 'grape', 'lemon', 'seven'];
const SYMBOL_LABELS = ['BAR', '🍇', '🍋', '7'];

export function decodeSlotReels(diceValue) {
  const value = Math.max(1, Math.min(64, Math.trunc(Number(diceValue) || 1)));
  const v = value - 1;
  const reels = [v & 3, (v >> 2) & 3, (v >> 4) & 3];
  return {
    value,
    reels,
    symbols: reels.map((idx) => SYMBOLS[idx]),
  };
}

function resolveSlotOutcome(diceValue, bet) {
  const { value, reels, symbols } = decodeSlotReels(diceValue);
  const [r0, r1, r2] = reels;

  let mult = 0;
  let label = 'NO MATCH';
  let win = -1;

  if (r0 === 3 && r1 === 3 && r2 === 3) {
    mult = 10;
    label = 'JACKPOT 7·7·7';
    win = 1;
  } else if (r0 === 0 && r1 === 0 && r2 === 0) {
    mult = 5;
    label = 'TRIPLE BAR';
    win = 1;
  } else if (r0 === 2 && r1 === 2 && r2 === 2) {
    mult = 4;
    label = 'TRIPLE LEMON';
    win = 1;
  } else if (r0 === 1 && r1 === 1 && r2 === 1) {
    mult = 3;
    label = 'TRIPLE GRAPE';
    win = 1;
  } else {
    const sevenCount = (r0 === 3 ? 1 : 0) + (r1 === 3 ? 1 : 0) + (r2 === 3 ? 1 : 0);
    if (sevenCount === 2) {
      mult = 2;
      label = 'DOUBLE SEVEN';
      win = 1;
    } else if (r0 === r1 || r1 === r2) {
      mult = 1;
      label = 'PAIR PUSH';
      win = 0;
    }
  }

  return {
    value,
    reels,
    symbols,
    mult,
    payout: bet * mult,
    label,
    win,
  };
}

export const slotsPlugin = {
  id: 'slots',
  name: 'Slot Machine',
  emoji: '🎰',
  kind: 'sticker',
  cashoutEligible: false,
  hidden: false,
  minPlayers: 1,
  maxPlayers: 1,
  minBet: 10,
  maxBet: 100,
  turnTimeoutSec: 30,
  widgetHtml: null,
  resultWidgetHtml: SLOTS_HTML,

  createInitialState({ room, players }) {
    if (!Array.isArray(players) || players.length !== 1) {
      throw new Error('slots requires exactly 1 player');
    }
    const p0 = players[0];
    return {
      requestDice: '🎰',
      state: {
        roomId: room.roomId,
        mode: 'solo',
        bet: room.bet,
        pot: room.pot ?? room.bet,
        phase: 'spin',
        turnTgId: p0.tgId,
        players: [
          {
            tgId: p0.tgId,
            seat: p0.seat,
            name: sanitizeWidgetText(p0.displayName || 'Player', 16) || 'Player',
          },
        ],
        diceValue: null,
        reels: null,
        mult: 0,
        payout: 0,
        label: '',
        win: 0,
      },
    };
  },

  getActionButtons() {
    return [];
  },

  handleAction({ state, player, action, diceValue }) {
    if (!state || state.phase !== 'spin') {
      return { ok: false, error: 'Spin already settled', state };
    }
    if (action !== 'spin') {
      return { ok: false, error: 'Invalid action', state };
    }
    const p0 = state.players[0];
    if (!p0 || player?.tgId !== p0.tgId) {
      return { ok: false, error: 'Not your spin', state };
    }
    if (diceValue == null) {
      return { ok: true, state, requestDice: '🎰' };
    }

    const res = resolveSlotOutcome(diceValue, state.bet);
    const payoutPlan =
      res.payout > 0
        ? [{ tgId: p0.tgId, amount: res.payout, reason: `Slot Machine (${res.label})` }]
        : [];

    const nextState = {
      ...state,
      phase: 'settled',
      turnTgId: null,
      diceValue: res.value,
      reels: res.reels,
      mult: res.mult,
      payout: res.payout,
      label: res.label,
      win: res.win,
    };

    return { ok: true, state: nextState, finished: true, payoutPlan };
  },

  handleTimeout({ state }) {
    return {
      state: { ...state, phase: 'timeout', turnTgId: null, payout: 0 },
      finished: true,
      payoutPlan: [],
      note: 'Slot Machine timed out',
    };
  },

  formatWidgetData({ state }) {
    const data = {
      id: state.roomId,
      b: state.bet,
      pot: state.pot,
      v: state.diceValue || 1,
      r: Array.isArray(state.reels) ? state.reels : [0, 0, 0],
      m: state.mult || 0,
      lb: sanitizeWidgetText(state.label || 'NO MATCH', 20) || 'NO MATCH',
      win: state.win ?? -1,
      pay: state.payout || 0,
    };
    assertWidgetDataSize(data);
    return data;
  },

  formatGroupSummary({ state, room }) {
    const reels = Array.isArray(state.reels) ? state.reels.map((i) => SYMBOL_LABELS[i] || '?').join(' | ') : '- | - | -';
    return {
      title: `🎰 Slot Machine (${room.roomId}) — ${state.label || 'Settled'}`,
      lines: [
        `Reels: ${reels} (#${state.diceValue || 1})`,
        state.payout > 0 ? `Payout: +${state.payout} (${state.mult}×)` : 'Result: No Match (0 payout)',
      ],
      footer: `Bet: ${state.bet} · Fun-Only Credits`,
    };
  },
};
