import { assertWidgetDataSize } from 'lib/sanitize';
import { HTML as HILO_HTML } from 'lib/widgets/hilo';

export const MAX_SKIPS = 2;
export const MAX_STREAK = 20;

const SUITS = ['♠', '♥', '♦', '♣'];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const MAX_HISTORY = 6;
const MAX_MULT = 100;

export function cardRank(card) {
  if (!Number.isInteger(card) || card < 0 || card > 51) return 1;
  return (card % 13) + 1;
}

export function formatCard(card) {
  if (!Number.isInteger(card) || card < 0 || card > 51) return '?';
  const suit = SUITS[Math.floor(card / 13)] || '♠';
  const rank = RANKS[card % 13] || 'A';
  return `${rank}${suit}`;
}

function stepMult(count) {
  if (!count || count <= 0) return null;
  return Math.max(1.05, Math.floor(((0.97 * 13) / count) * 100) / 100);
}

export function calcStepOdds(rank) {
  const higherCount = 13 - rank;
  const lowerCount = rank - 1;
  return {
    hi: higherCount > 0 ? stepMult(higherCount) : null,
    lo: lowerCount > 0 ? stepMult(lowerCount) : null,
    eq: stepMult(1),
  };
}

export function drawCard(fair) {
  return fair.nextInt(52);
}

function pushHistory(history, card) {
  const next = Array.isArray(history) ? [...history, card] : [card];
  if (next.length > MAX_HISTORY) {
    return next.slice(next.length - MAX_HISTORY);
  }
  return next;
}

