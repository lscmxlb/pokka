import type {
  BlackjackAction,
  BlackjackAvailableActions,
  BlackjackHand,
  BlackjackHandValue,
  BlackjackOutcome,
  BlackjackPlayerState,
  BlackjackState,
  Card,
} from './types';

const SUITS = ['s', 'h', 'd', 'c'] as const;
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A'] as const;
export const DEFAULT_DECK_COUNT = 6;

export function createDeck(): Card[] {
  const deck: Card[] = [];
  for (let d = 0; d < DEFAULT_DECK_COUNT; d += 1) {
    for (const r of RANKS) {
      for (const s of SUITS) deck.push(`${r}${s}`);
    }
  }
  return deck;
}

export function shuffle<T>(cards: T[], rng: () => number): T[] {
  const out = [...cards];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function buildShoe(rng: () => number, deckCount = DEFAULT_DECK_COUNT): Card[] {
  const deck: Card[] = [];
  for (let d = 0; d < deckCount; d += 1) {
    for (const r of RANKS) {
      for (const s of SUITS) deck.push(`${r}${s}`);
    }
  }
  return shuffle(deck, rng);
}

export function newHand(bet: number, fromSplit = false, cards: Card[] = []): BlackjackHand {
  return {
    cards: [...cards],
    bet,
    doubled: false,
    fromSplit,
    splitAces: false,
    stood: false,
    busted: false,
    blackjack: false,
    outcome: null,
    net: 0,
  };
}

export function createBlackjackState(deckCount = DEFAULT_DECK_COUNT): BlackjackState {
  return {
    phase: 'waiting',
    roundNumber: 0,
    shoe: [],
    deckCount,
    dealerCards: [],
    dealerHoleHidden: true,
    players: [],
    turnOrder: [],
    turnIndex: -1,
    currentTurnPlayerId: null,
    dealingQueue: [],
    dealingIndex: 0,
    lastEvents: [],
  };
}

export function cardValue(card: Card): number {
  const rank = card[0];
  if (rank === 'A') return 11;
  if (rank === 'T' || rank === 'J' || rank === 'Q' || rank === 'K') return 10;
  const n = Number(rank);
  return Number.isFinite(n) ? n : 0;
}

export function handValue(cards: Card[]): BlackjackHandValue {
  let total = 0;
  let aces = 0;
  for (const c of cards) {
    total += cardValue(c);
    if (c[0] === 'A') aces += 1;
  }
  let soft = aces > 0;
  while (total > 21 && aces > 0) {
    total -= 10;
    aces -= 1;
  }
  if (aces === 0) soft = false;
  return { total, soft };
}

export function isNaturalBlackjack(hand: BlackjackHand): boolean {
  return !hand.fromSplit && hand.cards.length === 2 && handValue(hand.cards).total === 21;
}

export function ensureShoe(state: BlackjackState, rng: () => number): void {
  const total = state.deckCount * 52;
  if (state.shoe.length < total * 0.25) {
    state.shoe = buildShoe(rng, state.deckCount);
    pushEvent(state, 'shuffle', '牌靴重新洗牌');
  }
}

export function pushEvent(state: BlackjackState, type: string, label: string, at = Date.now()): void {
  state.lastEvents.push({ type, label, at });
  if (state.lastEvents.length > 40) state.lastEvents.splice(0, state.lastEvents.length - 40);
}

function drawCard(state: BlackjackState): Card {
  if (state.shoe.length === 0) {
    // Caller is expected to have called ensureShoe; fall back to deterministic reset.
    state.shoe = buildShoe(() => 0.5, state.deckCount);
  }
  const card = state.shoe.shift()!;
  return card;
}

export function startBettingRound(state: BlackjackState, rng: () => number): void {
  ensureShoe(state, rng);
  state.phase = 'betting';
  state.roundNumber += 1;
  state.dealerCards = [];
  state.dealerHoleHidden = true;
  state.turnOrder = [];
  state.turnIndex = -1;
  state.currentTurnPlayerId = null;
  state.dealingQueue = [];
  state.dealingIndex = 0;
  state.lastEvents = [];
  for (const p of state.players) {
    p.hands = [];
    p.bet = 0;
    p.net = 0;
    p.outcome = null;
    p.lastActionLabel = null;
    p.activeHandIndex = 0;
  }
}

export interface BjRoomPlayerConfig {
  id: string;
  name: string;
  avatar: string;
  seatIndex: number;
  stack: number;
}

export function addBlackjackPlayer(state: BlackjackState, player: BjRoomPlayerConfig): boolean {
  if (state.players.length >= 10) return false;
  if (state.players.some((p) => p.id === player.id)) return false;
  const seatIndex =
    infoSeatFree(state, player.seatIndex) ? player.seatIndex : infoNextSeat(state);
  if (seatIndex < 0) return false;
  state.players.push({
    id: player.id,
    name: player.name,
    avatar: player.avatar,
    seatIndex,
    stack: player.stack,
    connected: true,
    pendingLeave: false,
    lastActionLabel: null,
    hands: [],
    activeHandIndex: 0,
    bet: 0,
    net: 0,
    outcome: null,
  });
  state.players.sort((a, b) => a.seatIndex - b.seatIndex);
  return true;
}

function infoSeatFree(state: BlackjackState, seatIndex: number): boolean {
  return !state.players.some((p) => p.seatIndex === seatIndex);
}

function infoNextSeat(state: BlackjackState): number {
  for (let i = 0; i < 10; i += 1) {
    if (infoSeatFree(state, i)) return i;
  }
  return -1;
}

export function removeBlackjackPlayer(state: BlackjackState, playerId: string): BlackjackPlayerState | null {
  const idx = state.players.findIndex((p) => p.id === playerId);
  if (idx < 0) return null;
  const [player] = state.players.splice(idx, 1);
  if (state.currentTurnPlayerId === playerId) {
    state.currentTurnPlayerId = null;
  }
  return player;
}

export function betBlackjack(state: BlackjackState, playerId: string, amount: number): { ok: boolean; error?: string } {
  if (state.phase !== 'betting') return { ok: false, error: '当前不是下注阶段' };
  const player = state.players.find((p) => p.id === playerId);
  if (!player) return { ok: false, error: '你不在牌桌中' };
  if (player.pendingLeave) return { ok: false, error: '你已申请离桌' };
  if (player.hands.length > 0 || player.bet > 0) return { ok: false, error: '本局已下注' };
  if (!Number.isInteger(amount) || amount <= 0) return { ok: false, error: '下注金额无效' };
  if (amount > player.stack) return { ok: false, error: '筹码不足' };
  player.stack -= amount;
  player.bet = amount;
  player.net = 0;
  player.outcome = null;
  player.hands = [newHand(amount)];
  player.activeHandIndex = 0;
  player.lastActionLabel = `下注 ${amount}`;
  return { ok: true };
}

export function allActivePlayersBet(state: BlackjackState): boolean {
  const eligible = state.players.filter((p) => !p.pendingLeave && p.stack > 0);
  const withBets = state.players.filter((p) => p.hands.length > 0);
  return withBets.length > 0 && eligible.every((p) => p.hands.length > 0 || p.stack === 0);
}

export function beginDeal(state: BlackjackState): { ok: boolean; error?: string } {
  if (state.phase !== 'betting') return { ok: false, error: '当前不是下注阶段' };
  const active = state.players.filter((p) => p.hands.length > 0);
  if (active.length === 0) return { ok: false, error: '至少需要一名玩家下注' };
  state.phase = 'dealing';
  state.dealerCards = [];
  state.dealerHoleHidden = true;
  state.dealingQueue = [];
  state.dealingIndex = 0;
  for (const p of active) state.dealingQueue.push({ playerId: p.id });
  state.dealingQueue.push({ dealer: true });
  for (const p of active) state.dealingQueue.push({ playerId: p.id });
  state.dealingQueue.push({ dealer: true });
  state.turnOrder = active.map((p) => p.id);
  state.turnIndex = -1;
  state.currentTurnPlayerId = null;
  pushEvent(state, 'deal_start', `第 ${state.roundNumber} 局开始发牌`);
  return { ok: true };
}

export function dealNextCard(state: BlackjackState): { ok: boolean; card?: Card; done?: boolean; error?: string } {
  if (state.phase !== 'dealing') return { ok: false, error: '当前不是发牌阶段' };
  const step = state.dealingQueue[state.dealingIndex];
  if (!step) {
    finishDealing(state);
    return { ok: true, done: true };
  }
  const card = drawCard(state);
  if (step.dealer) {
    state.dealerCards.push(card);
    if (state.dealerCards.length === 2) state.dealerHoleHidden = true;
  } else {
    const player = state.players.find((p) => p.id === step.playerId);
    const hand = player?.hands[0];
    if (hand) hand.cards.push(card);
  }
  state.dealingIndex += 1;
  const done = state.dealingIndex >= state.dealingQueue.length;
  if (done) finishDealing(state);
  return { ok: true, card, done };
}

function finishDealing(state: BlackjackState): void {
  for (const p of state.players) {
    for (const hand of p.hands) {
      if (isNaturalBlackjack(hand)) {
        hand.blackjack = true;
        hand.stood = true;
      }
    }
  }
  state.phase = 'player_turns';
  const first = nextActionablePlayer(state, -1);
  if (first === -1) {
    enterDealerTurn(state);
  } else {
    state.turnIndex = first;
    const p = state.players.find((x) => x.id === state.turnOrder[first])!;
    p.activeHandIndex = nextActionableHandIndex(p, 0);
    state.currentTurnPlayerId = p.id;
  }
}

function handActionable(hand: BlackjackHand): boolean {
  return !hand.busted && !hand.stood && !hand.blackjack && hand.cards.length >= 2;
}

function nextActionableHandIndex(player: BlackjackPlayerState, from: number): number {
  for (let i = from; i < player.hands.length; i += 1) {
    if (handActionable(player.hands[i])) return i;
  }
  return -1;
}

function nextActionablePlayer(state: BlackjackState, afterIndex: number): number {
  for (let i = afterIndex + 1; i < state.turnOrder.length; i += 1) {
    const p = state.players.find((x) => x.id === state.turnOrder[i]);
    if (p && nextActionableHandIndex(p, 0) >= 0) return i;
  }
  return -1;
}

export function availableBlackjackActions(
  state: BlackjackState,
  playerId: string,
): BlackjackAvailableActions | null {
  if (state.phase !== 'player_turns' || state.currentTurnPlayerId !== playerId) return null;
  const player = state.players.find((p) => p.id === playerId);
  if (!player) return null;
  const hand = player.hands[player.activeHandIndex];
  if (!hand || !handActionable(hand)) return null;
  const firstTwo = hand.cards.length === 2;
  const sameRank = firstTwo && hand.cards[0][0] === hand.cards[1][0];
  const canDouble = firstTwo && !hand.splitAces && player.stack >= hand.bet;
  const canSplit = firstTwo && sameRank && player.hands.length < 2 && player.stack >= hand.bet;
  return {
    hit: true,
    stand: true,
    double: canDouble,
    split: canSplit,
  };
}

export function applyBlackjackAction(
  state: BlackjackState,
  playerId: string,
  action: Exclude<BlackjackAction, { type: 'bet' }>,
): { ok: boolean; error?: string } {
  if (state.phase !== 'player_turns') return { ok: false, error: '当前不是玩家行动阶段' };
  if (state.currentTurnPlayerId !== playerId) return { ok: false, error: '还没轮到你行动' };
  const player = state.players.find((p) => p.id === playerId);
  if (!player) return { ok: false, error: '你不在牌桌中' };
  if (player.pendingLeave) return { ok: false, error: '你已申请离桌' };
  const hand = player.hands[player.activeHandIndex];
  if (!hand || !handActionable(hand)) return { ok: false, error: '当前手牌无法操作' };

  if (action.type === 'stand') {
    hand.stood = true;
    player.lastActionLabel = '停牌';
    pushEvent(state, 'action', `${player.name} 停牌`);
    advanceTurn(state, player);
    return { ok: true };
  }

  if (action.type === 'hit') {
    const card = drawCard(state);
    hand.cards.push(card);
    player.lastActionLabel = '要牌';
    pushEvent(state, 'action', `${player.name} 要牌`);
    const value = handValue(hand.cards);
    if (value.total > 21) {
      hand.busted = true;
      pushEvent(state, 'bust', `${player.name} 爆牌（${value.total}）`);
    } else if (value.total === 21) {
      hand.stood = true;
    }
    advanceTurn(state, player);
    return { ok: true };
  }

  if (action.type === 'double') {
    if (hand.cards.length !== 2) return { ok: false, error: '只能在前两张牌加倍' };
    if (hand.splitAces) return { ok: false, error: '分 A 后不能加倍' };
    if (player.stack < hand.bet) return { ok: false, error: '筹码不足，无法加倍' };
    player.stack -= hand.bet;
    hand.bet *= 2;
    player.bet += hand.bet / 2;
    hand.doubled = true;
    hand.cards.push(drawCard(state));
    hand.stood = true;
    player.lastActionLabel = '加倍';
    pushEvent(state, 'action', `${player.name} 加倍至 ${hand.bet}`);
    if (handValue(hand.cards).total > 21) {
      hand.busted = true;
      pushEvent(state, 'bust', `${player.name} 爆牌（${handValue(hand.cards).total}）`);
    }
    advanceTurn(state, player);
    return { ok: true };
  }

  if (action.type === 'split') {
    if (hand.cards.length !== 2) return { ok: false, error: '只能在前两张牌分牌' };
    if (hand.cards[0][0] !== hand.cards[1][0]) return { ok: false, error: '只有相同点数的牌可以分牌' };
    if (player.hands.length >= 2) return { ok: false, error: '最多分牌为两手' };
    if (player.stack < hand.bet) return { ok: false, error: '筹码不足，无法分牌' };
    const aces = hand.cards[0][0] === 'A';
    player.stack -= hand.bet;
    player.bet += hand.bet;
    const secondCard = hand.cards.pop()!;
    const firstHand = hand;
    const secondHand = newHand(hand.bet, true);
    secondHand.cards.push(secondCard);
    firstHand.fromSplit = true;
    firstHand.splitAces = aces;
    secondHand.splitAces = aces;
    firstHand.cards.push(drawCard(state));
    secondHand.cards.push(drawCard(state));
    player.hands.splice(player.activeHandIndex + 1, 0, secondHand);
    if (aces) {
      firstHand.stood = true;
      secondHand.stood = true;
    }
    for (const h of [firstHand, secondHand]) {
      if (handValue(h.cards).total > 21) h.busted = true;
    }
    player.lastActionLabel = '分牌';
    pushEvent(state, 'action', `${player.name} 分牌`);
    advanceTurn(state, player);
    return { ok: true };
  }

  return { ok: false, error: '未知操作' };
}

function advanceTurn(state: BlackjackState, player: BlackjackPlayerState): void {
  const nextHand = nextActionableHandIndex(player, player.activeHandIndex + 1);
  if (nextHand >= 0) {
    player.activeHandIndex = nextHand;
    return;
  }
  const nextPlayerIdx = nextActionablePlayer(state, state.turnIndex);
  if (nextPlayerIdx === -1) {
    enterDealerTurn(state);
    return;
  }
  state.turnIndex = nextPlayerIdx;
  const nextPlayer = state.players.find((p) => p.id === state.turnOrder[nextPlayerIdx])!;
  nextPlayer.activeHandIndex = nextActionableHandIndex(nextPlayer, 0);
  state.currentTurnPlayerId = nextPlayer.id;
}

function enterDealerTurn(state: BlackjackState): void {
  state.phase = 'dealer_turn';
  state.currentTurnPlayerId = null;
  state.dealerHoleHidden = false;
  const liveHands = countLivePlayerHands(state);
  pushEvent(state, 'reveal', '庄家亮出暗牌');
  if (liveHands === 0 || handValue(state.dealerCards).total >= 17) {
    settleBlackjackRound(state);
  }
}

export function dealerNeedsHit(state: BlackjackState): boolean {
  if (state.phase !== 'dealer_turn') return false;
  if (countLivePlayerHands(state) === 0) return false;
  // Dealer stands on all 17s (S17), including soft 17.
  return handValue(state.dealerCards).total < 17;
}

export function drawDealerCard(state: BlackjackState): { ok: boolean; card?: Card } {
  if (!dealerNeedsHit(state)) return { ok: false };
  const card = drawCard(state);
  state.dealerCards.push(card);
  pushEvent(state, 'dealer_hit', `庄家补牌（${handValue(state.dealerCards).total}）`);
  if (handValue(state.dealerCards).total >= 17) {
    settleBlackjackRound(state);
  }
  return { ok: true, card };
}

function countLivePlayerHands(state: BlackjackState): number {
  let count = 0;
  for (const p of state.players) {
    for (const h of p.hands) {
      if (!h.busted && !h.blackjack) count += 1;
    }
  }
  return count;
}

function outcomeForHand(hand: BlackjackHand, dealerTotal: number, dealerBlackjack: boolean): {
  outcome: BlackjackOutcome;
  net: number;
} {
  if (hand.busted) return { outcome: 'bust', net: -hand.bet };
  const playerTotal = handValue(hand.cards).total;
  if (hand.blackjack) {
    if (dealerBlackjack) return { outcome: 'push', net: 0 };
    return { outcome: 'blackjack', net: Math.round(hand.bet * 1.5) };
  }
  if (dealerBlackjack) return { outcome: 'lose', net: -hand.bet };
  if (dealerTotal > 21) return { outcome: 'win', net: hand.bet };
  if (playerTotal > dealerTotal) return { outcome: 'win', net: hand.bet };
  if (playerTotal < dealerTotal) return { outcome: 'lose', net: -hand.bet };
  return { outcome: 'push', net: 0 };
}

export function settleBlackjackRound(state: BlackjackState): void {
  if (state.phase === 'settled') return;
  state.phase = 'settled';
  state.dealerHoleHidden = false;
  state.currentTurnPlayerId = null;
  const dealerValue = handValue(state.dealerCards);
  const dealerTotal = dealerValue.total;
  const dealerBlackjack = state.dealerCards.length === 2 && dealerTotal === 21;
  for (const p of state.players) {
    if (p.hands.length === 0) {
      p.net = 0;
      p.outcome = null;
      continue;
    }
    let net = 0;
    let returned = 0;
    const outcomes: BlackjackOutcome[] = [];
    for (const hand of p.hands) {
      const res = outcomeForHand(hand, dealerTotal, dealerBlackjack);
      hand.outcome = res.outcome;
      hand.net = res.net;
      net += res.net;
      returned += hand.bet + res.net;
      outcomes.push(res.outcome);
    }
    p.stack += returned;
    p.net = net;
    if (outcomes.includes('blackjack')) p.outcome = 'blackjack';
    else if (outcomes.includes('bust')) p.outcome = 'bust';
    else if (outcomes.includes('win')) p.outcome = 'win';
    else if (outcomes.includes('push')) p.outcome = 'push';
    else p.outcome = 'lose';
  }
  const dealerLabel = dealerBlackjack
    ? '庄家 Blackjack'
    : dealerTotal > 21
      ? `庄家爆牌（${dealerTotal}）`
      : `庄家 ${dealerTotal} 点`;
  pushEvent(state, 'settled', `本局结算：${dealerLabel}`);
}

export function currentDealerValue(state: BlackjackState): BlackjackHandValue {
  const cards = state.dealerHoleHidden ? state.dealerCards.slice(0, 1) : state.dealerCards;
  return handValue(cards);
}

export function canStartBetting(state: BlackjackState): boolean {
  if (state.phase !== 'waiting' && state.phase !== 'settled') return false;
  const eligible = state.players.filter((p) => !p.pendingLeave && p.stack > 0);
  return eligible.length >= 1;
}

export function autoStandIfNeeded(state: BlackjackState): boolean {
  if (state.phase !== 'player_turns') return false;
  const pid = state.currentTurnPlayerId;
  if (!pid) return false;
  const player = state.players.find((p) => p.id === pid);
  if (!player) return false;
  const hand = player.hands[player.activeHandIndex];
  if (!hand || !handActionable(hand)) return false;
  if (!player.pendingLeave) return false;
  if (player.hands.some((h) => handActionable(h))) {
    // Stand all remaining actionable hands for the leaving player.
    for (const h of player.hands) {
      if (handActionable(h)) h.stood = true;
    }
    player.lastActionLabel = '离桌停牌';
    advanceTurn(state, player);
    return true;
  }
  return false;
}
