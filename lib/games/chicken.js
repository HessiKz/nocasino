import { sanitizeWidgetText, assertWidgetDataSize } from 'lib/sanitize';
import { HTML as CHICKEN_HTML } from 'lib/widgets/chicken';

export const TOTAL_LANES = 8;
export const DIFFICULTIES = {
  easy: 6,
  med: 4,
  hard: 3,
  dare: 2,
};

export function calcLaneMultiplier(diffKey, lane1Based) {
  const denom = DIFFICULTIES[diffKey];
  if (!denom || !Number.isInteger(lane1Based) || lane1Based <= 0) {
    return 1.0;
  }
  const surv = (denom - 1) / denom;
  const prob = Math.pow(surv, lane1Based);
  if (prob <= 0) return 100.0;
  return Math.min(100, Math.max(1.05, Math.floor((0.97 / prob) * 100) / 100));
}

export function generateHazards(diffKey, fair) {
  const denom = DIFFICULTIES[diffKey] || 4;
  let s = '';
  for (let i = 0; i < TOTAL_LANES; i += 1) {
    const isHaz = fair.nextInt(denom) === 0 ? '1' : '0';
    s += isHaz;
  }
  return s;
}

export const chickenPlugin = {
  id: 'chicken',
  name: 'Chicken Road',
  emoji: '🐔',
  kind: 'widget',
  cashoutEligible: true,
  hidden: false,
  minPlayers: 1,
  maxPlayers: 1,
  minBet: 10,
  maxBet: 100,
  turnTimeoutSec: 90,
  widgetHtml: CHICKEN_HTML,

  createInitialState({ room, players }) {
    if (!Array.isArray(players) || players.length !== 1) {
      throw new Error('chicken requires exactly 1 player');
    }
    const p0 = players[0];
    const playerName = sanitizeWidgetText(p0.displayName || 'Player', 16) || 'Player';
    return {
      state: {
        roomId: room.roomId,
        mode: room.mode || 'solo',
        bet: room.bet,
        phase: 'setup',
        settled: false,
        players: [
          {
            tgId: p0.tgId,
            seat: p0.seat,
            name: playerName,
          },
        ],
        df: null,
        hazards: '',
        lane: 0,
        crashedLane: 0,
        mult: 1.0,
        payout: 0,
        outcome: null,
      },
    };
  },

  getActionButtons({ state, player }) {
    if (!state || state.settled) return [];
    const p0 = state.players?.[0];
    if (!p0 || player?.tgId !== p0.tgId) return [];

    if (state.phase === 'setup') {
      return [
        [
          { text: '🟢 Easy', action: 'd:easy', style: 'success' },
          { text: '🔵 Medium', action: 'd:med', style: 'primary' },
          { text: '🔵 Hard', action: 'd:hard', style: 'primary' },
          { text: '🔴 Daredevil', action: 'd:dare', style: 'danger' },
        ],
      ];
    }

    return [];
  },

  handleAction({ state, player, action, fair }) {
    if (!state || state.settled) {
      return { ok: false, error: 'Game already settled.', state };
    }
    const p0 = state.players?.[0];
    if (!p0 || player?.tgId !== p0.tgId) {
      return { ok: false, error: 'Not your board.', state };
    }

    if (state.phase === 'setup') {
      if (typeof action !== 'string' || !action.startsWith('d:')) {
        return { ok: false, error: 'Select difficulty first.', state };
      }
      const diffKey = action.slice(2);
      if (!DIFFICULTIES[diffKey]) {
        return { ok: false, error: 'Invalid difficulty.', state };
      }
      if (!fair || typeof fair.nextInt !== 'function') {
        return { ok: false, error: 'Fairness RNG unavailable.', state };
      }
      const hazards = generateHazards(diffKey, fair);
      return {
        ok: true,
        finished: false,
        state: {
          ...state,
          phase: 'play',
          df: diffKey,
          hazards,
          lane: 0,
          mult: 1.0,
        },
      };
    }

    if (state.phase !== 'play') {
      return { ok: false, error: 'Invalid game phase.', state };
    }

    if (action === 'cashout') {
      const lane = state.lane || 0;
      if (lane < 1) {
        return { ok: false, error: 'Complete at least 1 lane before cashing out.', state };
      }
      const mult = calcLaneMultiplier(state.df, lane);
      const payout = Math.floor(state.bet * mult);
      return {
        ok: true,
        finished: true,
        payoutPlan: payout > 0 ? [{ tgId: p0.tgId, amount: payout, reason: `Chicken Road ${mult.toFixed(2)}×` }] : [],
        state: {
          ...state,
          phase: 'settled',
          settled: true,
          mult,
          payout,
          outcome: 'cashed',
        },
      };
    }

    if (action === 'hop') {
      const nextLane = (state.lane || 0) + 1;
      if (nextLane > TOTAL_LANES) {
        return { ok: false, error: 'Already at finish line.', state };
      }
      const hazards = state.hazards || '';
      const isHaz = hazards[nextLane - 1] === '1';

      if (isHaz) {
        return {
          ok: true,
          finished: true,
          payoutPlan: [],
          state: {
            ...state,
            phase: 'settled',
            settled: true,
            lane: nextLane,
            crashedLane: nextLane,
            payout: 0,
            outcome: 'splat',
          },
        };
      }

      const nextMult = calcLaneMultiplier(state.df, nextLane);
      if (nextLane >= TOTAL_LANES) {
        const payout = Math.floor(state.bet * nextMult);
        return {
          ok: true,
          finished: true,
          payoutPlan: payout > 0 ? [{ tgId: p0.tgId, amount: payout, reason: `Chicken Road ${nextMult.toFixed(2)}×` }] : [],
          state: {
            ...state,
            phase: 'settled',
            settled: true,
            lane: nextLane,
            mult: nextMult,
            payout,
            outcome: 'golden',
          },
        };
      }

      return {
        ok: true,
        finished: false,
        state: {
          ...state,
          lane: nextLane,
          mult: nextMult,
        },
      };
    }

    return { ok: false, error: 'Invalid action.', state };
  },

  handleTimeout({ state }) {
    if (!state || state.settled) {
      return { state, finished: false, note: 'Already settled' };
    }
    const p0 = state.players?.[0];
    const lane = state.lane || 0;
    if (state.phase === 'play' && lane >= 1 && p0) {
      const mult = calcLaneMultiplier(state.df, lane);
      const payout = Math.floor(state.bet * mult);
      return {
        state: {
          ...state,
          phase: 'settled',
          settled: true,
          mult,
          payout,
          outcome: 'cashed',
        },
        finished: true,
        payoutPlan: payout > 0 ? [{ tgId: p0.tgId, amount: payout, reason: `Chicken Road ${mult.toFixed(2)}×` }] : [],
        note: 'Chicken Road timed out — auto-cashed out.',
      };
    }
    return {
      state: {
        ...state,
        phase: 'settled',
        settled: true,
        payout: 0,
        outcome: 'timeout',
      },
      finished: true,
      payoutPlan: [],
      note: 'Chicken Road round timed out.',
    };
  },

  formatWidgetData({ state, room }) {
    const isSettled = Boolean(state.settled);
    const ph = isSettled ? 'done' : state.phase === 'setup' ? 'setup' : 'play';
    const win = isSettled ? ((state.payout || 0) > 0 ? 1 : -1) : null;
    const st = ph === 'setup' ? 'pick' : ph === 'play' ? 'play' : win === 1 ? 'win' : 'lose';

    const data = {
      rid: state.roomId || room?.roomId || '',
      bet: state.bet,
      ph,
      st,
      df: state.df || null,
      ln: state.lane || 0,
      cl: state.crashedLane || 0,
      hz: isSettled ? (state.hazards || '') : '',
      mx: Number((state.mult ?? 1.0).toFixed(2)),
      pay: state.payout || 0,
      win,
      turn: isSettled ? 0 : 1,
      sh: room?.seedHash ? String(room.seedHash).slice(0, 12) : '',
      ss: isSettled && room?.serverSeed ? String(room.serverSeed) : '',
    };
    assertWidgetDataSize(data);
    return data;
  },

  formatGroupSummary({ state, room }) {
    const isSettled = Boolean(state.settled);
    const lane = state.lane || 0;
    const diffLabel = state.df ? `${state.df.toUpperCase()}` : 'Setup';
    let statusLine = 'Status: Choose difficulty (Easy, Medium, Hard, Daredevil)';
    if (state.phase === 'play' && !isSettled) {
      statusLine = `Status: In Play (Lane ${lane}/8 · ${(state.mult || 1).toFixed(2)}×)`;
    } else if (isSettled) {
      if (state.outcome === 'splatur' || state.outcome === 'splat') {
        statusLine = `Status: SPLAT on lane ${state.crashedLane || lane} (0 payout)`;
      } else if (state.outcome === 'golden' || state.outcome === 'cashed') {
        statusLine = `Status: ${state.outcome === 'golden' ? 'Golden Egg!' : 'Cashed Out'} ${(state.mult || 1).toFixed(2)}× (+${state.payout || 0})`;
      } else {
        statusLine = 'Status: Timed Out';
      }
    }

    const lines = [
      `Highway: 8-Lane (${diffLabel}) · Progress: ${lane}/8`,
      `Bet: ${state.bet}`,
      statusLine,
    ];
    if (isSettled && room?.serverSeed) {
      lines.push(`Provably Fair Seed: ${String(room.serverSeed).slice(0, 16)}…`);
    }

    return {
      title: `🐔 Chicken Road (${room?.roomId || state.roomId})`,
      lines,
      footer: isSettled ? `Verify: /verify ${room?.roomId || state.roomId}` : 'Tap Hop to advance · Provably Fair',
    };
  },
};
