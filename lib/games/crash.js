import { sanitizeWidgetText, assertWidgetDataSize } from 'lib/sanitize';
import { HTML as CRASH_HTML } from 'lib/widgets/crash';

export const RUNGS = [1.2, 1.5, 2.0, 3.0, 5.0, 10.0, 25.0];
export const TARGETS = [1.5, 2, 3, 5, 10];
export const LIVE_RATE = 0.14;

export function deriveCrashPoint(fair) {
  const r = fair.nextInt(1000000);
  const u = r / 1000000;
  if (u < 0.03) return 1.00;
  return Math.min(100, Math.max(1.01, Math.floor(97 / (1 - u)) / 100));
}

export function calcLiveMultiplier(elapsedMs) {
  if (!elapsedMs || elapsedMs <= 0) return 1.00;
  return Math.min(100, Math.floor(Math.exp(LIVE_RATE * (elapsedMs / 1000)) * 100) / 100);
}

function formatGroupPlayers(players, settled, maxName = 10) {
  if (!Array.isArray(players) || players.length <= 1) return [];
  return players.map((p) => {
    const name = sanitizeWidgetText(p.name || 'P', maxName) || 'P';
    const target =
      p.target != null
        ? p.target
        : p.rungIdx != null && p.rungIdx >= 0
          ? RUNGS[p.rungIdx]
          : p.outcome === 'win' && p.mult > 1
            ? p.mult
            : null;
    const payout = settled ? (p.payout ?? 0) : null;
    return [name, target, payout];
  });
}

function buildPayoutPlan(players) {
  return (players || [])
    .filter((pl) => Number.isSafeInteger(pl.payout) && pl.payout > 0)
    .map((pl) => ({
      tgId: pl.tgId,
      amount: pl.payout,
      reason: `Crash ${(pl.mult || 1).toFixed(2)}×`,
    }));
}

