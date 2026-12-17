export type Role = 'player' | 'admin';
export type UserKind = 'guest' | 'registered';

export type ItemType = 'frame' | 'title' | 'theme';
export type RankingPeriod = 'overall' | 'daily' | 'weekly';

export interface PublicUser {
  id: string;
  kind: UserKind;
  identifier: string | null;
  displayName: string;
  avatar: string;
  role: Role;
  balance: number;
  points: number;
  level: number;
  levelName: string;
  onlineSeconds: number;
  equippedFrame: string | null;
  equippedTitle: string | null;
  equippedTheme: string | null;
  createdAt: number;
}

export interface UserLevel {
  level: number;
  name: string;
  minPoints: number;
}

export interface PointsRules {
  handWinPointsPer100: number;
  handLossPointsPer100: number;
  onlinePointsPerMinute: number;
  onlineDailyCapMinutes: number;
}

export interface PointsEntry {
  id: number;
  userId?: string;
  userName?: string | null;
  operatorName?: string | null;
  delta: number;
  pointsAfter: number;
  reason: string;
  refId: string | null;
  note: string | null;
  operatorId: string | null;
  createdAt: number;
}

export interface ItemDefinition {
  id: string;
  name: string;
  description: string;
  type: ItemType;
  price: number;
  pointsPrice: number;
  pointsAward: number;
  active: boolean;
  payload: Record<string, string | number | boolean>;
  sortOrder?: number;
}

export interface ItemsState {
  items: ItemDefinition[];
  owned: string[];
  equipped: {
    frame: string | null;
    title: string | null;
    theme: string | null;
  };
}

export interface RankingEntry {
  rank: number;
  userId: string;
  displayName: string;
  avatar: string;
  level: number;
  levelName: string;
  score: number;
  frame: string | null;
  title: string | null;
}

export interface RankingResponse {
  period: RankingPeriod;
  entries: RankingEntry[];
  me: RankingEntry | null;
}

export interface AuthResponse {
  token: string;
  user: PublicUser;
}

export type GameType = 'holdem' | 'blackjack';
export type RoomPhase =
  | 'waiting'
  | 'preflop'
  | 'flop'
  | 'turn'
  | 'river'
  | 'showdown'
  | 'betting'
  | 'dealing'
  | 'player_turns'
  | 'dealer_turn'
  | 'settled';

export type BlackjackOutcome = 'blackjack' | 'win' | 'push' | 'lose' | 'bust';

export interface RoomSummary {
  id: string;
  name: string;
  gameType: GameType;
  minBet: number;
  maxBet: number;
  smallBlind: number;
  bigBlind: number;
  startingChips: number;
  maxPlayers: number;
  turnTimeoutSec: number;
  allowRebuy: boolean;
  isPrivate: boolean;
  status: 'open' | 'closed';
  phase: RoomPhase;
  playerCount: number;
  botCount: number;
  spectatorCount: number;
  hostId: string;
  hostName: string;
  kind: 'cash' | 'tournament';
  tournamentId: string | null;
  createdAt: number;
}

export interface CreateRoomRequest {
  name?: string;
  gameType?: GameType;
  minBet?: number;
  maxBet?: number;
  smallBlind?: number;
  bigBlind?: number;
  startingChips: number;
  maxPlayers: number;
  turnTimeoutSec: number;
  allowRebuy?: boolean;
  isPrivate?: boolean;
  password?: string;
}

export interface WalletEntry {
  id: number;
  delta: number;
  balanceAfter: number;
  reason: string;
  refId: string | null;
  createdAt: number;
}

export interface ClientPlayer {
  id: string;
  name: string;
  avatar: string;
  seatIndex: number;
  stack: number;
  currentBet: number;
  totalContributed: number;
  folded: boolean;
  allIn: boolean;
  connected: boolean;
  pendingLeave: boolean;
  holeCards: string[] | null;
  handLabel: string | null;
  lastActionLabel: string | null;
  isDealer: boolean;
  isSmallBlind: boolean;
  isBigBlind: boolean;
  frame: string | null;
  title: string | null;
  isBot: boolean;
}

export interface ClientAvailableActions {
  fold: boolean;
  check: boolean;
  call: boolean;
  callAmount: number;
  raise: boolean;
  minRaiseTo: number;
  maxRaiseTo: number;
}

