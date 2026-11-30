import { sanitizeWidgetText, assertWidgetDataSize } from 'lib/sanitize';
import { HTML as BLACKJACK_HTML } from 'lib/widgets/blackjack';

const SUITS = ['♠', '♥', '♦', '♣'];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

export function formatCard(card) {
  if (card == null || card < 0 || card > 51) return '?';
  const suit = SUITS[Math.floor(card / 13)] || '♠';
  const rank = RANKS[card % 13] || 'A';
  return `${rank}${suit}`;
}

export function scoreHand(cards) {
  let total = 0;
  let aces = 0;
  for (const card of cards || []) {
    if (card == null || card < 0 || card > 51) continue;
    const rank = card % 13;
    if (rank === 0) {
      total += 11;
      aces += 1;
    } else if (rank >= 10) {
      total += 10;
    } else {
      total += rank + 1;
    }
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces -= 1;
  }
  return { total, isSoft: aces > 0 };
}

function buildShuffledDeck(fair) {
  const deck = [];
  for (let i = 0; i < 52; i += 1) {
    deck.push(i);
  }
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = fair.nextInt(i + 1);
    const tmp = deck[i];
    deck[i] = deck[j];
    deck[j] = tmp;
  }
  return deck;
}

function settleDealerAndCompare({ state, playerTgId, playerCards, dealerCards, deck, deckIdx, stake, doubled }) {
  const nextDealer = [...dealerCards];
  let nextIdx = deckIdx;

  while (scoreHand(nextDealer).total < 17 && nextIdx < deck.length) {
    nextDealer.push(deck[nextIdx]);
    nextIdx += 1;
  }

  const pTotal = scoreHand(playerCards).total;
  const dTotal = scoreHand(nextDealer).total;

  let win = -1;
  let label = 'Dealer Wins';
  let payout = 0;
  let payoutPlan = [];

  if (dTotal > 21) {
    win = 1;
    label = 'Dealer Bust';
    payout = stake * 2;
    payoutPlan = [{ tgId: playerTgId, amount: payout, reason: 'Blackjack (Dealer Bust)' }];
  } else if (pTotal > dTotal) {
    win = 1;
    label = 'Player Wins';
    payout = stake * 2;
    payoutPlan = [{ tgId: playerTgId, amount: payout, reason: 'Blackjack win' }];
  } else if (pTotal === dTotal) {
    win = 0;
    label = 'Push';
    payout = stake;
    payoutPlan = [{ tgId: playerTgId, amount: payout, reason: 'Blackjack push' }];
  }

  return {
    finished: true,
    payoutPlan,
    state: {
      ...state,
      stake,
      doubled,
      phase: 'settled',
      playerCards,
      dealerCards: nextDealer,
      deckIdx: nextIdx,
      win,
      label,
      payout,
    },
  };
}

