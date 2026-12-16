import { describe, expect, it } from 'vitest';
import {
  applyPlayerAction,
  addPlayerToTable,
  canStartHand,
  createSeededRng,
  createTableState,
  evaluateBestHand,
  compareEvaluated,
  getAvailableActions,
  startNewHand,
  type Card,
  type TableState,
} from './index';

function makeTable(players: Array<{ id: string; stack: number }>, opts: Partial<{ sb: number; bb: number; timeout: number }> = {}): TableState {
  const state = createTableState({
    roomId: 'T1',
    smallBlind: opts.sb ?? 10,
    bigBlind: opts.bb ?? 20,
    startingChips: 2000,
    maxPlayers: 6,
    turnTimeoutSec: opts.timeout ?? 30,
    allowRebuy: true,
  });
  players.forEach((p, i) => {
    addPlayerToTable(state, { id: p.id, name: p.id, stack: p.stack, seatIndex: i });
  });
  return state;
}

describe('hand evaluator', () => {
  const rank = (s: string): number => evaluateBestHand(s.split(' ') as Card[]).category;

  it('recognizes all categories', () => {
    expect(rank('As Ks Qs Js Ts 2d 3c')).toBe(8); // royal flush
    expect(rank('9s 8s 7s 6s 5s Ad Kc')).toBe(8); // straight flush
    expect(rank('Ah Ad Ac As Kd Qc 2s')).toBe(7); // quads
    expect(rank('Kh Kd Kc 7s 7d 2c 3s')).toBe(6); // full house
    expect(rank('Ah Jh 8h 5h 2h Kd Qc')).toBe(5); // flush
    expect(rank('9s 8d 7c 6h 5s Ad Kc')).toBe(4); // straight
    expect(rank('Qh Qd Qc 7s 2d 3c 4h')).toBe(3); // trips
    expect(rank('Kh Kd 7s 7d 2c 3s 4h')).toBe(2); // two pair
    expect(rank('Jh Jd 9s 5d 2c 3s 4h')).toBe(1); // pair
    expect(rank('Ah Kd 9s 6d 2c 3s 4h')).toBe(0); // high card
  });

  it('handles wheel straight A-2-3-4-5', () => {
    const hand = evaluateBestHand('As 2d 3c 4h 5s Kd Qc'.split(' ') as Card[]);
    expect(hand.category).toBe(4);
    expect(hand.tiebreak[0]).toBe(5);
  });

  it('picks the best 5 of 7', () => {
    const hand = evaluateBestHand('Ah Kh Qh Jh 2h 3c 4d'.split(' ') as Card[]);
    expect(hand.category).toBe(5);
    expect(hand.tiebreak[0]).toBe(14);
  });

  it('compares hands correctly', () => {
    const pairA = evaluateBestHand('As Ad 9c 5h 2s 3d 4c'.split(' ') as Card[]);
    const pairK = evaluateBestHand('Ks Kd 9c 5h 2s 3d 4c'.split(' ') as Card[]);
    expect(compareEvaluated(pairA, pairK)).toBeGreaterThan(0);
    expect(compareEvaluated(pairK, pairK)).toBe(0);
  });

  it('kickers break ties', () => {
    const a = evaluateBestHand('As Ad Kc 7h 5s 3d 2c'.split(' ') as Card[]);
    const b = evaluateBestHand('Ah Ac Qc 7d 5h 3s 2d'.split(' ') as Card[]);
    expect(compareEvaluated(a, b)).toBeGreaterThan(0);
  });
});

describe('table setup and blinds', () => {
  it('starts heads-up with dealer as small blind and acts first', () => {
    const state = makeTable([{ id: 'A', stack: 1000 }, { id: 'B', stack: 1000 }]);
    expect(canStartHand(state)).toBe(true);
    const res = startNewHand(state, createSeededRng(1), 1000);
    expect(res.ok).toBe(true);
    expect(state.phase).toBe('preflop');
    const a = state.players.find((p) => p.id === 'A')!;
    const b = state.players.find((p) => p.id === 'B')!;
    const sb = state.players.find((p) => p.lastActionLabel?.startsWith('小盲'))!;
    const bb = state.players.find((p) => p.lastActionLabel?.startsWith('大盲'))!;
    expect(sb.id).toBe('A');
    expect(bb.id).toBe('B');
    expect(a.stack).toBe(990);
    expect(b.stack).toBe(980);
    expect(state.currentBet).toBe(20);
    expect(state.currentTurnPlayerId).toBe('A');
    // both have 2 hole cards
    expect(a.holeCards).toHaveLength(2);
    expect(b.holeCards).toHaveLength(2);
    expect(new Set([...a.holeCards, ...b.holeCards]).size).toBe(4);
    expect(state.turnDeadline).toBe(1000 + 30000);
  });

  it('3 players: dealer, SB, BB and UTG acts first', () => {
    const state = makeTable([
      { id: 'A', stack: 1000 },
      { id: 'B', stack: 1000 },
      { id: 'C', stack: 1000 },
    ]);
    startNewHand(state, createSeededRng(2), 5000);
    // dealer A, SB B, BB C, first to act A
    expect(state.dealerSeat).toBe(0);
    expect(state.players.find((p) => p.id === 'B')!.stack).toBe(990);
    expect(state.players.find((p) => p.id === 'C')!.stack).toBe(980);
    expect(state.players.find((p) => p.id === 'A')!.stack).toBe(1000);
    expect(state.currentTurnPlayerId).toBe('A');
  });

  it('rotates dealer and blinds to next hand', () => {
    const state = makeTable([
      { id: 'A', stack: 1000 },
      { id: 'B', stack: 1000 },
      { id: 'C', stack: 1000 },
    ]);
    startNewHand(state, createSeededRng(3), 0);
    expect(state.dealerSeat).toBe(0);
    // everyone folds until BB wins
    applyPlayerAction(state, 'A', { type: 'fold' }, 1);
    applyPlayerAction(state, 'B', { type: 'fold' }, 2);
    expect(state.phase).toBe('showdown');
    startNewHand(state, createSeededRng(4), 10);
    expect(state.dealerSeat).toBe(1);
  });
});

