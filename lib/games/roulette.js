import { sanitizeWidgetText, assertWidgetDataSize } from 'lib/sanitize';
import { HTML as ROULETTE_HTML } from 'lib/widgets/roulette';

export const WHEEL_ORDER = [
  0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10,
  5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26,
];

export const RED_NUMBERS = [
  1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36,
];

export function pocketColor(n) {
  if (n === 0) return 'green';
  return RED_NUMBERS.includes(n) ? 'red' : 'black';
}

function colorChar(c) {
  if (c === 'red') return 'r';
  if (c === 'black') return 'b';
  if (c === 'green') return 'g';
  return null;
}

export const BET_DEFS = {
  red: { label: 'Red 2×', code: 'Red', mult: 2, match: (n) => n !== 0 && RED_NUMBERS.includes(n) },
  black: { label: 'Black 2×', code: 'Blk', mult: 2, match: (n) => n !== 0 && !RED_NUMBERS.includes(n) },
  even: { label: 'Even 2×', code: 'Evn', mult: 2, match: (n) => n !== 0 && n % 2 === 0 },
  odd: { label: 'Odd 2×', code: 'Odd', mult: 2, match: (n) => n !== 0 && n % 2 === 1 },
  lo: { label: '1–18 (2×)', code: '1-18', mult: 2, match: (n) => n >= 1 && n <= 18 },
  hi: { label: '19–36 (2×)', code: '19-36', mult: 2, match: (n) => n >= 19 && n <= 36 },
  d1: { label: '1st 12 (3×)', code: '1-12', mult: 3, match: (n) => n >= 1 && n <= 12 },
  d2: { label: '2nd 12 (3×)', code: '13-24', mult: 3, match: (n) => n >= 13 && n <= 24 },
  d3: { label: '3rd 12 (3×)', code: '25-36', mult: 3, match: (n) => n >= 25 && n <= 36 },
  zero: { label: '0 (36×)', code: '0', mult: 36, match: (n) => n === 0 },
};

// Populate straight number bets 'n0'..'n36' plus alias 'zero' -> 'n0'
for (let i = 0; i <= 36; i++) {
  const k = `n${i}`;
  BET_DEFS[k] = {
    label: `${i} (36×)`,
    code: String(i),
    mult: 36,
    match: (n) => n === i,
  };
}
BET_DEFS.zero = BET_DEFS.n0;

export function evaluateBet(action, result) {
  const def = BET_DEFS[action];
  if (!def) return 0;
  if (!Number.isInteger(result) || result < 0 || result > 36) return 0;
  return def.match(result) ? def.mult : 0;
}

function settleWheel(state, fair, reasonPrefix = '') {
  const result = fair.nextInt(37);
  const color = pocketColor(result);
  const payouts = {};
  const payoutPlan = [];
  const colorUpper = color.toUpperCase();

  for (const p of state.players) {
    const key = String(p.tgId);
    const pBets = state.bets?.[key] || {};
    let totalPayout = 0;

    for (const [betKey, amt] of Object.entries(pBets)) {
      const mult = evaluateBet(betKey, result);
      totalPayout += mult * Number(amt);
    }

    payouts[key] = totalPayout;
    if (totalPayout > 0) {
      const firstEntry = Object.entries(pBets)[0];
      const mult = firstEntry ? evaluateBet(firstEntry[0], result) : 36;
      const note = reasonPrefix
        ? `${reasonPrefix} ${result} (${colorUpper}) · ${mult}×`
        : `Roulette ${result} (${colorUpper}) · ${mult}×`;
      payoutPlan.push({ tgId: p.tgId, amount: totalPayout, note });
    }
  }

  return {
    result,
    color,
    payouts,
    payoutPlan,
    nextState: {
      ...state,
      settled: true,
      result,
      color,
      payouts,
      turnTgId: null,
    },
  };
}