export const blackjackPlugin = {
  id: 'blackjack',
  name: 'Blackjack',
  emoji: '🃏',
  kind: 'widget',
  cashoutEligible: true,
  hidden: false,
  minPlayers: 1,
  maxPlayers: 1,
  minBet: 10,
  maxBet: 100,
  turnTimeoutSec: 90,
  widgetHtml: BLACKJACK_HTML,

  createInitialState({ room, players, fair }) {
    if (!Array.isArray(players) || players.length !== 1) {
      throw new Error('blackjack requires exactly 1 player');
    }
    const p0 = players[0];
    const playerName = sanitizeWidgetText(p0.displayName || 'Player', 16) || 'Player';
    const deck = buildShuffledDeck(fair);
    const playerCards = [deck[0], deck[2]];
    const dealerCards = [deck[1], deck[3]];
    const deckIdx = 4;

    const pTotal = scoreHand(playerCards).total;
    const dTotal = scoreHand(dealerCards).total;
    const bet = room.bet;

    const baseState = {
      roomId: room.roomId,
      mode: room.mode || 'solo',
      bet,
      stake: bet,
      doubled: false,
      phase: 'play',
      players: [
        {
          tgId: p0.tgId,
          seat: p0.seat,
          name: playerName,
        },
      ],
      playerCards,
      dealerCards,
      deck,
      deckIdx,
      win: null,
      label: 'In Play',
      payout: 0,
    };

    if (pTotal === 21 && dTotal === 21) {
      return {
        finished: true,
        payoutPlan: [{ tgId: p0.tgId, amount: bet, reason: 'Blackjack push (both 21)' }],
        state: {
          ...baseState,
          phase: 'settled',
          win: 0,
          label: 'Push · Both 21',
          payout: bet,
        },
      };
    }
    if (pTotal === 21) {
      const payout = Math.floor((bet * 5) / 2);
      return {
        finished: true,
        payoutPlan: [{ tgId: p0.tgId, amount: payout, reason: 'Blackjack 3:2' }],
        state: {
          ...baseState,
          phase: 'settled',
          win: 1,
          label: 'Blackjack 3:2',
          payout,
        },
      };
    }
    if (dTotal === 21) {
      return {
        finished: true,
        payoutPlan: [],
        state: {
          ...baseState,
          phase: 'settled',
          win: -1,
          label: 'Dealer Blackjack',
          payout: 0,
        },
      };
    }

    return { state: baseState };
  },

  getActionButtons({ state, player }) {
    if (!state || state.phase !== 'play') return [];
    const p0 = state.players?.[0];
    if (!p0 || player?.tgId !== p0.tgId) return [];
    const row = [
      { text: '🃏 Hit', action: 'hit', style: 'primary' },
      { text: '✋ Stand', action: 'stand', style: 'success' },
    ];
    if (Array.isArray(state.playerCards) && state.playerCards.length === 2 && !state.doubled) {
      row.push({ text: '2× Double', action: 'double', style: 'danger' });
    }
    return [row];
  },

  handleAction({ state, player, action }) {
    if (!state || state.phase !== 'play') {
      return { ok: false, error: 'Hand already settled.', state };
    }
    const p0 = state.players?.[0];
    if (!p0 || player?.tgId !== p0.tgId) {
      return { ok: false, error: 'Not your hand.', state };
    }
    if (action !== 'hit' && action !== 'stand' && action !== 'double') {
      return { ok: false, error: 'Invalid action.', state };
    }

    const deck = Array.isArray(state.deck) ? state.deck : [];
    let deckIdx = state.deckIdx ?? 4;
    const playerCards = [...(state.playerCards || [])];
    const dealerCards = [...(state.dealerCards || [])];
    const bet = state.bet;
    const stake = state.stake ?? bet;

    if (action === 'stand') {
      const settled = settleDealerAndCompare({
        state,
        playerTgId: p0.tgId,
        playerCards,
        dealerCards,
        deck,
        deckIdx,
        stake,
        doubled: Boolean(state.doubled),
      });
      return { ok: true, ...settled };
    }

    if (action === 'double') {
      if (playerCards.length !== 2 || state.doubled) {
        return { ok: false, error: 'Cannot double now.', state };
      }
      if (deckIdx >= deck.length) {
        return { ok: false, error: 'Deck exhausted.', state };
      }
      const nextStake = bet * 2;
      playerCards.push(deck[deckIdx]);
      deckIdx += 1;
      const pScore = scoreHand(playerCards);
      if (pScore.total > 21) {
        return {
          ok: true,
          finished: true,
          extraWager: bet,
          payoutPlan: [],
          state: {
            ...state,
            stake: nextStake,
            doubled: true,
            phase: 'settled',
            playerCards,
            dealerCards,
            deckIdx,
            win: -1,
            label: 'Bust',
            payout: 0,
          },
        };
      }
      const settled = settleDealerAndCompare({
        state,
        playerTgId: p0.tgId,
        playerCards,
        dealerCards,
        deck,
        deckIdx,
        stake: nextStake,
        doubled: true,
      });
      return { ok: true, extraWager: bet, ...settled };
    }

    // action === 'hit'
    if (deckIdx >= deck.length) {
      return { ok: false, error: 'Deck exhausted.', state };
    }
    playerCards.push(deck[deckIdx]);
    deckIdx += 1;
    const pScore = scoreHand(playerCards);

    if (pScore.total > 21) {
      return {
        ok: true,
        finished: true,
        payoutPlan: [],
        state: {
          ...state,
          phase: 'settled',
          playerCards,
          dealerCards,
          deckIdx,
          win: -1,
          label: 'Bust',
          payout: 0,
        },
      };
    }

    if (pScore.total === 21) {
      const settled = settleDealerAndCompare({
        state,
        playerTgId: p0.tgId,
        playerCards,
        dealerCards,
        deck,
        deckIdx,
        stake,
        doubled: Boolean(state.doubled),
      });
      return { ok: true, ...settled };
    }

    return {
      ok: true,
      finished: false,
      state: {
        ...state,
        playerCards,
        dealerCards,
        deckIdx,
      },
    };
  },

  handleTimeout({ state }) {
    if (!state || state.phase !== 'play') {
      return { state, finished: false, note: 'Already settled' };
    }
    return {
      state: {
        ...state,
        phase: 'timeout',
        win: -1,
        label: 'Timed Out',
        payout: 0,
      },
      finished: true,
      payoutPlan: [],
      note: 'Blackjack hand timed out.',
    };
  },

  formatWidgetData({ state, room }) {
    const isPlay = state.phase === 'play';
    const pScore = scoreHand(state.playerCards || []);
    const visibleDealer = isPlay ? [(state.dealerCards || [])[0] ?? -1] : (state.dealerCards || []);
    const dScore = scoreHand(visibleDealer);
    const dc = isPlay
      ? [(state.dealerCards || [])[0] ?? -1, -1]
      : (state.dealerCards || []);

    const data = {
      id: state.roomId,
      ph: state.phase,
      b: state.bet,
      st: state.stake ?? state.bet,
      dbl: state.doubled ? 1 : 0,
      pc: state.playerCards || [],
      dc,
      ps: pScore.total,
      psoft: pScore.isSoft ? 1 : 0,
      ds: dScore.total,
      dh: isPlay ? 1 : 0,
      lb: sanitizeWidgetText(state.label || (isPlay ? 'In Play' : 'Settled'), 20) || 'In Play',
      win: isPlay ? null : (state.win ?? -1),
      pay: state.payout || 0,
      sh: room?.seedHash ? String(room.seedHash).slice(0, 12) : '',
      ss: !isPlay && room?.serverSeed ? String(room.serverSeed) : '',
    };
    assertWidgetDataSize(data);
    return data;
  },

  formatGroupSummary({ state, room }) {
    const isPlay = state.phase === 'play';
    const pScore = scoreHand(state.playerCards || []);
    const playerHandStr = (state.playerCards || []).map(formatCard).join(' ');
    const dealerCards = state.dealerCards || [];
    const dealerHandStr = isPlay
      ? `${formatCard(dealerCards[0])} [?]`
      : dealerCards.map(formatCard).join(' ');
    const dScore = isPlay ? scoreHand([dealerCards[0]]) : scoreHand(dealerCards);
    const stake = state.stake ?? state.bet;
    const statusLine = isPlay
      ? 'Status: In Play (Hit / Stand / Double)'
      : `Status: ${state.label || 'Settled'}${state.payout > 0 ? ` (+${state.payout})` : ''}`;

    const lines = [
      `Dealer: ${dealerHandStr} (${isPlay ? `${dScore.total}+` : dScore.total})`,
      `You: ${playerHandStr} (${pScore.total})`,
      `Stake: ${stake}${state.doubled ? ' (2×)' : ''}`,
      statusLine,
    ];
    if (!isPlay && room?.serverSeed) {
      lines.push(`Provably Fair Seed: ${String(room.serverSeed).slice(0, 16)}…`);
    }

    return {
      title: `🃏 Blackjack (${room?.roomId || state.roomId})`,
      lines,
      footer: isPlay ? 'Tap an action below · Provably Fair' : `Verify: /verify ${room?.roomId || state.roomId}`,
    };
  },
};