describe('betting rounds', () => {
  it('rejects out-of-turn actions', () => {
    const state = makeTable([
      { id: 'A', stack: 1000 },
      { id: 'B', stack: 1000 },
    ]);
    startNewHand(state, createSeededRng(5), 0);
    const res = applyPlayerAction(state, 'B', { type: 'call' }, 1);
    expect(res.ok).toBe(false);
  });

  it('validates minimum raise and enforces call amounts', () => {
    const state = makeTable([
      { id: 'A', stack: 1000 },
      { id: 'B', stack: 1000 },
    ]);
    startNewHand(state, createSeededRng(6), 0);
    // A is SB 10, needs 10 to call
    let actions = getAvailableActions(state, 'A')!;
    expect(actions.callAmount).toBe(10);
    expect(actions.check).toBe(false);
    expect(actions.minRaiseTo).toBe(40);
    // too small raise rejected
    expect(applyPlayerAction(state, 'A', { type: 'raise', to: 30 }, 1).ok).toBe(false);
    // min raise to 40 works
    expect(applyPlayerAction(state, 'A', { type: 'raise', to: 40 }, 1).ok).toBe(true);
    // B's turn, needs 20 more, min raise to 60
    actions = getAvailableActions(state, 'B')!;
    expect(actions.callAmount).toBe(20);
    expect(actions.minRaiseTo).toBe(60);
    expect(state.currentTurnPlayerId).toBe('B');
    // B calls -> flop
    expect(applyPlayerAction(state, 'B', { type: 'call' }, 2).ok).toBe(true);
    expect(state.phase).toBe('flop');
    expect(state.communityCards).toHaveLength(3);
    expect(state.currentTurnPlayerId).toBe('B'); // postflop first is BB (non-dealer)
    expect(state.currentBet).toBe(0);
  });

  it('check-check advances streets to showdown', () => {
    const state = makeTable([
      { id: 'A', stack: 1000 },
      { id: 'B', stack: 1000 },
    ]);
    startNewHand(state, createSeededRng(7), 0);
    applyPlayerAction(state, 'A', { type: 'call' }, 1);
    applyPlayerAction(state, 'B', { type: 'check' }, 2);
    expect(state.phase).toBe('flop');
    for (const street of ['flop', 'turn', 'river'] as const) {
      expect(state.phase).toBe(street);
      expect(applyPlayerAction(state, 'B', { type: 'check' }, 3).ok).toBe(true);
      expect(applyPlayerAction(state, 'A', { type: 'check' }, 4).ok).toBe(true);
    }
    expect(state.phase).toBe('showdown');
    expect(state.communityCards).toHaveLength(5);
    expect(state.result).not.toBeNull();
    // total chips conserved
    const total = state.players.reduce((s, p) => s + p.stack, 0);
    expect(total).toBe(2000);
  });

  it('fold win awards pot and ends hand', () => {
    const state = makeTable([
      { id: 'A', stack: 1000 },
      { id: 'B', stack: 1000 },
    ]);
    startNewHand(state, createSeededRng(8), 0);
    applyPlayerAction(state, 'A', { type: 'fold' }, 1);
    expect(state.phase).toBe('showdown');
    expect(state.result!.message).toContain('B');
    expect(state.players.find((p) => p.id === 'B')!.stack).toBe(1010);
    expect(state.players.find((p) => p.id === 'A')!.stack).toBe(990);
  });
});

