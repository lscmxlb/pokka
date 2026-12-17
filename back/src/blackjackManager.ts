import { randomUUID } from 'node:crypto';
import {
  addBlackjackPlayer,
  allActivePlayersBet,
  applyBlackjackAction,
  autoStandIfNeeded,
  availableBlackjackActions,
  beginDeal,
  betBlackjack,
  canStartBetting,
  createBlackjackState,
  currentDealerValue,
  dealNextCard,
  dealerNeedsHit,
  drawDealerCard,
  handValue,
  removeBlackjackPlayer,
  startBettingRound,
  type BlackjackAction,
  type BlackjackPlayerState,
  type BlackjackState,
} from '@poker/blackjack';
import type {
  BlackjackActionPayload,
  ChatMessage,
  ClientBlackjackPlayer,
  ClientBlackjackState,
  RoomSummary,
} from '@poker/protocol';
import type { Config } from './config';
import { withTransaction, type Pool } from './db';
import { InsufficientFundsError } from './errors';
import type { AppServer, AppSocket, Hub } from './hub';
import type { OnlineUser, PointsService } from './points';
import { generateRoomId, hashPassword, secureRng, verifyPassword } from './security';
import { applyWalletDelta, ensureDailyChipGrant } from './wallet';

export interface CreateBlackjackRoomInput {
  name?: string;
  minBet: number;
  maxBet: number;
  startingChips: number;
  maxPlayers: number;
  turnTimeoutSec: number;
  allowRebuy: boolean;
  isPrivate: boolean;
  password?: string;
}

interface SeatMeta {
  userId: string;
  avatar: string;
  buyInTotal: number;
  frame: string | null;
  title: string | null;
}

interface BotMeta {
  id: string;
  name: string;
  avatar: string;
}

export interface BlackjackRuntime {
  id: string;
  name: string;
  hostId: string;
  hostName: string;
  gameType: 'blackjack';
  minBet: number;
  maxBet: number;
  startingChips: number;
  maxPlayers: number;
  turnTimeoutSec: number;
  allowRebuy: boolean;
  isPrivate: boolean;
  passwordHash: string | null;
  createdAt: number;
  engine: BlackjackState;
  seats: Map<string, SeatMeta>;
  bots: Map<string, BotMeta>;
  botSeq: number;
  spectators: Map<string, string>;
  bettingTimer: NodeJS.Timeout | null;
  dealingTimer: NodeJS.Timeout | null;
  turnTimer: NodeJS.Timeout | null;
  botTimer: NodeJS.Timeout | null;
  dealerTimer: NodeJS.Timeout | null;
  nextRoundTimer: NodeJS.Timeout | null;
  bettingDeadline: number | null;
  turnDeadline: number | null;
  autoNextAt: number | null;
  timeoutCounts: Map<string, number>;
  chatTimes: Map<string, number>;
  lastPersistedRound: number;
  lastFinalizedRound: number;
  lastMessage: string | null;
  roundStartStacks: Map<string, number>;
  closing: boolean;
}

interface BlackjackManagerDeps {
  pool: Pool;
  io: AppServer;
  hub: Hub;
  config: Config;
  points: PointsService;
}

const COMPANION_BOT_MIN = 3;
const COMPANION_BOT_NAMES = [
  '电脑·阿辰',
  '电脑·小雅',
  '电脑·老周',
  '电脑·阿凯',
  '电脑·米娅',
  '电脑·大鹏',
  '电脑·安安',
  '电脑·子墨',
];
const COMPANION_BOT_AVATARS = ['spade', 'heart', 'club', 'diamond', 'crown', 'star', 'ace'];
const BETTING_WINDOW_MS = 15000;
const BET_START_DELAY_MS = 700;
const DEAL_FIRST_DELAY_MS = 500;
const DEAL_STEP_MS = 260;
const DEALER_STEP_MS = 650;

function isRoundActive(phase: BlackjackState['phase']): boolean {
  return phase === 'betting' || phase === 'dealing' || phase === 'player_turns' || phase === 'dealer_turn';
}

function isUnsettled(phase: BlackjackState['phase']): boolean {
  return phase === 'betting' || phase === 'dealing' || phase === 'player_turns' || phase === 'dealer_turn';
}

function dealerMessage(state: BlackjackState): string {
  const value = handValue(state.dealerCards);
  const dealerBj = state.dealerCards.length === 2 && value.total === 21;
  if (dealerBj) return '庄家 Blackjack';
  if (value.total > 21) return `庄家爆牌（${value.total} 点）`;
  return `庄家 ${value.total} 点`;
}

function chooseBotAction(player: BlackjackPlayerState): Exclude<BlackjackAction, { type: 'bet' }> {
  const hand = player.hands[player.activeHandIndex];
  if (!hand) return { type: 'stand' };
  const value = handValue(hand.cards);
  const firstTwo = hand.cards.length === 2;
  const sameRank = firstTwo && hand.cards[0][0] === hand.cards[1][0];
  if (sameRank && !hand.splitAces && player.hands.length < 2 && player.stack >= hand.bet) {
    const rank = hand.cards[0][0];
    if (rank === 'A' || rank === '8' || (rank === '9' && Math.random() < 0.7)) {
      return { type: 'split' };
    }
  }
  if (firstTwo && !hand.splitAces && player.stack >= hand.bet && value.total >= 9 && value.total <= 11) {
    if (Math.random() < 0.65) return { type: 'double' };
  }
  if (value.total <= 16 || (value.soft && value.total === 17 && Math.random() < 0.25)) {
    return { type: 'hit' };
  }
  return { type: 'stand' };
}

export class BlackjackManager {
  private rooms = new Map<string, BlackjackRuntime>();
  private pool: Pool;
  private io: AppServer;
  private hub: Hub;
  private config: Config;
  private points: PointsService;
  private elsewhereChecker: ((userId: string, roomId: string) => boolean) | null = null;
  private lobbyRoomsProvider: (() => RoomSummary[]) | null = null;

  constructor(deps: BlackjackManagerDeps) {
    this.pool = deps.pool;
    this.io = deps.io;
    this.hub = deps.hub;
    this.config = deps.config;
    this.points = deps.points;
  }

  setElsewhereChecker(checker: (userId: string, roomId: string) => boolean): void {
    this.elsewhereChecker = checker;
  }

  setLobbyRoomsProvider(provider: () => RoomSummary[]): void {
    this.lobbyRoomsProvider = provider;
  }

  async init(): Promise<void> {
    const res = await this.pool.query(
      `SELECT id, name, host_id, host_name, small_blind, big_blind, starting_chips, max_players,
              turn_timeout_sec, allow_rebuy, is_private, password_hash, created_at, min_bet, max_bet
         FROM rooms WHERE status = 'open' AND game_type = 'blackjack'`,
    );
    for (const row of res.rows) {
      const room = this.buildRuntime({
        id: row.id,
        name: row.name,
        hostId: row.host_id,
        hostName: row.host_name,
        minBet: Number(row.min_bet ?? row.small_blind),
        maxBet: Number(row.max_bet ?? row.big_blind),
        startingChips: row.starting_chips,
        maxPlayers: row.max_players,
        turnTimeoutSec: row.turn_timeout_sec,
        allowRebuy: row.allow_rebuy,
        isPrivate: row.is_private,
        passwordHash: row.password_hash,
        createdAt: new Date(row.created_at).getTime(),
      });
      this.rooms.set(room.id, room);
    }
  }