export interface ClientResult {
  showdown: Array<{
    playerId: string;
    name: string;
    holeCards: string[];
    handLabel: string;
    won: number;
    folded: boolean;
    isBot: boolean;
  }>;
  pots: Array<{ amount: number; winners: string[] }>;
  message: string;
}

export interface ClientTableState {
  gameType: 'holdem';
  roomId: string;
  roomName: string;
  phase: 'waiting' | 'preflop' | 'flop' | 'turn' | 'river' | 'showdown';
  handNumber: number;
  pot: number;
  currentBet: number;
  minRaise: number;
  smallBlind: number;
  bigBlind: number;
  communityCards: string[];
  currentTurnPlayerId: string | null;
  turnDeadline: number | null;
  dealerPlayerId: string | null;
  smallBlindPlayerId: string | null;
  bigBlindPlayerId: string | null;
  maxPlayers: number;
  startingChips: number;
  allowRebuy: boolean;
  turnTimeoutSec: number;
  autoNextAt: number | null;
  hostId: string;
  hostName: string;
  kind: 'cash' | 'tournament';
  tournamentId: string | null;
  tournamentLevel: number | null;
  nextBlindUpAt: number | null;
  players: ClientPlayer[];
  spectating: boolean;
  spectatorCount: number;
  viewer: {
    playerId: string;
    holeCards: string[];
    bestHandLabel: string | null;
  } | null;
  yourTurn: boolean;
  availableActions: ClientAvailableActions | null;
  result: ClientResult | null;
  events: Array<{ label: string; at: number; type: string }>;
  serverNow: number;
}

export interface ClientBlackjackHand {
  cards: string[];
  bet: number;
  doubled: boolean;
  fromSplit: boolean;
  splitAces: boolean;
  stood: boolean;
  busted: boolean;
  blackjack: boolean;
  outcome: BlackjackOutcome | null;
  net: number;
  active: boolean;
}

export interface ClientBlackjackPlayer {
  id: string;
  name: string;
  avatar: string;
  seatIndex: number;
  stack: number;
  connected: boolean;
  pendingLeave: boolean;
  bet: number;
  net: number;
  outcome: string | null;
  lastActionLabel: string | null;
  hands: ClientBlackjackHand[];
  activeHandIndex: number;
  frame: string | null;
  title: string | null;
  isBot: boolean;
}

export interface ClientBlackjackAvailableActions {
  canBet: boolean;
  minBet: number;
  maxBet: number;
  hit: boolean;
  stand: boolean;
  double: boolean;
  split: boolean;
}

export interface ClientBlackjackState {
  gameType: 'blackjack';
  roomId: string;
  roomName: string;
  phase: 'waiting' | 'betting' | 'dealing' | 'player_turns' | 'dealer_turn' | 'settled';
  roundNumber: number;
  deckCount: number;
  minBet: number;
  maxBet: number;
  startingChips: number;
  maxPlayers: number;
  allowRebuy: boolean;
  turnTimeoutSec: number;
  hostId: string;
  hostName: string;
  dealerCards: string[];
  dealerHoleHidden: boolean;
  dealerValue: number;
  dealerSoft: boolean;
  dealerHoleCard: string | null;
  players: ClientBlackjackPlayer[];
  currentTurnPlayerId: string | null;
  turnDeadline: number | null;
  autoNextAt: number | null;
  spectating: boolean;
  spectatorCount: number;
  viewer: { playerId: string; stack: number; bet: number; canBet: boolean } | null;
  yourTurn: boolean;
  availableActions: ClientBlackjackAvailableActions | null;
  events: Array<{ label: string; at: number; type: string }>;
  message: string | null;
  serverNow: number;
}

export interface BlackjackActionPayload {
  type: 'bet' | 'hit' | 'stand' | 'double' | 'split';
  amount?: number;
}

export interface ChatMessage {
  id: string;
  userId: string;
  name: string;
  text: string;
  at: number;
}

export interface HandSummary {
  id: number;
  roomId: string;
  roomName: string;
  handNumber: number;
  communityCards: string[];
  netDelta: number;
  resultMessage: string;
  shared: boolean;
  playedAt: number;
}

export interface HandPlayerRecord {
  userId: string;
  name: string;
  holeCards: string[];
  folded: boolean;
  startStack: number;
  endStack: number;
  delta: number;
  handLabel: string | null;
  isBot?: boolean;
}

