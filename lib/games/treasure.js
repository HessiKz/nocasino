import { sanitizeWidgetText, assertWidgetDataSize } from 'lib/sanitize';
import { HTML as TREASURE_HTML } from 'lib/widgets/treasure';

export const TOTAL_LEVELS = 5;

export const EXPEDITIONS = {
  scout: { label: 'Scout', chests: 4, traps: 1 },
  explorer: { label: 'Explorer', chests: 3, traps: 1 },
  pirate: { label: 'Pirate King', chests: 3, traps: 2 },
};

function getExpConfig(expKey) {
  if (expKey === 'scout') return EXPEDITIONS.scout;
  if (expKey === 'explorer') return EXPEDITIONS.explorer;
  if (expKey === 'pirate') return EXPEDITIONS.pirate;
  return null;
}

export function calcTreasureMultiplier(expKey, level1Based) {
  if (!Number.isInteger(level1Based) || level1Based <= 0) {
    return 1.0;
  }
  const cfg = getExpConfig(expKey);
  if (!cfg) return 1.0;
  const surv = (cfg.chests - cfg.traps) / cfg.chests;
  const prob = Math.pow(surv, level1Based);
  return Math.min(100, Math.max(1.05, Math.floor((0.97 / prob) * 100) / 100));
}

export function generateTraps(expKey, fair) {
  const cfg = getExpConfig(expKey);
  if (!cfg) {
    throw new Error(`Invalid expedition: ${String(expKey)}`);
  }
  const levels = [];
  for (let lv = 0; lv < TOTAL_LEVELS; lv += 1) {
    const pool = [];
    for (let i = 0; i < cfg.chests; i += 1) {
      pool.push(i);
    }
    for (let i = 0; i < cfg.traps; i += 1) {
      const pickOffset = fair.nextInt(cfg.chests - i);
      const j = i + pickOffset;
      const tmp = pool[i];
      pool[i] = pool[j];
      pool[j] = tmp;
    }
    levels.push(pool.slice(0, cfg.traps).sort((a, b) => a - b));
  }
  return levels;
}

function getNextMultiplier(state) {
  if (state.settled || state.phase !== 'play' || !state.exp) return 0;
  const lv = Number(state.level) || 0;
  if (lv >= TOTAL_LEVELS) return 0;
  return calcTreasureMultiplier(state.exp, lv + 1);
}