  private buildRuntime(data: {
    id: string;
    name: string;
    hostId: string;
    hostName: string;
    minBet: number;
    maxBet: number;
    startingChips: number;
    maxPlayers: number;
    turnTimeoutSec: number;
    allowRebuy: boolean;
    isPrivate: boolean;
    passwordHash: string | null;
    createdAt: number;
  }): BlackjackRuntime {
    return {
      ...data,
      gameType: 'blackjack',
      engine: createBlackjackState(),
      seats: new Map(),
      bots: new Map(),
      botSeq: 0,
      spectators: new Map(),
      bettingTimer: null,
      dealingTimer: null,
      turnTimer: null,
      botTimer: null,
      dealerTimer: null,
      nextRoundTimer: null,
      bettingDeadline: null,
      turnDeadline: null,
      autoNextAt: null,
      timeoutCounts: new Map(),
      chatTimes: new Map(),
      lastPersistedRound: 0,
      lastFinalizedRound: 0,
      lastMessage: null,
      roundStartStacks: new Map(),
      closing: false,
    };
  }

  // ---------- Public room info ----------

  getRuntime(roomId: string): BlackjackRuntime | undefined {
    return this.rooms.get(roomId);
  }

  findRoomByUser(userId: string): BlackjackRuntime | null {
    for (const room of this.rooms.values()) {
      if (room.seats.has(userId)) return room;
    }
    return null;
  }

  private toSummary(room: BlackjackRuntime): RoomSummary {
    return {
      id: room.id,
      name: room.name,
      gameType: 'blackjack',
      minBet: room.minBet,
      maxBet: room.maxBet,
      smallBlind: room.minBet,
      bigBlind: room.maxBet,
      startingChips: room.startingChips,
      maxPlayers: room.maxPlayers,
      turnTimeoutSec: room.turnTimeoutSec,
      allowRebuy: room.allowRebuy,
      isPrivate: room.isPrivate,
      status: room.closing ? 'closed' : 'open',
      phase: room.engine.phase,
      playerCount: room.engine.players.length,
      botCount: room.bots.size,
      spectatorCount: room.spectators.size,
      hostId: room.hostId,
      hostName: room.hostName,
      kind: 'cash',
      tournamentId: null,
      createdAt: room.createdAt,
    };
  }

  listPublicRooms(): RoomSummary[] {
    return [...this.rooms.values()]
      .filter((r) => !r.isPrivate && !r.closing)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((r) => this.toSummary(r));
  }

  listAllRooms(): RoomSummary[] {
    return [...this.rooms.values()].sort((a, b) => b.createdAt - a.createdAt).map((r) => this.toSummary(r));
  }

  getRoomSummary(roomId: string): RoomSummary | null {
    const room = this.rooms.get(roomId);
    return room ? this.toSummary(room) : null;
  }

  listOnlineSeatedUsers(): OnlineUser[] {
    const out: OnlineUser[] = [];
    for (const room of this.rooms.values()) {
      if (room.closing) continue;
      for (const p of room.engine.players) {
        if (p.pendingLeave || room.bots.has(p.id)) continue;
        out.push({ userId: p.id, connected: !!p.connected && this.hub.socketsOf(p.id).length > 0 });
      }
    }
    return out;
  }

  broadcastLobby(): void {
    const rooms = this.lobbyRoomsProvider ? this.lobbyRoomsProvider() : this.listPublicRooms();
    this.io.to('lobby').emit('lobby:rooms', { rooms });
  }

  // ---------- REST operations ----------

  async createRoom(
    host: { id: string; displayName: string },
    input: CreateBlackjackRoomInput,
  ): Promise<RoomSummary> {
    let id = '';
    for (let attempt = 0; attempt < 20; attempt++) {
      const candidate = generateRoomId();
      if (this.rooms.has(candidate)) continue;
      const exists = await this.pool.query('SELECT 1 FROM rooms WHERE id = $1', [candidate]);
      if (exists.rowCount === 0) {
        id = candidate;
        break;
      }
    }
    if (!id) throw new Error('无法生成房间号，请重试');
    const name = input.name?.trim() || `${host.displayName}的21点牌桌`;
    const passwordHash = input.isPrivate && input.password ? hashPassword(input.password) : null;
    const createdAt = Date.now();
    await this.pool.query(
      `INSERT INTO rooms (id, name, host_id, host_name, small_blind, big_blind, starting_chips,
                          max_players, turn_timeout_sec, allow_rebuy, is_private, password_hash, status,
                          kind, tournament_id, game_type, min_bet, max_bet)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'open','cash',NULL,'blackjack',$13,$14)`,
      [
        id,
        name,
        host.id,
        host.displayName,
        input.minBet,
        input.maxBet,
        input.startingChips,
        input.maxPlayers,
        input.turnTimeoutSec,
        input.allowRebuy,
        input.isPrivate,
        passwordHash,
        input.minBet,
        input.maxBet,
      ],
    );
    const room = this.buildRuntime({
      id,
      name,
      hostId: host.id,
      hostName: host.displayName,
      minBet: input.minBet,
      maxBet: input.maxBet,
      startingChips: input.startingChips,
      maxPlayers: input.maxPlayers,
      turnTimeoutSec: input.turnTimeoutSec,
      allowRebuy: input.allowRebuy,
      isPrivate: input.isPrivate,
      passwordHash,
      createdAt,
    });
    this.rooms.set(id, room);
    this.broadcastLobby();
    return this.toSummary(room);
  }

  private clearTimer(timer: NodeJS.Timeout | null): null {
    if (timer) clearTimeout(timer);
    return null;
  }

  private clearRoundTimers(room: BlackjackRuntime): void {
    room.bettingTimer = this.clearTimer(room.bettingTimer);
    room.dealingTimer = this.clearTimer(room.dealingTimer);
    room.turnTimer = this.clearTimer(room.turnTimer);
    room.botTimer = this.clearTimer(room.botTimer);
    room.dealerTimer = this.clearTimer(room.dealerTimer);
    room.bettingDeadline = null;
    room.turnDeadline = null;
  }

  private clearAllTimers(room: BlackjackRuntime): void {
    this.clearRoundTimers(room);
    room.nextRoundTimer = this.clearTimer(room.nextRoundTimer);
    room.autoNextAt = null;
  }

  private availableCash(room: BlackjackRuntime, player: BlackjackPlayerState): number {
    const unsettled = isUnsettled(room.engine.phase);
    return player.stack + (unsettled ? player.bet : 0);
  }

