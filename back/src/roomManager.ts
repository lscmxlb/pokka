import { randomUUID } from 'node:crypto';
import {
  addPlayerToTable,
  applyPlayerAction,
  canStartHand,
  cardRank,
  cardSuit,
  createTableState,
  evaluateBestHand,
  getAvailableActions,
  removePlayerFromTable,
  startNewHand,
  type AvailableActions,
  type PlayerAction,
  type PlayerState,
  type TableConfig,
  type TableState,
} from '@poker/engine';
import type {
  ChatMessage,
  ClientPlayer,
  ClientResult,
  ClientTableState,
  RoomSummary,
} from '@poker/protocol';
import type { Config } from './config';
import { withTransaction, type Pool } from './db';
import { InsufficientFundsError } from './errors';
import type { BlackjackManager } from './blackjackManager';
import type { AppServer, AppSocket, Hub } from './hub';
import type { OnlineUser, PointsService } from './points';
import { generateRoomId, hashPassword, secureRng, verifyPassword } from './security';
import { applyWalletDelta, ensureDailyChipGrant } from './wallet';

export interface CreateRoomInput {
  name?: string;
  smallBlind: number;
  bigBlind: number;
  startingChips: number;
  maxPlayers: number;
  turnTimeoutSec: number;
  allowRebuy: boolean;
  isPrivate: boolean;
  password?: string;
  kind?: 'cash' | 'tournament';
  tournamentId?: string | null;
}

interface SeatMeta {
  userId: string;
  avatar: string;
  buyInTotal: number;
  frame: string | null;
  title: string | null;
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

function botStrength(engine: TableState, player: PlayerState): number {
  const hole = player.holeCards;
  if (hole.length < 2) return 0.3;
  if (engine.communityCards.length >= 3) {
    const evaluated = evaluateBestHand([...hole, ...engine.communityCards]);
    const byCategory = [0.16, 0.34, 0.52, 0.66, 0.78, 0.86, 0.93, 0.97, 1];
    const base = byCategory[evaluated.category] ?? 0.3;
    return Math.min(1, base + Math.random() * 0.06);
  }
  const r1 = cardRank(hole[0]);
  const r2 = cardRank(hole[1]);
  const hi = Math.max(r1, r2);
  const lo = Math.min(r1, r2);
  if (r1 === r2) return Math.min(0.95, 0.48 + hi / 30);
  let value = 0.12 + (hi / 14) * 0.35 + (lo / 14) * 0.18;
  if (cardSuit(hole[0]) === cardSuit(hole[1])) value += 0.07;
  if (hi - lo <= 2) value += 0.05;
  return Math.min(0.92, value + Math.random() * 0.06);
}

function chooseBotAction(
  engine: TableState,
  player: PlayerState,
  available: AvailableActions,
): PlayerAction {
  const strength = botStrength(engine, player);
  const pot = engine.players.reduce((sum, p) => sum + p.totalContributed, 0);
  const raiseTo = () =>
    Math.min(
      available.maxRaiseTo,
      Math.max(
        available.minRaiseTo,
        Math.round(engine.currentBet + Math.max(engine.minRaise, pot * (0.35 + strength * 0.35))),
      ),
    );

  if (available.check) {
    if (available.raise && Math.random() < 0.12 + strength * 0.3) {
      return { type: 'raise', to: raiseTo() };
    }
    return { type: 'check' };
  }
  if (!available.call) return available.check ? { type: 'check' } : { type: 'fold' };

  const callRatio = available.callAmount / Math.max(1, player.stack);
  let threshold = 0.18 + callRatio * 0.55;
  if (available.callAmount <= engine.bigBlind * 2) threshold -= 0.12;
  if (strength < threshold) return { type: 'fold' };
  if (available.raise && strength > 0.7 && Math.random() < 0.4) {
    return { type: 'raise', to: raiseTo() };
  }
  return { type: 'call' };
}

interface BotMeta {
  id: string;
  name: string;
  avatar: string;
}

export interface RoomRuntime {
  id: string;
  name: string;
  hostId: string;
  hostName: string;
  kind: 'cash' | 'tournament';
  tournamentId: string | null;
  tournamentLevel: number | null;
  nextBlindUpAt: number | null;
  smallBlind: number;
  bigBlind: number;
  startingChips: number;
  maxPlayers: number;
  turnTimeoutSec: number;
  allowRebuy: boolean;
  isPrivate: boolean;
  passwordHash: string | null;
  createdAt: number;
  engine: TableState;
  seats: Map<string, SeatMeta>;
  bots: Map<string, BotMeta>;
  botSeq: number;
  /** socket.id -> userId for users watching without a seat. */
  spectators: Map<string, string>;
  turnTimer: NodeJS.Timeout | null;
  botTimer: NodeJS.Timeout | null;
  nextHandTimer: NodeJS.Timeout | null;
  autoNextAt: number | null;
  timeoutCounts: Map<string, number>;
  chatTimes: Map<string, number>;
  lastPersistedHand: number;
  closing: boolean;
}

interface RoomManagerDeps {
  pool: Pool;
  io: AppServer;
  hub: Hub;
  config: Config;
  points: PointsService;
}

function isHandActive(phase: TableState['phase']): boolean {
  return phase === 'preflop' || phase === 'flop' || phase === 'turn' || phase === 'river';
}

export class RoomManager {
  private rooms = new Map<string, RoomRuntime>();
  private pool: Pool;
  private io: AppServer;
  private hub: Hub;
  private config: Config;
  private points: PointsService;
  private blackjack: BlackjackManager | null = null;

  constructor(deps: RoomManagerDeps) {
    this.pool = deps.pool;
    this.io = deps.io;
    this.hub = deps.hub;
    this.config = deps.config;
    this.points = deps.points;
  }

  setBlackjackManager(manager: BlackjackManager): void {
    this.blackjack = manager;
    manager.setElsewhereChecker((userId) => this.findRoomByUser(userId) !== null);
    manager.setLobbyRoomsProvider(() => this.listPublicLobbyRooms());
  }

