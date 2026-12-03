import { sanitizeWidgetText, assertWidgetDataSize } from 'lib/sanitize';
import { HTML as POKER_HTML } from 'lib/widgets/poker';

const SUITS = ['♠', '♥', '♦', '♣'];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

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

const MAX_RAISES_PER_STREET = 3;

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

// Backwards-compatible export for tests referencing dealerQualifies
export function dealerQualifies(hand) {
  if (!hand) return false;
  return hand.cat >= 2 || (hand.cat === 1 && (hand.tiebreakers?.[0] ?? 0) >= 4);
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

function streetName(sr) {
  if (sr === 'pf') return 'Pre-Flop';
  if (sr === 'fl') return 'Flop';
  if (sr === 'tn') return 'Turn';
  if (sr === 'rv') return 'River';
  return 'Showdown';
}

function nextStreetOf(sr) {
  if (sr === 'pf') return { street: 'fl', revealedCount: 3, label: 'Flop' };
  if (sr === 'fl') return { street: 'tn', revealedCount: 4, label: 'Turn' };
  if (sr === 'tn') return { street: 'rv', revealedCount: 5, label: 'River' };
  return null;
}

function positionLabel(seatIdx, totalSeats, dealerIdx = 0) {
  if (totalSeats <= 1) return 'D';
  const rel = (seatIdx - dealerIdx + totalSeats) % totalSeats;
  if (totalSeats === 2) return rel === 0 ? 'D' : 'BB';
  if (rel === 0) return 'D';
  if (rel === 1) return 'SB';
  if (rel === 2) return 'BB';
  return '';
}

// Deterministic hand strength score (0..100) for Solo Heads-Up House opponent
function dealerStrength(dealerCards, visibleBoard) {
  const c0 = dealerCards[0];
  const c1 = dealerCards[1];
  const r0 = cardRankVal(c0);
  const r1 = cardRankVal(c1);
  const hi = Math.max(r0, r1);
  const lo = Math.min(r0, r1);
  const suited = Math.floor(c0 / 13) === Math.floor(c1 / 13);

  if (!visibleBoard || visibleBoard.length === 0) {
    let score = hi * 2.5 + lo * 1.2;
    if (r0 === r1) score += 26 + hi * 1.4;
    if (suited) score += 7;
    if (hi - lo <= 2 && hi - lo > 0) score += 5;
    if (hi >= 13 && lo >= 11) score += 10;
    return Math.min(100, Math.round(score));
  }

  const h = evaluateBestHand([...dealerCards, ...visibleBoard]);
  const baseByCat = [22, 48, 68, 78, 84, 88, 94, 98, 99, 100];
  let score = baseByCat[h.cat] ?? 22;
  if (h.cat === 1) {
    const boardRanks = visibleBoard.map(cardRankVal);
    const maxBoard = Math.max(...boardRanks);
    const pairRank = h.tiebreakers[0] || 2;
    if (pairRank >= maxBoard) score += 14;
    else if (pairRank >= 10) score += 6;
  } else if (h.cat === 0) {
    // Check flush draw on flop/turn
    const suitCounts = [0, 0, 0, 0];
    for (const c of [...dealerCards, ...visibleBoard]) suitCounts[Math.floor(c / 13)] += 1;
    if (visibleBoard.length < 5 && suitCounts.some((n) => n >= 4)) score += 20;
    if (hi >= 13) score += 8;
  }
  return Math.min(100, Math.round(score));
}

function deterministicRoll(state, salt) {
  const dc = state.dealerCards || [0, 1];
  const bd = state.board || [2, 3, 4, 5, 6];
  let acc = (dc[0] * 31 + dc[1] * 17 + (state.actSeq || 0) * 13 + salt * 7) >>> 0;
  for (let i = 0; i < bd.length; i += 1) acc = ((acc * 33) ^ bd[i]) >>> 0;
  return acc % 100;
}

function settleSoloShowdown(state, nextActSeq, nextPot, nextStake, extra = {}) {
  const p0 = state.players[0];
  const hole = state.holeCards?.[String(p0.tgId)] || [];
  const board = state.board || [];
  const playerHand = evaluateBestHand([...hole, ...board]);
  const dealerHand = evaluateBestHand([...(state.dealerCards || []), ...board]);
  const cmp = compareHands(playerHand, dealerHand);

  let win = -1;
  let payout = 0;
  let label = `Dealer ${dealerHand.name}`;
  let payoutPlan = [];

  if (cmp > 0) {
    win = 1;
    payout = nextPot;
    label = `${playerHand.name} · Win`;
    payoutPlan = [{ tgId: p0.tgId, amount: payout, reason: `Texas Hold'em (${playerHand.name})` }];
  } else if (cmp === 0) {
    win = 0;
    payout = Math.floor(nextPot / 2);
    label = `Split · ${playerHand.name}`;
    payoutPlan = [{ tgId: p0.tgId, amount: payout, reason: `Texas Hold'em Split (${playerHand.name})` }];
  }

  return {
    ok: true,
    finished: true,
    ...extra,
    payoutPlan,
    state: {
      ...state,
      stake: nextStake,
      pot: nextPot,
      streetBet: 0,
      playerStreetBet: 0,
      dealerStreetBet: 0,
      raisesThisStreet: 0,
      phase: 'settled',
      street: 'sd',
      revealedCount: 5,
      actSeq: nextActSeq,
      turnTgId: null,
      win,
      payout,
      label,
      dealerNote: dealerHand.name,
    },
  };
}

function settleSoloDealerFold(state, nextActSeq, nextPot, nextStake, extra = {}) {
  const p0 = state.players[0];
  return {
    ok: true,
    finished: true,
    ...extra,
    payoutPlan: [{ tgId: p0.tgId, amount: nextPot, reason: "Texas Hold'em (Dealer Folded)" }],
    state: {
      ...state,
      stake: nextStake,
      pot: nextPot,
      streetBet: 0,
      playerStreetBet: 0,
      dealerStreetBet: 0,
      raisesThisStreet: 0,
      phase: 'settled',
      street: 'sd',
      actSeq: nextActSeq,
      turnTgId: null,
      win: 1,
      payout: nextPot,
      label: 'Dealer Folded · Win',
      dealerNote: 'Folded',
    },
  };
}

function advanceSoloStreet(state, nextActSeq, nextPot, nextStake, extra = {}) {
  const nxt = nextStreetOf(state.street);
  if (!nxt) {
    return settleSoloShowdown(state, nextActSeq, nextPot, nextStake, extra);
  }

  // On new street in Heads-Up, Dealer (BB) acts first out of position!
  const visibleBoard = (state.board || []).slice(0, nxt.revealedCount);
  const strength = dealerStrength(state.dealerCards || [0, 1], visibleBoard);
  const roll = deterministicRoll(state, nxt.revealedCount * 11);
  const dealerOpens = strength >= 62 || (strength >= 44 && roll < 32) || (roll < 10);

  if (dealerOpens) {
    const openSize = strength >= 82 && roll < 40 ? state.bet * 2 : state.bet;
    return {
      ok: true,
      finished: false,
      ...extra,
      state: {
        ...state,
        stake: nextStake,
        pot: nextPot + openSize,
        street: nxt.street,
        revealedCount: nxt.revealedCount,
        streetBet: openSize,
        playerStreetBet: 0,
        dealerStreetBet: openSize,
        raisesThisStreet: 1,
        actSeq: nextActSeq,
        label: `${nxt.label} · Dealer Bets ${openSize}`,
        dealerNote: `Bet +${openSize}`,
      },
    };
  }

  return {
    ok: true,
    finished: false,
    ...extra,
    state: {
      ...state,
      stake: nextStake,
      pot: nextPot,
      street: nxt.street,
      revealedCount: nxt.revealedCount,
      streetBet: 0,
      playerStreetBet: 0,
      dealerStreetBet: 0,
      raisesThisStreet: 0,
      actSeq: nextActSeq,
      label: `${nxt.label} · Dealer Checks`,
      dealerNote: 'Checked',
    },
  };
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

function firstPostFlopActor(players, folded, dealerIdx = 0) {
  for (let offset = 1; offset <= players.length; offset += 1) {
    const p = players[(dealerIdx + offset) % players.length];
    if (!folded[String(p.tgId)]) return p;
  }
  return players.find((p) => !folded[String(p.tgId)]) || players[0];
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
      raisesThisStreet: 0,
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
      raisesThisStreet: 0,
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

function advanceGroupRound({
  state,
  nextActSeq,
  nextPot,
  nextStreetBet,
  nextRaises,
  nextStreetContrib,
  nextTotalContrib,
  nextFolded,
  nextActed,
  actorTgId,
  lastActionText,
}) {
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
        raisesThisStreet: nextRaises,
        streetContrib: nextStreetContrib,
        totalContrib: nextTotalContrib,
        folded: nextFolded,
        acted: nextActed,
        actSeq: nextActSeq,
        turnTgId: nextPlayer.tgId,
        label: lastActionText || streetName(state.street),
      },
    };
  }

  const nxt = nextStreetOf(state.street);
  if (!nxt) {
    return settleGroupShowdown(state, nextActSeq, nextPot, nextTotalContrib, nextFolded);
  }

  const firstActor = firstPostFlopActor(state.players || [], nextFolded, state.dealerIdx || 0);
  return {
    ok: true,
    finished: false,
    state: {
      ...state,
      street: nxt.street,
      revealedCount: nxt.revealedCount,
      pot: nextPot,
      streetBet: 0,
      raisesThisStreet: 0,
      streetContrib: {},
      totalContrib: nextTotalContrib,
      folded: nextFolded,
      acted: {},
      actSeq: nextActSeq,
      turnTgId: firstActor.tgId,
      label: nxt.label,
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

    // Solo: Authentic 4-Street Heads-Up Texas Hold'em vs Provably-Fair House Opponent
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
          pot: bet * 2, // Player posts BB + Dealer matches BB into pot
          phase: 'play',
          street: 'pf',
          revealedCount: 0,
          streetBet: 0,
          playerStreetBet: 0,
          dealerStreetBet: 0,
          raisesThisStreet: 0,
          actSeq: 0,
          turnTgId: p0.tgId,
          players: [{ tgId: p0.tgId, seat: p0.seat, name }],
          holeCards,
          dealerCards,
          board,
          win: null,
          payout: 0,
          label: 'Pre-Flop · Your Action',
          dealerNote: 'BB Posted',
        },
      };
    }

    // Multiplayer Group Texas Hold'em (2–6 players, real D / SB / BB, 4 streets, bet/raise/re-raise)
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
    const dealerIdx = 0;
    // Pre-flop action starts left of BB (in 2P, seat 0 / Dealer acts first; in 3P+, seat 3 mod N = seat 0 for 3P)
    const firstIdx = normPlayers.length === 2 ? 0 : (dealerIdx + 3) % normPlayers.length;

    return {
      state: {
        roomId: room.roomId,
        mode: 'group',
        bet,
        pot: room.pot ?? bet * normPlayers.length,
        phase: 'play',
        street: 'pf',
        revealedCount: 0,
        dealerIdx,
        streetBet: 0,
        raisesThisStreet: 0,
        streetContrib: {},
        totalContrib,
        folded: {},
        acted: {},
        actSeq: 0,
        turnTgId: normPlayers[firstIdx].tgId,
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

  // Strict In-UI Gameplay Rule: all Fold / Check / Call / Bet / Raise / All-In controls live inside poker.html!
  getActionButtons() {
    return [];
  },

  handleAction({ state, player, action }) {
    if (!state || state.phase !== 'play') {
      return { ok: false, error: 'Hand already settled.', state };
    }
    if (!player || player.tgId !== state.turnTgId) {
      return { ok: false, error: 'Not your turn.', state };
    }

    const bet = state.bet;
    const nextActSeq = (state.actSeq || 0) + 1;

    // ===== SOLO HEADS-UP TEXAS HOLD'EM =====
    if (state.mode === 'solo' || state.players.length === 1) {
      const toCall = Math.max(0, (state.streetBet || 0) - (state.playerStreetBet || 0));
      const raises = state.raisesThisStreet || 0;
      const curStake = state.stake ?? bet;
      const curPot = state.pot ?? bet * 2;
      const visibleBoard = (state.board || []).slice(0, state.revealedCount || 0);
      const strength = dealerStrength(state.dealerCards || [0, 1], visibleBoard);
      const roll = deterministicRoll(state, nextActSeq * 17);

      if (action === 'fold') {
        return {
          ok: true,
          finished: true,
          payoutPlan: [],
          state: {
            ...state,
            phase: 'settled',
            street: 'sd',
            revealedCount: state.revealedCount || 0,
            actSeq: nextActSeq,
            turnTgId: null,
            win: -1,
            label: 'Folded',
            dealerNote: 'Won Pot',
            payout: 0,
          },
        };
      }

      if (action === 'check') {
        if (toCall > 0) return { ok: false, error: 'Must call, raise, or fold.', state };
        // On pre-flop (when player acts first in position), dealer (BB) can check back or raise strong hands
        if (state.street === 'pf' && (strength >= 70 || (strength >= 52 && roll < 22))) {
          const raiseAmt = bet;
          return {
            ok: true,
            finished: false,
            state: {
              ...state,
              pot: curPot + raiseAmt,
              streetBet: raiseAmt,
              dealerStreetBet: raiseAmt,
              raisesThisStreet: 1,
              actSeq: nextActSeq,
              label: `Dealer Raises +${raiseAmt}`,
              dealerNote: `Raise +${raiseAmt}`,
            },
          };
        }
        return advanceSoloStreet(state, nextActSeq, curPot, curStake);
      }

      if (action === 'call') {
        if (toCall <= 0) {
          // Treat 'call' when facing 0 as check for convenience
          return advanceSoloStreet(state, nextActSeq, curPot, curStake);
        }
        const extra = {
          extraWager: toCall,
          extraWagerKey: `s${state.actSeq || 0}`,
          extraWagerNote: 'call',
        };
        return advanceSoloStreet(state, nextActSeq, curPot + toCall, curStake + toCall, extra);
      }

      if (action === 'bet' || action === 'raise' || action === 'raise2' || action === 'allin') {
        if (action === 'bet' && toCall > 0) {
          return { ok: false, error: 'Facing a bet; use call or raise.', state };
        }
        if ((action === 'raise' || action === 'raise2') && raises >= MAX_RAISES_PER_STREET) {
          return { ok: false, error: 'Raise cap reached this street.', state };
        }

        const raiseInc = action === 'allin' ? bet * 4 : action === 'raise2' ? bet * 2 : bet;
        const playerAdd = toCall + raiseInc;
        const extra = {
          extraWager: playerAdd,
          extraWagerKey: `s${state.actSeq || 0}`,
          extraWagerNote: action,
        };
        const potAfterPlayer = curPot + playerAdd;
        const stakeAfterPlayer = curStake + playerAdd;

        // Dealer decides: Fold, Call, or Re-raise!
        const foldThresh = action === 'allin' ? 50 : action === 'raise2' ? 40 : 32;
        if (strength < foldThresh && roll < 72) {
          return settleSoloDealerFold(state, nextActSeq, potAfterPlayer, stakeAfterPlayer, extra);
        }

        // All-in call runs out the full board straight to Showdown!
        if (action === 'allin') {
          const potMatched = potAfterPlayer + raiseInc;
          return settleSoloShowdown(state, nextActSeq, potMatched, stakeAfterPlayer, extra);
        }

        // Dealer re-raises monster hands if cap allows
        if (strength >= 78 && raises + 1 < MAX_RAISES_PER_STREET && roll < 48) {
          const dealerReRaise = bet;
          const dealerAdd = raiseInc + dealerReRaise;
          const nextSB = (state.playerStreetBet || 0) + playerAdd + dealerReRaise;
          return {
            ok: true,
            finished: false,
            ...extra,
            state: {
              ...state,
              stake: stakeAfterPlayer,
              pot: potAfterPlayer + dealerAdd,
              streetBet: nextSB,
              playerStreetBet: (state.playerStreetBet || 0) + playerAdd,
              dealerStreetBet: nextSB,
              raisesThisStreet: raises + 2,
              actSeq: nextActSeq,
              label: `Dealer 3-Bets +${dealerReRaise}!`,
              dealerNote: `Re-Raise +${dealerReRaise}`,
            },
          };
        }

        // Otherwise Dealer calls your bet/raise and advances to next street (or Showdown on River)
        const potMatched = potAfterPlayer + raiseInc;
        return advanceSoloStreet(state, nextActSeq, potMatched, stakeAfterPlayer, extra);
      }

      return { ok: false, error: 'Invalid poker action.', state };
    }

    // ===== GROUP MULTIPLAYER TEXAS HOLD'EM (2–6 PLAYERS) =====
    const key = String(player.tgId);
    const streetBet = state.streetBet || 0;
    const raises = state.raisesThisStreet || 0;
    const nextStreetContrib = { ...(state.streetContrib || {}) };
    const nextTotalContrib = { ...(state.totalContrib || {}) };
    const nextFolded = { ...(state.folded || {}) };
    const nextActed = { ...(state.acted || {}) };
    const alreadyIn = nextStreetContrib[key] || 0;
    const toCall = Math.max(0, streetBet - alreadyIn);
    const actorName = state.players.find((p) => p.tgId === player.tgId)?.name || 'Player';

    if (action === 'fold') {
      nextFolded[key] = true;
      return advanceGroupRound({
        state,
        nextActSeq,
        nextPot: state.pot,
        nextStreetBet: streetBet,
        nextRaises: raises,
        nextStreetContrib,
        nextTotalContrib,
        nextFolded,
        nextActed,
        actorTgId: player.tgId,
        lastActionText: `${actorName} folded`,
      });
    }

    if (action === 'check') {
      if (toCall > 0) {
        return { ok: false, error: 'Cannot check facing a bet.', state };
      }
      nextActed[key] = true;
      return advanceGroupRound({
        state,
        nextActSeq,
        nextPot: state.pot,
        nextStreetBet: streetBet,
        nextRaises: raises,
        nextStreetContrib,
        nextTotalContrib,
        nextFolded,
        nextActed,
        actorTgId: player.tgId,
        lastActionText: `${actorName} checked`,
      });
    }

    if (action === 'call') {
      if (toCall <= 0) {
        return { ok: false, error: 'Nothing to call.', state };
      }
      nextStreetContrib[key] = streetBet;
      nextTotalContrib[key] = (nextTotalContrib[key] || 0) + toCall;
      const nextPot = state.pot + toCall;
      nextActed[key] = true;
      const res = advanceGroupRound({
        state,
        nextActSeq,
        nextPot,
        nextStreetBet: streetBet,
        nextRaises: raises,
        nextStreetContrib,
        nextTotalContrib,
        nextFolded,
        nextActed,
        actorTgId: player.tgId,
        lastActionText: `${actorName} called +${toCall}`,
      });
      return {
        ...res,
        extraWager: toCall,
        extraWagerKey: `s${state.actSeq || 0}`,
        extraWagerNote: 'call',
      };
    }

    if (action === 'bet' || action === 'raise' || action === 'raise2') {
      if (action === 'bet' && streetBet > 0) {
        return { ok: false, error: 'Bet already open; use call or raise.', state };
      }
      if (raises >= MAX_RAISES_PER_STREET) {
        return { ok: false, error: 'Raise cap reached this street.', state };
      }
      const inc = action === 'raise2' ? bet * 2 : bet;
      const targetBet = streetBet + inc;
      const delta = targetBet - alreadyIn;
      nextStreetContrib[key] = targetBet;
      nextTotalContrib[key] = (nextTotalContrib[key] || 0) + delta;
      const nextPot = state.pot + delta;
      const resetActed = { [key]: true };
      const verb = streetBet === 0 ? 'bet' : 'raised';
      const res = advanceGroupRound({
        state,
        nextActSeq,
        nextPot,
        nextStreetBet: targetBet,
        nextRaises: raises + 1,
        nextStreetContrib,
        nextTotalContrib,
        nextFolded,
        nextActed: resetActed,
        actorTgId: player.tgId,
        lastActionText: `${actorName} ${verb} to ${targetBet}`,
      });
      return {
        ...res,
        extraWager: delta,
        extraWagerKey: `s${state.actSeq || 0}`,
        extraWagerNote: action,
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
          dealerNote: 'Timeout',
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
      nextRaises: state.raisesThisStreet || 0,
      nextStreetContrib: { ...(state.streetContrib || {}) },
      nextTotalContrib: { ...(state.totalContrib || {}) },
      nextFolded,
      nextActed: { ...(state.acted || {}) },
      actorTgId: offenderId,
      lastActionText: 'Timed out · folded',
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
    const revealed = isPlay ? (state.revealedCount ?? 0) : (state.revealedCount ?? 5);
    const bd = (state.board || []).slice(0, revealed);
    const pHand = evaluateBestHand([...pc, ...bd]);

    let dc = [-1, -1];
    let dhn = '';
    let op = [];
    let st = state.stake ?? state.bet;
    let tc = 0;
    let pos = 'D';
    let win = null;
    let pay = 0;

    if (isSolo) {
      tc = isPlay ? Math.max(0, (state.streetBet || 0) - (state.playerStreetBet || 0)) : 0;
      if (!isPlay) {
        const revealedShowdown = state.label !== 'Folded' && state.label !== 'Dealer Folded · Win';
        dc = revealedShowdown ? (state.dealerCards || [-1, -1]) : [-1, -1];
        dhn = state.dealerNote || (revealedShowdown ? evaluateBestHand([...dc, ...(state.board || [])]).name : 'Folded');
        win = state.win ?? -1;
        pay = state.payout || 0;
      } else {
        dhn = state.dealerNote || 'BB';
      }
    } else {
      const list = state.players || [];
      const dIdx = state.dealerIdx || 0;
      const vIdx = list.findIndex((p) => p.tgId === viewer?.tgId);
      pos = vIdx >= 0 ? positionLabel(vIdx, list.length, dIdx) : '';
      st = state.totalContrib?.[viewerKey] ?? state.bet;
      const alreadyIn = state.streetContrib?.[viewerKey] || 0;
      tc = isPlay ? Math.max(0, (state.streetBet || 0) - alreadyIn) : 0;

      const folded = state.folded || {};
      const winners = Array.isArray(state.winnerTgIds) ? state.winnerTgIds : [];
      const bFull = state.board || [];
      const activeCount = list.filter((p) => !folded[String(p.tgId)]).length;

      op = list
        .filter((p) => p.tgId !== viewer?.tgId)
        .map((p) => {
          const pk = String(p.tgId);
          const pIdx = list.findIndex((x) => x.tgId === p.tgId);
          const isF = Boolean(folded[pk]);
          const entry = {
            n: sanitizeWidgetText(p.name || `P${p.seat + 1}`, 8) || `P${p.seat + 1}`,
            p: positionLabel(pIdx, list.length, dIdx),
            s: state.totalContrib?.[pk] ?? state.bet,
            f: isF ? 1 : 0,
            t: isPlay && state.turnTgId === p.tgId ? 1 : 0,
            w: !isPlay && winners.includes(p.tgId) ? 1 : 0,
            c: [-1, -1],
          };
          if (!isPlay && !isF && activeCount > 1) {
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

    const rc = Math.max(0, MAX_RAISES_PER_STREET - (state.raisesThisStreet || 0));
    const data = {
      id: state.roomId,
      m: isSolo ? 's' : 'g',
      ph: state.phase,
      sr: state.street || 'pf',
      b: state.bet,
      st,
      pot: state.pot ?? st,
      tc,
      rc,
      pos,
      pc,
      bd,
      dc,
      phn: pHand.name,
      dhn: sanitizeWidgetText(dhn, 18),
      op,
      turn: isPlay && viewer?.tgId === state.turnTgId ? 1 : 0,
      lb: sanitizeWidgetText(state.label || (isPlay ? 'In Play' : 'Settled'), 26) || 'In Play',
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
    const revealed = isPlay ? (state.revealedCount ?? 0) : (state.revealedCount ?? 5);
    const boardSlice = (state.board || []).slice(0, revealed);
    const boardStr = boardSlice.length > 0 ? boardSlice.map(formatCard).join(' ') : 'Pre-Flop';
    const roomId = room?.roomId || state.roomId;

    if (isSolo) {
      const p0 = state.players?.[0];
      const holeStr = (state.holeCards?.[String(p0?.tgId)] || []).map(formatCard).join(' ');
      const showDealer = !isPlay && state.label !== 'Folded' && state.label !== 'Dealer Folded · Win';
      const dealerStr = showDealer ? (state.dealerCards || []).map(formatCard).join(' ') : '[?] [?]';
      const lines = [
        `Street: ${streetName(state.street)} · Pot: ${state.pot}`,
        `Board: ${boardStr}`,
        `Dealer: ${dealerStr} · You: ${holeStr}`,
        `Stake: ${state.stake ?? state.bet}`,
        isPlay ? `Status: ${state.label || 'Your Turn'}` : `Status: ${state.label || 'Settled'}${state.payout > 0 ? ` (+${state.payout})` : ''}`,
      ];
      if (!isPlay && room?.serverSeed) {
        lines.push(`Provably Fair Seed: ${String(room.serverSeed).slice(0, 16)}…`);
      }
      return {
        title: `♠️ Texas Hold'em (${roomId})`,
        lines,
        footer: isPlay ? 'Play directly inside the widget · Provably Fair' : `Verify: /verify ${roomId}`,
      };
    }

    const turnName = names.get(state.turnTgId) || 'Seat 1';
    const lines = [
      `${streetName(state.street)} · Board: ${boardStr} · Pot: ${state.pot}`,
    ];
    if (isPlay) {
      lines.push(`Turn: ${turnName} (Bet: ${state.streetBet || 0})`);
      const dIdx = state.dealerIdx || 0;
      for (let i = 0; i < (state.players || []).length; i += 1) {
        const p = state.players[i];
        const nm = names.get(p.tgId) || p.name;
        const posTag = positionLabel(i, state.players.length, dIdx);
        const stTxt = state.folded?.[String(p.tgId)] ? 'Folded' : p.tgId === state.turnTgId ? 'Acting' : `In (${state.totalContrib?.[String(p.tgId)] ?? state.bet})`;
        lines.push(`${posTag ? `[${posTag}] ` : ''}${nm}: ${stTxt}`);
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
      footer: isPlay ? 'Play from your DM widget · Provably Fair' : `Verify: /verify ${roomId}`,
    };
  },
};
