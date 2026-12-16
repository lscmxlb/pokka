export type Suit = 's' | 'h' | 'd' | 'c';
export type Card = string; // e.g. 'As', 'Td', '2c'

export type Phase = 'waiting' | 'preflop' | 'flop' | 'turn' | 'river' | 'showdown';

export interface PlayerState {
  id: string;
  name: string;
  avatar: string;
  seatIndex: number;
  stack: number;
  currentBet: number;
  totalContributed: number;
  holeCards: Card[];
  folded: boolean;
  allIn: boolean;
  actedThisRound: boolean;
  connected: boolean;
  pendingLeave: boolean;
  lastActionLabel: string | null;
  handLabel: string | null;
}

export interface TableConfig {
  roomId: string;
  smallBlind: number;
  bigBlind: number;
  startingChips: number;
  maxPlayers: number;
  turnTimeoutSec: number;
  allowRebuy: boolean;
}

export interface HandActionEvent {
  type: 'action';
  street: Phase;
  playerId: string;
  playerName: string;
  action: 'fold' | 'check' | 'call' | 'raise';
  amount?: number;
  label: string;
  at: number;
}

export interface HandMetaEvent {
  type: 'blinds' | 'street' | 'showdown' | 'hand_start';
  street?: Phase;
  label: string;
  at: number;
  cards?: Card[];
}

export type HandEvent = HandActionEvent | HandMetaEvent;

export interface ShowdownEntry {
  playerId: string;
  name: string;
  holeCards: Card[];
  handLabel: string;
  won: number;
  folded: boolean;
}

export interface PotResult {
  amount: number;
  winners: string[];
}

export interface HandResult {
  showdown: ShowdownEntry[];
  pots: PotResult[];
  playerDeltas: Record<string, number>;
  message: string;
}

export interface TableState {
  roomId: string;
  phase: Phase;
  handNumber: number;
  players: PlayerState[];
  deck: Card[];
  communityCards: Card[];
  dealerSeat: number | null;
  smallBlindPlayerId: string | null;
  bigBlindPlayerId: string | null;
  currentBet: number;
  minRaise: number;
  currentTurnPlayerId: string | null;
  turnDeadline: number | null;
  smallBlind: number;
  bigBlind: number;
  startingChips: number;
  maxPlayers: number;
  turnTimeoutSec: number;
  allowRebuy: boolean;
  result: HandResult | null;
  handEvents: HandEvent[];
  handStartStacks: Record<string, number>;
}

export interface AvailableActions {
  fold: boolean;
  check: boolean;
  call: boolean;
  callAmount: number;
  raise: boolean;
  minRaiseTo: number;
  maxRaiseTo: number;
}

export type PlayerAction =
  | { type: 'fold' }
  | { type: 'check' }
  | { type: 'call' }
  | { type: 'raise'; to: number };

export interface ActionResult {
  ok: boolean;
  error?: string;
}
