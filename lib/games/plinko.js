import { sanitizeWidgetText, assertWidgetDataSize } from 'lib/sanitize';
import { HTML as PLINKO_HTML } from 'lib/widgets/plinko';

export const PLINKO_ROWS = 8;

export const RISK_TABLES = {
  low: [5.5, 2.0, 1.3, 1.0, 0.5, 1.0, 1.3, 2.0, 5.5],
  med: [12, 3.0, 1.5, 0.7, 0.4, 0.7, 1.5, 3.0, 12],
  high: [29, 5.0, 1.5, 0.3, 0.2, 0.3, 1.5, 5.0, 29],
};

export function computePathSlot(path) {
  if (typeof path !== 'string' || !/^[01]{8}$/.test(path)) {
    throw new Error('Plinko path must be an 8-bit string');
  }
  let slot = 0;
  for (let i = 0; i < PLINKO_ROWS; i++) {
    if (path.charCodeAt(i) === 49) slot += 1;
  }
  return slot;
}

function getOutcomeStatus(state) {
  if (!state.settled) return 'pick';
  if (state.payout > state.bet) return 'win';
  if (state.payout === state.bet) return 'even';
  return 'lose';
}

export const plinkoPlugin = {
  id: 'plinko',
  name: 'Plinko',
  emoji: '🔺',
  kind: 'widget',
  cashoutEligible: true,
  hidden: false,
  minPlayers: 1,
  maxPlayers: 1,
  minBet: 10,
  maxBet: 100,
  turnTimeoutSec: 60,
  widgetHtml: PLINKO_HTML,

  createInitialState({ room, players }) {
    if (!Array.isArray(players) || players.length !== 1) {
      throw new Error('plinko requires exactly 1 player');
    }
    const p0 = players[0];
    return {
      state: {
        roomId: room.roomId,
        bet: room.bet,
        players: [
          {
            tgId: p0.tgId,
            seat: p0.seat,
            name: sanitizeWidgetText(p0.displayName || 'Player', 16) || 'Player',
          },
        ],
        risk: null,
        path: null,
        slot: null,
        mult: null,
        payout: 0,
        settled: false,
        turnTgId: p0.tgId ?? null,
      },
    };
  },

  // Drops are triggered inside the widget UI (risk lanes call TelegramWidget.request).
  getActionButtons() {
    return [];
  },

  handleAction({ state, player, action, fair }) {
    if (!state || state.settled) {
      return { ok: false, error: 'Drop already settled.', state };
    }
    if (!player || (state.turnTgId != null && player.tgId !== state.turnTgId)) {
      return { ok: false, error: 'Not your drop.', state };
    }
    if (action !== 'low' && action !== 'med' && action !== 'high') {
      return { ok: false, error: 'Invalid risk level.', state };
    }

    let path = '';
    let slot = 0;
    for (let i = 0; i < PLINKO_ROWS; i++) {
      const bit = fair.nextInt(2);
      path += bit === 1 ? '1' : '0';
      if (bit === 1) slot += 1;
    }

    const mult = RISK_TABLES[action][slot];
    const payout = Math.floor(state.bet * mult);
    const nextState = {
      ...state,
      risk: action,
      path,
      slot,
      mult,
      payout,
      settled: true,
      turnTgId: null,
    };

    return {
      ok: true,
      state: nextState,
      finished: true,
      payoutPlan: payout > 0 ? [{ tgId: player.tgId, amount: payout, note: `Plinko ${action} ${mult}x` }] : [],
    };
  },

  handleTimeout({ state }) {
    if (!state || state.settled) {
      return { state, finished: false, note: 'Already settled' };
    }
    return {
      state: {
        ...state,
        settled: true,
        payout: 0,
        turnTgId: null,
      },
      finished: true,
      payoutPlan: [],
      note: 'Plinko drop timed out.',
    };
  },

  formatWidgetData({ state, player, room }) {
    const isSettled = Boolean(state.settled);
    const st = getOutcomeStatus(state);
    const win = isSettled ? state.payout >= state.bet : null;
    const isTurn = !isSettled && (!player || state.turnTgId == null || player.tgId === state.turnTgId);

    const data = {
      rid: room?.roomId || state.roomId || '',
      bet: state.bet,
      st,
      rk: state.risk ?? null,
      pt: isSettled ? (state.path ?? null) : null,
      sl: isSettled ? (state.slot ?? null) : null,
      mx: isSettled ? (state.mult ?? null) : null,
      pay: state.payout || 0,
      win,
      turn: isTurn ? 1 : 0,
      sh: room?.seedHash ? String(room.seedHash).slice(0, 16) : '',
      ss: isSettled && room?.serverSeed ? String(room.serverSeed) : '',
    };
    assertWidgetDataSize(data);
    return data;
  },

  formatGroupSummary({ state, players, room }) {
    const rid = room?.roomId || state.roomId || '';
    const pList = Array.isArray(players) && players.length > 0 ? players : (state.players || []);
    const pName = sanitizeWidgetText(pList[0]?.displayName || pList[0]?.name || 'Player', 16) || 'Player';

    if (!state.settled) {
      return {
        title: `🔺 Plinko (${rid})`,
        lines: [
          `Player: ${pName} · Bet: ${state.bet}`,
          'Status: Pick Risk (Low / Med / High)',
        ],
        footer: 'Tap a risk button below · Provably Fair',
      };
    }

    const lines = [
      `Player: ${pName} · Bet: ${state.bet}`,
      state.risk
        ? `Drop: ${state.risk.toUpperCase()} · Slot #${state.slot} (${state.mult}×) · Payout: ${state.payout}`
        : 'Status: Timed Out (0 payout)',
    ];
    if (room?.serverSeed) {
      lines.push(`Provably Fair Seed: ${String(room.serverSeed).slice(0, 16)}…`);
    }

    return {
      title: `🔺 Plinko (${rid})`,
      lines,
      footer: `Verify: /verify ${rid}`,
    };
  },
};