export interface HandDetail {
  id: number;
  roomId: string;
  roomName: string;
  handNumber: number;
  communityCards: string[];
  players: HandPlayerRecord[];
  events: Array<{
    type: string;
    street?: string;
    playerId?: string;
    playerName?: string;
    action?: string;
    amount?: number;
    cards?: string[];
    label: string;
    at: number;
  }>;
  pots: Array<{ amount: number; winners: string[] }>;
  message: string;
  shared: boolean;
  shareToken: string | null;
  playedAt: number;
}

export interface BlackjackRoundSummary {
  id: number;
  roomId: string;
  roomName: string;
  roundNumber: number;
  dealerCards: string[];
  netDelta: number;
  outcome: string | null;
  resultMessage: string;
  playedAt: number;
}

export interface BlackjackRoundPlayerRecord {
  userId: string;
  name: string;
  isBot: boolean;
  startStack: number;
  endStack: number;
  delta: number;
  outcome: string | null;
  hands: Array<{
    cards: string[];
    bet: number;
    doubled: boolean;
    fromSplit: boolean;
    splitAces: boolean;
    outcome: string | null;
    net: number;
  }>;
}

export interface BlackjackRoundDetail extends BlackjackRoundSummary {
  players: BlackjackRoundPlayerRecord[];
}

export interface PlayerStats {
  handsPlayed: number;
  handsWon: number;
  netChips: number;
  biggestWin: number;
}

export interface AdminOverview {
  users: number;
  guests: number;
  rooms: number;
  hands: number;
  onlineSockets: number;
}

export interface AdminUserRow extends PublicUser {
  banned: boolean;
}

export type BookingStatus = 'scheduled' | 'started' | 'cancelled' | 'expired';

export interface RoomBooking {
  id: string;
  userId: string;
  userName?: string;
  title: string;
  smallBlind: number;
  bigBlind: number;
  startingChips: number;
  maxPlayers: number;
  turnTimeoutSec: number;
  allowRebuy: boolean;
  isPrivate: boolean;
  startAt: number;
  endAt: number;
  status: BookingStatus;
  roomId: string | null;
  remindedAt: number | null;
  createdAt: number;
}

export type ClubRole = 'owner' | 'admin' | 'member';

export interface ClubSummary {
  id: string;
  name: string;
  description: string;
  ownerId: string;
  ownerName: string;
  inviteCode: string | null;
  memberCount: number;
  myRole: ClubRole | null;
  createdAt: number;
}

export interface ClubMemberInfo {
  userId: string;
  displayName: string;
  avatar: string;
  level: number;
  levelName: string;
  points: number;
  role: ClubRole;
  joinedAt: number;
}

export interface ClubRankingEntry {
  rank: number;
  userId: string;
  displayName: string;
  avatar: string;
  level: number;
  levelName: string;
  points: number;
  role: ClubRole;
}

export interface ClubDetail {
  club: ClubSummary;
  members: ClubMemberInfo[];
  rankings: ClubRankingEntry[];
}

export type ReportStatus = 'open' | 'resolved' | 'rejected';
export type ReportTargetType = 'user' | 'room' | 'hand' | 'other';

export interface ReportItem {
  id: string;
  reporterId: string;
  reporterName: string;
  targetType: ReportTargetType;
  targetId: string;
  reason: string;
  description: string;
  status: ReportStatus;
  adminNote: string;
  handledById: string | null;
  handledByName: string | null;
  createdAt: number;
  handledAt: number | null;
}

export interface Activity {
  id: string;
  title: string;
  description: string;
  enabled: boolean;
  startAt: number | null;
  endAt: number | null;
  active: boolean;
  createdAt: number;
}

export interface LoginDevice {
  userId: string;
  userName: string;
  deviceId: string;
  userAgent: string;
  firstSeenAt: number;
  lastSeenAt: number;
}

export interface RiskSameTableRow {
  userIdA: string;
  nameA: string;
  userIdB: string;
  nameB: string;
  sharedHands: number;
  sharedRooms: number;
  lastPlayedAt: number;
}

export interface RiskWinRateRow {
  userId: string;
  displayName: string;
  handsPlayed: number;
  handsWon: number;
  winRate: number;
  netChips: number;
  biggestWin: number;
  abnormal: boolean;
}

