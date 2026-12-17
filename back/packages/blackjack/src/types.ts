export type Card = string; // e.g. 'As', 'Td', '2c'

export type BlackjackPhase =
  | 'waiting'
  | 'betting'
  | 'dealing'
  | 'player_turns'
  | 'dealer_turn'
  | 'settled';

export type BlackjackOutcome = 'blackjack' | 'win' | 'push' | 'lose' | 'bust';

export type BlackjackAction =
  | { type: 'bet'; amount: number }
  | { type: 'hit' }
  | { type: 'stand' }
  | { type: 'double' }
  | { type: 'split' };

export interface BlackjackHand {
  cards: Card[];
  /** Total amount wagered on this hand (doubled hands hold 2x the original bet). */
  bet: number;
  doubled: boolean;
  fromSplit: boolean;
  splitAces: boolean;
  stood: boolean;
  busted: boolean;
  blackjack: boolean;
  outcome: BlackjackOutcome | null;
  /** Net profit/loss for this hand: +bet, +1.5bet for blackjack, -bet, or 0 on push. */
  net: number;
}

export interface BlackjackPlayerState {
  id: string;
  name: string;
  avatar: string;
  seatIndex: number;
  stack: number;
  connected: boolean;
  pendingLeave: boolean;
  lastActionLabel: string | null;
  hands: BlackjackHand[];
  activeHandIndex: number;
  /** Total amount wagered in the current round. */
  bet: number;
  net: number;
  outcome: string | null;
}

export interface BlackjackState {
  phase: BlackjackPhase;
  roundNumber: number;
  shoe: Card[];
  deckCount: number;
  dealerCards: Card[];
  dealerHoleHidden: boolean;
  players: BlackjackPlayerState[];
  turnOrder: string[];
  turnIndex: number;
  currentTurnPlayerId: string | null;
  dealingQueue: Array<{ playerId?: string; dealer?: boolean }>;
  dealingIndex: number;
  lastEvents: Array<{ type: string; label: string; at: number }>;
}

export interface BlackjackHandValue {
  total: number;
  soft: boolean;
}

export interface BlackjackAvailableActions {
  hit: boolean;
  stand: boolean;
  double: boolean;
  split: boolean;
}