  async closeRoom(room: BlackjackRuntime, reason: string): Promise<void> {
    if (room.closing) return;
    room.closing = true;
    this.clearAllTimers(room);
    const playerIds = room.engine.players.map((p) => p.id);
    const botIds = new Set(room.bots.keys());
    for (const p of [...room.engine.players]) {
      const amount = this.availableCash(room, p);
      removeBlackjackPlayer(room.engine, p.id);
      room.seats.delete(p.id);
      if (!botIds.has(p.id) && amount > 0) {
        try {
          await applyWalletDelta(this.pool, p.id, amount, 'cash_out', room.id);
        } catch (err) {
          console.error(`[room ${room.id}] blackjack cash_out on close failed for ${p.id}`, err);
        }
      }
    }
    room.bots.clear();
    for (const userId of playerIds) {
      if (botIds.has(userId)) continue;
      this.io.to(`user:${userId}`).emit('table:kicked', { reason });
      for (const s of this.hub.socketsOf(userId)) {
        s.leave(`room:${room.id}`);
      }
    }
    for (const socketId of [...room.spectators.keys()]) {
      const socket = this.io.sockets.sockets.get(socketId);
      if (socket) {
        socket.emit('table:kicked', { reason });
        await socket.leave(`room:${room.id}`);
      }
    }
    room.spectators.clear();
    this.rooms.delete(room.id);
    try {
      await this.pool.query("UPDATE rooms SET status = 'closed' WHERE id = $1", [room.id]);
    } catch (err) {
      console.error(`[room ${room.id}] failed to mark blackjack room closed in DB`, err);
    }
    this.broadcastLobby();
  }

  shutdown(): void {
    for (const room of this.rooms.values()) {
      this.clearAllTimers(room);
    }
  }

  // ---------- Client state ----------

  private buildClientState(room: BlackjackRuntime, viewerId: string): ClientBlackjackState {
    const engine = room.engine;
    const viewerPlayer = engine.players.find((p) => p.id === viewerId) ?? null;
    const spectating = !viewerPlayer;
    const dealerValue = currentDealerValue(engine);
    const visibleDealerCards = engine.dealerHoleHidden ? engine.dealerCards.slice(0, 1) : [...engine.dealerCards];

    const players: ClientBlackjackPlayer[] = engine.players.map((p) => ({
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      seatIndex: p.seatIndex,
      stack: p.stack,
      connected: p.connected,
      pendingLeave: p.pendingLeave,
      bet: p.bet,
      net: p.net,
      outcome: p.outcome,
      lastActionLabel: p.lastActionLabel,
      hands: p.hands.map((h, idx) => ({
        cards: [...h.cards],
        bet: h.bet,
        doubled: h.doubled,
        fromSplit: h.fromSplit,
        splitAces: h.splitAces,
        stood: h.stood,
        busted: h.busted,
        blackjack: h.blackjack,
        outcome: h.outcome,
        net: h.net,
        active: p.activeHandIndex === idx && engine.phase === 'player_turns' && engine.currentTurnPlayerId === p.id,
      })),
      activeHandIndex: p.activeHandIndex,
      frame: room.seats.get(p.id)?.frame ?? null,
      title: room.seats.get(p.id)?.title ?? null,
      isBot: room.bots.has(p.id),
    }));

    let availableActions: ClientBlackjackState['availableActions'] = null;
    if (viewerPlayer) {
      if (
        engine.phase === 'betting' &&
        viewerPlayer.hands.length === 0 &&
        !viewerPlayer.pendingLeave &&
        viewerPlayer.stack >= room.minBet
      ) {
        availableActions = {
          canBet: true,
          minBet: room.minBet,
          maxBet: Math.min(room.maxBet, viewerPlayer.stack),
          hit: false,
          stand: false,
          double: false,
          split: false,
        };
      } else if (engine.phase === 'player_turns' && engine.currentTurnPlayerId === viewerId && !viewerPlayer.pendingLeave) {
        const base = availableBlackjackActions(engine, viewerId);
        availableActions = {
          canBet: false,
          minBet: room.minBet,
          maxBet: room.maxBet,
          hit: base?.hit ?? false,
          stand: base?.stand ?? false,
          double: base?.double ?? false,
          split: base?.split ?? false,
        };
      }
    }

    const yourTurn =
      !!viewerPlayer &&
      engine.phase === 'player_turns' &&
      engine.currentTurnPlayerId === viewerId &&
      !viewerPlayer.pendingLeave;

    return {
      gameType: 'blackjack',
      roomId: room.id,
      roomName: room.name,
      phase: engine.phase,
      roundNumber: engine.roundNumber,
      deckCount: engine.deckCount,
      minBet: room.minBet,
      maxBet: room.maxBet,
      startingChips: room.startingChips,
      maxPlayers: room.maxPlayers,
      allowRebuy: room.allowRebuy,
      turnTimeoutSec: room.turnTimeoutSec,
      hostId: room.hostId,
      hostName: room.hostName,
      dealerCards: visibleDealerCards,
      dealerHoleHidden: engine.dealerHoleHidden,
      dealerValue: dealerValue.total,
      dealerSoft: dealerValue.soft,
      dealerHoleCard: null,
      players,
      currentTurnPlayerId: engine.currentTurnPlayerId,
      turnDeadline: engine.phase === 'betting' ? room.bettingDeadline : engine.phase === 'player_turns' ? room.turnDeadline : null,
      autoNextAt: room.autoNextAt,
      spectating,
      spectatorCount: room.spectators.size,
      viewer: viewerPlayer
        ? {
            playerId: viewerPlayer.id,
            stack: viewerPlayer.stack,
            bet: viewerPlayer.bet,
            canBet:
              engine.phase === 'betting' &&
              viewerPlayer.hands.length === 0 &&
              !viewerPlayer.pendingLeave &&
              viewerPlayer.stack >= room.minBet,
          }
        : null,
      yourTurn,
      availableActions,
      events: engine.lastEvents.map((e) => ({ label: e.label, at: e.at, type: e.type })),
      message: engine.phase === 'settled' ? room.lastMessage : null,
      serverNow: Date.now(),
    };
  }

  private broadcastState(room: BlackjackRuntime): void {
    if (room.closing) return;
    const channel = `room:${room.id}`;
    const socketIds = this.io.sockets.adapter.rooms.get(channel);
    if (!socketIds) return;
    for (const sid of socketIds) {
      const socket = this.io.sockets.sockets.get(sid);
      const userId = socket?.data.user?.id;
      if (!socket || !userId) continue;
      socket.emit('table:state', { state: this.buildClientState(room, userId) });
    }
  }

  // ---------- Companion bots ----------

  private isCompanionBotRoom(room: BlackjackRuntime): boolean {
    return this.config.autoBotsEnabled && !room.isPrivate;
  }

