import { sanitizeWidgetText, assertWidgetDataSize } from 'lib/sanitize';
import { HTML as SAFE_HTML } from 'lib/widgets/safe';

export const TOTAL_DIALS = 4;

export const VAULTS = {
  bronze: { label: 'Bronze', pins: 4, alarms: 1 },
  steel: { label: 'Steel', pins: 4, alarms: 2 },
  titan: { label: 'Titanium', pins: 5, alarms: 3 },
};

function getVaultConfig(vaultKey) {
  if (vaultKey === 'bronze') return VAULTS.bronze;
  if (vaultKey === 'steel') return VAULTS.steel;
  if (vaultKey === 'titan') return VAULTS.titan;
  return null;
}

export function calcSafeMultiplier(vaultKey, cracked1Based) {
  if (!Number.isInteger(cracked1Based) || cracked1Based <= 0) {
    return 1.0;
  }
  const cfg = getVaultConfig(vaultKey);
  if (!cfg) return 1.0;
  const surv = (cfg.pins - cfg.alarms) / cfg.pins;
  const prob = Math.pow(surv, cracked1Based);
  return Math.min(100, Math.max(1.05, Math.floor((0.97 / prob) * 100) / 100));
}

export function generateLocks(vaultKey, fair) {
  const cfg = getVaultConfig(vaultKey);
  if (!cfg) {
    throw new Error(`Invalid vault: ${String(vaultKey)}`);
  }
  const locks = [];
  for (let r = 0; r < TOTAL_DIALS; r += 1) {
    const pool = [];
    for (let i = 1; i <= cfg.pins; i += 1) {
      pool.push(i);
    }
    for (let i = 0; i < cfg.alarms; i += 1) {
      const pickOffset = fair.nextInt(cfg.pins - i);
      const j = i + pickOffset;
      const tmp = pool[i];
      pool[i] = pool[j];
      pool[j] = tmp;
    }
    locks.push(pool.slice(0, cfg.alarms).sort((a, b) => a - b));
  }
  return locks;
}

function getNextMultiplier(state) {
  if (state.settled || state.phase !== 'play' || !state.vt) return 0;
  const dl = Number(state.dial) || 0;
  if (dl >= TOTAL_DIALS) return 0;
  return calcSafeMultiplier(state.vt, dl + 1);
}

