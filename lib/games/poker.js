import { sanitizeWidgetText, assertWidgetDataSize } from 'lib/sanitize';
import { HTML as POKER_HTML } from 'lib/widgets/poker';

const SUITS = ['♠', '♥', '♦', '♣'];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const RANK_PLURAL = {
  14: 'As',
  13: 'Ks',
  12: 'Qs',
  11: 'Js',
  10: '10s',
  9: '9s',
  8: '8s',
  7: '7s',
  6: '6s',
  5: '5s',
  4: '4s',
  3: '3s',
  2: '2s',
};

export const HAND_NAMES = [
  'High Card',
  'One Pair',
  'Two Pair',
  'Three of a Kind',
  'Straight',
  'Flush',
  'Full House',
  'Four of a Kind',
  'Straight Flush',
  'Royal Flush',
];

const ANTE_BONUS = {
  9: 20, // Royal Flush
  8: 10, // Straight Flush
  7: 5,  // Four of a Kind
  6: 3,  // Full House
  5: 2,  // Flush
  4: 2,  // Straight
};

export function formatCard(card) {
  if (card == null || card < 0 || card > 51) return '?';
  const suit = SUITS[Math.floor(card / 13)] || '♠';
  const rank = RANKS[card % 13] || 'A';
  return `${rank}${suit}`;
}

function cardRankVal(card) {
  const r = card % 13;
  return r === 0 ? 14 : r + 1;
}

function eval5(fiveCards) {
  const ranks = [];
  const suits = [];
  const counts = new Map();

  for (let i = 0; i < 5; i += 1) {
    const c = fiveCards[i];
    const v = cardRankVal(c);
    const s = Math.floor(c / 13);
    ranks.push(v);
    suits.push(s);
    counts.set(v, (counts.get(v) || 0) + 1);
  }

  ranks.sort((a, b) => b - a);
  const isFlush = suits[0] === suits[1] && suits[1] === suits[2] && suits[2] === suits[3] && suits[3] === suits[4];

  const uniqueDesc = [...counts.keys()].sort((a, b) => b - a);
  let straightHigh = 0;
  if (uniqueDesc.length === 5) {
    if (uniqueDesc[0] - uniqueDesc[4] === 4) {
      straightHigh = uniqueDesc[0];
    } else if (
      uniqueDesc[0] === 14 &&
      uniqueDesc[1] === 5 &&
      uniqueDesc[2] === 4 &&
      uniqueDesc[3] === 3 &&
      uniqueDesc[4] === 2
    ) {
      straightHigh = 5;
    }
  }

  if (isFlush && straightHigh > 0) {
    const cat = straightHigh === 14 ? 9 : 8;
    return { cat, name: HAND_NAMES[cat], tiebreakers: [straightHigh] };
  }

  const groups = [...counts.entries()].sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    return b[0] - a[0];
  });

  if (groups[0][1] === 4) {
    return { cat: 7, name: HAND_NAMES[7], tiebreakers: [groups[0][0], groups[1][0]] };
  }
  if (groups[0][1] === 3 && groups[1][1] === 2) {
    return { cat: 6, name: HAND_NAMES[6], tiebreakers: [groups[0][0], groups[1][0]] };
  }
  if (isFlush) {
    return { cat: 5, name: HAND_NAMES[5], tiebreakers: ranks };
  }
  if (straightHigh > 0) {
    return { cat: 4, name: HAND_NAMES[4], tiebreakers: [straightHigh] };
  }
  if (groups[0][1] === 3) {
    return { cat: 3, name: HAND_NAMES[3], tiebreakers: [groups[0][0], groups[1][0], groups[2][0]] };
  }
  if (groups[0][1] === 2 && groups[1][1] === 2) {
    return { cat: 2, name: HAND_NAMES[2], tiebreakers: [groups[0][0], groups[1][0], groups[2][0]] };
  }
  if (groups[0][1] === 2) {
    return { cat: 1, name: HAND_NAMES[1], tiebreakers: [groups[0][0], groups[1][0], groups[2][0], groups[3][0]] };
  }
  return { cat: 0, name: HAND_NAMES[0], tiebreakers: ranks };
}

