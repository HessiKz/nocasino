import { sanitizeWidgetText, assertWidgetDataSize } from 'lib/sanitize';
import { HTML as MINES_HTML } from 'lib/widgets/mines';

export const GRID_SIZE = 25;
export const MINE_OPTIONS = [1, 3, 5, 10];

export function calcMinesMultiplier(mineCount, revealedCount) {
  if (!Number.isInteger(revealedCount) || revealedCount <= 0) {
    return 1.0;
  }
  const safeMax = GRID_SIZE - mineCount;
  if (safeMax <= 0 || revealedCount > safeMax) {
    return 1.0;
  }
  let prob = 1;
  for (let i = 0; i < revealedCount; i += 1) {
    prob *= (GRID_SIZE - mineCount - i) / (GRID_SIZE - i);
  }
  return Math.min(500, Math.max(1.01, Math.floor((0.97 / prob) * 100) / 100));
}

export function generateMines(mineCount, fair) {
  if (!MINE_OPTIONS.includes(mineCount)) {
    throw new Error(`Invalid mineCount: ${mineCount}`);
  }
  const pool = [];
  for (let i = 0; i < GRID_SIZE; i += 1) {
    pool.push(i);
  }
  for (let i = 0; i < mineCount; i += 1) {
    const pickOffset = fair.nextInt(GRID_SIZE - i);
    const j = i + pickOffset;
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return pool.slice(0, mineCount).sort((a, b) => a - b);
}

function getNextMultiplier(state) {
  if (state.settled || state.phase !== 'play' || !state.mineCount) return 0;
  const revealedCount = Array.isArray(state.revealed) ? state.revealed.length : 0;
  if (revealedCount >= GRID_SIZE - state.mineCount) return 0;
  return calcMinesMultiplier(state.mineCount, revealedCount + 1);
}

export const minesPlugin = {
  id: 'mines',
  name: 'Mines',
  emoji: '💣',
  kind: 'widget',
  cashoutEligible: true,
  hidden: false,
  minPlayers: 1,
  maxPlayers: 1,
  minBet: 10,
  maxBet: 100,
  turnTimeoutSec: 90,
  widgetHtml: MINES_HTML,

  createInitialState({ room, players }) {
    if (!Array.isArray(players) || players.length !== 1) {
      throw new Error('mines requires exactly 1 player');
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
        mineCount: null,
        mines: [],
        revealed: [],
        hitMine: null,
        lastIndex: null,
        mult: 1.0,
        payout: 0,
        outcome: null,
      },
    };
  },

  getActionButtons({ state, player }) {
    if (!state || state.settled || state.phase !== 'setup') return [];
    const p0 = state.players?.[0];
    if (!p0 || player?.tgId !== p0.tgId) return [];

    return [
      [
        { text: '💣 1 Mine', action: 'm:1', style: 'success' },
        { text: '💣 3 Mines', action: 'm:3', style: 'primary' },
        { text: '💣 5 Mines', action: 'm:5', style: 'primary' },
        { text: '💣 10 Mines', action: 'm:10', style: 'danger' },
      ],
    ];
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
      if (typeof action !== 'string' || !action.startsWith('m:')) {
        return { ok: false, error: 'Select mine count first.', state };
      }
      const count = Number(action.slice(2));
      if (!Number.isInteger(count) || !MINE_OPTIONS.includes(count)) {
        return { ok: false, error: 'Invalid mine count.', state };
      }
      if (!fair || typeof fair.nextInt !== 'function') {
        return { ok: false, error: 'Fairness RNG unavailable.', state };
      }
      const mines = generateMines(count, fair);
      return {
        ok: true,
        finished: false,
        state: {
          ...state,
          phase: 'play',
          mineCount: count,
          mines,
          revealed: [],
          hitMine: null,
          lastIndex: null,
          mult: 1.0,
          payout: 0,
          outcome: null,
        },
      };
    }

    if (state.phase !== 'play') {
      return { ok: false, error: 'Invalid game phase.', state };
    }

    if (action === 'cashout') {
      const revealed = Array.isArray(state.revealed) ? state.revealed : [];
      if (revealed.length < 1) {
        return { ok: false, error: 'Reveal at least 1 gem before cashing out.', state };
      }
      const mult = calcMinesMultiplier(state.mineCount, revealed.length);
      const payout = Math.floor(state.bet * mult);
      return {
        ok: true,
        finished: true,
        payoutPlan: payout > 0 ? [{ tgId: p0.tgId, amount: payout, reason: `Mines ${mult.toFixed(2)}×` }] : [],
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

    if (typeof action !== 'string' || !action.startsWith('t:')) {
      return { ok: false, error: 'Invalid action.', state };
    }
    const rawIdx = action.slice(2);
    if (!/^\d+$/.test(rawIdx)) {
      return { ok: false, error: 'Invalid tile index.', state };
    }
    const idx = Number(rawIdx);
    if (!Number.isInteger(idx) || idx < 0 || idx >= GRID_SIZE) {
      return { ok: false, error: 'Tile out of range.', state };
    }

    const revealed = Array.isArray(state.revealed) ? state.revealed : [];
    if (revealed.includes(idx)) {
      return { ok: false, error: 'Tile already revealed', state };
    }

    const mines = Array.isArray(state.mines) ? state.mines : [];
    if (mines.includes(idx)) {
      return {
        ok: true,
        finished: true,
        payoutPlan: [],
        state: {
          ...state,
          phase: 'settled',
          settled: true,
          hitMine: idx,
          lastIndex: idx,
          payout: 0,
          outcome: 'boom',
        },
      };
    }

    const nextRevealed = [...revealed, idx];
    const nextMult = calcMinesMultiplier(state.mineCount, nextRevealed.length);
    const safeTarget = GRID_SIZE - state.mineCount;

    if (nextRevealed.length >= safeTarget) {
      const payout = Math.floor(state.bet * nextMult);
      return {
        ok: true,
        finished: true,
        payoutPlan: payout > 0 ? [{ tgId: p0.tgId, amount: payout, reason: `Mines ${nextMult.toFixed(2)}×` }] : [],
        state: {
          ...state,
          phase: 'settled',
          settled: true,
          revealed: nextRevealed,
          lastIndex: idx,
          mult: nextMult,
          payout,
          outcome: 'clear',
        },
      };
    }

    return {
      ok: true,
      finished: false,
      state: {
        ...state,
        revealed: nextRevealed,
        lastIndex: idx,
        mult: nextMult,
      },
    };
  },

  handleTimeout({ state }) {
    if (!state || state.settled) {
      return { state, finished: false, note: 'Already settled' };
    }
    const p0 = state.players?.[0];
    const revealed = Array.isArray(state.revealed) ? state.revealed : [];
    if (state.phase === 'play' && revealed.length >= 1 && p0) {
      const mult = calcMinesMultiplier(state.mineCount, revealed.length);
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
        payoutPlan: payout > 0 ? [{ tgId: p0.tgId, amount: payout, reason: `Mines ${mult.toFixed(2)}×` }] : [],
        note: 'Mines timed out — auto-cashed out.',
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
      note: 'Mines round timed out.',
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
      mc: state.mineCount ?? null,
      rv: Array.isArray(state.revealed) ? state.revealed : [],
      mn: isSettled && Array.isArray(state.mines) ? state.mines : [],
      hm: state.hitMine ?? null,
      li: state.lastIndex ?? null,
      mx: Number((state.mult ?? 1.0).toFixed(2)),
      nx: getNextMultiplier(state),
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
    const revealedCount = Array.isArray(state.revealed) ? state.revealed.length : 0;
    const mineLabel = state.mineCount ? `${state.mineCount} Mines` : 'Setup';
    const safeTotal = state.mineCount ? GRID_SIZE - state.mineCount : GRID_SIZE;
    let statusLine = 'Status: Choose mine count (1, 3, 5, or 10)';
    if (state.phase === 'play' && !isSettled) {
      statusLine = `Status: In Play (${(state.mult || 1).toFixed(2)}×)`;
    } else if (isSettled) {
      if (state.outcome === 'boom') {
        statusLine = `Status: BOOM on tile ${(state.hitMine ?? 0) + 1} (0 payout)`;
      } else if (state.outcome === 'clear' || state.outcome === 'cashed') {
        statusLine = `Status: ${state.outcome === 'clear' ? 'Board Cleared' : 'Cashed Out'} ${(state.mult || 1).toFixed(2)}× (+${state.payout || 0})`;
      } else {
        statusLine = 'Status: Timed Out';
      }
    }

    const lines = [
      `Board: 5×5 (${mineLabel}) · Gems: ${revealedCount}/${safeTotal}`,
      `Bet: ${state.bet}`,
      statusLine,
    ];
    if (isSettled && room?.serverSeed) {
      lines.push(`Provably Fair Seed: ${String(room.serverSeed).slice(0, 16)}…`);
    }

    return {
      title: `💣 Mines (${room?.roomId || state.roomId})`,
      lines,
      footer: isSettled ? `Verify: /verify ${room?.roomId || state.roomId}` : 'Tap a tile below · Provably Fair',
    };
  },
};
