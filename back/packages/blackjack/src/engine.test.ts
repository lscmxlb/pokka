import { describe, expect, it } from 'vitest';
import {
  addBlackjackPlayer,
  allActivePlayersBet,
  applyBlackjackAction,
  availableBlackjackActions,
  beginDeal,
  betBlackjack,
  buildShoe,
  createBlackjackState,
  dealNextCard,
  dealerNeedsHit,
  drawDealerCard,
  handValue,
  isNaturalBlackjack,
  newHand,
  settleBlackjackRound,
  startBettingRound,
} from './index';

function seededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function stackShoe(state: ReturnType<typeof createBlackjackState>, cards: string[]): void {
  state.shoe = [...cards];
}

function makeTable(players: Array<{ id: string; stack?: number }>, seed = 7) {
  const rng = seededRng(seed);
  const state = createBlackjackState();
  players.forEach((p, i) => {
    addBlackjackPlayer(state, {
      id: p.id,
      name: p.id,
      avatar: 'spade',
      seatIndex: i,
      stack: p.stack ?? 1000,
    });
  });
  startBettingRound(state, rng);
  return { state, rng };
}

describe('blackjack engine', () => {
  it('builds a 6-deck shoe with correct card counts', () => {
    const shoe = buildShoe(seededRng(1), 6);
    expect(shoe).toHaveLength(312);
    expect(shoe.filter((c) => c === 'As')).toHaveLength(6);
  });

  it('computes soft and hard hand totals', () => {
    expect(handValue(['As', '9h'])).toEqual({ total: 20, soft: true });
    expect(handValue(['As', '9h', '5c'])).toEqual({ total: 15, soft: false });
    expect(handValue(['Ah', 'Ad', 'Ts'])).toEqual({ total: 12, soft: false });
    expect(handValue(['Kh', 'Qd'])).toEqual({ total: 20, soft: false });
    expect(isNaturalBlackjack(newHand(100, false, ['As', 'Kh']))).toBe(true);
    expect(isNaturalBlackjack(newHand(100, true, ['As', 'Kh']))).toBe(false);
  });

  it('plays a player round with paced dealing and S17 dealer', () => {
    const { state } = makeTable([{ id: 'p1' }], 3);
    expect(betBlackjack(state, 'p1', 100).ok).toBe(true);
    expect(allActivePlayersBet(state)).toBe(true);
    expect(beginDeal(state).ok).toBe(true);
    // Seed after bet: p1 cards, dealer up, p1 second card, dealer hole.
    stackShoe(state, ['Th', '9s', '8d', '8c', '5s', 'Qs', '2h', '3d']);
    while (state.phase === 'dealing') dealNextCard(state);
    expect(state.phase).toBe('player_turns');
    expect(state.dealerHoleHidden).toBe(true);
    expect(availableBlackjackActions(state, 'p1')).toEqual({
      hit: true,
      stand: true,
      double: true,
      split: false,
    });
    expect(applyBlackjackAction(state, 'p1', { type: 'stand' }).ok).toBe(true);
    // Dealer 9+8=17 stands, so the round settles immediately.
    expect(state.phase).toBe('settled');
    expect(state.dealerHoleHidden).toBe(false);
    expect(dealerNeedsHit(state)).toBe(false);
    expect(state.players[0].hands[0].outcome).toBe('win');
    expect(state.players[0].net).toBe(100);
    expect(state.players[0].stack).toBe(1100);
  });

  it('pays natural blackjack 3:2 and pushes dealer blackjack', () => {
    const { state } = makeTable([{ id: 'p1' }], 4);
    betBlackjack(state, 'p1', 100);
    beginDeal(state);
    stackShoe(state, ['As', '9d', 'Kh', '7c']);
    while (state.phase === 'dealing') dealNextCard(state);
    expect(state.phase).toBe('settled');
    expect(state.players[0].hands[0].outcome).toBe('blackjack');
    expect(state.players[0].net).toBe(150);
    expect(state.players[0].stack).toBe(1150);

    const t2 = makeTable([{ id: 'p1' }], 5);
    t2.state.phase = 'betting';
    betBlackjack(t2.state, 'p1', 100);
    beginDeal(t2.state);
    stackShoe(t2.state, ['As', 'Ad', 'Kh', 'Qc']);
    while (t2.state.phase === 'dealing') dealNextCard(t2.state);
    expect(t2.state.players[0].hands[0].outcome).toBe('push');
    expect(t2.state.players[0].net).toBe(0);
    expect(t2.state.players[0].stack).toBe(1000);
  });

  it('supports double down and split including split aces', () => {
    const { state } = makeTable([{ id: 'p1', stack: 1000 }], 8);
    betBlackjack(state, 'p1', 100);
    beginDeal(state);
    stackShoe(state, ['5s', '9s', '6h', '7d', 'Th', '2c']);
    while (state.phase === 'dealing') dealNextCard(state);
    expect(state.players[0].hands[0].cards).toEqual(['5s', '6h']);
    expect(applyBlackjackAction(state, 'p1', { type: 'double' }).ok).toBe(true);
    expect(state.players[0].hands[0].bet).toBe(200);
    expect(state.players[0].hands[0].cards).toEqual(['5s', '6h', 'Th']);
    expect(state.players[0].stack).toBe(800);
    expect(state.phase).toBe('dealer_turn');
    if (dealerNeedsHit(state)) drawDealerCard(state);
    expect(state.phase).toBe('settled');

    const splitTable = makeTable([{ id: 'p2', stack: 1000 }], 9);
    betBlackjack(splitTable.state, 'p2', 100);
    beginDeal(splitTable.state);
    stackShoe(splitTable.state, ['8s', '9c', '8h', '7d', '3c', 'Ts', '2h']);
    while (splitTable.state.phase === 'dealing') dealNextCard(splitTable.state);
    expect(splitTable.state.players[0].hands[0].cards).toEqual(['8s', '8h']);
    const action = applyBlackjackAction(splitTable.state, 'p2', { type: 'split' });
    expect(action.ok).toBe(true);
    expect(splitTable.state.players[0].hands).toHaveLength(2);
    expect(splitTable.state.players[0].bet).toBe(200);
    expect(splitTable.state.players[0].stack).toBe(800);
    expect(splitTable.state.players[0].hands[0].cards).toEqual(['8s', '3c']);
    expect(splitTable.state.players[0].hands[1].cards).toEqual(['8h', 'Ts']);
    expect(splitTable.state.currentTurnPlayerId).toBe('p2');

    const aces = makeTable([{ id: 'p3', stack: 1000 }], 10);
    betBlackjack(aces.state, 'p3', 100);
    beginDeal(aces.state);
    stackShoe(aces.state, ['As', '9c', 'Ah', '7d', '5c', '9s']);
    while (aces.state.phase === 'dealing') dealNextCard(aces.state);
    expect(applyBlackjackAction(aces.state, 'p3', { type: 'split' }).ok).toBe(true);
    expect(aces.state.players[0].hands.every((h) => h.stood)).toBe(true);
    expect(aces.state.phase).not.toBe('player_turns');
  });

  it('busts players and settles dealer draws with multiple players', () => {
    const { state } = makeTable([{ id: 'p1' }, { id: 'p2' }], 11);
    betBlackjack(state, 'p1', 100);
    betBlackjack(state, 'p2', 100);
    beginDeal(state);
    // Deal order: p1, p2, dealer, p1, p2, dealer
    stackShoe(state, ['6h', 'Ts', '7d', '8d', 'Kc', '5c', 'Ks', '9s']);
    while (state.phase === 'dealing') dealNextCard(state);
    expect(state.currentTurnPlayerId).toBe('p1');
    expect(applyBlackjackAction(state, 'p1', { type: 'hit' }).ok).toBe(true);
    expect(state.players.find((p) => p.id === 'p1')!.hands[0].busted).toBe(true);
    expect(state.currentTurnPlayerId).toBe('p2');
    expect(applyBlackjackAction(state, 'p2', { type: 'stand' }).ok).toBe(true);
    expect(state.phase).toBe('dealer_turn');
    // Dealer 7+5=12 must draw one card 9 -> 21
    expect(dealerNeedsHit(state)).toBe(true);
    const res = drawDealerCard(state);
    expect(res.ok).toBe(true);
    expect(state.phase).toBe('settled');
    expect(state.players.find((p) => p.id === 'p2')!.hands[0].outcome).toBe('lose');
  });

  it('rejects invalid bets and actions, and settles idempotently', () => {
    const { state } = makeTable([{ id: 'p1', stack: 100 }], 12);
    expect(betBlackjack(state, 'p1', 0).ok).toBe(false);
    expect(betBlackjack(state, 'p1', 101).ok).toBe(false);
    expect(betBlackjack(state, 'p1', 50).ok).toBe(true);
    expect(betBlackjack(state, 'p1', 50).ok).toBe(false);
    beginDeal(state);
    stackShoe(state, ['Th', '9d', '9s', '8c']);
    while (state.phase === 'dealing') dealNextCard(state);
    expect(applyBlackjackAction(state, 'p1', { type: 'stand' }).ok).toBe(true);
    expect(state.phase).toBe('settled');
    const snapshot = JSON.stringify(state.players);
    settleBlackjackRound(state);
    expect(JSON.stringify(state.players)).toBe(snapshot);
    const rng = seededRng(1);
    startBettingRound(state, rng);
    expect(state.phase).toBe('betting');
    expect(state.players[0].bet).toBe(0);
  });
});