describe('all-in and side pots', () => {
  it('short all-in call runs out board and settles', () => {
    const state = makeTable([
      { id: 'A', stack: 1000 },
      { id: 'B', stack: 100 },
    ]);
    startNewHand(state, createSeededRng(9), 0);
    // A SB 10, B BB 20; A raises to 1000 -> B all-in 100
    expect(applyPlayerAction(state, 'A', { type: 'raise', to: 1000 }, 1).ok).toBe(true);
    // B needs 80 to call; all-in
    const actions = getAvailableActions(state, 'B')!;
    expect(actions.callAmount).toBe(80);
    expect(applyPlayerAction(state, 'B', { type: 'call' }, 2).ok).toBe(true);
    expect(state.phase).toBe('showdown');
    expect(state.communityCards).toHaveLength(5);
    // uncalled bet refunded: only 100 each matched
    const total = state.players.reduce((s, p) => s + p.stack, 0);
    expect(total).toBe(1100);
    const a = state.players.find((p) => p.id === 'A')!;
    const b = state.players.find((p) => p.id === 'B')!;
    expect(Math.min(a.stack, b.stack)).toBeGreaterThanOrEqual(0);
    expect(a.stack + b.stack).toBe(1100);
    expect(Math.abs(a.stack - 1000) + Math.abs(b.stack - 100)).toBeLessThanOrEqual(200);
  });

  it('builds three-way side pots correctly with all-ins of different sizes', () => {
    const state = makeTable([
      { id: 'A', stack: 100 }, // dealer, short
      { id: 'B', stack: 300 }, // SB, medium
      { id: 'C', stack: 1000 }, // BB, deep
    ]);
    startNewHand(state, createSeededRng(10), 0);
    // B posts 10, C posts 20, A (first to act) shoves 100, B shoves 300, C calls 300
    expect(applyPlayerAction(state, 'A', { type: 'raise', to: 100 }, 1).ok).toBe(true);
    expect(applyPlayerAction(state, 'B', { type: 'raise', to: 300 }, 2).ok).toBe(true);
    expect(applyPlayerAction(state, 'C', { type: 'call' }, 3).ok).toBe(true);
    expect(state.phase).toBe('showdown');
    const total = state.players.reduce((s, p) => s + p.stack, 0);
    expect(total).toBe(1400);
    const result = state.result!;
    const potTotal = result.pots.reduce((s, p) => s + p.amount, 0);
    // matched money: A 100, B 300, C 300 = 700; C gets back 700 uncalled
    expect(potTotal).toBe(700);
    const c = state.players.find((p) => p.id === 'C')!;
    expect(c.stack).toBeGreaterThanOrEqual(700);
  });

  it('splits pot evenly on tied hands', () => {
    // deterministic board where both play the board: royal flush on board
    const state = makeTable([
      { id: 'A', stack: 1000 },
      { id: 'B', stack: 1000 },
    ]);
    // Force deck by replacing after start? Use custom state manipulation after start
    startNewHand(state, createSeededRng(11), 0);
    // deck order: burn + flop, burn + turn, burn + river
    state.deck = ['2h', 'As', 'Ks', 'Qs', '3h', 'Js', '4h', 'Ts', '5h'];
    state.players.find((p) => p.id === 'A')!.holeCards = ['2c', '3d'];
    state.players.find((p) => p.id === 'B')!.holeCards = ['4c', '5d'];
    // both all-in
    applyPlayerAction(state, 'A', { type: 'raise', to: 1000 }, 1);
    applyPlayerAction(state, 'B', { type: 'call' }, 2);
    expect(state.phase).toBe('showdown');
    expect(state.players.find((p) => p.id === 'A')!.stack).toBe(1000);
    expect(state.players.find((p) => p.id === 'B')!.stack).toBe(1000);
    expect(state.result!.pots[0].winners).toHaveLength(2);
  });

  it('results in zero-sum chip deltas', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const state = makeTable([
        { id: 'A', stack: 500 },
        { id: 'B', stack: 800 },
        { id: 'C', stack: 1200 },
      ]);
      const rng = createSeededRng(seed * 97);
      startNewHand(state, rng, 0);
      let guard = 0;
      while (state.phase !== 'showdown' && guard++ < 50) {
        const id = state.currentTurnPlayerId!;
        const actions = getAvailableActions(state, id)!;
        if (actions.check) {
          applyPlayerAction(state, id, { type: 'check' }, guard);
        } else if (Math.random() < 0.3) {
          applyPlayerAction(state, id, { type: 'call' }, guard);
        } else {
          applyPlayerAction(state, id, { type: 'fold' }, guard);
        }
      }
      expect(state.phase).toBe('showdown');
      const total = state.players.reduce((s, p) => s + p.stack, 0);
      expect(total).toBe(2500);
      const deltaSum = Object.values(state.result!.playerDeltas).reduce((s, v) => s + v, 0);
      expect(deltaSum).toBe(0);
    }
  });
});