  private addCompanionBot(room: BlackjackRuntime): void {
    if (room.engine.players.length >= room.maxPlayers) return;
    const seq = room.botSeq++;
    const id = `bot:${room.id}:${seq}`;
    const usedNames = new Set([...room.bots.values()].map((b) => b.name));
    const name =
      COMPANION_BOT_NAMES.find((candidate) => !usedNames.has(candidate)) ?? `电脑·陪练${seq + 1}`;
    const avatar = COMPANION_BOT_AVATARS[(seq + room.engine.players.length) % COMPANION_BOT_AVATARS.length];
    addBlackjackPlayer(room.engine, {
      id,
      name,
      avatar,
      seatIndex: 0,
      stack: room.startingChips,
    });
    room.seats.set(id, { userId: id, avatar, buyInTotal: 0, frame: null, title: null });
    room.bots.set(id, { id, name, avatar });
  }

  private removeAllCompanionBots(room: BlackjackRuntime): boolean {
    if (room.bots.size === 0 || isRoundActive(room.engine.phase)) return false;
    room.botTimer = this.clearTimer(room.botTimer);
    for (const id of [...room.bots.keys()]) {
      removeBlackjackPlayer(room.engine, id);
      room.seats.delete(id);
      room.bots.delete(id);
      room.timeoutCounts.delete(id);
    }
    return true;
  }

  private syncCompanionBots(room: BlackjackRuntime): boolean {
    if (!this.isCompanionBotRoom(room)) return false;
    const humans = room.engine.players.filter((p) => !room.bots.has(p.id) && !p.pendingLeave);
    if (humans.length === 0) {
      if (isRoundActive(room.engine.phase)) {
        for (const id of room.bots.keys()) {
          const bot = room.engine.players.find((p) => p.id === id);
          if (bot) bot.pendingLeave = true;
        }
        return false;
      }
      return this.removeAllCompanionBots(room);
    }
    let changed = false;
    while (room.bots.size < COMPANION_BOT_MIN && room.engine.players.length < room.maxPlayers) {
      this.addCompanionBot(room);
      changed = true;
    }
    return changed;
  }

  private topUpCompanionBots(room: BlackjackRuntime): void {
    if (!this.isCompanionBotRoom(room)) return;
    for (const p of room.engine.players) {
      if (!room.bots.has(p.id)) continue;
      if (p.stack < room.minBet) p.stack = room.startingChips;
    }
  }

  // ---------- Round lifecycle ----------

  private cancelNextRound(room: BlackjackRuntime): void {
    room.nextRoundTimer = this.clearTimer(room.nextRoundTimer);
    room.autoNextAt = null;
  }

  private ensureScheduled(room: BlackjackRuntime, delayMs = 2000): void {
    if (room.nextRoundTimer || room.closing) return;
    if (room.engine.phase !== 'waiting' && room.engine.phase !== 'settled') return;
    if (!canStartBetting(room.engine)) return;
    room.autoNextAt = Date.now() + delayMs;
    const timer = setTimeout(() => {
      room.nextRoundTimer = null;
      if (!this.rooms.has(room.id) || room.closing) return;
      room.autoNextAt = null;
      void this.beginRound(room);
    }, delayMs);
    timer.unref?.();
    room.nextRoundTimer = timer;
  }

  private async beginRound(room: BlackjackRuntime): Promise<{ ok: boolean; error?: string }> {
    if (room.closing || !this.rooms.has(room.id)) return { ok: false, error: '房间已关闭' };
    if (room.engine.phase !== 'waiting' && room.engine.phase !== 'settled') {
      return { ok: false, error: '本局进行中' };
    }
    this.syncCompanionBots(room);
    this.topUpCompanionBots(room);
    if (!canStartBetting(room.engine)) {
      this.cancelNextRound(room);
      this.broadcastState(room);
      return { ok: false, error: '至少需要一名有筹码的玩家' };
    }
    this.cancelNextRound(room);
    this.clearRoundTimers(room);
    room.roundStartStacks.clear();
    for (const p of room.engine.players) room.roundStartStacks.set(p.id, p.stack);
    startBettingRound(room.engine, secureRng());
    room.lastMessage = null;
    room.bettingDeadline = Date.now() + BETTING_WINDOW_MS;

    for (const p of room.engine.players) {
      if (!room.bots.has(p.id)) continue;
      if (p.pendingLeave || p.stack < room.minBet) continue;
      const maxAvail = Math.min(room.maxBet, p.stack);
      const spread = Math.max(0, maxAvail - room.minBet);
      const amount = Math.min(maxAvail, room.minBet + Math.floor(Math.random() * (spread + 1)));
      betBlackjack(room.engine, p.id, amount);
    }

    this.broadcastState(room);
    this.broadcastLobby();
    this.maybeStartDealSoon(room);
    this.armBettingTimer(room);
    return { ok: true };
  }

  private armBettingTimer(room: BlackjackRuntime): void {
    room.bettingTimer = this.clearTimer(room.bettingTimer);
    if (room.closing || room.engine.phase !== 'betting' || !room.bettingDeadline) return;
    const delay = Math.max(0, room.bettingDeadline - Date.now()) + 20;
    const timer = setTimeout(() => {
      room.bettingTimer = null;
      this.onBettingTimeout(room.id);
    }, delay);
    timer.unref?.();
    room.bettingTimer = timer;
  }

  private onBettingTimeout(roomId: string): void {
    const room = this.rooms.get(roomId);
    if (!room || room.closing || room.engine.phase !== 'betting') return;
    const anyBet = room.engine.players.some((p) => p.hands.length > 0);
    if (anyBet) {
      this.beginDealing(room);
      return;
    }
    room.bettingDeadline = Date.now() + BETTING_WINDOW_MS;
    this.broadcastState(room);
    this.armBettingTimer(room);
  }

  private maybeStartDealSoon(room: BlackjackRuntime): void {
    if (room.closing || room.engine.phase !== 'betting') return;
    if (!allActivePlayersBet(room.engine)) return;
    room.bettingTimer = this.clearTimer(room.bettingTimer);
    const timer = setTimeout(() => {
      room.bettingTimer = null;
      if (!this.rooms.has(room.id) || room.closing || room.engine.phase !== 'betting') return;
      this.beginDealing(room);
    }, BET_START_DELAY_MS);
    timer.unref?.();
    room.bettingTimer = timer;
  }

  private beginDealing(room: BlackjackRuntime): void {
    if (room.closing || room.engine.phase !== 'betting') return;
    room.bettingTimer = this.clearTimer(room.bettingTimer);
    room.bettingDeadline = null;
    const res = beginDeal(room.engine);
    if (!res.ok) {
      room.bettingDeadline = Date.now() + BETTING_WINDOW_MS;
      this.armBettingTimer(room);
      this.broadcastState(room);
      return;
    }
    this.broadcastState(room);
    this.scheduleDealStep(room, DEAL_FIRST_DELAY_MS);
  }