export const safePlugin = {
  id: 'safe',
  name: 'Crack the Safe',
  emoji: '🔐',
  kind: 'widget',
  cashoutEligible: true,
  hidden: false,
  minPlayers: 1,
  maxPlayers: 1,
  minBet: 10,
  maxBet: 100,
  turnTimeoutSec: 90,
  widgetHtml: SAFE_HTML,

  createInitialState({ room, players }) {
    if (!Array.isArray(players) || players.length !== 1) {
      throw new Error('safe requires exactly 1 player');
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
        vt: null,
        dial: 0,
        picks: [],
        locks: [],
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

    const bMax = calcSafeMultiplier('bronze', TOTAL_DIALS).toFixed(2);
    const sMax = calcSafeMultiplier('steel', TOTAL_DIALS).toFixed(2);
    const tMax = calcSafeMultiplier('titan', TOTAL_DIALS).toFixed(2);
    return [
      [
        { text: `🥉 Bronze (${bMax}×)`, action: 'v:bronze', style: 'success' },
        { text: `🥈 Steel (${sMax}×)`, action: 'v:steel', style: 'primary' },
        { text: `🥇 Titanium (${tMax}×)`, action: 'v:titan', style: 'danger' },
      ],
    ];
  },

  handleAction({ state, player, action, fair }) {
    if (!state || state.settled) {
      return { ok: false, error: 'Game already settled.', state };
    }
    const p0 = state.players?.[0];
    if (!p0 || player?.tgId !== p0.tgId) {
      return { ok: false, error: 'Not your safe.', state };
    }

    if (state.phase === 'setup') {
      if (typeof action !== 'string' || !action.startsWith('v:')) {
        return { ok: false, error: 'Select vault difficulty first.', state };
      }
      const vaultKey = action.slice(2);
      const cfg = getVaultConfig(vaultKey);
      if (!cfg) {
        return { ok: false, error: 'Invalid vault difficulty.', state };
      }
      if (!fair || typeof fair.nextInt !== 'function') {
        return { ok: false, error: 'Fairness RNG unavailable.', state };
      }
      const locks = generateLocks(vaultKey, fair);
      return {
        ok: true,
        finished: false,
        state: {
          ...state,
          phase: 'play',
          vt: vaultKey,
          dial: 0,
          picks: [],
          locks,
          mult: 1.0,
          payout: 0,
          outcome: null,
        },
      };
    }

    if (state.phase !== 'play') {
      return { ok: false, error: 'Invalid game phase.', state };
    }

    const cfg = getVaultConfig(state.vt);
    if (!cfg) {
      return { ok: false, error: 'Invalid vault state.', state };
    }

    if (action === 'cashout') {
      const dl = Number(state.dial) || 0;
      if (dl < 1) {
        return { ok: false, error: 'Crack at least 1 dial before cashing out.', state };
      }
      const mult = calcSafeMultiplier(state.vt, dl);
      const payout = Math.floor(state.bet * mult);
      return {
        ok: true,
        finished: true,
        payoutPlan: payout > 0 ? [{ tgId: p0.tgId, amount: payout, reason: `Crack the Safe ${mult.toFixed(2)}×` }] : [],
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

    if (typeof action !== 'string' || !action.startsWith('p:')) {
      return { ok: false, error: 'Invalid action.', state };
    }
    const rawPin = action.slice(2);
    if (!/^\d+$/.test(rawPin)) {
      return { ok: false, error: 'Invalid pin number.', state };
    }
    const pin = Number(rawPin);
    if (!Number.isInteger(pin) || pin < 1 || pin > cfg.pins) {
      return { ok: false, error: 'Pin out of range.', state };
    }

    const dl = Number(state.dial) || 0;
    if (dl < 0 || dl >= TOTAL_DIALS) {
      return { ok: false, error: 'Safe already cracked or failed.', state };
    }

    const picks = Array.isArray(state.picks) ? [...state.picks, pin] : [pin];
    const ringAlarms = Array.isArray(state.locks?.[dl]) ? state.locks[dl] : [];

    if (ringAlarms.includes(pin)) {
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
          outcome: 'alarm',
        },
      };
    }

    const nextDial = dl + 1;
    const nextMult = calcSafeMultiplier(state.vt, nextDial);

    if (nextDial >= TOTAL_DIALS) {
      const payout = Math.floor(state.bet * nextMult);
      return {
        ok: true,
        finished: true,
        payoutPlan: payout > 0 ? [{ tgId: p0.tgId, amount: payout, reason: `Crack the Safe ${nextMult.toFixed(2)}×` }] : [],
        state: {
          ...state,
          phase: 'settled',
          settled: true,
          dial: nextDial,
          picks,
          mult: nextMult,
          payout,
          outcome: 'cracked',
        },
      };
    }

    return {
      ok: true,
      finished: false,
      state: {
        ...state,
        dial: nextDial,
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
    const dl = Number(state.dial) || 0;
    if (state.phase === 'play' && dl >= 1 && p0) {
      const mult = calcSafeMultiplier(state.vt, dl);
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
        payoutPlan: payout > 0 ? [{ tgId: p0.tgId, amount: payout, reason: `Crack the Safe ${mult.toFixed(2)}×` }] : [],
        note: 'Crack the Safe timed out — auto-cashed out.',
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
      note: 'Crack the Safe timed out.',
    };
  },

  formatWidgetData({ state, room }) {
    const isSettled = Boolean(state.settled);
    const ph = isSettled ? 'done' : state.phase === 'setup' ? 'setup' : 'play';
    const win = isSettled ? ((state.payout || 0) > 0 ? 1 : -1) : null;
    const cfg = getVaultConfig(state.vt);

    const data = {
      rid: state.roomId || room?.roomId || '',
      bet: state.bet,
      ph,
      vt: state.vt ?? null,
      pn: cfg ? cfg.pins : 4,
      dl: Number(state.dial) || 0,
      pk: Array.isArray(state.picks) ? state.picks : [],
      al: isSettled && Array.isArray(state.locks) ? state.locks : [],
      mx: Number((state.mult ?? 1.0).toFixed(2)),
      nx: getNextMultiplier(state),
      pay: state.payout || 0,
      win,
      sh: room?.seedHash ? String(room.seedHash).slice(0, 12) : '',
      ss: isSettled && room?.serverSeed ? String(room.serverSeed) : '',
    };
    assertWidgetDataSize(data);
    return data;
  },

  formatGroupSummary({ state, room }) {
    const isSettled = Boolean(state.settled);
    const cfg = getVaultConfig(state.vt);
    const vaultLabel = cfg ? `${cfg.label} (${cfg.pins} pins, ${cfg.alarms} alarm${cfg.alarms > 1 ? 's' : ''})` : 'Setup';
    const dl = Number(state.dial) || 0;
    let statusLine = 'Status: Choose vault difficulty';
    if (state.phase === 'play' && !isSettled) {
      statusLine = `Status: Ring ${Math.min(TOTAL_DIALS, dl + 1)}/${TOTAL_DIALS} (${(state.mult || 1).toFixed(2)}×)`;
    } else if (isSettled) {
      if (state.outcome === 'alarm') {
        statusLine = `Status: Alarm Tripped on Ring ${dl + 1} (0 payout)`;
      } else if (state.outcome === 'cracked' || state.outcome === 'cashed') {
        statusLine = `Status: ${state.outcome === 'cracked' ? 'Vault Fully Cracked' : 'Took Loot'} ${(state.mult || 1).toFixed(2)}× (+${state.payout || 0})`;
      } else {
        statusLine = 'Status: Timed Out';
      }
    }

    const lines = [
      `Vault: ${vaultLabel} · Ring: ${dl}/${TOTAL_DIALS}`,
      `Bet: ${state.bet}`,
      statusLine,
    ];
    if (isSettled && room?.serverSeed) {
      lines.push(`Provably Fair Seed: ${String(room.serverSeed).slice(0, 16)}…`);
    }

    return {
      title: `🔐 Crack the Safe (${room?.roomId || state.roomId})`,
      lines,
      footer: isSettled ? `Verify: /verify ${room?.roomId || state.roomId}` : 'Crack the dials below · Provably Fair',
    };
  },
};
