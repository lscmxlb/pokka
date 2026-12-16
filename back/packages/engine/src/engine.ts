import type {
  ActionResult,
  AvailableActions,
  Card,
  PlayerAction,
  PlayerState,
  TableConfig,
  TableState,
  Phase,
  ShowdownEntry,
  PotResult,
} from './types';
import { evaluateBestHand, compareEvaluated, type EvaluatedHand } from './evaluator';

const SUITS: Array<'s' | 'h' | 'd' | 'c'> = ['s', 'h', 'd', 'c'];
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A'];

export function createDeck(): Card[] {
  const deck: Card[] = [];
  for (const r of RANKS) {
    for (const s of SUITS) {
      deck.push(`${r}${s}`);
    }
  }
  return deck;
}

export function shuffleDeck(deck: Card[], rng: () => number): Card[] {
  const out = [...deck];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createTableState(config: TableConfig): TableState {
  return {
    roomId: config.roomId,
    phase: 'waiting',
    handNumber: 0,
    players: [],
    deck: [],
    communityCards: [],
    dealerSeat: null,
    smallBlindPlayerId: null,
    bigBlindPlayerId: null,
    currentBet: 0,
    minRaise: config.bigBlind,
    currentTurnPlayerId: null,
    turnDeadline: null,
    smallBlind: config.smallBlind,
    bigBlind: config.bigBlind,
    startingChips: config.startingChips,
    maxPlayers: config.maxPlayers,
    turnTimeoutSec: config.turnTimeoutSec,
    allowRebuy: config.allowRebuy,
    result: null,
    handEvents: [],
    handStartStacks: {},
  };
}

export function addPlayerToTable(
  state: TableState,
  player: { id: string; name: string; avatar?: string; stack: number; seatIndex?: number },
): PlayerState {
  if (state.players.length >= state.maxPlayers) throw new Error('牌桌已满');
  if (state.players.some((p) => p.id === player.id)) throw new Error('玩家已在座');
  let seatIndex = player.seatIndex;
  if (seatIndex === undefined) {
    const used = new Set(state.players.map((p) => p.seatIndex));
    for (let i = 0; i < state.maxPlayers; i++) {
      if (!used.has(i)) {
        seatIndex = i;
        break;
      }
    }
  }
  if (seatIndex === undefined || seatIndex < 0 || seatIndex >= state.maxPlayers) {
    throw new Error('没有空座位');
  }
  if (state.players.some((p) => p.seatIndex === seatIndex)) throw new Error('座位已被占用');
  const p: PlayerState = {
    id: player.id,
    name: player.name,
    avatar: player.avatar ?? 'spade',
    seatIndex,
    stack: player.stack,
    currentBet: 0,
    totalContributed: 0,
    holeCards: [],
    folded: true,
    allIn: false,
    actedThisRound: false,
    connected: true,
    pendingLeave: false,
    lastActionLabel: null,
    handLabel: null,
  };
  state.players.push(p);
  state.players.sort((a, b) => a.seatIndex - b.seatIndex);
  return p;
}

export function removePlayerFromTable(state: TableState, playerId: string): PlayerState | null {
  const idx = state.players.findIndex((p) => p.id === playerId);
  if (idx < 0) return null;
  const [removed] = state.players.splice(idx, 1);
  return removed;
}

export function canStartHand(state: TableState): boolean {
  if (state.phase !== 'waiting' && state.phase !== 'showdown') return false;
  const eligible = state.players.filter((p) => p.stack > 0 && !p.pendingLeave);
  return eligible.length >= 2;
}

function activeInHand(state: TableState): PlayerState[] {
  return state.players.filter((p) => !p.folded);
}

function playersClockwiseFrom(state: TableState, fromSeat: number): PlayerState[] {
  const sorted = [...state.players].sort((a, b) => a.seatIndex - b.seatIndex);
  const max = state.maxPlayers;
  const out: PlayerState[] = [];
  for (let offset = 1; offset <= max; offset++) {
    const seat = (fromSeat + offset) % max;
    const p = sorted.find((x) => x.seatIndex === seat);
    if (p) out.push(p);
  }
  return out;
}

function nextDealerSeat(state: TableState, eligible: PlayerState[]): number {
  if (state.dealerSeat === null || eligible.length === 0) {
    const seat = eligible[0]?.seatIndex ?? 0;
    if (state.dealerSeat === null) return seat;
  }
  const seats = new Set(eligible.map((p) => p.seatIndex));
  const prev = state.dealerSeat ?? -1;
  for (let offset = 1; offset <= state.maxPlayers; offset++) {
    const seat = (prev + offset) % state.maxPlayers;
    if (seats.has(seat)) return seat;
  }
  return eligible[0].seatIndex;
}

function payChips(p: PlayerState, amount: number): number {
  const pay = Math.max(0, Math.min(p.stack, amount));
  p.stack -= pay;
  p.currentBet += pay;
  p.totalContributed += pay;
  if (p.stack === 0) p.allIn = true;
  return pay;
}

function pushEvent(state: TableState, event: TableState['handEvents'][number]) {
  state.handEvents.push(event);
}

function drawCard(state: TableState): Card {
  const c = state.deck.shift();
  if (!c) throw new Error('牌堆为空');
  return c;
}

function burn(state: TableState) {
  drawCard(state);
}

function dealStreetCards(state: TableState, count: number): Card[] {
  burn(state);
  const cards: Card[] = [];
  for (let i = 0; i < count; i++) cards.push(drawCard(state));
  state.communityCards.push(...cards);
  return cards;
}

export function startNewHand(
  state: TableState,
  rng: () => number,
  now: number,
): ActionResult {
  if (!canStartHand(state)) return { ok: false, error: '至少需要 2 名有筹码的玩家' };

  const eligible = state.players.filter((p) => p.stack > 0 && !p.pendingLeave);
  const dealerSeat = nextDealerSeat(state, eligible);
  state.dealerSeat = dealerSeat;
  state.phase = 'preflop';
  state.handNumber += 1;
  state.communityCards = [];
  state.result = null;
  state.currentBet = 0;
  state.minRaise = state.bigBlind;
  state.turnDeadline = null;
  state.currentTurnPlayerId = null;
  state.deck = shuffleDeck(createDeck(), rng);
  state.handEvents = [];
  state.handStartStacks = {};

  for (const p of state.players) {
    p.holeCards = [];
    p.currentBet = 0;
    p.totalContributed = 0;
    p.folded = true;
    p.allIn = false;
    p.actedThisRound = false;
    p.lastActionLabel = null;
    p.handLabel = null;
  }
  for (const p of eligible) {
    p.folded = false;
    state.handStartStacks[p.id] = p.stack;
  }
  pushEvent(state, {
    type: 'hand_start',
    street: 'preflop',
    label: `第 ${state.handNumber} 手开始`,
    at: now,
  });

  const ordered = playersClockwiseFrom(state, dealerSeat).filter((p) => eligible.includes(p));
  let sbPlayer: PlayerState;
  let bbPlayer: PlayerState;
  let firstActor: PlayerState | null;

  if (ordered.length === 2) {
    // heads-up: dealer is small blind and acts first preflop
    sbPlayer = state.players.find((p) => p.seatIndex === dealerSeat)!;
    bbPlayer = ordered.find((p) => p.id !== sbPlayer.id)!;
    firstActor = findNextToAct(state, dealerSeat, eligible, true);
  } else {
    sbPlayer = ordered[0];
    bbPlayer = ordered[1];
    firstActor = findNextToAct(state, bbPlayer.seatIndex, eligible, false);
  }

  const sbPaid = payChips(sbPlayer, state.smallBlind);
  sbPlayer.lastActionLabel = `小盲 ${sbPaid}`;
  const bbPaid = payChips(bbPlayer, state.bigBlind);
  bbPlayer.lastActionLabel = `大盲 ${bbPaid}`;
  state.smallBlindPlayerId = sbPlayer.id;
  state.bigBlindPlayerId = bbPlayer.id;

  state.currentBet = state.bigBlind;
  state.minRaise = state.bigBlind;

  pushEvent(state, {
    type: 'blinds',
    street: 'preflop',
    label: `${sbPlayer.name} 小盲 ${sbPaid}，${bbPlayer.name} 大盲 ${bbPaid}`,
    at: now,
  });

  // deal hole cards: 2 rounds starting left of dealer
  const dealOrder = playersClockwiseFrom(state, dealerSeat).filter((p) => eligible.includes(p));
  for (let round = 0; round < 2; round++) {
    for (const p of dealOrder) {
      p.holeCards.push(drawCard(state));
    }
  }

  if (firstActor === null) {
    // everyone all-in from blinds -> run out
    runOutAndShowdown(state, now);
    return { ok: true };
  }
  state.currentTurnPlayerId = firstActor.id;
  state.turnDeadline = now + state.turnTimeoutSec * 1000;
  return { ok: true };
}

function needsToAct(state: TableState, p: PlayerState): boolean {
  return !p.folded && !p.allIn && p.stack > 0 && (!p.actedThisRound || p.currentBet < state.currentBet);
}

function findNextToAct(
  state: TableState,
  fromSeat: number,
  eligible: PlayerState[],
  includeStart?: boolean,
): PlayerState | null {
  const startSeat = includeStart ? fromSeat : fromSeat;
  const seats = new Set(eligible.map((p) => p.seatIndex));
  const bySeat = new Map(state.players.map((p) => [p.seatIndex, p]));
  for (let offset = includeStart ? 0 : 1; offset <= state.maxPlayers; offset++) {
    const seat = (startSeat + offset) % state.maxPlayers;
    if (!seats.has(seat)) continue;
    const p = bySeat.get(seat);
    if (p && needsToAct(state, p)) return p;
  }
  return null;
}

export function getAvailableActions(state: TableState, playerId: string): AvailableActions | null {
  if (state.phase === 'waiting' || state.phase === 'showdown') return null;
  if (state.currentTurnPlayerId !== playerId) return null;
  const p = state.players.find((x) => x.id === playerId);
  if (!p || p.folded || p.allIn) return null;
  const toCall = Math.max(0, state.currentBet - p.currentBet);
  const callAmount = Math.min(toCall, p.stack);
  const maxRaiseTo = p.currentBet + p.stack;
  const fullMinRaiseTo = state.currentBet + state.minRaise;
  const minRaiseTo = Math.min(fullMinRaiseTo, maxRaiseTo);
  return {
    fold: true,
    check: toCall === 0,
    call: toCall > 0,
    callAmount,
    raise: maxRaiseTo > state.currentBet,
    minRaiseTo,
    maxRaiseTo,
  };
}

export function applyPlayerAction(
  state: TableState,
  playerId: string,
  action: PlayerAction,
  now: number,
): ActionResult {
  if (state.phase === 'waiting' || state.phase === 'showdown') {
    return { ok: false, error: '当前不在对局中' };
  }
  if (state.currentTurnPlayerId !== playerId) {
    return { ok: false, error: '还没轮到你行动' };
  }
  const p = state.players.find((x) => x.id === playerId);
  if (!p || p.folded || p.allIn) return { ok: false, error: '玩家无法行动' };

  const available = getAvailableActions(state, playerId);
  if (!available) return { ok: false, error: '当前无法行动' };

  const street = state.phase;
  let label = '';
  let eventAmount: number | undefined;

  if (action.type === 'fold') {
    p.folded = true;
    p.actedThisRound = true;
    label = '弃牌';
    p.lastActionLabel = label;
    pushEvent(state, {
      type: 'action',
      street,
      playerId: p.id,
      playerName: p.name,
      action: 'fold',
      label,
      at: now,
    });
  } else if (action.type === 'check') {
    if (!available.check) return { ok: false, error: '当前不能过牌，需要跟注或弃牌' };
    p.actedThisRound = true;
    label = '过牌';
    p.lastActionLabel = label;
    pushEvent(state, {
      type: 'action',
      street,
      playerId: p.id,
      playerName: p.name,
      action: 'check',
      label,
      at: now,
    });
  } else if (action.type === 'call') {
    if (!available.call) return { ok: false, error: '当前无需跟注' };
    const before = p.stack;
    const paid = payChips(p, available.callAmount);
    p.actedThisRound = true;
    label = before === paid ? `全下 ${paid}` : `跟注 ${paid}`;
    eventAmount = paid;
    p.lastActionLabel = label;
    pushEvent(state, {
      type: 'action',
      street,
      playerId: p.id,
      playerName: p.name,
      action: 'call',
      amount: paid,
      label,
      at: now,
    });
  } else if (action.type === 'raise') {
    if (!available.raise) return { ok: false, error: '当前不能加注' };
    if (typeof action.to !== 'number' || !Number.isFinite(action.to)) {
      return { ok: false, error: '加注金额无效' };
    }
    const to = Math.floor(action.to);
    if (to <= state.currentBet) return { ok: false, error: '加注必须高于当前下注' };
    if (to > available.maxRaiseTo) return { ok: false, error: '加注金额超过可用筹码' };
    const fullMin = state.currentBet + state.minRaise;
    const isAllIn = to === available.maxRaiseTo;
    if (to < fullMin && !isAllIn) {
      return { ok: false, error: `最小加注至 ${Math.min(fullMin, available.maxRaiseTo)}` };
    }
    const delta = to - p.currentBet;
    const before = p.stack;
    const paid = payChips(p, delta);
    if (paid < delta) return { ok: false, error: '筹码不足' };
    const raiseSize = to - state.currentBet;
    const wasFullRaise = raiseSize >= state.minRaise;
    if (wasFullRaise) {
      state.minRaise = raiseSize;
      for (const other of state.players) {
        if (other.id !== p.id && !other.folded && !other.allIn) {
          other.actedThisRound = false;
        }
      }
    }
    state.currentBet = to;
    p.actedThisRound = true;
    eventAmount = to;
    label = before === paid ? `全下 ${paid}` : `加注至 ${to}`;
    p.lastActionLabel = label;
    pushEvent(state, {
      type: 'action',
      street,
      playerId: p.id,
      playerName: p.name,
      action: 'raise',
      amount: to,
      label,
      at: now,
    });
  } else {
    return { ok: false, error: '未知操作' };
  }

  // Only one player not folded -> wins pot immediately
  const remaining = activeInHand(state);
  if (remaining.length === 1) {
    settleFoldWin(state, remaining[0], now);
    return { ok: true };
  }

  settleOrAdvance(state, p, now);
  return { ok: true };
}

function settleOrAdvance(state: TableState, lastActor: PlayerState, now: number): void {
  const canActPlayers = state.players.filter(
    (p) => !p.folded && !p.allIn && p.stack > 0,
  );
  const roundComplete =
    canActPlayers.length === 0 ||
    canActPlayers.every((p) => p.actedThisRound && p.currentBet === state.currentBet);

  if (!roundComplete) {
    const next = findNextToAct(state, lastActor.seatIndex, state.players.filter((p) => !p.folded));
    if (next) {
      state.currentTurnPlayerId = next.id;
      state.turnDeadline = now + state.turnTimeoutSec * 1000;
      return;
    }
  }
  advanceStreet(state, now);
}

function advanceStreet(state: TableState, now: number): void {
  state.currentTurnPlayerId = null;
  state.turnDeadline = null;

  const order: Phase[] = ['preflop', 'flop', 'turn', 'river'];
  const idx = order.indexOf(state.phase);
  if (idx < 0 || idx >= order.length - 1) {
    settleShowdown(state, now);
    return;
  }
  const nextPhase = order[idx + 1];
  state.phase = nextPhase;
  for (const p of state.players) {
    p.currentBet = 0;
    p.actedThisRound = false;
    if (!p.folded) p.lastActionLabel = null;
  }
  state.currentBet = 0;
  state.minRaise = state.bigBlind;

  const cards = dealStreetCards(state, nextPhase === 'flop' ? 3 : 1);
  pushEvent(state, {
    type: 'street',
    street: nextPhase,
    label: `${nextPhase === 'flop' ? '翻牌' : nextPhase === 'turn' ? '转牌' : '河牌'}：${cards.join(' ')}`,
    cards,
    at: now,
  });

  const actorCount = state.players.filter((p) => !p.folded && !p.allIn && p.stack > 0).length;
  if (actorCount <= 1) {
    // no further betting possible -> run out remaining streets and showdown
    while (state.phase !== 'river') {
      const order2: Phase[] = ['preflop', 'flop', 'turn', 'river'];
      const i2 = order2.indexOf(state.phase);
      const np = order2[i2 + 1];
      state.phase = np;
      const c = dealStreetCards(state, np === 'flop' ? 3 : 1);
      pushEvent(state, {
        type: 'street',
        street: np,
        label: `${np === 'flop' ? '翻牌' : np === 'turn' ? '转牌' : '河牌'}：${c.join(' ')}`,
        cards: c,
        at: now,
      });
    }
    settleShowdown(state, now);
    return;
  }

  // first to act postflop: first active actor clockwise after dealer
  const dealerSeat = state.dealerSeat ?? 0;
  const seats = new Set(
    state.players.filter((p) => !p.folded && !p.allIn && p.stack > 0).map((p) => p.seatIndex),
  );
  const bySeat = new Map(state.players.map((p) => [p.seatIndex, p]));
  for (let offset = 1; offset <= state.maxPlayers; offset++) {
    const seat = (dealerSeat + offset) % state.maxPlayers;
    if (!seats.has(seat)) continue;
    const p = bySeat.get(seat);
    if (p) {
      state.currentTurnPlayerId = p.id;
      state.turnDeadline = now + state.turnTimeoutSec * 1000;
      return;
    }
  }
  settleShowdown(state, now);
}

function runOutAndShowdown(state: TableState, now: number): void {
  state.currentTurnPlayerId = null;
  state.turnDeadline = null;
  if (state.phase === 'preflop') {
    state.phase = 'flop';
    const c = dealStreetCards(state, 3);
    pushEvent(state, { type: 'street', street: 'flop', label: `翻牌：${c.join(' ')}`, cards: c, at: now });
  }
  if (state.phase === 'flop') {
    state.phase = 'turn';
    const c = dealStreetCards(state, 1);
    pushEvent(state, { type: 'street', street: 'turn', label: `转牌：${c.join(' ')}`, cards: c, at: now });
  }
  if (state.phase === 'turn') {
    state.phase = 'river';
    const c = dealStreetCards(state, 1);
    pushEvent(state, { type: 'street', street: 'river', label: `河牌：${c.join(' ')}`, cards: c, at: now });
  }
  settleShowdown(state, now);
}

interface BuiltPot {
  amount: number;
  eligible: PlayerState[];
}

function buildPots(state: TableState): BuiltPot[] {
  // refund uncalled excess first
  const contributors = state.players.filter((p) => p.totalContributed > 0);
  if (contributors.length === 0) return [];
  const sorted = [...contributors].sort((a, b) => b.totalContributed - a.totalContributed);
  if (sorted.length >= 2) {
    const top = sorted[0];
    const second = sorted[1].totalContributed;
    if (top.totalContributed > second) {
      const refund = top.totalContributed - second;
      top.totalContributed -= refund;
      top.stack += refund;
      top.currentBet = Math.max(0, top.currentBet - refund);
    }
  } else if (sorted.length === 1) {
    // only one contributor: refund everything
    const only = sorted[0];
    only.stack += only.totalContributed;
    only.totalContributed = 0;
    only.currentBet = 0;
  }

  const levels = [...new Set(state.players.map((p) => p.totalContributed).filter((v) => v > 0))].sort(
    (a, b) => a - b,
  );
  const pots: BuiltPot[] = [];
  let prev = 0;
  for (const level of levels) {
    let amount = 0;
    for (const p of state.players) {
      if (p.totalContributed > prev) {
        amount += Math.min(p.totalContributed, level) - prev;
      }
    }
    const eligible = state.players.filter((p) => !p.folded && p.totalContributed >= level);
    if (amount > 0 && eligible.length > 0) {
      pots.push({ amount, eligible });
    } else if (amount > 0 && eligible.length === 0) {
      // no eligible player: refund proportionally to remaining? should be covered by uncalled refund
      // give to any non-folded player if exists
      const nonFolded = activeInHand(state);
      if (nonFolded.length > 0) pots.push({ amount, eligible: nonFolded });
    }
    prev = level;
  }
  return pots;
}

function settleFoldWin(state: TableState, winner: PlayerState, now: number): void {
  let pot = 0;
  for (const p of state.players) {
    pot += p.totalContributed;
    p.totalContributed = 0;
    p.currentBet = 0;
  }
  // winner keeps own uncalled portion implicitly via winning full pot; net equals opponents' dead money
  winner.stack += pot;
  const deltas: Record<string, number> = {};
  const entries: ShowdownEntry[] = [];
  for (const p of state.players) {
    const start = state.handStartStacks[p.id] ?? p.stack;
    deltas[p.id] = p.stack - start;
  }
  entries.push({
    playerId: winner.id,
    name: winner.name,
    holeCards: winner.holeCards,
    handLabel: '对手弃牌',
    won: deltas[winner.id] ?? pot,
    folded: false,
  });
  state.result = {
    showdown: entries,
    pots: [{ amount: pot, winners: [winner.id] }],
    playerDeltas: deltas,
    message: `${winner.name} 赢得底池 ${pot}`,
  };
  state.phase = 'showdown';
  state.currentTurnPlayerId = null;
  state.turnDeadline = null;
  for (const p of state.players) {
    p.currentBet = 0;
    p.totalContributed = 0;
    p.actedThisRound = false;
    p.allIn = false;
  }
  pushEvent(state, {
    type: 'showdown',
    street: 'showdown',
    label: state.result.message,
    at: now,
  });
}

function settleShowdown(state: TableState, now: number): void {
  const pots = buildPots(state);

  const evaluated = new Map<string, EvaluatedHand>();
  for (const p of activeInHand(state)) {
    const hand = evaluateBestHand([...p.holeCards, ...state.communityCards]);
    evaluated.set(p.id, hand);
    p.handLabel = hand.label;
  }

  const potResults: PotResult[] = [];
  for (const pot of pots) {
    if (pot.eligible.length === 0) continue;
    let best: EvaluatedHand | null = null;
    let winners: PlayerState[] = [];
    for (const p of pot.eligible) {
      const hand = evaluated.get(p.id)!;
      if (!best || compareEvaluated(hand, best) > 0) {
        best = hand;
        winners = [p];
      } else if (best && compareEvaluated(hand, best) === 0) {
        winners.push(p);
      }
    }
    // distribute with odd chips from first winner clockwise after dealer
    const share = Math.floor(pot.amount / winners.length);
    let remainder = pot.amount - share * winners.length;
    const dealerSeat = state.dealerSeat ?? 0;
    const orderedWinners = [...winners].sort((a, b) => {
      const da = (a.seatIndex - dealerSeat + state.maxPlayers) % state.maxPlayers;
      const db = (b.seatIndex - dealerSeat + state.maxPlayers) % state.maxPlayers;
      return da - db;
    });
    for (const w of orderedWinners) {
      let amount = share;
      if (remainder > 0) {
        amount += 1;
        remainder -= 1;
      }
      w.stack += amount;
    }
    potResults.push({ amount: pot.amount, winners: orderedWinners.map((w) => w.id) });
  }

  const deltas: Record<string, number> = {};
  for (const p of state.players) {
    const start = state.handStartStacks[p.id] ?? p.stack;
    deltas[p.id] = p.stack - start;
  }

  const winnersNames = new Set<string>();
  for (const pr of potResults) {
    for (const w of pr.winners) {
      const pl = state.players.find((p) => p.id === w);
      if (pl) winnersNames.add(pl.name);
    }
  }
  const totalPot = potResults.reduce((s, x) => s + x.amount, 0);
  const message =
    winnersNames.size > 0
      ? `${[...winnersNames].join('、')} 赢得 ${totalPot} 筹码`
      : '牌局结束';

  const showdownEntries: ShowdownEntry[] = state.players.map((p) => ({
    playerId: p.id,
    name: p.name,
    holeCards: p.folded ? [] : p.holeCards,
    handLabel: p.folded ? '已弃牌' : p.handLabel ?? '',
    won: deltas[p.id] ?? 0,
    folded: p.folded,
  }));

  state.result = {
    showdown: showdownEntries,
    pots: potResults,
    playerDeltas: deltas,
    message,
  };
  state.phase = 'showdown';
  state.currentTurnPlayerId = null;
  state.turnDeadline = null;
  for (const p of state.players) {
    p.currentBet = 0;
    p.totalContributed = 0;
    p.actedThisRound = false;
    p.allIn = false;
  }
  pushEvent(state, {
    type: 'showdown',
    street: 'showdown',
    label: `${message}（${state.communityCards.join(' ')}）`,
    at: now,
  });
}

export function forceRemovePlayer(state: TableState, playerId: string): PlayerState | null {
  return removePlayerFromTable(state, playerId);
}