export const hiloPlugin = {
  id: 'hilo',
  name: 'Higher or Lower',
  emoji: '↕️',
  kind: 'widget',
  cashoutEligible: true,
  hidden: false,
  minPlayers: 1,
  maxPlayers: 1,
  minBet: 10,
  maxBet: 100,
  turnTimeoutSec: 90,
  widgetHtml: HILO_HTML,

  createInitialState({ room, players, fair }) {
    if (!Array.isArray(players) || players.length !== 1) {
      throw new Error('hilo requires exactly 1 player');
    }
    const current = drawCard(fair);
    return {
      state: {
        roomId: room.roomId,
        bet: room.bet,
        current,
        prevCard: null,
        history: [current],
        streak: 0,
        skipsLeft: MAX_SKIPS,
        mult: 1.0,
        settled: false,
        outcome: null,
        lastGuess: null,
        lastWon: null,
        payout: 0,
        turnTgId: players[0]?.tgId ?? null,
      },
    };
  },

  getActionButtons() {
    return [];
  },

  handleAction({ state, player, action, fair }) {
    if (!state || state.settled) {
      return { ok: false, error: 'Game already settled.', state };
    }
    if (state.turnTgId != null && player?.tgId !== state.turnTgId) {
      return { ok: false, error: 'Not your game.', state };
    }

    const bet = state.bet || 0;
    const streak = state.streak || 0;
    const mult = state.mult || 1.0;

    if (action === 'skip') {
      const skipsLeft = state.skipsLeft || 0;
      if (skipsLeft <= 0) {
        return { ok: false, error: 'No skips remaining.', state };
      }
      const nextCard = drawCard(fair);
      return {
        ok: true,
        finished: false,
        state: {
          ...state,
          prevCard: state.current,
          current: nextCard,
          history: pushHistory(state.history, nextCard),
          skipsLeft: skipsLeft - 1,
          lastGuess: 'skip',
          lastWon: null,
        },
      };
    }

    if (action === 'cashout') {
      if (streak < 1) {
        return { ok: false, error: 'Need at least 1 win before cashing out.', state };
      }
      const payout = Math.floor(bet * mult);
      const nextState = {
        ...state,
        settled: true,
        outcome: 'cashed',
        payout,
      };
      const payoutPlan =
        payout > 0 && state.turnTgId != null
          ? [{ tgId: state.turnTgId, amount: payout, reason: `Higher or Lower ${mult.toFixed(2)}×` }]
          : [];
      return {
        ok: true,
        finished: true,
        payoutPlan,
        state: nextState,
      };
    }

    if (action !== 'hi' && action !== 'lo' && action !== 'eq') {
      return { ok: false, error: 'Invalid action.', state };
    }

    const curRank = cardRank(state.current);
    const odds = calcStepOdds(curRank);
    const callMult = action === 'hi' ? odds.hi : action === 'lo' ? odds.lo : odds.eq;
    if (callMult === null) {
      return { ok: false, error: `Cannot call ${action} on ${formatCard(state.current)}.`, state };
    }

    const nextCard = drawCard(fair);
    const nextRank = cardRank(nextCard);
    const won =
      (action === 'hi' && nextRank > curRank) ||
      (action === 'lo' && nextRank < curRank) ||
      (action === 'eq' && nextRank === curRank);

    const nextHistory = pushHistory(state.history, nextCard);

    if (!won) {
      return {
        ok: true,
        finished: true,
        payoutPlan: [],
        state: {
          ...state,
          prevCard: state.current,
          current: nextCard,
          history: nextHistory,
          settled: true,
          outcome: 'miss',
          lastGuess: action,
          lastWon: false,
          payout: 0,
        },
      };
    }

    const nextStreak = streak + 1;
    const nextMult = Math.min(MAX_MULT, Math.floor(mult * callMult * 100) / 100);
    const autoCashout = nextMult >= MAX_MULT || nextStreak >= MAX_STREAK;

    if (autoCashout) {
      const payout = Math.floor(bet * nextMult);
      const payoutPlan =
        payout > 0 && state.turnTgId != null
          ? [{ tgId: state.turnTgId, amount: payout, reason: `Higher or Lower ${nextMult.toFixed(2)}×` }]
          : [];
      return {
        ok: true,
        finished: true,
        payoutPlan,
        state: {
          ...state,
          prevCard: state.current,
          current: nextCard,
          history: nextHistory,
          streak: nextStreak,
          mult: nextMult,
          settled: true,
          outcome: 'cashed',
          lastGuess: action,
          lastWon: true,
          payout,
        },
      };
    }

    return {
      ok: true,
      finished: false,
      state: {
        ...state,
        prevCard: state.current,
        current: nextCard,
        history: nextHistory,
        streak: nextStreak,
        mult: nextMult,
        lastGuess: action,
        lastWon: true,
      },
    };
  },

  handleTimeout({ state }) {
    if (!state || state.settled) {
      return { state, finished: false, note: 'Already settled' };
    }
    const streak = state.streak || 0;
    const mult = state.mult || 1.0;
    const bet = state.bet || 0;

    if (streak >= 1) {
      const payout = Math.floor(bet * mult);
      const payoutPlan =
        payout > 0 && state.turnTgId != null
          ? [{ tgId: state.turnTgId, amount: payout, reason: `Higher or Lower timeout cashout ${mult.toFixed(2)}×` }]
          : [];
      return {
        finished: true,
        payoutPlan,
        note: 'Timed out; streak auto-cashed.',
        state: {
          ...state,
          settled: true,
          outcome: 'cashed',
          payout,
        },
      };
    }

    return {
      finished: true,
      payoutPlan: [],
      note: 'Timed out.',
      state: {
        ...state,
        settled: true,
        outcome: 'timeout',
        payout: 0,
      },
    };
  },

  formatWidgetData({ state, room }) {
    const isSettled = Boolean(state.settled);
    const settledRoom = room?.status === 'settled';
    const odds = calcStepOdds(cardRank(state.current));
    const st = !isSettled ? 'play' : state.outcome === 'cashed' && (state.payout || 0) > 0 ? 'win' : 'lose';
    const win = !isSettled ? null : st === 'win' ? 1 : -1;

    const data = {
      rid: state.roomId || room?.roomId || '',
      bet: state.bet || room?.bet || 0,
      st,
      cc: state.current,
      pc: state.prevCard ?? null,
      hs: Array.isArray(state.history) ? state.history.slice(-MAX_HISTORY) : [state.current],
      sk: state.streak || 0,
      sp: state.skipsLeft ?? 0,
      hi: odds.hi,
      lo: odds.lo,
      eq: odds.eq,
      lg: state.lastGuess ?? null,
      mx: state.mult || 1.0,
      pay: state.payout || 0,
      win,
      turn: isSettled ? 0 : 1,
      sh: room?.seedHash ? String(room.seedHash).slice(0, 12) : '',
      ss: settledRoom && room?.serverSeed ? String(room.serverSeed) : '',
    };
    assertWidgetDataSize(data);
    return data;
  },

  formatGroupSummary({ state, room }) {
    const isSettled = Boolean(state.settled);
    const cardStr = formatCard(state.current);
    const multStr = Number(state.mult || 1).toFixed(2);
    const trailStr = (state.history || []).map(formatCard).join(' → ');
    const lines = [
      `Current Card: ${cardStr} · Streak: ${state.streak || 0}/${MAX_STREAK} (${multStr}×)`,
      `Trail: ${trailStr}`,
      isSettled
        ? state.outcome === 'cashed'
          ? `Result: Cashed Out (+${state.payout || 0})`
          : `Result: Missed (${state.payout || 0})`
        : `Skips left: ${state.skipsLeft ?? 0} · Call Higher, Lower, or Same`,
    ];
    if (isSettled && room?.serverSeed) {
      lines.push(`Provably Fair Seed: ${String(room.serverSeed).slice(0, 16)}…`);
    }
    return {
      title: `↕️ Higher or Lower (${room?.roomId || state.roomId})`,
      lines,
      footer: isSettled
        ? `Verify: /verify ${room?.roomId || state.roomId}`
        : 'Tap an action below · Provably Fair',
    };
  },
};