  async init(): Promise<void> {
    const res = await this.pool.query(
      `SELECT id, name, host_id, host_name, small_blind, big_blind, starting_chips, max_players,
              turn_timeout_sec, allow_rebuy, is_private, password_hash, created_at, kind, tournament_id
         FROM rooms WHERE status = 'open' AND game_type = 'holdem'`,
    );
    for (const row of res.rows) {
      const room = this.buildRuntime({
        id: row.id,
        name: row.name,
        hostId: row.host_id,
        hostName: row.host_name,
        smallBlind: row.small_blind,
        bigBlind: row.big_blind,
        startingChips: row.starting_chips,
        maxPlayers: row.max_players,
        turnTimeoutSec: row.turn_timeout_sec,
        allowRebuy: row.allow_rebuy,
        isPrivate: row.is_private,
        passwordHash: row.password_hash,
        createdAt: new Date(row.created_at).getTime(),
        kind: row.kind === 'tournament' ? 'tournament' : 'cash',
        tournamentId: row.tournament_id ?? null,
        tournamentLevel: row.kind === 'tournament' ? 1 : null,
        nextBlindUpAt: null,
      });
      this.rooms.set(room.id, room);
    }
  }

  private buildRuntime(data: {
    id: string;
    name: string;
    hostId: string;
    hostName: string;
    smallBlind: number;
    bigBlind: number;
    startingChips: number;
    maxPlayers: number;
    turnTimeoutSec: number;
    allowRebuy: boolean;
    isPrivate: boolean;
    passwordHash: string | null;
    createdAt: number;
    kind?: 'cash' | 'tournament';
    tournamentId?: string | null;
    tournamentLevel?: number | null;
    nextBlindUpAt?: number | null;
  }): RoomRuntime {
    const config: TableConfig = {
      roomId: data.id,
      smallBlind: data.smallBlind,
      bigBlind: data.bigBlind,
      startingChips: data.startingChips,
      maxPlayers: data.maxPlayers,
      turnTimeoutSec: data.turnTimeoutSec,
      allowRebuy: data.allowRebuy,
    };
    return {
      ...data,
      kind: data.kind ?? 'cash',
      tournamentId: data.tournamentId ?? null,
      tournamentLevel: data.tournamentLevel ?? null,
      nextBlindUpAt: data.nextBlindUpAt ?? null,
      engine: createTableState(config),
      seats: new Map(),
      bots: new Map(),
      botSeq: 0,
      spectators: new Map(),
      turnTimer: null,
      botTimer: null,
      nextHandTimer: null,
      autoNextAt: null,
      timeoutCounts: new Map(),
      chatTimes: new Map(),
      lastPersistedHand: 0,
      closing: false,
    };
  }

  // ---------- Public room info ----------

  getRuntime(roomId: string): RoomRuntime | undefined {
    return this.rooms.get(roomId);
  }

  private toSummary(room: RoomRuntime): RoomSummary {
    return {
      id: room.id,
      name: room.name,
      gameType: 'holdem',
      minBet: room.smallBlind,
      maxBet: room.bigBlind,
      smallBlind: room.smallBlind,
      bigBlind: room.bigBlind,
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
      kind: room.kind,
      tournamentId: room.tournamentId,
      createdAt: room.createdAt,
    };
  }

  listPublicRooms(): RoomSummary[] {
    return [...this.rooms.values()]
      .filter((r) => !r.isPrivate && !r.closing && r.kind === 'cash')
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((r) => this.toSummary(r));
  }

  listOnlineSeatedUsers(): OnlineUser[] {
    const out: OnlineUser[] = [...(this.blackjack?.listOnlineSeatedUsers() ?? [])];
    for (const room of this.rooms.values()) {
      if (room.closing) continue;
      for (const p of room.engine.players) {
        if (p.pendingLeave || room.bots.has(p.id)) continue;
        out.push({ userId: p.id, connected: !!p.connected && this.hub.socketsOf(p.id).length > 0 });
      }
    }
    return out;
  }

  listAllRooms(): RoomSummary[] {
    return [...this.rooms.values()].sort((a, b) => b.createdAt - a.createdAt).map((r) => this.toSummary(r));
  }

  getRoomSummary(roomId: string): RoomSummary | null {
    const room = this.rooms.get(roomId);
    return room ? this.toSummary(room) : null;
  }

  listPublicLobbyRooms(): RoomSummary[] {
    return [...this.listPublicRooms(), ...(this.blackjack?.listPublicRooms() ?? [])].sort(
      (a, b) => b.createdAt - a.createdAt,
    );
  }

  broadcastLobby(): void {
    this.io.to('lobby').emit('lobby:rooms', { rooms: this.listPublicLobbyRooms() });
  }

  // ---------- REST operations ----------

  async createRoom(
    host: { id: string; displayName: string },
    input: CreateRoomInput,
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
    const name = input.name?.trim() || `${host.displayName}的牌桌`;
    const passwordHash = input.isPrivate && input.password ? hashPassword(input.password) : null;
    const createdAt = Date.now();
    const kind = input.kind ?? 'cash';
    const tournamentId = input.tournamentId ?? null;
    await this.pool.query(
      `INSERT INTO rooms (id, name, host_id, host_name, small_blind, big_blind, starting_chips,
                          max_players, turn_timeout_sec, allow_rebuy, is_private, password_hash, status,
                          kind, tournament_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'open',$13,$14)`,
      [
        id,
        name,
        host.id,
        host.displayName,
        input.smallBlind,
        input.bigBlind,
        input.startingChips,
        input.maxPlayers,
        input.turnTimeoutSec,
        input.allowRebuy,
        input.isPrivate,
        passwordHash,
        kind,
        tournamentId,
      ],
    );
    const room = this.buildRuntime({
      id,
      name,
      hostId: host.id,
      hostName: host.displayName,
      smallBlind: input.smallBlind,
      bigBlind: input.bigBlind,
      startingChips: input.startingChips,
      maxPlayers: input.maxPlayers,
      turnTimeoutSec: input.turnTimeoutSec,
      allowRebuy: input.allowRebuy,
      isPrivate: input.isPrivate,
      passwordHash,
      createdAt,
      kind,
      tournamentId,
    });
    this.rooms.set(id, room);
    this.broadcastLobby();
    return this.toSummary(room);
  }

  private clearRoomTimers(room: RoomRuntime): void {
    if (room.turnTimer) {
      clearTimeout(room.turnTimer);
      room.turnTimer = null;
    }
    if (room.botTimer) {
      clearTimeout(room.botTimer);
      room.botTimer = null;
    }
    if (room.nextHandTimer) {
      clearTimeout(room.nextHandTimer);
      room.nextHandTimer = null;
    }
    room.autoNextAt = null;
  }