export const roulettePlugin = {
  id: 'roulette',
  name: 'Roulette',
  emoji: '🎡',
  kind: 'widget',
  cashoutEligible: true,
  hidden: false,
  minPlayers: 1,
  maxPlayers: 6,
  minBet: 10,
  maxBet: 100,
  turnTimeoutSec: 60,
  widgetHtml: ROULETTE_HTML,

  createInitialState({ room, players }) {
    if (!Array.isArray(players) || players.length < 1 || players.length > 6) {
      throw new Error('roulette requires 1 to 6 players');
    }
    const sorted = [...players].sort((a, b) => (a.seat ?? 0) - (b.seat ?? 0));
    const initialChips = Number(room.bet) || 10;
    const chipsMap = {};
    const betsMap = {};
    const lockedMap = {};
    const buySeqMap = {};

    for (const p of sorted) {
      const key = String(p.tgId);
      chipsMap[key] = initialChips;
      betsMap[key] = {};
      lockedMap[key] = false;
      buySeqMap[key] = 0;
    }

    return {
      state: {
        roomId: room.roomId,
        bet: initialChips,
        players: sorted.map((p, idx) => ({
          tgId: p.tgId,
          name: sanitizeWidgetText(p.displayName || `P${idx + 1}`, 14) || `P${idx + 1}`,
        })),
        chips: chipsMap,
        bets: betsMap,
        selChip: 5,
        locked: lockedMap,
        buySeq: buySeqMap,
        settled: false,
        result: null,
        color: null,
        payouts: {},
        turnTgId: sorted[0]?.tgId ?? null,
      },
    };
  },

  getActionButtons({ state, player }) {
    if (!state || state.settled) return [];
    const key = player?.tgId != null ? String(player.tgId) : '';
    if (!key || !state.players?.some((p) => p.tgId === player.tgId)) return [];
    if (state.locked?.[key]) return [];
    return [
      [
        { text: '🪙 +25 Chips', action: 'buy:25', style: 'primary' },
        { text: '🪙 +50 Chips', action: 'buy:50', style: 'success' },
      ],
    ];
  },

  handleAction({ state, player, action, fair }) {
    if (!state || state.settled) {
      return { ok: false, error: 'Wheel already settled.', state };
    }
    if (!player || !state.players?.some((p) => p.tgId === player.tgId)) {
      return { ok: false, error: 'Not seated at this table.', state };
    }
    const key = String(player.tgId);
    if (state.locked?.[key]) {
      return { ok: false, error: 'Your bets are already locked.', state };
    }

    const chips = { ...(state.chips || {}) };
    const bets = JSON.parse(JSON.stringify(state.bets || {}));
    const locked = { ...(state.locked || {}) };
    const buySeq = { ...(state.buySeq || {}) };
    const pBets = bets[key] || {};

    // 1. Buy more chips: 'buy:<amt>'
    if (typeof action === 'string' && action.startsWith('buy:')) {
      const parts = action.split(':');
      const amt = Number(parts[1]);
      if (!Number.isInteger(amt) || amt <= 0) {
        return { ok: false, error: 'Invalid chip buy amount.', state };
      }
      buySeq[key] = (buySeq[key] || 0) + 1;
      const extraWagerKey = `buy_${buySeq[key]}_${player.tgId}`;
      chips[key] = (chips[key] || 0) + amt;

      const nextState = {
        ...state,
        chips,
        bets,
        locked,
        buySeq,
      };
      return {
        ok: true,
        finished: false,
        state: nextState,
        extraWager: amt,
        extraWagerKey,
      };
    }

    // 2. Clear bets: 'clr'
    if (action === 'clr') {
      let refunded = 0;
      for (const [bk, amt] of Object.entries(pBets)) {
        refunded += Number(amt) || 0;
      }
      chips[key] = (chips[key] || 0) + refunded;
      bets[key] = {};

      return {
        ok: true,
        finished: false,
        state: {
          ...state,
          chips,
          bets,
        },
      };
    }

    // 3. Spin action: 'spin'
    if (action === 'spin') {
      const totalPlaced = Object.values(pBets).reduce((acc, v) => acc + Number(v), 0);
      if (totalPlaced <= 0) {
        return { ok: false, error: 'Place at least one chip before spinning.', state };
      }
      locked[key] = true;
      const nextState = {
        ...state,
        chips,
        bets,
        locked,
      };

      const allLocked = state.players.every((p) => locked[String(p.tgId)]);
      if (!allLocked) {
        const nextPending = state.players.find((p) => !locked[String(p.tgId)]);
        return {
          ok: true,
          finished: false,
          state: {
            ...nextState,
            turnTgId: nextPending ? nextPending.tgId : null,
          },
        };
      }

      const settled = settleWheel(nextState, fair);
      return {
        ok: true,
        state: settled.nextState,
        finished: true,
        payoutPlan: settled.payoutPlan,
      };
    }

    // 4. Place bet: 'b:<betKey>:<amt>' or legacy single bet key string (e.g. 'red')
    let betKey = action;
    let betAmt = state.selChip || 5;

    if (typeof action === 'string' && action.startsWith('b:')) {
      const parts = action.split(':');
      if (parts.length >= 3) {
        betKey = parts[1];
        betAmt = Number(parts[2]);
      }
    }

    if (!BET_DEFS[betKey]) {
      return { ok: false, error: 'Invalid roulette bet key.', state };
    }
    if (!Number.isInteger(betAmt) || betAmt <= 0) {
      return { ok: false, error: 'Invalid chip amount.', state };
    }
    const currentChips = chips[key] || 0;
    if (betAmt > currentChips) {
      return { ok: false, error: 'Not enough chips in stack.', state };
    }

    chips[key] = currentChips - betAmt;
    pBets[betKey] = (pBets[betKey] || 0) + betAmt;
    bets[key] = pBets;

    // If legacy single bet string or explicit spin action, check if we lock and spin
    if (action === 'spin' || (typeof action === 'string' && !action.startsWith('b:') && action !== 'clr' && !action.startsWith('buy:'))) {
      if (action !== 'spin') {
        // Legacy single-step bet (e.g. 'red') places all remaining chips on that key
        const rem = chips[key] || 0;
        if (rem > 0) {
          pBets[betKey] = (pBets[betKey] || 0) + rem;
          chips[key] = 0;
        }
      }

      // Check if player has placed at least 1 chip total
      const totalPlaced = Object.values(pBets).reduce((acc, v) => acc + Number(v), 0);
      if (totalPlaced <= 0) {
        return { ok: false, error: 'Place at least one chip before spinning.', state };
      }

      locked[key] = true;
    }

    const nextState = {
      ...state,
      chips,
      bets,
      locked,
    };

    // Check if ALL seated players have locked
    const allLocked = state.players.every((p) => locked[String(p.tgId)]);
    if (!allLocked) {
      const nextPending = state.players.find((p) => !locked[String(p.tgId)]);
      return {
        ok: true,
        finished: false,
        state: {
          ...nextState,
          turnTgId: nextPending ? nextPending.tgId : null,
        },
      };
    }

    // All locked -> Settle wheel!
    const settled = settleWheel(nextState, fair);
    return {
      ok: true,
      state: settled.nextState,
      finished: true,
      payoutPlan: settled.payoutPlan,
    };
  },

  handleTimeout({ state, players, fair }) {
    if (!state || state.settled) {
      return { state, finished: false, note: 'Already settled' };
    }
    const list = state.players || (players || []).map((p, idx) => ({
      tgId: p.tgId,
      name: sanitizeWidgetText(p.displayName || p.name || `P${idx + 1}`, 14) || `P${idx + 1}`,
    }));

    const hasAnyBet = list.some((p) => {
      const pBets = state.bets?.[String(p.tgId)] || {};
      return Object.values(pBets).reduce((a, b) => a + Number(b), 0) > 0;
    });

    if (!hasAnyBet) {
      const payouts = {};
      for (const p of list) payouts[String(p.tgId)] = 0;
      return {
        state: {
          ...state,
          settled: true,
          result: null,
          color: null,
          payouts,
          turnTgId: null,
        },
        finished: true,
        payoutPlan: [],
        note: 'Roulette timed out with no bets.',
      };
    }

    // Lock everyone and settle
    const locked = { ...(state.locked || {}) };
    for (const p of list) locked[String(p.tgId)] = true;

    const settled = settleWheel({ ...state, players: list, locked }, fair);
    return {
      state: settled.nextState,
      finished: true,
      payoutPlan: settled.payoutPlan,
      note: `Roulette settled on timeout (${settled.result} ${settled.color.toUpperCase()}).`,
    };
  },

  formatWidgetData({ state, player, room }) {
    const key = player?.tgId != null ? String(player.tgId) : '';
    const pChips = key ? (state.chips?.[key] ?? state.bet) : state.bet;
    const pBets = key ? (state.bets?.[key] || {}) : {};
    const totalBet = Object.values(pBets).reduce((acc, v) => acc + Number(v), 0);
    const pay = key ? (state.payouts?.[key] ?? 0) : 0;
    const isSettled = Boolean(state.settled);
    const hasResult = state.result !== null && state.result !== undefined;

    let st = 'pick';
    let turn = 'Place your chips!';
    let win = null;

    if (isSettled) {
      win = pay > 0;
      st = win ? 'win' : 'lose';
      if (hasResult) {
        turn = win ? `Won +${pay}!` : `${state.result} · ${String(state.color || '').toUpperCase()}`;
      } else {
        turn = 'Timed Out';
      }
    } else if (state.locked?.[key]) {
      st = 'wait';
      turn = 'Bets locked · Waiting...';
    }

    const rid = room?.roomId || state.roomId || '';
    const sh = room?.seedHash ? String(room.seedHash).slice(0, 12) : '';
    const canRevealSeed = room?.status === 'settled' && room?.serverSeed;

    // Compact placed bets array for widget: bt = [['red', 10], ['n17', 5], ...]
    const bt = Object.entries(pBets).map(([bk, amt]) => [bk, Number(amt)]);

    const data = {
      rid,
      ch: pChips,
      bt,
      st,
      turn,
      res: hasResult ? state.result : null,
      col: colorChar(state.color),
      pay,
      win,
      sh,
      ...(canRevealSeed ? { ss: String(room.serverSeed) } : {}),
    };

    const list = state.players || [];
    if (list.length > 1) {
      const buildPs = (nameMax) =>
        list.map((p) => {
          const pKey = String(p.tgId);
          const pB = state.bets?.[pKey] || {};
          const pTot = Object.values(pB).reduce((a, b) => a + Number(b), 0);
          const pPay = state.payouts?.[pKey] ?? 0;
          return [sanitizeWidgetText(p.name, nameMax) || 'P', pTot, pPay];
        });
      data.ps = buildPs(10);
      const rawLen = new TextEncoder().encode(JSON.stringify(data)).length;
      if (rawLen > 1024) {
        data.ps = buildPs(6);
      }
    }

    assertWidgetDataSize(data);
    return data;
  },

  formatGroupSummary({ state, players, room }) {
    const list = players || state.players || [];
    const rid = room?.roomId || state.roomId || '';
    if (!state.settled) {
      const lockedCount = list.filter((p) => Boolean(state.locked?.[String(p.tgId)])).length;
      return {
        title: `🎡 Roulette (${rid})`,
        lines: [
          `Table Players: ${list.length} · Locked: ${lockedCount}/${list.length}`,
          'Place chips on numbers & outside bets inside widget!',
        ],
        footer: room?.seedHash ? `Commit: ${String(room.seedHash).slice(0, 12)}` : 'Provably Fair',
      };
    }

    if (state.result == null) {
      return {
        title: `🎡 Roulette (${rid}) — Timeout`,
        lines: ['No bets were placed before timeout.'],
        footer: 'Settled (0 payout)',
      };
    }

    const colLabel = String(state.color || '').toUpperCase();
    const winners = [];
    for (const p of list) {
      const pKey = String(p.tgId);
      const amt = state.payouts?.[pKey] ?? 0;
      if (amt > 0) {
        const name = sanitizeWidgetText(p.displayName || p.name || `P`, 14) || 'Player';
        winners.push(`${name} (+${amt})`);
      }
    }
    const lines = [
      `Wheel landed on ${state.result} · ${colLabel}`,
      winners.length > 0 ? `Winners: ${winners.join(', ')}` : 'House wins (no winning bets)',
    ];
    if (room?.status === 'settled' && room?.serverSeed) {
      lines.push(`Seed: ${String(room.serverSeed).slice(0, 16)}…`);
    }
    return {
      title: `🎡 Roulette (${rid}) — Settled`,
      lines,
      footer: `Verify: /verify ${rid}`,
    };
  },
};