export const treasurePlugin = {
  id: 'treasure',
  name: 'Treasure Hunt',
  emoji: '🗺️',
  kind: 'widget',
  cashoutEligible: true,
  hidden: false,
  minPlayers: 1,
  maxPlayers: 1,
  minBet: 10,
  maxBet: 100,
  turnTimeoutSec: 90,
  widgetHtml: TREASURE_HTML,

  createInitialState({ room, players }) {
    if (!Array.isArray(players) || players.length !== 1) {
      throw new Error('treasure requires exactly 1 player');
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
        exp: null,
        level: 0,
        picks: [],
        traps: [],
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

    const scoutMax = calcTreasureMultiplier('scout', TOTAL_LEVELS).toFixed(2);
    const expMax = calcTreasureMultiplier('explorer', TOTAL_LEVELS).toFixed(2);
    const pirateMax = calcTreasureMultiplier('pirate', TOTAL_LEVELS).toFixed(2);
    return [
      [
        { text: `🧭 Scout (${scoutMax}×)`, action: 'e:scout', style: 'success' },
        { text: `⚔️ Explorer (${expMax}×)`, action: 'e:explorer', style: 'primary' },
        { text: `💀 Pirate (${pirateMax}×)`, action: 'e:pirate', style: 'danger' },
      ],
    ];
  },

  handleAction({ state, player, action, fair }) {
    if (!state || state.settled) {
      return { ok: false, error: 'Game already settled.', state };
    }
    const p0 = state.players?.[0];
    if (!p0 || player?.tgId !== p0.tgId) {
      return { ok: false, error: 'Not your expedition.', state };
    }

    if (state.phase === 'setup') {
      if (typeof action !== 'string' || !action.startsWith('e:')) {
        return { ok: false, error: 'Select expedition first.', state };
      }
      const expKey = action.slice(2);
      const cfg = getExpConfig(expKey);
      if (!cfg) {
        return { ok: false, error: 'Invalid expedition.', state };
      }
      if (!fair || typeof fair.nextInt !== 'function') {
        return { ok: false, error: 'Fairness RNG unavailable.', state };
      }
      const traps = generateTraps(expKey, fair);
      return {
        ok: true,
        finished: false,
        state: {
          ...state,
          phase: 'play',
          exp: expKey,
          level: 0,
          picks: [],
          traps,
          mult: 1.0,
          payout: 0,
          outcome: null,
        },
      };
    }

    if (state.phase !== 'play') {
      return { ok: false, error: 'Invalid game phase.', state };
    }

    const cfg = getExpConfig(state.exp);
    if (!cfg) {
      return { ok: false, error: 'Invalid expedition state.', state };
    }

    if (action === 'cashout') {
      const lv = Number(state.level) || 0;
      if (lv < 1) {
        return { ok: false, error: 'Clear at least 1 level before cashing out.', state };
      }
      const mult = calcTreasureMultiplier(state.exp, lv);
      const payout = Math.floor(state.bet * mult);
      return {
        ok: true,
        finished: true,
        payoutPlan: payout > 0 ? [{ tgId: p0.tgId, amount: payout, reason: `Treasure Hunt ${mult.toFixed(2)}×` }] : [],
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

    if (typeof action !== 'string' || !action.startsWith('c:')) {
      return { ok: false, error: 'Invalid action.', state };
    }
    const rawIdx = action.slice(2);
    if (!/^\d+$/.test(rawIdx)) {
      return { ok: false, error: 'Invalid chest index.', state };
    }
    const idx = Number(rawIdx);
    if (!Number.isInteger(idx) || idx < 0 || idx >= cfg.chests) {
      return { ok: false, error: 'Chest out of range.', state };
    }

    const lv = Number(state.level) || 0;
    if (lv < 0 || lv >= TOTAL_LEVELS) {
      return { ok: false, error: 'Expedition already finished.', state };
    }

    const picks = Array.isArray(state.picks) ? [...state.picks, idx] : [idx];
    const levelTraps = Array.isArray(state.traps?.[lv]) ? state.traps[lv] : [];

    if (levelTraps.includes(idx)) {
      return {
        ok: true,
        finished: true,
        payoutPlan: [],
        state: {
          ...state,
          phase: 'settled',
          settled: true,
          picks,
          payout: 0,
          outcome: 'trap',
        },
      };
    }

    const nextLevel = lv + 1;
    const nextMult = calcTreasureMultiplier(state.exp, nextLevel);

    if (nextLevel >= TOTAL_LEVELS) {
      const payout = Math.floor(state.bet * nextMult);
      return {
        ok: true,
        finished: true,
        payoutPlan: payout > 0 ? [{ tgId: p0.tgId, amount: payout, reason: `Treasure Hunt ${nextMult.toFixed(2)}×` }] : [],
        state: {
          ...state,
          phase: 'settled',
          settled: true,
          level: nextLevel,
          picks,
          mult: nextMult,
          payout,
          outcome: 'relic',
        },
      };
    }

    return {
      ok: true,
      finished: false,
      state: {
        ...state,
        level: nextLevel,
        picks,
        mult: nextMult,
      },
    };
  },

  handleTimeout({ state }) {
    if (!state || state.settled) {
      return { state, finished: false, note: 'Already settled' };
    }
    const p0 = state.players?.[0];
    const lv = Number(state.level) || 0;
    if (state.phase === 'play' && lv >= 1 && p0) {
      const mult = calcTreasureMultiplier(state.exp, lv);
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
        payoutPlan: payout > 0 ? [{ tgId: p0.tgId, amount: payout, reason: `Treasure Hunt ${mult.toFixed(2)}×` }] : [],
        note: 'Treasure Hunt timed out — auto-cashed out.',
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
      note: 'Treasure Hunt timed out.',
    };
  },

  formatWidgetData({ state, room }) {
    const isSettled = Boolean(state.settled);
    const ph = isSettled ? 'done' : state.phase === 'setup' ? 'setup' : 'play';
    const win = isSettled ? ((state.payout || 0) > 0 ? 1 : -1) : null;
    const st = ph === 'setup' ? 'pick' : ph === 'play' ? 'play' : win === 1 ? 'win' : 'lose';
    const cfg = getExpConfig(state.exp);

    const data = {
      rid: state.roomId || room?.roomId || '',
      bet: state.bet,
      ph,
      st,
      ex: state.exp ?? null,
      cc: cfg ? cfg.chests : 3,
      lv: Number(state.level) || 0,
      pk: Array.isArray(state.picks) ? state.picks : [],
      tr: isSettled && Array.isArray(state.traps) ? state.traps : [],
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
    const cfg = getExpConfig(state.exp);
    const expLabel = cfg ? `${cfg.label} (${cfg.chests} chests, ${cfg.traps} trap${cfg.traps > 1 ? 's' : ''})` : 'Setup';
    const lv = Number(state.level) || 0;
    let statusLine = 'Status: Choose expedition difficulty';
    if (state.phase === 'play' && !isSettled) {
      statusLine = `Status: Chamber ${Math.min(TOTAL_LEVELS, lv + 1)}/${TOTAL_LEVELS} (${(state.mult || 1).toFixed(2)}×)`;
    } else if (isSettled) {
      if (state.outcome === 'trap') {
        statusLine = `Status: Cursed Trap on Level ${lv + 1} (0 payout)`;
      } else if (state.outcome === 'relic' || state.outcome === 'cashed') {
        statusLine = `Status: ${state.outcome === 'relic' ? 'Grand Relic Crown' : 'Took Loot'} ${(state.mult || 1).toFixed(2)}× (+${state.payout || 0})`;
      } else {
        statusLine = 'Status: Timed Out';
      }
    }

    const lines = [
      `Expedition: ${expLabel} · Stage: ${lv}/${TOTAL_LEVELS}`,
      `Bet: ${state.bet}`,
      statusLine,
    ];
    if (isSettled && room?.serverSeed) {
      lines.push(`Provably Fair Seed: ${String(room.serverSeed).slice(0, 16)}…`);
    }

    return {
      title: `🗺️ Treasure Hunt (${room?.roomId || state.roomId})`,
      lines,
      footer: isSettled ? `Verify: /verify ${room?.roomId || state.roomId}` : 'Pick a chest below · Provably Fair',
    };
  },
};