export const crashPlugin = {
  id: 'crash',
  name: 'Crash',
  emoji: '🚀',
  kind: 'widget',
  cashoutEligible: true,
  hidden: false,
  minPlayers: 1,
  maxPlayers: 6,
  minBet: 10,
  maxBet: 100,
  turnTimeoutSec: 90,
  widgetHtml: CRASH_HTML,

  createInitialState({ room, players, fair }) {
    if (!Array.isArray(players) || players.length < 1 || players.length > 6) {
      throw new Error('crash requires 1 to 6 players');
    }
    const crashPoint = deriveCrashPoint(fair);
    const sorted = [...players].sort((a, b) => (a.seat ?? 0) - (b.seat ?? 0));
    const mappedPlayers = sorted.map((p, idx) => ({
      tgId: p.tgId,
      seat: p.seat ?? idx,
      name: sanitizeWidgetText(p.displayName || 'Player', 16) || 'Player',
      bet: room.bet || 10,
      modeState: null,
      target: null,
      rungIdx: -1,
      mult: 1.0,
      payout: 0,
      outcome: null,
    }));

    return {
      state: {
        roomId: room.roomId,
        mode: room.mode || 'solo',
        bet: room.bet || 10,
        phase: 'pick',
        settled: false,
        crashPoint,
        seedHash: room.seedHash || '',
        players: mappedPlayers,
        launchAtMs: null,
        turnTgId: mappedPlayers[0]?.tgId ?? null,
      },
    };
  },

  getActionButtons({ state, player }) {
    if (!state || state.settled) return [];
    const p = state.players?.find((pl) => pl.tgId === player?.tgId);
    if (!p || p.outcome != null) return [];

    if (!p.modeState) {
      return [
        [
          { text: '🎯 Target', action: 'm:target', style: 'primary' },
          { text: '🧗 Rungs', action: 'm:rungs', style: 'primary' },
          { text: '⚡ Live', action: 'm:live', style: 'success' },
        ],
      ];
    }

    return [];
  },

  handleAction({ state, player, action, nowMs }) {
    if (!state || state.settled) {
      return { ok: false, error: 'Game already settled.', state };
    }
    const idx = state.players?.findIndex((pl) => pl.tgId === player?.tgId) ?? -1;
    if (idx === -1) {
      return { ok: false, error: 'Player not in room.', state };
    }

    const nextPlayers = state.players.map((pl) => ({ ...pl }));
    const nextState = { ...state, players: nextPlayers };
    const p = nextPlayers[idx];

    if (p.outcome != null) {
      return { ok: false, error: 'Your round is already locked.', state };
    }

    if (typeof action === 'string' && action.startsWith('m:')) {
      if (p.modeState) {
        return { ok: false, error: 'Mode already selected.', state };
      }
      const mode = action.slice(2);
      if (!['target', 'rungs', 'live'].includes(mode)) {
        return { ok: false, error: 'Invalid mode', state };
      }
      p.modeState = mode;
      if (mode === 'live' && nextState.launchAtMs == null) {
        nextState.launchAtMs = nowMs ?? 0;
        nextState.phase = 'fly';
      }
      return { ok: true, finished: false, state: nextState };
    }

    if (p.modeState === 'target') {
      if (typeof action !== 'string' || !action.startsWith('t:')) {
        return { ok: false, error: 'Invalid target action', state };
      }
      const targetVal = Number(action.slice(2));
      if (!TARGETS.includes(targetVal)) {
        return { ok: false, error: 'Invalid target multiplier', state };
      }
      p.target = targetVal;
      p.mult = targetVal;

      if (nextState.crashPoint >= targetVal) {
        p.outcome = 'win';
        p.payout = Math.floor(p.bet * targetVal);
      } else {
        p.outcome = 'lose';
        p.payout = 0;
      }
    } else if (p.modeState === 'rungs') {
      if (action === 'climb') {
        const nextIdx = p.rungIdx + 1;
        if (nextIdx >= RUNGS.length) {
          return { ok: false, error: 'Max rung reached', state };
        }
        const nextRung = RUNGS[nextIdx];
        if (nextState.crashPoint >= nextRung) {
          p.rungIdx = nextIdx;
          p.mult = nextRung;
          if (nextIdx === RUNGS.length - 1) {
            p.outcome = 'win';
            p.payout = Math.floor(p.bet * nextRung);
          }
        } else {
          p.outcome = 'lose';
          p.payout = 0;
          p.mult = nextState.crashPoint;
        }
      } else if (action === 'cashout') {
        if (p.rungIdx < 0) {
          return { ok: false, error: 'No rung climbed yet', state };
        }
        p.outcome = 'win';
        p.mult = RUNGS[p.rungIdx];
        p.payout = Math.floor(p.bet * p.mult);
      } else {
        return { ok: false, error: 'Invalid rungs action', state };
      }
    } else if (p.modeState === 'live') {
      if (action === 'cashout') {
        const launch = nextState.launchAtMs ?? 0;
        const elapsed = Math.max(0, (nowMs ?? launch) - launch);
        const liveMult = calcLiveMultiplier(elapsed);
        if (nextState.crashPoint > 1.00 && liveMult <= nextState.crashPoint) {
          p.outcome = 'win';
          p.mult = liveMult;
          p.payout = Math.floor(p.bet * liveMult);
        } else {
          p.outcome = 'lose';
          p.mult = nextState.crashPoint;
          p.payout = 0;
        }
      } else {
        return { ok: false, error: 'Invalid live action', state };
      }
    } else {
      return { ok: false, error: 'Choose a mode first.', state };
    }

    const nextPending = nextPlayers.find((pl) => pl.outcome == null);
    if (!nextPending) {
      nextState.settled = true;
      nextState.phase = 'settled';
      nextState.turnTgId = null;
      return {
        ok: true,
        finished: true,
        payoutPlan: buildPayoutPlan(nextPlayers),
        state: nextState,
      };
    }

    nextState.turnTgId = nextPending.tgId;
    return { ok: true, finished: false, state: nextState };
  },

  handleTimeout({ state }) {
    if (!state || state.settled) {
      return { state, finished: false, note: 'Already settled' };
    }
    const nextPlayers = (state.players || []).map((pl) => {
      const p = { ...pl };
      if (p.outcome == null) {
        if (p.modeState === 'rungs' && p.rungIdx >= 0) {
          p.outcome = 'win';
          p.mult = RUNGS[p.rungIdx];
          p.payout = Math.floor(p.bet * p.mult);
        } else {
          p.outcome = 'lose';
          p.payout = 0;
        }
      }
      return p;
    });
    const nextState = {
      ...state,
      players: nextPlayers,
      settled: true,
      phase: 'settled',
      turnTgId: null,
    };
    return {
      state: nextState,
      finished: true,
      payoutPlan: buildPayoutPlan(nextPlayers),
      note: 'Crash round timed out.',
    };
  },

  formatWidgetData({ state, player, room }) {
    if (!state) return {};
    const p = state.players?.find((pl) => pl.tgId === player?.tgId) || state.players?.[0] || {};
    const isSettled = Boolean(state.settled);

    let st = 'pick';
    if (isSettled) {
      st = p.outcome === 'win' ? 'win' : 'lose';
    } else if (p.outcome != null) {
      st = 'wait';
    } else if (p.modeState === 'live') {
      st = 'fly';
    } else if (p.modeState === 'rungs' && p.rungIdx >= 0) {
      st = 'fly';
    }

    const nx =
      p.modeState === 'rungs'
        ? p.rungIdx != null && p.rungIdx >= -1 && p.rungIdx < RUNGS.length - 1
          ? RUNGS[p.rungIdx + 1]
          : null
        : null;

    const cm = p.modeState === 'target' && p.target == null ? 0 : (p.mult || 1);

    const data = {
      rid: room?.roomId || state.roomId || '',
      bet: p.bet || state.bet || 10,
      md: p.modeState || 'choose',
      st,
      turn: isSettled || p.outcome != null ? 0 : 1,
      cm,
      nx,
      rg: p.rungIdx ?? -1,
      lt: state.launchAtMs ?? null,
      pay: isSettled ? (p.payout || 0) : 0,
      win: isSettled ? (p.outcome === 'win' ? 1 : -1) : null,
      sh: room?.seedHash ? String(room.seedHash).slice(0, 12) : (state.seedHash ? String(state.seedHash).slice(0, 12) : ''),
      ps: formatGroupPlayers(state.players, isSettled, 10),
    };

    if (isSettled) {
      data.cp = state.crashPoint;
    }
    if ((isSettled || room?.status === 'settled') && room?.serverSeed) {
      data.ss = String(room.serverSeed);
    }

    const rawBytes = new TextEncoder().encode(JSON.stringify(data)).length;
    if (rawBytes > 1024 && data.ps.length > 0) {
      data.ps = formatGroupPlayers(state.players, isSettled, 6);
    }

    assertWidgetDataSize(data);
    return data;
  },

  formatGroupSummary({ state, players, room }) {
    const rid = room?.roomId || state?.roomId || '';
    const isSettled = Boolean(state?.settled);
    const list = state?.players || players || [];
    const lines = [`Bet: ${state?.bet ?? room?.bet ?? 10}`];

    if (isSettled) {
      lines.push(`Crash Point: ${(state.crashPoint ?? 1).toFixed(2)}×`);
    }

    for (const p of list) {
      const name = sanitizeWidgetText(p.name || p.displayName || 'Player', 14) || 'Player';
      if (isSettled) {
        const status =
          p.outcome === 'win'
            ? `✅ ${(p.mult || 1).toFixed(2)}× (+${p.payout || 0})`
            : '💥 Crashed (0)';
        lines.push(`${name}: ${status}`);
      } else {
        const status =
          p.outcome != null
            ? '🔒 Locked'
            : p.modeState === 'rungs' && p.rungIdx >= 0
              ? `🧗 Rung ${p.rungIdx + 1}`
              : p.modeState
                ? `⏳ ${p.modeState}`
                : '⏳ Picking mode';
        lines.push(`${name}: ${status}`);
      }
    }

    if (isSettled && room?.status === 'settled' && room?.serverSeed) {
      lines.push(`Seed: ${String(room.serverSeed).slice(0, 16)}…`);
    }

    return {
      title: `🚀 Crash (${rid})${isSettled ? ' — Settled' : ''}`,
      lines,
      footer: isSettled ? `Verify: /verify ${rid}` : 'Provably Fair · 97% RTP',
    };
  },
};