  private scheduleDealStep(room: BlackjackRuntime, delay: number): void {
    room.dealingTimer = this.clearTimer(room.dealingTimer);
    if (room.closing) return;
    const timer = setTimeout(() => {
      room.dealingTimer = null;
      if (!this.rooms.has(room.id) || room.closing || room.engine.phase !== 'dealing') return;
      const res = dealNextCard(room.engine);
      if (!res.ok) return;
      this.broadcastState(room);
      if (room.engine.phase === 'dealing') {
        this.scheduleDealStep(room, DEAL_STEP_MS);
      } else if (room.engine.phase === 'player_turns') {
        void this.scheduleCurrentTurn(room).catch((err) => console.error(`[room ${room.id}] turn schedule failed`, err));
      } else if (room.engine.phase === 'dealer_turn') {
        this.scheduleDealerStep(room);
      } else if (room.engine.phase === 'settled') {
        void this.finalizeRound(room).catch((err) => console.error(`[room ${room.id}] finalize failed`, err));
      }
    }, delay);
    timer.unref?.();
    room.dealingTimer = timer;
  }

  private scheduleDealerStep(room: BlackjackRuntime): void {
    room.dealerTimer = this.clearTimer(room.dealerTimer);
    if (room.closing) return;
    const timer = setTimeout(() => {
      room.dealerTimer = null;
      if (!this.rooms.has(room.id) || room.closing) return;
      if (room.engine.phase === 'dealer_turn' && dealerNeedsHit(room.engine)) {
        drawDealerCard(room.engine);
        this.broadcastState(room);
      }
      if (room.engine.phase === 'dealer_turn') {
        this.scheduleDealerStep(room);
      } else if (room.engine.phase === 'settled') {
        void this.finalizeRound(room).catch((err) => console.error(`[room ${room.id}] finalize failed`, err));
      }
    }, DEALER_STEP_MS);
    timer.unref?.();
    room.dealerTimer = timer;
  }

  private async scheduleCurrentTurn(room: BlackjackRuntime): Promise<void> {
    room.turnTimer = this.clearTimer(room.turnTimer);
    room.botTimer = this.clearTimer(room.botTimer);
    if (room.closing) return;
    let guard = 0;
    while (guard++ < 10 && room.engine.phase === 'player_turns' && autoStandIfNeeded(room.engine)) {
      // skip pending-leave players
    }
    const phase = room.engine.phase;
    if (phase === 'dealer_turn') {
      room.turnDeadline = null;
      this.broadcastState(room);
      this.scheduleDealerStep(room);
      return;
    }
    if (phase === 'settled') {
      room.turnDeadline = null;
      this.broadcastState(room);
      await this.finalizeRound(room);
      return;
    }
    if (phase !== 'player_turns') return;
    const pid = room.engine.currentTurnPlayerId;
    if (!pid) return;
    room.turnDeadline = Date.now() + room.turnTimeoutSec * 1000;
    if (room.bots.has(pid)) {
      this.scheduleBotTurn(room, pid);
      this.broadcastState(room);
      return;
    }
    const timer = setTimeout(() => {
      room.turnTimer = null;
      this.onTurnTimeout(room.id);
    }, room.turnTimeoutSec * 1000 + 20);
    timer.unref?.();
    room.turnTimer = timer;
    this.broadcastState(room);
  }

  private scheduleBotTurn(room: BlackjackRuntime, botId: string): void {
    room.botTimer = this.clearTimer(room.botTimer);
    const base = Math.max(350, this.config.botActionDelayMs || 900);
    const delay = base + Math.floor(Math.random() * base * 0.35);
    const timer = setTimeout(() => {
      room.botTimer = null;
      void this.performBotAction(room.id, botId).catch((err) => {
        console.error(`[room ${room.id}] blackjack bot action failed`, err);
      });
    }, delay);
    timer.unref?.();
    room.botTimer = timer;
  }

  private async performBotAction(roomId: string, botId: string): Promise<void> {
    const room = this.rooms.get(roomId);
    if (!room || room.closing || room.engine.phase !== 'player_turns') return;
    if (!room.bots.has(botId) || room.engine.currentTurnPlayerId !== botId) return;
    const player = room.engine.players.find((p) => p.id === botId);
    if (!player) return;
    const action = chooseBotAction(player);
    let res = applyBlackjackAction(room.engine, botId, action);
    if (!res.ok) res = applyBlackjackAction(room.engine, botId, { type: 'stand' });
    if (!res.ok) return;
    await this.afterActionApplied(room);
  }

  private onTurnTimeout(roomId: string): void {
    const room = this.rooms.get(roomId);
    if (!room || room.closing || room.engine.phase !== 'player_turns') return;
    const pid = room.engine.currentTurnPlayerId;
    if (!pid || room.bots.has(pid)) return;
    const player = room.engine.players.find((p) => p.id === pid);
    if (!player) return;
    const res = applyBlackjackAction(room.engine, pid, { type: 'stand' });
    if (!res.ok) {
      void this.scheduleCurrentTurn(room);
      return;
    }
    this.io.to(`room:${room.id}`).emit('table:toast', {
      message: `${player.name} 行动超时，自动停牌`,
      kind: 'info',
    });
    const count = (room.timeoutCounts.get(pid) ?? 0) + 1;
    room.timeoutCounts.set(pid, count);
    if (count >= this.config.afkTimeoutLimit) {
      room.timeoutCounts.delete(pid);
      this.io.to(`user:${pid}`).emit('table:kicked', {
        reason: `连续 ${this.config.afkTimeoutLimit} 次超时未行动，已自动离座`,
      });
      for (const s of this.hub.socketsOf(pid)) {
        s.leave(`room:${room.id}`);
      }
      player.pendingLeave = true;
      player.connected = false;
    }
    void this.afterActionApplied(room).catch((err) => console.error(`[room ${room.id}] timeout advance failed`, err));
  }

  private async afterActionApplied(room: BlackjackRuntime): Promise<void> {
    if (room.closing) return;
    const phase = room.engine.phase;
    if (phase === 'player_turns') {
      await this.scheduleCurrentTurn(room);
      return;
    }
    this.broadcastState(room);
    if (phase === 'dealer_turn') {
      this.scheduleDealerStep(room);
    } else if (phase === 'settled') {
      await this.finalizeRound(room);
    }
  }

  // ---------- Settlement ----------