export function compareHands(a, b) {
  if (a.cat !== b.cat) return a.cat > b.cat ? 1 : -1;
  const len = Math.max(a.tiebreakers.length, b.tiebreakers.length);
  for (let i = 0; i < len; i += 1) {
    const av = a.tiebreakers[i] ?? 0;
    const bv = b.tiebreakers[i] ?? 0;
    if (av !== bv) return av > bv ? 1 : -1;
  }
  return 0;
}

export function evaluateBestHand(cards) {
  const valid = (cards || []).filter((c) => c != null && c >= 0 && c <= 51);
  if (valid.length === 0) {
    return { cat: 0, name: HAND_NAMES[0], tiebreakers: [0] };
  }
  if (valid.length < 5) {
    const counts = new Map();
    const vals = valid.map(cardRankVal).sort((a, b) => b - a);
    for (const v of vals) counts.set(v, (counts.get(v) || 0) + 1);
    const groups = [...counts.entries()].sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : b[0] - a[0]));
    if (groups[0][1] >= 4) return { cat: 7, name: HAND_NAMES[7], tiebreakers: groups.map((g) => g[0]) };
    if (groups[0][1] === 3 && groups[1]?.[1] === 2) return { cat: 6, name: HAND_NAMES[6], tiebreakers: [groups[0][0], groups[1][0]] };
    if (groups[0][1] === 3) return { cat: 3, name: HAND_NAMES[3], tiebreakers: groups.map((g) => g[0]) };
    if (groups[0][1] === 2 && groups[1]?.[1] === 2) return { cat: 2, name: HAND_NAMES[2], tiebreakers: groups.map((g) => g[0]) };
    if (groups[0][1] === 2) return { cat: 1, name: HAND_NAMES[1], tiebreakers: groups.map((g) => g[0]) };
    return { cat: 0, name: HAND_NAMES[0], tiebreakers: vals };
  }

  let best = null;
  const n = valid.length;
  for (let a = 0; a < n - 4; a += 1) {
    for (let b = a + 1; b < n - 3; b += 1) {
      for (let c = b + 1; c < n - 2; c += 1) {
        for (let d = c + 1; d < n - 1; d += 1) {
          for (let e = d + 1; e < n; e += 1) {
            const candidate = eval5([valid[a], valid[b], valid[c], valid[d], valid[e]]);
            if (!best || compareHands(candidate, best) > 0) {
              best = candidate;
            }
          }
        }
      }
    }
  }
  return best;
}

export function dealerQualifies(hand) {
  if (!hand) return false;
  return hand.cat >= 2 || (hand.cat === 1 && (hand.tiebreakers?.[0] ?? 0) >= 4);
}

function dealerHandLabel(hand) {
  if (!hand) return 'No Qualify';
  if (!dealerQualifies(hand)) return 'No Qualify';
  if (hand.cat === 1) {
    const r = hand.tiebreakers?.[0] ?? 4;
    return `Pair of ${RANK_PLURAL[r] || r}`;
  }
  return hand.name;
}

function buildShuffledDeck(fair) {
  const deck = [];
  for (let i = 0; i < 52; i += 1) deck.push(i);
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = fair.nextInt(i + 1);
    const tmp = deck[i];
    deck[i] = deck[j];
    deck[j] = tmp;
  }
  return deck;
}

function activePlayers(state) {
  const folded = state.folded || {};
  return (state.players || []).filter((p) => !folded[String(p.tgId)]);
}

function findNextActivePlayer(state, afterTgId) {
  const players = state.players || [];
  const folded = state.folded || {};
  const idx = players.findIndex((p) => p.tgId === afterTgId);
  const start = idx >= 0 ? idx + 1 : 0;
  for (let offset = 0; offset < players.length; offset += 1) {
    const p = players[(start + offset) % players.length];
    if (!folded[String(p.tgId)]) return p;
  }
  return null;
}