  /** Closes a room, refunding every seated player's remaining chips and notifying clients. */
  async closeRoom(room: RoomRuntime, reason: string): Promise<void> {
    if (room.closing) return;
    room.closing = true;
    this.clearRoomTimers(room);
    const engine = room.engine;
    const playerIds = engine.players.map((p) => p.id);
    const botIds = new Set(room.bots.keys());
    for (const p of [...engine.players]) {
      const amount = p.stack + p.totalContributed;
      removePlayerFromTable(engine, p.id);
      room.seats.delete(p.id);
      if (!botIds.has(p.id) && amount > 0 && room.kind !== 'tournament') {
        try {
          await applyWalletDelta(this.pool, p.id, amount, 'cash_out', room.id);
        } catch (err) {
          console.error(`[room ${room.id}] cash_out on close failed for ${p.id}`, err);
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
      console.error(`[room ${room.id}] failed to mark room closed in DB`, err);
    }
    this.broadcastLobby();
  }

  shutdown(): void {
    for (const room of this.rooms.values()) {
      this.clearRoomTimers(room);
    }
  }

  // ---------- Client state ----------

  private buildClientState(room: RoomRuntime, viewerId: string): ClientTableState {
    const engine = room.engine;
    const bySeat = new Map(engine.players.map((p) => [p.seatIndex, p]));
    const dealerPlayerId = engine.dealerSeat !== null ? bySeat.get(engine.dealerSeat)?.id ?? null : null;
    const viewerPlayer = engine.players.find((p) => p.id === viewerId) ?? null;
    const spectating = !viewerPlayer;
    const result = engine.result;
    const isRealShowdown = result ? result.showdown.filter((e) => !e.folded).length >= 2 : false;

    const pot =
      engine.phase === 'showdown' && result
        ? result.pots.reduce((sum, p) => sum + p.amount, 0)
        : engine.players.reduce((sum, p) => sum + p.totalContributed, 0);

    const players: ClientPlayer[] = engine.players.map((p) => {
      let holeCards: string[] | null = null;
      if (viewerPlayer && p.id === viewerId) {
        holeCards = [...p.holeCards];
      } else if (viewerPlayer && engine.phase === 'showdown' && result && !p.folded && isRealShowdown) {
        holeCards = [...p.holeCards];
      }
      return {
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        seatIndex: p.seatIndex,
        stack: p.stack,
        currentBet: p.currentBet,
        totalContributed: p.totalContributed,
        folded: p.folded,
        allIn: p.allIn,
        connected: p.connected,
        pendingLeave: p.pendingLeave,
        holeCards,
        handLabel: engine.phase === 'showdown' && !p.folded ? p.handLabel : null,
        lastActionLabel: p.lastActionLabel,
        isDealer: dealerPlayerId === p.id,
        isSmallBlind: engine.smallBlindPlayerId === p.id,
        isBigBlind: engine.bigBlindPlayerId === p.id,
        frame: room.seats.get(p.id)?.frame ?? null,
        title: room.seats.get(p.id)?.title ?? null,
        isBot: room.bots.has(p.id),
      };
    });

    const yourTurn =
      !!viewerPlayer && engine.currentTurnPlayerId === viewerId && isHandActive(engine.phase);
    const availableActions = yourTurn ? getAvailableActions(engine, viewerId) : null;

    let viewer: ClientTableState['viewer'] = null;
    if (viewerPlayer) {
      let bestHandLabel: string | null = null;
      if (
        !viewerPlayer.folded &&
        viewerPlayer.holeCards.length === 2 &&
        engine.communityCards.length >= 3
      ) {
        bestHandLabel = evaluateBestHand([...viewerPlayer.holeCards, ...engine.communityCards]).label;
      }
      viewer = {
        playerId: viewerId,
        holeCards: [...viewerPlayer.holeCards],
        bestHandLabel,
      };
    }

    let clientResult: ClientResult | null = null;
    if (result) {
      clientResult = {
        showdown: result.showdown.map((e) => ({
          playerId: e.playerId,
          name: e.name,
          holeCards:
            viewerPlayer && e.playerId === viewerId
              ? [...e.holeCards]
              : viewerPlayer && isRealShowdown && !e.folded
                ? [...e.holeCards]
                : [],
          handLabel: e.handLabel,
          won: e.won,
          folded: e.folded,
          isBot: room.bots.has(e.playerId),
        })),
        pots: result.pots.map((p) => ({ amount: p.amount, winners: [...p.winners] })),
        message: result.message,
      };
    }

    return {
      gameType: 'holdem',
      roomId: room.id,
      roomName: room.name,
      phase: engine.phase,
      handNumber: engine.handNumber,
      pot,
      currentBet: engine.currentBet,
      minRaise: engine.minRaise,
      smallBlind: engine.smallBlind,
      bigBlind: engine.bigBlind,
      communityCards: [...engine.communityCards],
      currentTurnPlayerId: engine.currentTurnPlayerId,
      turnDeadline: engine.turnDeadline,
      dealerPlayerId,
      smallBlindPlayerId: engine.smallBlindPlayerId,
      bigBlindPlayerId: engine.bigBlindPlayerId,
      maxPlayers: engine.maxPlayers,
      startingChips: engine.startingChips,
      allowRebuy: engine.allowRebuy,
      turnTimeoutSec: engine.turnTimeoutSec,
      autoNextAt: room.autoNextAt,
      hostId: room.hostId,
      hostName: room.hostName,
      kind: room.kind,
      tournamentId: room.tournamentId,
      tournamentLevel: room.tournamentLevel,
      nextBlindUpAt: room.nextBlindUpAt,
      players,
      spectating,
      spectatorCount: room.spectators.size,
      viewer,
      yourTurn,
      availableActions,
      result: clientResult,
      events: engine.handEvents.map((e) => ({ label: e.label, at: e.at, type: e.type })),
      serverNow: Date.now(),
    };
  }

  private broadcastState(room: RoomRuntime): void {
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

  private findRoomByUser(userId: string): RoomRuntime | null {
    for (const room of this.rooms.values()) {
      if (room.seats.has(userId)) return room;
    }
    return null;
  }

  private async removeSpectatorSocket(socket: AppSocket): Promise<void> {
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

  // ---------- Companion bots ----------

  private isCompanionBotRoom(room: RoomRuntime): boolean {
    return this.config.autoBotsEnabled && room.kind === 'cash' && !room.isPrivate;
  }

  private addCompanionBot(room: RoomRuntime): void {
    if (room.engine.players.length >= room.maxPlayers) return;
    const seq = room.botSeq++;
    const id = `bot:${room.id}:${seq}`;
    const usedNames = new Set([...room.bots.values()].map((b) => b.name));
    const name =
      COMPANION_BOT_NAMES.find((candidate) => !usedNames.has(candidate)) ??
      `电脑·陪练${seq + 1}`;
    const avatar =
      COMPANION_BOT_AVATARS[(seq + room.engine.players.length) % COMPANION_BOT_AVATARS.length];
    addPlayerToTable(room.engine, { id, name, avatar, stack: room.startingChips });
    room.seats.set(id, { userId: id, avatar, buyInTotal: 0, frame: null, title: null });
    room.bots.set(id, { id, name, avatar });
  }

  private removeAllCompanionBots(room: RoomRuntime): boolean {
    if (room.bots.size === 0 || isHandActive(room.engine.phase)) return false;
    this.clearBotTimer(room);
    for (const id of [...room.bots.keys()]) {
      removePlayerFromTable(room.engine, id);
      room.seats.delete(id);
      room.bots.delete(id);
      room.timeoutCounts.delete(id);
    }
    return true;
  }

  private syncCompanionBots(room: RoomRuntime): boolean {
    if (!this.isCompanionBotRoom(room)) return false;
    const humans = room.engine.players.filter((p) => !room.bots.has(p.id) && !p.pendingLeave);
    if (humans.length === 0) return this.removeAllCompanionBots(room);
    let changed = false;
    while (
      room.bots.size < COMPANION_BOT_MIN &&
      room.engine.players.length < room.maxPlayers
    ) {
      this.addCompanionBot(room);
      changed = true;
    }
    return changed;
  }

  private topUpCompanionBots(room: RoomRuntime): void {
    if (!this.isCompanionBotRoom(room)) return;
    for (const p of room.engine.players) {
      if (!room.bots.has(p.id)) continue;
      if (p.stack < room.bigBlind) {
        p.stack = room.startingChips;
        p.allIn = false;
      }
    }
  }

  private clearBotTimer(room: RoomRuntime): void {
    if (room.botTimer) {
      clearTimeout(room.botTimer);
      room.botTimer = null;
    }
  }

  private scheduleBotTurn(room: RoomRuntime): void {
    this.clearBotTimer(room);
    if (room.closing) return;
    const pid = room.engine.currentTurnPlayerId;
    if (!pid || !room.bots.has(pid) || !isHandActive(room.engine.phase)) return;
    const base = Math.max(10, this.config.botActionDelayMs || 900);
    const delay = base + Math.floor(Math.random() * base * 0.4);
    const timer = setTimeout(() => {
      room.botTimer = null;
      void this.performBotAction(room.id, pid).catch((err) => {
        console.error(`[room ${room.id}] bot action failed`, err);
      });
    }, delay);
    timer.unref?.();
    room.botTimer = timer;
  }

  private async performBotAction(roomId: string, botId: string): Promise<void> {
    const room = this.rooms.get(roomId);
    if (!room || room.closing || !isHandActive(room.engine.phase)) return;
    if (!room.bots.has(botId) || room.engine.currentTurnPlayerId !== botId) return;
    const player = room.engine.players.find((p) => p.id === botId);
    const available = getAvailableActions(room.engine, botId);
    if (!player || !available) return;
    const action = chooseBotAction(room.engine, player, available);
    let result = applyPlayerAction(room.engine, botId, action, Date.now());
    if (!result.ok) {
      const fallback: PlayerAction = available.check
        ? { type: 'check' }
        : available.call
          ? { type: 'call' }
          : { type: 'fold' };
      result = applyPlayerAction(room.engine, botId, fallback, Date.now());
    }
    if (!result.ok) {
      console.error(`[room ${roomId}] bot action rejected: ${result.error}`);
      return;
    }
    await this.afterEngineChange(room);
  }

  // ---------- Timers ----------

  private setTurnTimer(room: RoomRuntime): void {
    if (room.turnTimer) {
      clearTimeout(room.turnTimer);
      room.turnTimer = null;
    }
    const deadline = room.engine.turnDeadline;
    if (!deadline || !room.engine.currentTurnPlayerId) return;
    const delay = Math.max(0, deadline - Date.now()) + 15;
    const timer = setTimeout(() => {
      void this.onTurnTimeout(room.id);
    }, delay);
    timer.unref?.();
    room.turnTimer = timer;
  }

  private clearTurnTimer(room: RoomRuntime): void {
    if (room.turnTimer) {
      clearTimeout(room.turnTimer);
      room.turnTimer = null;
    }
  }

  private scheduleNextHand(room: RoomRuntime, delayMs: number): void {
    if (room.nextHandTimer || room.closing) return;
    if (!canStartHand(room.engine)) return;
    room.autoNextAt = Date.now() + delayMs;
    const timer = setTimeout(() => {
      room.nextHandTimer = null;
      if (!this.rooms.has(room.id) || room.closing) return;
      room.autoNextAt = null;
      void this.beginHand(room);
    }, delayMs);
    timer.unref?.();
    room.nextHandTimer = timer;
  }

  private cancelNextHand(room: RoomRuntime): void {
    if (room.nextHandTimer) {
      clearTimeout(room.nextHandTimer);
      room.nextHandTimer = null;
    }
    room.autoNextAt = null;
  }

  private ensureScheduled(room: RoomRuntime, delayMs = 2000): void {
    if (room.nextHandTimer || room.closing) return;
    if (room.engine.phase !== 'waiting' && room.engine.phase !== 'showdown') return;
    if (!canStartHand(room.engine)) return;
    this.scheduleNextHand(room, delayMs);
  }

  private async beginHand(room: RoomRuntime): Promise<{ ok: boolean; error?: string }> {
    if (room.closing || !this.rooms.has(room.id)) return { ok: false, error: '房间已关闭' };
    if (this.isRoomBusy(room)) return { ok: false, error: '牌局进行中' };
    this.topUpCompanionBots(room);
    if (!canStartHand(room.engine)) return { ok: false, error: '至少需要 2 名有筹码的玩家' };
    this.cancelNextHand(room);
    const now = Date.now();
    const res = startNewHand(room.engine, secureRng(), now);
    if (!res.ok) {
      this.ensureScheduled(room, 1500);
      this.broadcastState(room);
      return { ok: false, error: res.error ?? '无法开始牌局' };
    }
    if (room.engine.phase === 'showdown' && room.engine.result) {
      await this.finalizeHand(room);
      this.broadcastState(room);
      this.broadcastLobby();
      return { ok: true };
    }
    this.broadcastState(room);
    this.setTurnTimer(room);
    this.scheduleBotTurn(room);
    return { ok: true };
  }

  private isRoomBusy(room: RoomRuntime): boolean {
    return isHandActive(room.engine.phase) || room.closing;
  }

  private async onTurnTimeout(roomId: string): Promise<void> {
    const room = this.rooms.get(roomId);
    if (!room || room.closing) return;
    const engine = room.engine;
    const pid = engine.currentTurnPlayerId;
    if (!pid || !engine.turnDeadline) return;
    if (Date.now() + 5 < engine.turnDeadline) {
      this.setTurnTimer(room);
      return;
    }
    const available = getAvailableActions(engine, pid);
    if (!available) return;
    const player = engine.players.find((p) => p.id === pid);
    if (!player) return;
    const now = Date.now();
    const action: PlayerAction = available.check ? { type: 'check' } : { type: 'fold' };
    const res = applyPlayerAction(engine, pid, action, now);
    if (!res.ok) {
      console.error(`[room ${roomId}] auto action failed: ${res.error}`);
      return;
    }
    this.io.to(`room:${room.id}`).emit('table:toast', {
      message: `${player.name} 行动超时，自动${available.check ? '过牌' : '弃牌'}`,
      kind: 'info',
    });
    if (room.bots.has(pid)) {
      await this.afterEngineChange(room);
      return;
    }
    const count = (room.timeoutCounts.get(pid) ?? 0) + 1;
    room.timeoutCounts.set(pid, count);
    if (count >= this.config.afkTimeoutLimit) {
      room.timeoutCounts.delete(pid);
      // Notify the client explicitly and mark pending; afterEngineChange will persist the
      // hand and cash the player out once the hand is over (or auto-fold them if still active).
      this.io.to(`user:${pid}`).emit('table:kicked', {
        reason:
          room.kind === 'tournament'
            ? `连续 ${this.config.afkTimeoutLimit} 次超时未行动，已按淘汰处理`
            : `连续 ${this.config.afkTimeoutLimit} 次超时未行动，已自动离座`,
      });
      for (const s of this.hub.socketsOf(pid)) {
        s.leave(`room:${room.id}`);
      }
      player.pendingLeave = true;
      player.connected = false;
    }
    await this.afterEngineChange(room);
  }

  private autoFoldPending(room: RoomRuntime): void {
    const engine = room.engine;
    let guard = 0;
    while (guard++ < 20) {
      const pid = engine.currentTurnPlayerId;
      if (!pid) break;
      const p = engine.players.find((x) => x.id === pid);
      if (!p || !p.pendingLeave) break;
      const res = applyPlayerAction(engine, pid, { type: 'fold' }, Date.now());
      if (!res.ok) break;
    }
  }

  private async afterEngineChange(room: RoomRuntime): Promise<void> {
    if (room.closing) return;
    const engine = room.engine;
    this.autoFoldPending(room);
    if (engine.phase === 'showdown' && engine.result) {
      this.clearTurnTimer(room);
      await this.finalizeHand(room);
      this.broadcastState(room);
      this.broadcastLobby();
      return;
    }
    this.broadcastState(room);
    this.setTurnTimer(room);
    this.scheduleBotTurn(room);
  }

  // ---------- Hand finalization & settlement ----------

  private async finalizeHand(room: RoomRuntime): Promise<void> {
    const engine = room.engine;
    if (!engine.result) return;
    if (room.lastPersistedHand === engine.handNumber) return;
    room.lastPersistedHand = engine.handNumber;
    const result = engine.result;
    const handNumber = engine.handNumber;

    const participants = engine.players.filter((p) => engine.handStartStacks[p.id] !== undefined);
    const playerRecords = participants.map((p) => {
      const startStack = engine.handStartStacks[p.id] ?? p.stack;
      return {
        userId: p.id,
        name: p.name,
        holeCards: [...p.holeCards],
        folded: p.folded,
        startStack,
        endStack: p.stack,
        delta: result.playerDeltas[p.id] ?? p.stack - startStack,
        handLabel: p.handLabel,
        isBot: room.bots.has(p.id),
      };
    });

    try {
      await withTransaction(this.pool, async (client) => {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO hands (room_id, room_name, hand_number, community_cards, players, events, pots, message)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
          [
            room.id,
            room.name,
            handNumber,
            JSON.stringify(engine.communityCards),
            JSON.stringify(playerRecords),
            JSON.stringify(engine.handEvents),
            JSON.stringify(result.pots),
            result.message,
          ],
        );
        const handId = inserted.rows[0].id;
        for (const rec of playerRecords) {
          if (room.bots.has(rec.userId)) continue;
          await client.query(
            'INSERT INTO hand_participants (hand_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
            [handId, rec.userId],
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
          await this.points.awardHandResultTx(client, {
            handId: String(handId),
            userId: rec.userId,
            deltaChips: rec.delta,
          });
        }
      });
    } catch (err) {
      console.error(`[room ${room.id}] failed to persist hand #${handNumber}`, err);
    }

    if (room.kind === 'tournament' && room.tournamentId) {
      const snapshots = engine.players.map((p) => ({
        userId: p.id,
        stack: p.stack,
        pendingLeave: p.pendingLeave,
      }));
      if (this.onTournamentHand) {
        try {
          await this.onTournamentHand({
            roomId: room.id,
            tournamentId: room.tournamentId,
            players: snapshots,
          });
        } catch (err) {
          console.error(`[room ${room.id}] tournament hand hook failed`, err);
        }
      }
      this.broadcastLobby();
      if (this.rooms.has(room.id) && !room.closing) {
        if (canStartHand(engine)) {
          this.scheduleNextHand(room, this.config.autoNextHandMs);
        } else {
          this.cancelNextHand(room);
        }
      }
      return;
    }

    // Remove players who asked to leave (or were kicked) during the hand.
    for (const p of [...engine.players]) {
      if (p.pendingLeave) {
        await this.cashOutAndRemoveSeated(room, p.id);
        this.io.to(`room:${room.id}`).emit('table:toast', {
          message: `${p.name} 已离桌`,
          kind: 'info',
        });
      }
    }
    this.syncCompanionBots(room);
    this.topUpCompanionBots(room);
    this.broadcastLobby();

    if (canStartHand(engine)) {
      this.scheduleNextHand(room, this.config.autoNextHandMs);
    } else {
      this.cancelNextHand(room);
    }
  }

  private async cashOutAndRemoveSeated(room: RoomRuntime, userId: string): Promise<void> {
    const engine = room.engine;
    const p = engine.players.find((x) => x.id === userId);
    if (!p) {
      room.seats.delete(userId);
      return;
    }
    const isBot = room.bots.has(userId);
    const amount = p.stack + p.totalContributed;
    removePlayerFromTable(engine, userId);
    room.seats.delete(userId);
    room.bots.delete(userId);
    room.timeoutCounts.delete(userId);
    if (!isBot && amount > 0 && room.kind !== 'tournament') {
      try {
        await applyWalletDelta(this.pool, userId, amount, 'cash_out', room.id);
      } catch (err) {
        console.error(`[room ${room.id}] cash_out failed for ${userId}`, err);
      }
    }
  }

  private afterRemoval(room: RoomRuntime): void {
    if (room.closing) return;
    this.syncCompanionBots(room);
    if (!canStartHand(room.engine)) {
      this.cancelNextHand(room);
    } else if (room.engine.phase === 'waiting' || room.engine.phase === 'showdown') {
      this.ensureScheduled(room, 2000);
    }
    this.broadcastState(room);
    this.broadcastLobby();
  }

  /**
   * Removes a user from a room (used for leave, AFK kick, ban, etc.) and notifies
   * their clients with an explicit `table:kicked` so the UI always leaves the table.
   */
  private async forceRemoveUserFromRoom(room: RoomRuntime, userId: string, reason: string): Promise<void> {
    const engine = room.engine;
    this.io.to(`user:${userId}`).emit('table:kicked', { reason });
    for (const s of this.hub.socketsOf(userId)) {
      s.leave(`room:${room.id}`);
    }
    const p = engine.players.find((x) => x.id === userId);
    if (!p) {
      room.seats.delete(userId);
      this.broadcastState(room);
      return;
    }
    p.pendingLeave = true;
    p.connected = false;
    if (isHandActive(engine.phase)) {
      this.autoFoldPending(room);
      await this.afterEngineChange(room);
    } else {
      await this.cashOutAndRemoveSeated(room, userId);
      this.afterRemoval(room);
    }
  }

  async handleUserBanned(userId: string): Promise<void> {
    const room = this.findRoomByUser(userId);
    if (room) {
      await this.forceRemoveUserFromRoom(room, userId, '账号已被封禁');
    }
    await this.blackjack?.handleUserBanned(userId);
    this.hub.disconnectUser(userId);
  }

  // ---------- Tournament helpers ----------

  private onTournamentHand?: (info: {
    roomId: string;
    tournamentId: string;
    players: Array<{ userId: string; stack: number; pendingLeave: boolean }>;
  }) => Promise<void> | void;

  setTournamentHandHandler(
    handler: (info: {
      roomId: string;
      tournamentId: string;
      players: Array<{ userId: string; stack: number; pendingLeave: boolean }>;
    }) => Promise<void> | void,
  ): void {
    this.onTournamentHand = handler;
  }

  async seatTournamentEntries(
    roomId: string,
    entries: Array<{
      userId: string;
      displayName: string;
      avatar: string;
      frame: string | null;
      title: string | null;
    }>,
  ): Promise<void> {
    const room = this.rooms.get(roomId);
    if (!room || room.kind !== 'tournament') throw new Error('赛事房间不存在');
    for (const entry of entries) {
      if (room.engine.players.some((p) => p.id === entry.userId)) continue;
      addPlayerToTable(room.engine, {
        id: entry.userId,
        name: entry.displayName,
        avatar: entry.avatar,
        stack: room.startingChips,
      });
      room.seats.set(entry.userId, {
        userId: entry.userId,
        avatar: entry.avatar,
        buyInTotal: 0,
        frame: entry.frame,
        title: entry.title,
      });
    }
    this.broadcastState(room);
  }

  async startTournamentRoomHand(roomId: string): Promise<{ ok: boolean; error?: string }> {
    const room = this.rooms.get(roomId);
    if (!room || room.kind !== 'tournament') return { ok: false, error: '赛事房间不存在' };
    return this.beginHand(room);
  }

  removeTournamentPlayer(roomId: string, userId: string, reason: string): void {
    const room = this.rooms.get(roomId);
    if (!room || room.closing) return;
    const player = room.engine.players.find((p) => p.id === userId);
    this.io.to(`user:${userId}`).emit('table:kicked', { reason });
    for (const s of this.hub.socketsOf(userId)) {
      s.leave(`room:${room.id}`);
    }
    if (!player) {
      room.seats.delete(userId);
      this.broadcastState(room);
      return;
    }
    removePlayerFromTable(room.engine, userId);
    room.seats.delete(userId);
    room.timeoutCounts.delete(userId);
    room.chatTimes.delete(userId);
    if (room.engine.currentTurnPlayerId === userId) {
      this.autoFoldPending(room);
    }
    this.broadcastState(room);
    this.broadcastLobby();
  }

  notifyRoom(roomId: string, payload: { message: string; kind: 'info' | 'success' | 'error' }): void {
    this.io.to(`room:${roomId}`).emit('table:toast', payload);
  }

  setRoomBlinds(
    roomId: string,
    smallBlind: number,
    bigBlind: number,
    level: number,
    nextBlindUpAt: number | null,
  ): boolean {
    const room = this.rooms.get(roomId);
    if (!room || room.closing) return false;
    if (isHandActive(room.engine.phase)) return false;
    room.smallBlind = smallBlind;
    room.bigBlind = bigBlind;
    room.engine.smallBlind = smallBlind;
    room.engine.bigBlind = bigBlind;
    room.engine.minRaise = bigBlind;
    room.tournamentLevel = level;
    room.nextBlindUpAt = nextBlindUpAt;
    this.broadcastState(room);
    return true;
  }

  // ---------- Socket handlers ----------

  handleSocket(socket: AppSocket): void {
    socket.on('table:join', (payload, ack) => {
      void this.handleJoin(socket, payload ?? ({} as never), ack).catch((err) => {
        console.error('[table:join] error', err);
        this.fail(socket, ack, '入座失败，请稍后重试');
      });
    });
    socket.on('table:spectate', (payload, ack) => {
      void this.handleSpectate(socket, payload ?? ({} as never), ack).catch((err) => {
        console.error('[table:spectate] error', err);
        this.fail(socket, ack, '观战失败，请稍后重试');
      });
    });
    socket.on('table:leave', (_payload, ack) => {
      void this.handleLeave(socket, ack).catch((err) => {
        console.error('[table:leave] error', err);
        this.fail(socket, ack, '离桌失败，请稍后重试');
      });
    });
    socket.on('table:start', (payload, ack) => {
      void this.handleStart(socket, payload ?? ({} as never), ack).catch((err) => {
        console.error('[table:start] error', err);
        this.fail(socket, ack, '开始牌局失败，请稍后重试');
      });
    });
    socket.on('table:action', (payload, ack) => {
      void this.handleAction(socket, payload, ack).catch((err) => {
        console.error('[table:action] error', err);
        this.fail(socket, ack, '操作失败，请稍后重试');
      });
    });
    socket.on('table:rebuy', (_payload, ack) => {
      void this.handleRebuy(socket, ack).catch((err) => {
        console.error('[table:rebuy] error', err);
        this.fail(socket, ack, '补码失败，请稍后重试');
      });
    });
    socket.on('table:chat', (payload, ack) => {
      try {
        this.handleChat(socket, payload ?? { text: '' }, ack);
      } catch (err) {
        console.error('[table:chat] error', err);
        this.fail(socket, ack, '发送消息失败');
      }
    });
  }

  private fail(socket: AppSocket, ack: ((res: { ok: boolean; error?: string }) => void) | undefined, message: string): void {
    if (typeof ack === 'function') ack({ ok: false, error: message });
    socket.emit('table:error', { message });
  }

  private leaveAllRoomChannels(socket: AppSocket): void {
    for (const channel of socket.rooms) {
      if (channel.startsWith('room:')) socket.leave(channel);
    }
  }

  updateUserEquipment(userId: string, equipped: { frame: string | null; title: string | null }): void {
    this.blackjack?.updateUserEquipment(userId, equipped);
    const room = this.findRoomByUser(userId);
    if (!room) return;
    const meta = room.seats.get(userId);
    if (!meta) return;
    meta.frame = equipped.frame;
    meta.title = equipped.title;
    this.broadcastState(room);
  }

  updateUserProfile(userId: string, profile: { displayName?: string; avatar?: string }): void {
    this.blackjack?.updateUserProfile(userId, profile);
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

  private ok(ack: ((res: { ok: boolean; error?: string }) => void) | undefined): void {
    if (typeof ack === 'function') ack({ ok: true });
  }

  onSocketDisconnect(socket: AppSocket): void {
    const userId = socket.data.user?.id;
    if (!userId) return;
    this.blackjack?.onSocketDisconnect(socket);
    void this.removeSpectatorSocket(socket).catch((err) => {
      console.error('[table:spectate] cleanup on disconnect failed', err);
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

  private async handleJoin(
    socket: AppSocket,
    payload: { roomId?: string; buyIn?: number; password?: string },
    ack?: (res: { ok: boolean; error?: string }) => void,
  ): Promise<void> {
    const user = socket.data.user;
    if (!user) return this.fail(socket, ack, '请先登录');
    const roomId = typeof payload.roomId === 'string' ? payload.roomId.trim().toUpperCase() : '';
    if (!roomId) return this.fail(socket, ack, '缺少房间号');
    if (this.blackjack?.getRuntime(roomId)) {
      return this.blackjack.join(socket, payload, ack);
    }
    const room = this.rooms.get(roomId);
    if (!room || room.closing) return this.fail(socket, ack, '房间不存在或已关闭');

    const existing = room.engine.players.find((p) => p.id === user.id);
    if (existing || room.seats.has(user.id)) {
      if (existing?.pendingLeave) {
        return this.fail(socket, ack, '正在离桌结算中，请稍后再试');
      }
      if (existing) {
        existing.connected = true;
        socket.join(`room:${room.id}`);
        this.broadcastState(room);
        this.ok(ack);
        return;
      }
      room.seats.delete(user.id);
    }

    if (room.kind === 'tournament') {
      return this.fail(socket, ack, '锦标赛牌桌仅限参赛玩家入座');
    }
    if (this.findRoomByUser(user.id) || this.blackjack?.findRoomByUser(user.id)) {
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
    if (!Number.isInteger(buyIn) || buyIn < room.bigBlind || buyIn > room.startingChips) {
      return this.fail(socket, ack, `带入筹码需为 ${room.bigBlind} 至 ${room.startingChips} 的整数`);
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
      // use default avatar
    }

    try {
      await applyWalletDelta(this.pool, user.id, -buyIn, 'buy_in', room.id);
    } catch (err) {
      if (err instanceof InsufficientFundsError) {
        return this.fail(socket, ack, '筹码余额不足，无法买入');
      }
      console.error('[table:join] wallet deduct failed', err);
      return this.fail(socket, ack, '扣款失败，请稍后重试');
    }

    try {
      addPlayerToTable(room.engine, {
        id: user.id,
        name: user.name,
        avatar,
        stack: buyIn,
      });
    } catch (err) {
      try {
        await applyWalletDelta(this.pool, user.id, buyIn, 'refund', room.id);
      } catch (refundErr) {
        console.error('[table:join] refund failed after seat error', refundErr);
      }
      return this.fail(socket, ack, err instanceof Error ? err.message : '入座失败');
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

  private async handleSpectate(
    socket: AppSocket,
    payload: { roomId?: string },
    ack?: (res: { ok: boolean; error?: string }) => void,
  ): Promise<void> {
    const user = socket.data.user;
    if (!user) return this.fail(socket, ack, '请先登录');
    const roomId = typeof payload.roomId === 'string' ? payload.roomId.trim().toUpperCase() : '';
    if (!roomId) return this.fail(socket, ack, '缺少房间号');
    if (this.blackjack?.getRuntime(roomId)) {
      return this.blackjack.spectate(socket, payload, ack);
    }
    const room = this.rooms.get(roomId);
    if (!room || room.closing) return this.fail(socket, ack, '房间不存在或已关闭');
    if (room.kind !== 'cash' || room.isPrivate) {
      return this.fail(socket, ack, '仅公开现金牌桌支持观战');
    }
    if (this.findRoomByUser(user.id) || this.blackjack?.findRoomByUser(user.id)) {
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

  private async handleLeave(
    socket: AppSocket,
    ack?: (res: { ok: boolean; error?: string }) => void,
  ): Promise<void> {
    const user = socket.data.user;
    if (!user) return this.fail(socket, ack, '请先登录');
    await this.removeSpectatorSocket(socket);
    if (this.blackjack?.findRoomByUser(user.id)) {
      return this.blackjack.leave(socket, ack);
    }
    await this.blackjack?.removeSpectatorSocket(socket);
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
    if (room.kind === 'tournament') {
      return this.fail(socket, ack, '锦标赛进行中无法主动离桌，请完成比赛或等待淘汰');
    }
    if (isHandActive(room.engine.phase)) {
      p.pendingLeave = true;
      p.connected = false;
      await socket.leave(`room:${room.id}`);
      this.io.to(`room:${room.id}`).emit('table:toast', {
        message: `${p.name} 申请离桌，本手结束后离开`,
        kind: 'info',
      });
      this.autoFoldPending(room);
      await this.afterEngineChange(room);
      this.ok(ack);
      return;
    }
    // waiting or showdown: leave immediately
    await socket.leave(`room:${room.id}`);
    await this.cashOutAndRemoveSeated(room, user.id);
    this.io.to(`room:${room.id}`).emit('table:toast', {
      message: `${p.name} 已离桌`,
      kind: 'info',
    });
    this.afterRemoval(room);
    this.ok(ack);
  }

  private async handleStart(
    socket: AppSocket,
    payload: { roomId?: string },
    ack?: (res: { ok: boolean; error?: string }) => void,
  ): Promise<void> {
    const user = socket.data.user;
    if (!user) return this.fail(socket, ack, '请先登录');
    if (this.blackjack?.findRoomByUser(user.id)) {
      return this.blackjack.start(socket, payload, ack);
    }
    const room = this.findRoomByUser(user.id);
    if (!room) return this.fail(socket, ack, '请先入座');
    if (payload.roomId && payload.roomId.toUpperCase() !== room.id) {
      return this.fail(socket, ack, '房间号不匹配');
    }
    if (isHandActive(room.engine.phase)) {
      return this.fail(socket, ack, '牌局进行中');
    }
    if (!canStartHand(room.engine)) {
      return this.fail(socket, ack, '至少需要 2 名有筹码的玩家');
    }
    const res = await this.beginHand(room);
    if (!res.ok) return this.fail(socket, ack, res.error ?? '无法开始牌局');
    this.ok(ack);
  }

  private async handleAction(
    socket: AppSocket,
    payload: { action?: { type?: string; to?: number; amount?: number } },
    ack?: (res: { ok: boolean; error?: string }) => void,
  ): Promise<void> {
    const user = socket.data.user;
    if (!user) return this.fail(socket, ack, '请先登录');
    if (this.blackjack?.findRoomByUser(user.id)) {
      return this.blackjack.action(socket, payload as never, ack);
    }
    const room = this.findRoomByUser(user.id);
    if (!room) return this.fail(socket, ack, '你不在牌桌中');
    const p = room.engine.players.find((x) => x.id === user.id);
    if (!p) return this.fail(socket, ack, '你不在牌桌中');
    if (p.pendingLeave) return this.fail(socket, ack, '你已申请离桌');
    const action = payload?.action;
    if (!action || typeof action.type !== 'string') return this.fail(socket, ack, '无效操作');
    if (!['fold', 'check', 'call', 'raise'].includes(action.type)) {
      return this.fail(socket, ack, '未知操作');
    }
    if (room.engine.currentTurnPlayerId !== user.id) {
      return this.fail(socket, ack, '还没轮到你行动');
    }
    let engineAction: PlayerAction;
    if (action.type === 'raise') {
      if (typeof action.to !== 'number' || !Number.isFinite(action.to)) {
        return this.fail(socket, ack, '加注金额无效');
      }
      const available = getAvailableActions(room.engine, user.id);
      if (!available) return this.fail(socket, ack, '当前无法行动');
      const to = Math.min(Math.floor(action.to), available.maxRaiseTo);
      engineAction = { type: 'raise', to };
    } else {
      engineAction = { type: action.type as 'fold' | 'check' | 'call' };
    }
    const res = applyPlayerAction(room.engine, user.id, engineAction, Date.now());
    if (!res.ok) return this.fail(socket, ack, res.error ?? '操作失败');
    room.timeoutCounts.delete(user.id);
    await this.afterEngineChange(room);
    this.ok(ack);
  }

  private async handleRebuy(
    socket: AppSocket,
    ack?: (res: { ok: boolean; error?: string }) => void,
  ): Promise<void> {
    const user = socket.data.user;
    if (!user) return this.fail(socket, ack, '请先登录');
    if (this.blackjack?.findRoomByUser(user.id)) {
      return this.blackjack.rebuy(socket, ack);
    }
    const room = this.findRoomByUser(user.id);
    if (!room) return this.fail(socket, ack, '你不在牌桌中');
    const p = room.engine.players.find((x) => x.id === user.id);
    if (!p) return this.fail(socket, ack, '你不在牌桌中');
    if (room.kind === 'tournament') return this.fail(socket, ack, '锦标赛不支持补码');
    if (!room.allowRebuy) return this.fail(socket, ack, '本桌不允许补码');
    if (isHandActive(room.engine.phase)) {
      return this.fail(socket, ack, '牌局进行中无法补码，请在本手结束后补码');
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
      console.error('[table:rebuy] wallet deduct failed', err);
      return this.fail(socket, ack, '扣款失败，请稍后重试');
    }
    p.stack += need;
    p.allIn = false;
    const meta = room.seats.get(user.id);
    if (meta) meta.buyInTotal += need;
    this.io.to(`room:${room.id}`).emit('table:toast', {
      message: `${p.name} 补码 ${need} 筹码`,
      kind: 'success',
    });
    this.ensureScheduled(room, 1500);
    this.broadcastState(room);
    this.ok(ack);
  }

  private handleChat(
    socket: AppSocket,
    payload: { text?: string },
    ack?: (res: { ok: boolean; error?: string }) => void,
  ): void {
    const user = socket.data.user;
    if (!user) return this.fail(socket, ack, '请先登录');
    if (this.blackjack?.findRoomByUser(user.id)) {
      return this.blackjack.chat(socket, payload, ack);
    }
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