  private async finalizeRound(room: BlackjackRuntime): Promise<void> {
    if (room.engine.phase !== 'settled') return;
    const roundNumber = room.engine.roundNumber;
    if (room.lastFinalizedRound === roundNumber) return;
    room.lastFinalizedRound = roundNumber;
    this.clearRoundTimers(room);
    const engine = room.engine;
    const message = dealerMessage(engine);
    room.lastMessage = message;

    const participants = engine.players.filter((p) => p.hands.length > 0);
    const playerRecords = participants.map((p) => ({
      userId: p.id,
      name: p.name,
      isBot: room.bots.has(p.id),
      startStack: room.roundStartStacks.get(p.id) ?? p.stack - p.net,
      endStack: p.stack,
      delta: p.net,
      outcome: p.outcome,
      hands: p.hands.map((h) => ({
        cards: [...h.cards],
        bet: h.bet,
        doubled: h.doubled,
        fromSplit: h.fromSplit,
        splitAces: h.splitAces,
        outcome: h.outcome,
        net: h.net,
      })),
    }));

    if (room.lastPersistedRound !== roundNumber) {
      room.lastPersistedRound = roundNumber;
      try {
        await withTransaction(this.pool, async (client) => {
          const inserted = await client.query<{ id: string }>(
            `INSERT INTO blackjack_rounds (room_id, room_name, round_number, dealer_cards, players, message)
             VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
            [
              room.id,
              room.name,
              roundNumber,
              JSON.stringify(engine.dealerCards),
              JSON.stringify(playerRecords),
              message,
            ],
          );
          const roundId = inserted.rows[0].id;
          for (const rec of playerRecords) {
            if (rec.isBot) continue;
            await client.query(
              'INSERT INTO blackjack_round_participants (round_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
              [roundId, rec.userId],
            );
            await client.query(
              `INSERT INTO user_stats (user_id, hands_played, hands_won, net_chips, biggest_win)
               VALUES ($1, 1, $2::int, $3::bigint, GREATEST($3::bigint, 0))
               ON CONFLICT (user_id) DO UPDATE SET
                 hands_played = user_stats.hands_played + 1,
                 hands_won = user_stats.hands_won + EXCLUDED.hands_won,
                 net_chips = user_stats.net_chips + EXCLUDED.net_chips,
                 biggest_win = GREATEST(user_stats.biggest_win, EXCLUDED.biggest_win)`,
              [rec.userId, rec.delta > 0 ? 1 : 0, rec.delta],
            );
            await this.points.awardBlackjackResultTx(client, {
              roundId,
              userId: rec.userId,
              deltaChips: rec.delta,
            });
          }
        });
      } catch (err) {
        console.error(`[room ${room.id}] failed to persist blackjack round #${roundNumber}`, err);
      }
    }

    for (const p of [...engine.players]) {
      if (!p.pendingLeave) continue;
      await this.cashOutAndRemoveSeated(room, p.id);
      this.io.to(`room:${room.id}`).emit('table:toast', {
        message: `${p.name} 已离桌`,
        kind: 'info',
      });
    }
    this.syncCompanionBots(room);
    this.topUpCompanionBots(room);
    this.broadcastState(room);
    this.broadcastLobby();
    if (canStartBetting(room.engine)) {
      this.ensureScheduled(room, this.config.autoNextHandMs);
    } else {
      this.cancelNextRound(room);
    }
  }

  private async cashOutAndRemoveSeated(room: BlackjackRuntime, userId: string): Promise<void> {
    const p = room.engine.players.find((x) => x.id === userId);
    if (!p) {
      room.seats.delete(userId);
      return;
    }
    const isBot = room.bots.has(userId);
    const amount = this.availableCash(room, p);
    removeBlackjackPlayer(room.engine, userId);
    room.seats.delete(userId);
    room.bots.delete(userId);
    room.timeoutCounts.delete(userId);
    room.roundStartStacks.delete(userId);
    if (!isBot && amount > 0) {
      try {
        await applyWalletDelta(this.pool, userId, amount, 'cash_out', room.id);
      } catch (err) {
        console.error(`[room ${room.id}] blackjack cash_out failed for ${userId}`, err);
      }
    }
  }

  private afterRemoval(room: BlackjackRuntime): void {
    if (room.closing) return;
    this.syncCompanionBots(room);
    if (room.engine.phase === 'waiting' || room.engine.phase === 'settled') {
      if (canStartBetting(room.engine)) this.ensureScheduled(room, 2000);
      else this.cancelNextRound(room);
    } else if (room.engine.phase === 'betting') {
      this.maybeStartDealSoon(room);
    }
    this.broadcastState(room);
    this.broadcastLobby();
  }

  private async forceRemoveUserFromRoom(room: BlackjackRuntime, userId: string, reason: string): Promise<void> {
    this.io.to(`user:${userId}`).emit('table:kicked', { reason });
    for (const s of this.hub.socketsOf(userId)) {
      s.leave(`room:${room.id}`);
    }
    const p = room.engine.players.find((x) => x.id === userId);
    if (!p) {
      room.seats.delete(userId);
      this.broadcastState(room);
      return;
    }
    p.pendingLeave = true;
    p.connected = false;
    if (isRoundActive(room.engine.phase)) {
      if (room.engine.phase === 'player_turns') {
        await this.scheduleCurrentTurn(room);
      } else {
        this.broadcastState(room);
      }
    } else {
      await this.cashOutAndRemoveSeated(room, userId);
      this.afterRemoval(room);
    }
  }

  async handleUserBanned(userId: string): Promise<void> {
    const room = this.findRoomByUser(userId);
    if (room) await this.forceRemoveUserFromRoom(room, userId, '账号已被封禁');
    this.hub.disconnectUser(userId);
  }

  updateUserEquipment(userId: string, equipped: { frame: string | null; title: string | null }): void {
    const room = this.findRoomByUser(userId);
    if (!room) return;
    const meta = room.seats.get(userId);
    if (!meta) return;
    meta.frame = equipped.frame;
    meta.title = equipped.title;
    this.broadcastState(room);
  }

  updateUserProfile(userId: string, profile: { displayName?: string; avatar?: string }): void {
    const room = this.findRoomByUser(userId);
    if (!room) return;
    const p = room.engine.players.find((x) => x.id === userId);
    if (p) {
      if (profile.displayName) p.name = profile.displayName;
      if (profile.avatar) p.avatar = profile.avatar;
    }
    const meta = room.seats.get(userId);
    if (meta && profile.avatar) meta.avatar = profile.avatar;
    this.broadcastState(room);
  }

  // ---------- Socket handlers ----------

  private ok(ack?: (res: { ok: boolean; error?: string }) => void): void {
    if (typeof ack === 'function') ack({ ok: true });
  }

  private fail(
    socket: AppSocket,
    ack: ((res: { ok: boolean; error?: string }) => void) | undefined,
    message: string,
  ): void {
    if (typeof ack === 'function') ack({ ok: false, error: message });
    socket.emit('table:error', { message });
  }

  private leaveAllRoomChannels(socket: AppSocket): void {
    for (const channel of socket.rooms) {
      if (channel.startsWith('room:')) socket.leave(channel);
    }
  }

  async removeSpectatorSocket(socket: AppSocket): Promise<void> {
    for (const room of this.rooms.values()) {
      if (!room.spectators.delete(socket.id)) continue;
      await socket.leave(`room:${room.id}`);
      if (!room.closing) this.broadcastState(room);
    }
  }

  private async removeUserSpectators(userId: string): Promise<void> {
    for (const room of this.rooms.values()) {
      const socketIds = [...room.spectators.entries()]
        .filter(([, uid]) => uid === userId)
        .map(([sid]) => sid);
      if (socketIds.length === 0) continue;
      for (const sid of socketIds) {
        room.spectators.delete(sid);
        const socket = this.io.sockets.sockets.get(sid);
        if (socket) await socket.leave(`room:${room.id}`);
      }
      if (!room.closing) this.broadcastState(room);
    }
  }

  onSocketDisconnect(socket: AppSocket): void {
    const userId = socket.data.user?.id;
    if (!userId) return;
    void this.removeSpectatorSocket(socket).catch((err) => {
      console.error('[blackjack] spectator cleanup on disconnect failed', err);
    });
    if (this.hub.socketsOf(userId).length > 0) return;
    const room = this.findRoomByUser(userId);
    if (!room) return;
    const p = room.engine.players.find((x) => x.id === userId);
    if (p && p.connected) {
      p.connected = false;
      this.broadcastState(room);
    }
  }

  async join(
    socket: AppSocket,
    payload: { roomId?: string; buyIn?: number; password?: string },
    ack?: (res: { ok: boolean; error?: string }) => void,
  ): Promise<void> {
    const user = socket.data.user;
    if (!user) return this.fail(socket, ack, '请先登录');
    const roomId = typeof payload.roomId === 'string' ? payload.roomId.trim().toUpperCase() : '';
    const room = this.rooms.get(roomId);
    if (!room || room.closing) return this.fail(socket, ack, '房间不存在或已关闭');

    const existing = room.engine.players.find((p) => p.id === user.id);
    if (existing || room.seats.has(user.id)) {
      if (existing?.pendingLeave) return this.fail(socket, ack, '正在离桌结算中，请稍后再试');
      if (existing) {
        existing.connected = true;
        socket.join(`room:${room.id}`);
        this.broadcastState(room);
        this.ok(ack);
        return;
      }
      room.seats.delete(user.id);
    }
    if (this.findRoomByUser(user.id) || this.elsewhereChecker?.(user.id, room.id)) {
      return this.fail(socket, ack, '请先离开当前牌桌');
    }
    if (room.engine.players.length >= room.maxPlayers) {
      return this.fail(socket, ack, '牌桌已满');
    }
    if (room.isPrivate && room.passwordHash && user.id !== room.hostId) {
      if (!payload.password || !verifyPassword(payload.password, room.passwordHash)) {
        return this.fail(socket, ack, '房间密码错误');
      }
    }

    await ensureDailyChipGrant(this.pool, user.id, this.config.dailyChips);
    const buyIn = payload.buyIn === undefined ? room.startingChips : Number(payload.buyIn);
    if (!Number.isInteger(buyIn) || buyIn < room.minBet || buyIn > room.startingChips) {
      return this.fail(socket, ack, `带入筹码需为 ${room.minBet} 至 ${room.startingChips} 的整数`);
    }

    let avatar = 'spade';
    let frame: string | null = null;
    let title: string | null = null;
    try {
      const userRes = await this.pool.query<{
        avatar: string;
        equipped_frame: string | null;
        equipped_title: string | null;
      }>('SELECT avatar, equipped_frame, equipped_title FROM users WHERE id = $1', [user.id]);
      avatar = userRes.rows[0]?.avatar ?? 'spade';
      frame = userRes.rows[0]?.equipped_frame ?? null;
      title = userRes.rows[0]?.equipped_title ?? null;
    } catch {
      // use defaults
    }

    try {
      await applyWalletDelta(this.pool, user.id, -buyIn, 'buy_in', room.id);
    } catch (err) {
      if (err instanceof InsufficientFundsError) {
        return this.fail(socket, ack, '筹码余额不足，无法买入');
      }
      console.error('[blackjack join] wallet deduct failed', err);
      return this.fail(socket, ack, '扣款失败，请稍后重试');
    }

    const added = addBlackjackPlayer(room.engine, {
      id: user.id,
      name: user.name,
      avatar,
      seatIndex: 0,
      stack: buyIn,
    });
    if (!added) {
      try {
        await applyWalletDelta(this.pool, user.id, buyIn, 'refund', room.id);
      } catch (refundErr) {
        console.error('[blackjack join] refund failed after seat error', refundErr);
      }
      return this.fail(socket, ack, '入座失败');
    }

    await this.removeUserSpectators(user.id);
    room.seats.set(user.id, { userId: user.id, avatar, buyInTotal: buyIn, frame, title });
    socket.join(`room:${room.id}`);
    const botsAdded = this.syncCompanionBots(room);
    this.io.to(`room:${room.id}`).emit('table:toast', {
      message: `${user.name} 入座，带入 ${buyIn} 筹码`,
      kind: 'success',
    });
    if (botsAdded && room.bots.size > 0) {
      this.io.to(`room:${room.id}`).emit('table:toast', {
        message: `已安排 ${room.bots.size} 名电脑玩家陪玩`,
        kind: 'info',
      });
    }
    this.broadcastLobby();
    this.ensureScheduled(room, 1500);
    this.broadcastState(room);
    this.ok(ack);
  }

  async spectate(
    socket: AppSocket,
    payload: { roomId?: string },
    ack?: (res: { ok: boolean; error?: string }) => void,
  ): Promise<void> {
    const user = socket.data.user;
    if (!user) return this.fail(socket, ack, '请先登录');
    const roomId = typeof payload.roomId === 'string' ? payload.roomId.trim().toUpperCase() : '';
    const room = this.rooms.get(roomId);
    if (!room || room.closing) return this.fail(socket, ack, '房间不存在或已关闭');
    if (room.isPrivate) return this.fail(socket, ack, '仅公开牌桌支持观战');
    if (this.findRoomByUser(user.id) || this.elsewhereChecker?.(user.id, room.id)) {
      return this.fail(socket, ack, '请先离开当前牌桌后再观战');
    }
    const channel = `room:${room.id}`;
    const already = room.spectators.get(socket.id) === user.id && socket.rooms.has(channel);
    if (!already) {
      await this.removeSpectatorSocket(socket);
      room.spectators.set(socket.id, user.id);
      await socket.join(channel);
    }
    this.broadcastState(room);
    this.ok(ack);
  }

  async leave(socket: AppSocket, ack?: (res: { ok: boolean; error?: string }) => void): Promise<void> {
    const user = socket.data.user;
    if (!user) return this.fail(socket, ack, '请先登录');
    await this.removeSpectatorSocket(socket);
    const room = this.findRoomByUser(user.id);
    if (!room) {
      this.leaveAllRoomChannels(socket);
      this.ok(ack);
      return;
    }
    const p = room.engine.players.find((x) => x.id === user.id);
    if (!p) {
      room.seats.delete(user.id);
      await socket.leave(`room:${room.id}`);
      this.ok(ack);
      return;
    }
    if (p.pendingLeave) {
      await socket.leave(`room:${room.id}`);
      this.ok(ack);
      return;
    }
    if (isRoundActive(room.engine.phase)) {
      if (room.engine.phase === 'betting' && p.hands.length === 0) {
        await socket.leave(`room:${room.id}`);
        await this.cashOutAndRemoveSeated(room, user.id);
        this.io.to(`room:${room.id}`).emit('table:toast', {
          message: `${p.name} 已离桌`,
          kind: 'info',
        });
        this.afterRemoval(room);
        this.ok(ack);
        return;
      }
      p.pendingLeave = true;
      p.connected = false;
      await socket.leave(`room:${room.id}`);
      this.io.to(`room:${room.id}`).emit('table:toast', {
        message: `${p.name} 申请离桌，本局结算后离开`,
        kind: 'info',
      });
      if (room.engine.phase === 'player_turns') {
        await this.scheduleCurrentTurn(room);
      } else {
        this.broadcastState(room);
      }
      this.ok(ack);
      return;
    }
    await socket.leave(`room:${room.id}`);
    await this.cashOutAndRemoveSeated(room, user.id);
    this.io.to(`room:${room.id}`).emit('table:toast', {
      message: `${p.name} 已离桌`,
      kind: 'info',
    });
    this.afterRemoval(room);
    this.ok(ack);
  }

  async start(
    socket: AppSocket,
    payload: { roomId?: string },
    ack?: (res: { ok: boolean; error?: string }) => void,
  ): Promise<void> {
    const user = socket.data.user;
    if (!user) return this.fail(socket, ack, '请先登录');
    const room = this.findRoomByUser(user.id);
    if (!room) return this.fail(socket, ack, '请先入座');
    if (payload.roomId && payload.roomId.toUpperCase() !== room.id) {
      return this.fail(socket, ack, '房间号不匹配');
    }
    if (room.engine.phase !== 'waiting' && room.engine.phase !== 'settled') {
      return this.fail(socket, ack, '本局进行中');
    }
    if (!canStartBetting(room.engine)) {
      return this.fail(socket, ack, '至少需要一名有筹码的玩家');
    }
    const res = await this.beginRound(room);
    if (!res.ok) return this.fail(socket, ack, res.error ?? '无法开始牌局');
    this.ok(ack);
  }

  async action(
    socket: AppSocket,
    payload: { action?: BlackjackActionPayload },
    ack?: (res: { ok: boolean; error?: string }) => void,
  ): Promise<void> {
    const user = socket.data.user;
    if (!user) return this.fail(socket, ack, '请先登录');
    const room = this.findRoomByUser(user.id);
    if (!room) return this.fail(socket, ack, '你不在牌桌中');
    const p = room.engine.players.find((x) => x.id === user.id);
    if (!p) return this.fail(socket, ack, '你不在牌桌中');
    if (p.pendingLeave) return this.fail(socket, ack, '你已申请离桌');
    const action = payload?.action;
    if (!action || typeof action.type !== 'string') return this.fail(socket, ack, '无效操作');
    if (action.type === 'bet') {
      if (room.engine.phase !== 'betting') return this.fail(socket, ack, '当前不是下注阶段');
      const amount = Number(action.amount);
      if (!Number.isInteger(amount) || amount < room.minBet || amount > room.maxBet) {
        return this.fail(socket, ack, `下注金额需为 ${room.minBet} 至 ${room.maxBet} 的整数`);
      }
      if (amount > p.stack) return this.fail(socket, ack, '筹码不足');
      const res = betBlackjack(room.engine, user.id, amount);
      if (!res.ok) return this.fail(socket, ack, res.error ?? '下注失败');
      room.timeoutCounts.delete(user.id);
      this.broadcastState(room);
      this.io.to(`room:${room.id}`).emit('table:toast', {
        message: `${p.name} 下注 ${amount}`,
        kind: 'info',
      });
      if (allActivePlayersBet(room.engine)) this.maybeStartDealSoon(room);
      this.ok(ack);
      return;
    }
    if (!['hit', 'stand', 'double', 'split'].includes(action.type)) {
      return this.fail(socket, ack, '未知操作');
    }
    if (room.engine.phase !== 'player_turns') return this.fail(socket, ack, '当前不是玩家行动阶段');
    if (room.engine.currentTurnPlayerId !== user.id) return this.fail(socket, ack, '还没轮到你行动');
    const res = applyBlackjackAction(room.engine, user.id, { type: action.type } as Exclude<
      BlackjackAction,
      { type: 'bet' }
    >);
    if (!res.ok) return this.fail(socket, ack, res.error ?? '操作失败');
    room.timeoutCounts.delete(user.id);
    await this.afterActionApplied(room);
    this.ok(ack);
  }

  async rebuy(
    socket: AppSocket,
    ack?: (res: { ok: boolean; error?: string }) => void,
  ): Promise<void> {
    const user = socket.data.user;
    if (!user) return this.fail(socket, ack, '请先登录');
    const room = this.findRoomByUser(user.id);
    if (!room) return this.fail(socket, ack, '你不在牌桌中');
    const p = room.engine.players.find((x) => x.id === user.id);
    if (!p) return this.fail(socket, ack, '你不在牌桌中');
    if (!room.allowRebuy) return this.fail(socket, ack, '本桌不允许补码');
    if (['dealing', 'player_turns', 'dealer_turn'].includes(room.engine.phase)) {
      return this.fail(socket, ack, '牌局进行中无法补码，请在本局结束后补码');
    }
    if (room.engine.phase === 'betting' && p.hands.length > 0) {
      return this.fail(socket, ack, '已下注，请在本局结束后补码');
    }
    if (p.stack >= room.startingChips) {
      return this.fail(socket, ack, '当前筹码已足够，无需补码');
    }
    const need = room.startingChips - p.stack;
    await ensureDailyChipGrant(this.pool, user.id, this.config.dailyChips);
    try {
      await applyWalletDelta(this.pool, user.id, -need, 'rebuy', room.id);
    } catch (err) {
      if (err instanceof InsufficientFundsError) {
        return this.fail(socket, ack, `筹码余额不足，补码需要 ${need}`);
      }
      console.error('[blackjack rebuy] wallet deduct failed', err);
      return this.fail(socket, ack, '扣款失败，请稍后重试');
    }
    p.stack += need;
    const meta = room.seats.get(user.id);
    if (meta) meta.buyInTotal += need;
    this.io.to(`room:${room.id}`).emit('table:toast', {
      message: `${p.name} 补码 ${need} 筹码`,
      kind: 'success',
    });
    if (room.engine.phase === 'waiting' || room.engine.phase === 'settled') {
      this.ensureScheduled(room, 1500);
    }
    this.broadcastState(room);
    this.ok(ack);
  }

  chat(
    socket: AppSocket,
    payload: { text?: string },
    ack?: (res: { ok: boolean; error?: string }) => void,
  ): void {
    const user = socket.data.user;
    if (!user) return this.fail(socket, ack, '请先登录');
    const room = this.findRoomByUser(user.id);
    if (!room) return this.fail(socket, ack, '你不在牌桌中');
    const text = typeof payload.text === 'string' ? payload.text.trim() : '';
    if (!text) return this.fail(socket, ack, '消息不能为空');
    if (text.length > 120) return this.fail(socket, ack, '消息不能超过 120 字');
    const now = Date.now();
    const last = room.chatTimes.get(user.id) ?? 0;
    if (now - last < this.config.chatMinIntervalMs) {
      return this.fail(socket, ack, '发送太快了，请稍后再试');
    }
    room.chatTimes.set(user.id, now);
    const msg: ChatMessage = {
      id: randomUUID(),
      userId: user.id,
      name: user.name,
      text,
      at: now,
    };
    this.io.to(`room:${room.id}`).emit('chat:message', msg);
    this.ok(ack);
  }
}