function settleGroupShowdown(state, nextActSeq, nextPot, nextTotalContrib, nextFolded) {
  const board = state.board || [];
  const contenders = (state.players || []).filter((p) => !nextFolded[String(p.tgId)]);
  const evals = new Map();
  let bestHand = null;

  for (const p of contenders) {
    const hole = state.holeCards?.[String(p.tgId)] || [];
    const h = evaluateBestHand([...hole, ...board]);
    evals.set(p.tgId, h);
    if (!bestHand || compareHands(h, bestHand) > 0) {
      bestHand = h;
    }
  }

  const winners = contenders.filter((p) => compareHands(evals.get(p.tgId), bestHand) === 0);
  const share = Math.floor(nextPot / winners.length);
  const rem = nextPot - share * winners.length;
  const payouts = {};
  const payoutPlan = winners.map((w, idx) => {
    const amount = share + (idx === 0 ? rem : 0);
    payouts[String(w.tgId)] = amount;
    return {
      tgId: w.tgId,
      amount,
      reason: winners.length > 1 ? `Texas Hold'em Split (${bestHand.name})` : `Texas Hold'em (${bestHand.name})`,
    };
  });

  const label = winners.length > 1 ? `Split · ${bestHand.name}` : bestHand.name;
  return {
    ok: true,
    finished: true,
    payoutPlan,
    state: {
      ...state,
      phase: 'settled',
      street: 'sd',
      revealedCount: 5,
      streetBet: 0,
      streetContrib: {},
      totalContrib: nextTotalContrib,
      folded: nextFolded,
      acted: {},
      actSeq: nextActSeq,
      turnTgId: null,
      pot: nextPot,
      winnerTgIds: winners.map((w) => w.tgId),
      payouts,
      payout: share + rem,
      label,
    },
  };
}

function settleGroupByFold(state, winner, nextActSeq, nextPot, nextTotalContrib, nextFolded, isTimeout = false) {
  const payouts = { [String(winner.tgId)]: nextPot };
  const label = isTimeout ? 'Won by Timeout' : 'Won by Fold';
  return {
    ok: true,
    finished: true,
    payoutPlan: [{ tgId: winner.tgId, amount: nextPot, reason: `Texas Hold'em (${label})` }],
    state: {
      ...state,
      phase: isTimeout ? 'timeout' : 'settled',
      street: 'sd',
      streetBet: 0,
      streetContrib: {},
      totalContrib: nextTotalContrib,
      folded: nextFolded,
      acted: {},
      actSeq: nextActSeq,
      turnTgId: null,
      pot: nextPot,
      winnerTgIds: [winner.tgId],
      payouts,
      payout: nextPot,
      label,
    },
  };
}

function advanceGroupRound({ state, nextActSeq, nextPot, nextStreetBet, nextStreetContrib, nextTotalContrib, nextFolded, nextActed, actorTgId }) {
  const remaining = (state.players || []).filter((p) => !nextFolded[String(p.tgId)]);
  if (remaining.length === 1) {
    return settleGroupByFold(state, remaining[0], nextActSeq, nextPot, nextTotalContrib, nextFolded, false);
  }

  const allMatched = remaining.every(
    (p) => Boolean(nextActed[String(p.tgId)]) && (nextStreetContrib[String(p.tgId)] || 0) === nextStreetBet,
  );

  if (!allMatched) {
    const nextPlayer = findNextActivePlayer({ ...state, folded: nextFolded }, actorTgId) || remaining[0];
    return {
      ok: true,
      finished: false,
      state: {
        ...state,
        pot: nextPot,
        streetBet: nextStreetBet,
        streetContrib: nextStreetContrib,
        totalContrib: nextTotalContrib,
        folded: nextFolded,
        acted: nextActed,
        actSeq: nextActSeq,
        turnTgId: nextPlayer.tgId,
      },
    };
  }

  if (state.street === 'rv') {
    return settleGroupShowdown(state, nextActSeq, nextPot, nextTotalContrib, nextFolded);
  }

  const nextStreet = state.street === 'pf' ? 'fl' : state.street === 'fl' ? 'tn' : 'rv';
  const nextRevealed = nextStreet === 'fl' ? 3 : nextStreet === 'tn' ? 4 : 5;
  const streetLabel = nextStreet === 'fl' ? 'Flop' : nextStreet === 'tn' ? 'Turn' : 'River';

  return {
    ok: true,
    finished: false,
    state: {
      ...state,
      street: nextStreet,
      revealedCount: nextRevealed,
      pot: nextPot,
      streetBet: 0,
      streetContrib: {},
      totalContrib: nextTotalContrib,
      folded: nextFolded,
      acted: {},
      actSeq: nextActSeq,
      turnTgId: remaining[0].tgId,
      label: streetLabel,
    },
  };
}