export interface DashboardTrendPoint {
  date: string;
  newUsers: number;
  hands: number;
  pointsDelta: number;
  walletVolume: number;
}

export interface AdminDashboard extends AdminOverview {
  clubs: number;
  scheduledBookings: number;
  openReports: number;
  activities: number;
  trends: DashboardTrendPoint[];
}

export type TournamentType = 'sng' | 'mtt';
export type TournamentStatus = 'registering' | 'running' | 'finished' | 'cancelled';
export type TournamentEntryStatus = 'registered' | 'active' | 'eliminated' | 'finished' | 'refunded';

export interface TournamentBlindLevel {
  level: number;
  smallBlind: number;
  bigBlind: number;
}

export interface TournamentEntry {
  tournamentId: string;
  userId: string;
  displayName: string;
  status: TournamentEntryStatus;
  rank: number | null;
  prize: number;
  registeredAt: number;
  eliminatedAt: number | null;
}

export interface TournamentSummary {
  id: string;
  name: string;
  type: TournamentType;
  status: TournamentStatus;
  buyIn: number;
  startingChips: number;
  maxPlayers: number;
  turnTimeoutSec: number;
  blindLevels: TournamentBlindLevel[];
  blindLevelSec: number;
  prizePercentages: number[];
  prizePool: number;
  startAt: number | null;
  roomId: string | null;
  entryCount: number;
  registeredCount: number;
  createdBy: string | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  myEntry: TournamentEntry | null;
}

export interface TournamentDetail extends TournamentSummary {
  entries: TournamentEntry[];
}

export interface CreateTournamentRequest {
  name: string;
  type: TournamentType;
  buyIn: number;
  startingChips: number;
  maxPlayers: number;
  turnTimeoutSec: number;
  blindLevels: TournamentBlindLevel[];
  blindLevelSec: number;
  prizePercentages?: number[];
  startAt?: number | null;
}

export interface RiskCollusionFactors {
  overlap: number;
  opposite: number;
  transfer: number;
  direction: number;
}

export interface RiskCollusionRow {
  userIdA: string;
  nameA: string;
  userIdB: string;
  nameB: string;
  sharedHands: number;
  sharedRooms: number;
  oppositeHands: number;
  offsetChips: number;
  overlapRate: number;
  oppositeRate: number;
  transferRate: number;
  directionConsistency: number;
  score: number;
  flagged: boolean;
  factors: RiskCollusionFactors;
  lastPlayedAt: number;
}

export interface ServerToClientEvents {
  'lobby:rooms': (payload: { rooms: RoomSummary[] }) => void;
  'table:state': (payload: { state: ClientTableState | ClientBlackjackState }) => void;
  'table:kicked': (payload: { reason: string }) => void;
  'table:error': (payload: { message: string }) => void;
  'table:toast': (payload: { message: string; kind: 'info' | 'success' | 'error' }) => void;
  'chat:message': (payload: ChatMessage) => void;
  'booking:reminder': (payload: { booking: RoomBooking; roomId: string; message: string }) => void;
  'tournament:update': (payload: { tournamentId: string }) => void;
  'tournament:finished': (payload: {
    tournamentId: string;
    name: string;
    rank: number | null;
    prize: number;
  }) => void;
}

export interface ClientToServerEvents {
  'table:join': (
    payload: { roomId: string; buyIn?: number; password?: string },
    ack?: (res: { ok: boolean; error?: string }) => void,
  ) => void;
  'table:spectate': (
    payload: { roomId: string },
    ack?: (res: { ok: boolean; error?: string }) => void,
  ) => void;
  'table:leave': (payload?: Record<string, never>, ack?: (res: { ok: boolean; error?: string }) => void) => void;
  'table:start': (payload: { roomId?: string }, ack?: (res: { ok: boolean; error?: string }) => void) => void;
  'table:action': (
    payload: { action: { type: 'fold' | 'check' | 'call' | 'raise'; to?: number } | BlackjackActionPayload },
    ack?: (res: { ok: boolean; error?: string }) => void,
  ) => void;
  'table:rebuy': (payload?: Record<string, never>, ack?: (res: { ok: boolean; error?: string }) => void) => void;
  'table:chat': (payload: { text: string }, ack?: (res: { ok: boolean; error?: string }) => void) => void;
}

export interface InterServerEvents {}

export interface SocketData {
  user?: { id: string; role: Role; name: string };
  banned?: boolean;
}