export const pokerPlugin = {
  id: 'poker',
  name: "Texas Hold'em",
  emoji: '♠️',
  kind: 'widget',
  cashoutEligible: true,
  hidden: false,
  minPlayers: 1,
  maxPlayers: 6,
  minBet: 10,
  maxBet: 100,
  turnTimeoutSec: 90,
  widgetHtml: POKER_HTML,

  createInitialState({ room, players, fair }) {
    if (!Array.isArray(players) || players.length < 1 || players.length > 6) {
      throw new Error('poker requires 1 to 6 players');
    }
    const sorted = [...players].sort((a, b) => a.seat - b.seat);
    const deck = buildShuffledDeck(fair);
    const bet = room.bet;

    if (sorted.length === 1) {
      const p0 = sorted[0];
      const name = sanitizeWidgetText(p0.displayName || 'Player', 16) || 'Player';
      const holeCards = { [String(p0.tgId)]: [deck[0], deck[2]] };
      const dealerCards = [deck[1], deck[3]];
      const board = deck.slice(4, 9);

      return {
        state: {
          roomId: room.roomId,
          mode: 'solo',
          bet,
          stake: bet,
          pot: bet,
          phase: 'play',
          street: 'fl',
          revealedCount: 3,
          actSeq: 0,
          turnTgId: p0.tgId,
          players: [{ tgId: p0.tgId, seat: p0.seat, name }],
          holeCards,
          dealerCards,
          board,
          win: null,
          payout: 0,
          label: 'Flop',
        },
      };
    }

    const holeCards = {};
    const totalContrib = {};
    let idx = 0;
    const normPlayers = sorted.map((p) => {
      const name = sanitizeWidgetText(p.displayName || `P${p.seat + 1}`, 16) || `P${p.seat + 1}`;
      holeCards[String(p.tgId)] = [deck[idx], deck[idx + 1]];
      idx += 2;
      totalContrib[String(p.tgId)] = bet;
      return { tgId: p.tgId, seat: p.seat, name };
    });
    const board = deck.slice(idx, idx + 5);

    return {
      state: {
        roomId: room.roomId,
        mode: 'group',
        bet,
        pot: room.pot ?? bet * normPlayers.length,
        phase: 'play',
        street: 'pf',
        revealedCount: 0,
        streetBet: 0,
        streetContrib: {},
        totalContrib,
        folded: {},
        acted: {},
        actSeq: 0,
        turnTgId: normPlayers[0].tgId,
        players: normPlayers,
        holeCards,
        board,
        winnerTgIds: [],
        payouts: {},
        payout: 0,
        label: 'Pre-Flop',
      },
    };
  },

  getActionButtons({ state, player }) {
    if (!state || state.phase !== 'play') return [];
    if (!player || player.tgId !== state.turnTgId) return [];

    if (state.mode === 'solo' || state.players.length === 1) {
      const bet = state.bet;
      return [[
        { text: `✅ Call (+${bet})`, action: 'call', style: 'primary' },
        { text: `🔥 Raise (+${bet * 2})`, action: 'raise', style: 'success' },
        { text: '🏳️ Fold', action: 'fold', style: 'danger' },
      ]];
    }

    const streetBet = state.streetBet || 0;
    if (streetBet === 0) {
      return [[
        { text: '✅ Check', action: 'check', style: 'primary' },
        { text: `🔥 Bet (+${state.bet})`, action: 'bet', style: 'success' },
        { text: '🏳️ Fold', action: 'fold', style: 'danger' },
      ]];
    }
    const alreadyIn = state.streetContrib?.[String(player.tgId)] || 0;
    const toCall = Math.max(0, streetBet - alreadyIn);
    return [[
      { text: `✅ Call (+${toCall})`, action: 'call', style: 'success' },
      { text: '🏳️ Fold', action: 'fold', style: 'danger' },
    ]];
  },

  handleAction({ state, player, action }) {
    if (!state || state.phase !== 'play') {
      return { ok: false, error: 'Hand already settled.', state };
    }
    if (!player || player.tgId !== state.turnTgId) {
      return { ok: false, error: 'Not your turn.', state };
    }

    if (state.mode === 'solo' || state.players.length === 1) {
      if (action !== 'call' && action !== 'raise' && action !== 'fold') {
        return { ok: false, error: 'Invalid action.', state };
      }

      const bet = state.bet;
      const p0 = state.players[0];
      const nextActSeq = (state.actSeq || 0) + 1;

      if (action === 'fold') {
        return {
          ok: true,
          finished: true,
          payoutPlan: [],
          state: {
            ...state,
            phase: 'settled',
            street: 'sd',
            revealedCount: 5,
            actSeq: nextActSeq,
            turnTgId: null,
            win: -1,
            label: 'Folded',
            payout: 0,
          },
        };
      }

      const extraWager = action === 'raise' ? bet * 2 : bet;
      const extraWagerKey = `s${state.actSeq || 0}`;
      const extraWagerNote = action;
      const totalStake = bet + extraWager;
      const hole = state.holeCards?.[String(p0.tgId)] || [];
      const board = state.board || [];
      const playerHand = evaluateBestHand([...hole, ...board]);
      const dealerHand = evaluateBestHand([...(state.dealerCards || []), ...board]);
      const anteMult = ANTE_BONUS[playerHand.cat] || 1;

      let win = -1;
      let payout = 0;
      let label = `Dealer ${dealerHand.name}`;
      let payoutPlan = [];

      if (!dealerQualifies(dealerHand)) {
        win = 1;
        payout = bet * (1 + anteMult) + extraWager;
        label = 'Dealer No Qualify';
        payoutPlan = [{ tgId: p0.tgId, amount: payout, reason: "Texas Hold'em (Dealer No Qualify)" }];
      } else {
        const cmp = compareHands(playerHand, dealerHand);
        if (cmp > 0) {
          win = 1;
          payout = bet * (1 + anteMult) + extraWager * 2;
          label = `${playerHand.name} · Win`;
          payoutPlan = [{ tgId: p0.tgId, amount: payout, reason: `Texas Hold'em (${playerHand.name})` }];
        } else if (cmp === 0) {
          win = 0;
          payout = totalStake;
          label = 'Push · Split';
          payoutPlan = [{ tgId: p0.tgId, amount: payout, reason: "Texas Hold'em push" }];
        }
      }

      return {
        ok: true,
        finished: true,
        extraWager,
        extraWagerKey,
        extraWagerNote,
        payoutPlan,
        state: {
          ...state,
          stake: totalStake,
          pot: totalStake,
          phase: 'settled',
          street: 'sd',
          revealedCount: 5,
          actSeq: nextActSeq,
          turnTgId: null,
          win,
          label,
          payout,
        },
      };
    }

    // Group Fixed-Limit Hold'em
    const key = String(player.tgId);
    const streetBet = state.streetBet || 0;
    const nextActSeq = (state.actSeq || 0) + 1;
    const nextStreetContrib = { ...(state.streetContrib || {}) };
    const nextTotalContrib = { ...(state.totalContrib || {}) };
    const nextFolded = { ...(state.folded || {}) };
    const nextActed = { ...(state.acted || {}) };

    if (action === 'fold') {
      nextFolded[key] = true;
      const res = advanceGroupRound({
        state,
        nextActSeq,
        nextPot: state.pot,
        nextStreetBet: streetBet,
        nextStreetContrib,
        nextTotalContrib,
        nextFolded,
        nextActed,
        actorTgId: player.tgId,
      });
      return res;
    }

    if (action === 'check') {
      if (streetBet !== 0) {
        return { ok: false, error: 'Cannot check facing a bet.', state };
      }
      nextActed[key] = true;
      return advanceGroupRound({
        state,
        nextActSeq,
        nextPot: state.pot,
        nextStreetBet: 0,
        nextStreetContrib,
        nextTotalContrib,
        nextFolded,
        nextActed,
        actorTgId: player.tgId,
      });
    }

    if (action === 'bet') {
      if (streetBet !== 0) {
        return { ok: false, error: 'Bet already open on this street.', state };
      }
      const bet = state.bet;
      nextStreetContrib[key] = bet;
      nextTotalContrib[key] = (nextTotalContrib[key] || 0) + bet;
      const nextPot = state.pot + bet;
      const resetActed = { [key]: true };
      const res = advanceGroupRound({
        state,
        nextActSeq,
        nextPot,
        nextStreetBet: bet,
        nextStreetContrib,
        nextTotalContrib,
        nextFolded,
        nextActed: resetActed,
        actorTgId: player.tgId,
      });
      return {
        ...res,
        extraWager: bet,
        extraWagerKey: `s${state.actSeq || 0}`,
        extraWagerNote: 'bet',
      };
    }

    if (action === 'call') {
      if (streetBet <= 0) {
        return { ok: false, error: 'Nothing to call.', state };
      }
      const toCall = Math.max(0, streetBet - (nextStreetContrib[key] || 0));
      nextStreetContrib[key] = streetBet;
      nextTotalContrib[key] = (nextTotalContrib[key] || 0) + toCall;
      const nextPot = state.pot + toCall;
      nextActed[key] = true;
      const res = advanceGroupRound({
        state,
        nextActSeq,
        nextPot,
        nextStreetBet: streetBet,
        nextStreetContrib,
        nextTotalContrib,
        nextFolded,
        nextActed,
        actorTgId: player.tgId,
      });
      return {
        ...res,
        extraWager: toCall,
        extraWagerKey: `s${state.actSeq || 0}`,
        extraWagerNote: 'call',
      };
    }

    return { ok: false, error: 'Invalid action.', state };
  },

  handleTimeout({ state, timedOutTgId }) {
    if (!state || state.phase !== 'play') {
      return { state, finished: false, note: 'Already settled' };
    }
    if (state.mode === 'solo' || state.players.length === 1) {
      return {
        state: {
          ...state,
          phase: 'timeout',
          street: 'sd',
          revealedCount: 5,
          turnTgId: null,
          win: -1,
          label: 'Timed Out',
          payout: 0,
        },
        finished: true,
        payoutPlan: [],
        note: "Texas Hold'em hand timed out.",
      };
    }

    const offenderId = timedOutTgId ?? state.turnTgId ?? activePlayers(state)[0]?.tgId;
    const nextFolded = { ...(state.folded || {}), [String(offenderId)]: true };
    const remaining = (state.players || []).filter((p) => !nextFolded[String(p.tgId)]);

    if (remaining.length === 1) {
      const res = settleGroupByFold(
        state,
        remaining[0],
        (state.actSeq || 0) + 1,
        state.pot,
        state.totalContrib || {},
        nextFolded,
        true,
      );
      return {
        state: res.state,
        finished: true,
        payoutPlan: res.payoutPlan,
        note: `${remaining[0].name} wins by timeout`,
      };
    }

    const res = advanceGroupRound({
      state,
      nextActSeq: (state.actSeq || 0) + 1,
      nextPot: state.pot,
      nextStreetBet: state.streetBet || 0,
      nextStreetContrib: { ...(state.streetContrib || {}) },
      nextTotalContrib: { ...(state.totalContrib || {}) },
      nextFolded,
      nextActed: { ...(state.acted || {}) },
      actorTgId: offenderId,
    });
    return {
      state: res.state,
      finished: Boolean(res.finished),
      payoutPlan: res.payoutPlan || [],
      note: res.finished ? 'Timeout triggered showdown' : 'Timed-out player folded; turn advanced',
    };
  },

  formatWidgetData({ state, player, room }) {
    const isPlay = state.phase === 'play';
    const isSolo = state.mode === 'solo' || (state.players?.length ?? 1) === 1;
    const viewer = player || state.players?.[0];
    const viewerKey = String(viewer?.tgId ?? '');
    const pc = state.holeCards?.[viewerKey] || [-1, -1];
    const revealed = isPlay ? (state.revealedCount ?? 0) : 5;
    const bd = (state.board || []).slice(0, revealed);
    const pHand = evaluateBestHand([...pc, ...bd]);

    let dc = [-1, -1];
    let dhn = '';
    let op = [];
    let st = state.stake ?? state.bet;
    let win = null;
    let pay = 0;

    if (isSolo) {
      if (!isPlay) {
        dc = state.dealerCards || [-1, -1];
        const dHand = evaluateBestHand([...dc, ...(state.board || [])]);
        dhn = dealerHandLabel(dHand);
        win = state.win ?? -1;
        pay = state.payout || 0;
      }
    } else {
      st = state.totalContrib?.[viewerKey] ?? state.bet;
      const folded = state.folded || {};
      const winners = Array.isArray(state.winnerTgIds) ? state.winnerTgIds : [];
      const bFull = state.board || [];

      op = (state.players || [])
        .filter((p) => p.tgId !== viewer?.tgId)
        .map((p) => {
          const pk = String(p.tgId);
          const isF = Boolean(folded[pk]);
          const entry = {
            n: sanitizeWidgetText(p.name || `P${p.seat + 1}`, 8) || `P${p.seat + 1}`,
            f: isF ? 1 : 0,
            t: isPlay && state.turnTgId === p.tgId ? 1 : 0,
            w: !isPlay && winners.includes(p.tgId) ? 1 : 0,
            c: [-1, -1],
          };
          if (!isPlay && !isF) {
            const hc = state.holeCards?.[pk] || [-1, -1];
            const oh = evaluateBestHand([...hc, ...bFull]);
            entry.c = hc;
            entry.h = oh.name;
          }
          return entry;
        });

      if (!isPlay) {
        pay = state.payouts?.[viewerKey] || 0;
        if (winners.includes(viewer?.tgId)) {
          win = winners.length > 1 ? 0 : 1;
        } else {
          win = -1;
        }
      }
    }

    const data = {
      id: state.roomId,
      m: isSolo ? 's' : 'g',
      ph: state.phase,
      sr: state.street || (isSolo ? 'fl' : 'pf'),
      b: state.bet,
      st,
      pot: state.pot ?? st,
      pc,
      bd,
      dc,
      phn: pHand.name,
      dhn,
      op,
      turn: isPlay && viewer?.tgId === state.turnTgId ? 1 : 0,
      lb: sanitizeWidgetText(state.label || (isPlay ? 'In Play' : 'Settled'), 20) || 'In Play',
      win,
      pay,
      sh: room?.seedHash ? String(room.seedHash).slice(0, 12) : '',
      ss: !isPlay && room?.serverSeed ? String(room.serverSeed) : '',
    };

    assertWidgetDataSize(data);
    return data;
  },

  formatGroupSummary({ state, players, room }) {
    const isPlay = state.phase === 'play';
    const isSolo = state.mode === 'solo' || (state.players?.length ?? 1) === 1;
    const list = players || state.players || [];
    const names = new Map(
      list.map((p) => [p.tgId, sanitizeWidgetText(p.displayName || p.name || `P${p.seat + 1}`, 16)]),
    );
    const revealed = isPlay ? (state.revealedCount ?? 0) : 5;
    const boardSlice = (state.board || []).slice(0, revealed);
    const boardStr = boardSlice.length > 0 ? boardSlice.map(formatCard).join(' ') : 'Pre-Flop';
    const roomId = room?.roomId || state.roomId;

    if (isSolo) {
      const p0 = state.players?.[0];
      const holeStr = (state.holeCards?.[String(p0?.tgId)] || []).map(formatCard).join(' ');
      const dealerStr = isPlay ? '[?] [?]' : (state.dealerCards || []).map(formatCard).join(' ');
      const lines = [
        `Board: ${boardStr}`,
        `Dealer: ${dealerStr}`,
        `You: ${holeStr}`,
        `Stake: ${state.stake ?? state.bet}`,
        isPlay ? 'Status: Flop (Call / Raise / Fold)' : `Status: ${state.label || 'Settled'}${state.payout > 0 ? ` (+${state.payout})` : ''}`,
      ];
      if (!isPlay && room?.serverSeed) {
        lines.push(`Provably Fair Seed: ${String(room.serverSeed).slice(0, 16)}…`);
      }
      return {
        title: `♠️ Texas Hold'em (${roomId})`,
        lines,
        footer: isPlay ? 'Tap an action below · Provably Fair' : `Verify: /verify ${roomId}`,
      };
    }

    const turnName = names.get(state.turnTgId) || 'Seat 1';
    const lines = [
      `Board: ${boardStr} · Pot: ${state.pot}`,
    ];
    if (isPlay) {
      lines.push(`Turn: ${turnName}`);
      for (const p of state.players || []) {
        const nm = names.get(p.tgId) || p.name;
        const stTxt = state.folded?.[String(p.tgId)] ? 'Folded' : p.tgId === state.turnTgId ? 'Acting' : 'In';
        lines.push(`${nm}: ${stTxt}`);
      }
    } else {
      const winnerNames = (state.winnerTgIds || []).map((id) => names.get(id) || String(id));
      lines.push(`Result: ${state.label || 'Settled'}`);
      if (winnerNames.length > 0) {
        lines.push(`Winner: ${winnerNames.join(', ')} (+${state.payout})`);
      }
      if (room?.serverSeed) {
        lines.push(`Provably Fair Seed: ${String(room.serverSeed).slice(0, 16)}…`);
      }
    }

    return {
      title: `♠️ Texas Hold'em (${roomId})`,
      lines,
      footer: isPlay ? 'Check your DM widget · Provably Fair' : `Verify: /verify ${roomId}`,
    };
  },
};
