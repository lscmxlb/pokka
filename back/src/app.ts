import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import { Server } from 'socket.io';
import { randomUUID } from 'node:crypto';
import { z, ZodError } from 'zod';
import type {
  AdminOverview,
  AdminUserRow,
  AuthResponse,
  ItemDefinition,
  ItemType,
  ClientToServerEvents,
  HandDetail,
  HandSummary,
  InterServerEvents,
  PlayerStats,
  PointsEntry,
  PointsRules,
  PublicUser,
  RankingPeriod,
  RankingResponse,
  ServerToClientEvents,
  SocketData,
  WalletEntry,
} from '@poker/protocol';
import { loadConfig, type Config } from './config';
import { createPool, type Pool } from './db';
import { HttpError } from './errors';
import { Hub, type AppServer } from './hub';
import { createKv } from './kv';
import { PointsService } from './points';
import { RoomManager, type CreateRoomInput } from './roomManager';
import { generateOtp, sha256, signToken, verifyToken } from './security';

export interface DbUser {
  id: string;
  kind: 'guest' | 'registered';
  identifier: string | null;
  displayName: string;
  avatar: string;
  role: 'player' | 'admin';
  banned: boolean;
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

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: DbUser;
  }
}

export const AVATARS = ['spade', 'heart', 'club', 'diamond', 'crown', 'star', 'ace'];

interface UserRow {
  id: string;
  kind: 'guest' | 'registered';
  identifier: string | null;
  display_name: string;
  avatar: string;
  role: 'player' | 'admin';
  banned: boolean;
  balance: string;
  points: string;
  level: number;
  online_seconds: string;
  equipped_frame: string | null;
  equipped_title: string | null;
  equipped_theme: string | null;
  created_at: Date | string;
}

function mapUserRow(row: UserRow, levelName: string): PublicUser {
  return {
    id: row.id,
    kind: row.kind,
    identifier: row.identifier,
    displayName: row.display_name,
    avatar: row.avatar,
    role: row.role,
    balance: Number(row.balance),
    points: Number(row.points),
    level: row.level,
    levelName,
    onlineSeconds: Number(row.online_seconds ?? 0),
    equippedFrame: row.equipped_frame ?? null,
    equippedTitle: row.equipped_title ?? null,
    equippedTheme: row.equipped_theme ?? null,
    createdAt: new Date(row.created_at).getTime(),
  };
}

function mapDbUser(row: UserRow, levelName: string): DbUser {
  return {
    ...mapUserRow(row, levelName),
    banned: row.banned,
  };
}

function normalizeIdentifier(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.includes('@')) {
    const email = trimmed.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 100) {
      throw new HttpError(400, '请输入正确的邮箱地址');
    }
    return email;
  }
  if (!/^\d{5,20}$/.test(trimmed)) {
    throw new HttpError(400, '请输入正确的手机号或邮箱');
  }
  return trimmed;
}

function randomAvatar(): string {
  return AVATARS[Math.floor(Math.random() * AVATARS.length)];
}

export interface CreateAppOptions {
  config?: Partial<Config>;
  pool?: Pool;
}

export interface AppContext {
  app: FastifyInstance;
  io: AppServer;
  hub: Hub;
  manager: RoomManager;
  points: PointsService;
  pool: Pool;
  config: Config;
  listen(port?: number, host?: string): Promise<string>;
  close(): Promise<void>;
}

const displayNameSchema = z
  .string()
  .trim()
  .min(1, '昵称不能为空')
  .max(20, '昵称最多 20 个字符');

const identifierSchema = z.string().min(3, '请输入手机号或邮箱').max(100);

export async function createApp(options: CreateAppOptions = {}): Promise<AppContext> {
  const config = loadConfig(options.config);
  const pool = options.pool ?? createPool(config.databaseUrl);
  const ownsPool = !options.pool;
  const kv = createKv(config.redisUrl);
  await kv.connect();

  const app = Fastify({ logger: false });
  await app.register(cors, { origin: true });

  const io: AppServer = new Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>(
    app.server,
    { cors: { origin: true } },
  );
  const hub = new Hub(io);
  const points = new PointsService(pool, { onlineTickMs: config.onlineTickMs });
  await points.init();
  const manager = new RoomManager({ pool, io, hub, config, points });
  await manager.init();
  points.startOnlineTracking(() => manager.listOnlineSeatedUsers());

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) {
      return reply.status(err.status).send({ error: err.message });
    }
    if (err instanceof ZodError) {
      const issue = err.issues[0];
      return reply.status(400).send({
        error: `参数错误：${issue.path.join('.') || '请求'} ${issue.message}`,
      });
    }
    const statusCode = (err as { statusCode?: number }).statusCode;
    if (statusCode === 400) {
      return reply.status(400).send({ error: '请求格式错误' });
    }
    console.error('[server] unhandled error', err);
    return reply.status(500).send({ error: '服务器内部错误' });
  });

  app.setNotFoundHandler((_req, reply) => {
    return reply.status(404).send({ error: '接口不存在' });
  });

  // ---------- Authentication hook ----------
  app.addHook('preHandler', async (req: FastifyRequest) => {
    const path = req.url.split('?')[0];
    const method = req.method;
    if (method === 'OPTIONS') return;
    if (path === '/api/health' || path.startsWith('/api/auth/')) return;
    if (!path.startsWith('/api/')) return;
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      throw new HttpError(401, '请先登录');
    }
    const payload = verifyToken(header.slice(7), config.jwtSecret);
    if (!payload) throw new HttpError(401, '登录已过期，请重新登录');
    const res = await pool.query<UserRow>(
      `SELECT id, kind, identifier, display_name, avatar, role, banned, balance, points, level, online_seconds, equipped_frame, equipped_title, equipped_theme, created_at
         FROM users WHERE id = $1`,
      [payload.sub],
    );
    const row = res.rows[0];
    if (!row) throw new HttpError(401, '用户不存在，请重新登录');
    if (row.banned) throw new HttpError(403, '账号已被封禁');
    req.authUser = mapDbUser(row, points.levelName(row.level));
  });

  function issueAuth(row: UserRow): AuthResponse {
    const user = mapUserRow(row, points.levelName(row.level));
    const token = signToken({ sub: row.id, role: row.role, name: row.display_name }, config.jwtSecret, config.jwtExpiresIn);
    return { token, user };
  }

  function assertAdmin(req: FastifyRequest): DbUser {
    const user = req.authUser;
    if (!user) throw new HttpError(401, '请先登录');
    if (user.role !== 'admin') throw new HttpError(403, '需要管理员权限');
    return user;
  }

  async function fetchUser(userId: string): Promise<UserRow> {
    const res = await pool.query<UserRow>(
      `SELECT id, kind, identifier, display_name, avatar, role, banned, balance, points, level, online_seconds, equipped_frame, equipped_title, equipped_theme, created_at
         FROM users WHERE id = $1`,
      [userId],
    );
    if (!res.rows[0]) throw new HttpError(404, '用户不存在');
    return res.rows[0];
  }

  // ---------- Health ----------
  app.get('/api/health', async () => ({ ok: true, time: Date.now() }));

  // ---------- Auth ----------
  app.post('/api/auth/guest', async (req) => {
    const body = z.object({ displayName: displayNameSchema }).parse(req.body);
    const id = randomUUID();
    const res = await pool.query<UserRow>(
      `INSERT INTO users (id, kind, identifier, display_name, avatar, role, balance)
       VALUES ($1, 'guest', NULL, $2, $3, 'player', $4)
       RETURNING id, kind, identifier, display_name, avatar, role, banned, balance, points, level, online_seconds, equipped_frame, equipped_title, equipped_theme, created_at`,
      [id, body.displayName, randomAvatar(), config.startingChips],
    );
    return issueAuth(res.rows[0]);
  });

  app.post('/api/auth/request-otp', async (req) => {
    const body = z.object({ identifier: identifierSchema }).parse(req.body);
    const identifier = normalizeIdentifier(body.identifier);
    const allowed = await kv.setNx(`otp:rl:${identifier}`, '1', config.otpRateLimitSec);
    if (!allowed) {
      throw new HttpError(429, `发送过于频繁，请 ${config.otpRateLimitSec} 秒后再试`);
    }
    const code = generateOtp();
    const codeHash = sha256(`${identifier}:${code}`);
    await pool.query(
      `INSERT INTO otp_codes (identifier, code_hash, expires_at, created_at)
       VALUES ($1, $2, NOW() + ($3 * INTERVAL '1 second'), NOW())
       ON CONFLICT (identifier) DO UPDATE SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at, created_at = NOW()`,
      [identifier, codeHash, config.otpTtlSec],
    );
    return config.allowOtpDev ? { ok: true, devCode: code } : { ok: true };
  });

  app.post('/api/auth/verify-otp', async (req) => {
    const body = z
      .object({
        identifier: identifierSchema,
        code: z.string().trim().regex(/^\d{6}$/, '验证码为 6 位数字'),
        displayName: displayNameSchema.optional(),
      })
      .parse(req.body);
    const identifier = normalizeIdentifier(body.identifier);
    const otpRes = await pool.query<{ code_hash: string; expires_at: Date; expired: boolean }>(
      `SELECT code_hash, expires_at, (expires_at < NOW()) AS expired FROM otp_codes WHERE identifier = $1`,
      [identifier],
    );
    const otp = otpRes.rows[0];
    if (!otp || otp.expired) throw new HttpError(400, '验证码错误或已过期');
    const expected = sha256(`${identifier}:${body.code}`);
    if (otp.code_hash !== expected) throw new HttpError(400, '验证码错误或已过期');
    await pool.query('DELETE FROM otp_codes WHERE identifier = $1', [identifier]);

    const isAdmin = config.adminIdentifiers.includes(identifier.toLowerCase());
    const existing = await pool.query<UserRow>(
      `SELECT id, kind, identifier, display_name, avatar, role, banned, balance, points, level, online_seconds, equipped_frame, equipped_title, equipped_theme, created_at
         FROM users WHERE identifier = $1`,
      [identifier],
    );
    let row: UserRow;
    if (existing.rows[0]) {
      const role = isAdmin ? 'admin' : existing.rows[0].role;
      const displayName = body.displayName ?? existing.rows[0].display_name;
      const updated = await pool.query<UserRow>(
        `UPDATE users SET role = $1, display_name = $2 WHERE id = $3
         RETURNING id, kind, identifier, display_name, avatar, role, banned, balance, points, level, online_seconds, equipped_frame, equipped_title, equipped_theme, created_at`,
        [role, displayName, existing.rows[0].id],
      );
      row = updated.rows[0];
    } else {
      const namePart = identifier.includes('@')
        ? identifier.split('@')[0].replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 8)
        : identifier.slice(-4);
      const displayName = body.displayName ?? `玩家${namePart || identifier.slice(-4)}`;
      const inserted = await pool.query<UserRow>(
        `INSERT INTO users (id, kind, identifier, display_name, avatar, role, balance)
         VALUES ($1, 'registered', $2, $3, $4, $5, $6)
         RETURNING id, kind, identifier, display_name, avatar, role, banned, balance, points, level, online_seconds, equipped_frame, equipped_title, equipped_theme, created_at`,
        [randomUUID(), identifier, displayName, randomAvatar(), isAdmin ? 'admin' : 'player', config.startingChips],
      );
      row = inserted.rows[0];
    }
    if (row.banned) throw new HttpError(403, '账号已被封禁');
    return issueAuth(row);
  });

  // ---------- Me ----------
  app.get('/api/me', async (req) => {
    const row = await fetchUser(req.authUser!.id);
    return { user: mapDbUser(row, points.levelName(row.level)) };
  });

  app.patch('/api/me', async (req) => {
    const body = z
      .object({
        displayName: displayNameSchema.optional(),
        avatar: z.enum(AVATARS as [string, ...string[]]).optional(),
      })
      .parse(req.body);
    if (body.displayName === undefined && body.avatar === undefined) {
      throw new HttpError(400, '没有需要修改的内容');
    }
    const sets: string[] = [];
    const params: unknown[] = [];
    if (body.displayName !== undefined) {
      params.push(body.displayName);
      sets.push(`display_name = $${params.length}`);
    }
    if (body.avatar !== undefined) {
      params.push(body.avatar);
      sets.push(`avatar = $${params.length}`);
    }
    params.push(req.authUser!.id);
    const res = await pool.query<UserRow>(
      `UPDATE users SET ${sets.join(', ')} WHERE id = $${params.length}
       RETURNING id, kind, identifier, display_name, avatar, role, banned, balance, points, level, online_seconds, equipped_frame, equipped_title, equipped_theme, created_at`,
      params,
    );
    manager.updateUserProfile(req.authUser!.id, body);
    return { user: mapDbUser(res.rows[0], points.levelName(res.rows[0].level)) };
  });

  // ---------- Wallet ----------
  app.get('/api/wallet/ledger', async (req) => {
    const query = req.query as { limit?: string };
    const parsed = Number(query.limit ?? 50);
    const limit = Number.isFinite(parsed) ? Math.min(Math.max(Math.floor(parsed), 1), 200) : 50;
    const res = await pool.query<{
      id: string;
      delta: string;
      balance_after: string;
      reason: string;
      ref_id: string | null;
      created_at: Date;
    }>(
      `SELECT id, delta, balance_after, reason, ref_id, created_at
         FROM wallet_ledger WHERE user_id = $1 ORDER BY id DESC LIMIT $2`,
      [req.authUser!.id, limit],
    );
    const entries: WalletEntry[] = res.rows.map((r) => ({
      id: Number(r.id),
      delta: Number(r.delta),
      balanceAfter: Number(r.balance_after),
      reason: r.reason,
      refId: r.ref_id,
      createdAt: new Date(r.created_at).getTime(),
    }));
    const userRow = await fetchUser(req.authUser!.id);
    return { balance: Number(userRow.balance), entries };
  });

  // ---------- Settings (public) ----------
  app.get('/api/settings', async () => {
    const res = await pool.query<{ value: { text: string; enabled: boolean } }>(
      `SELECT value FROM app_settings WHERE key = 'announcement'`,
    );
    const value = res.rows[0]?.value ?? { text: '', enabled: false };
    return { announcement: { text: value.text ?? '', enabled: !!value.enabled } };
  });

  // ---------- Rooms ----------
  const createRoomSchema = z.object({
    name: z.string().trim().min(1, '房名不能为空').max(24, '房名最多 24 个字符').optional(),
    smallBlind: z.number().int('小盲必须为整数').min(1, '小盲至少为 1').max(5000, '小盲最多为 5000'),
    bigBlind: z.number().int('大盲必须为整数').optional(),
    startingChips: z.number().int('初始筹码必须为整数').min(200, '初始筹码至少为 200').max(200000, '初始筹码最多为 200000'),
    maxPlayers: z.number().int('人数必须为整数').min(2, '至少 2 人').max(10, '最多 10 人'),
    turnTimeoutSec: z.number().int('倒计时必须为整数').min(10, '倒计时至少 10 秒').max(180, '倒计时最多 180 秒'),
    allowRebuy: z.boolean().optional(),
    isPrivate: z.boolean().optional(),
    password: z.string().max(32, '密码最多 32 个字符').optional(),
  });

  app.get('/api/rooms', async () => {
    return { rooms: manager.listPublicRooms() };
  });

  app.post('/api/rooms', async (req) => {
    const body = createRoomSchema.parse(req.body);
    const bigBlind = body.bigBlind ?? body.smallBlind * 2;
    if (bigBlind !== body.smallBlind * 2) {
      throw new HttpError(400, '大盲必须等于小盲的 2 倍');
    }
    if (body.startingChips < bigBlind * 20) {
      throw new HttpError(400, `初始筹码必须不少于大盲的 20 倍（至少 ${bigBlind * 20}）`);
    }
    const isPrivate = body.isPrivate ?? false;
    const password = body.password?.length ? body.password : undefined;
    if (password && password.length < 4) {
      throw new HttpError(400, '房间密码至少 4 位');
    }
    if (password && !isPrivate) {
      throw new HttpError(400, '只有私密房间可以设置密码');
    }
    const input: CreateRoomInput = {
      name: body.name,
      smallBlind: body.smallBlind,
      bigBlind,
      startingChips: body.startingChips,
      maxPlayers: body.maxPlayers,
      turnTimeoutSec: body.turnTimeoutSec,
      allowRebuy: body.allowRebuy ?? true,
      isPrivate,
      password,
    };
    const room = await manager.createRoom(
      { id: req.authUser!.id, displayName: req.authUser!.displayName },
      input,
    );
    return { room };
  });

  app.get('/api/rooms/:id', async (req) => {
    const { id } = req.params as { id: string };
    const room = manager.getRoomSummary(id.toUpperCase());
    if (!room) throw new HttpError(404, '房间不存在或已关闭');
    return { room };
  });

  app.delete('/api/rooms/:id', async (req) => {
    const { id } = req.params as { id: string };
    const roomId = id.toUpperCase();
    const runtime = manager.getRuntime(roomId);
    const summary = manager.getRoomSummary(roomId);
    if (!runtime || !summary) throw new HttpError(404, '房间不存在或已关闭');
    const user = req.authUser!;
    const isAdmin = user.role === 'admin';
    if (!isAdmin && summary.hostId !== user.id) {
      throw new HttpError(403, '只有房主或管理员可以关闭房间');
    }
    const active = ['preflop', 'flop', 'turn', 'river'].includes(summary.phase);
    if (!isAdmin && active) {
      throw new HttpError(409, '牌局进行中，无法关闭房间');
    }
    await manager.closeRoom(runtime, isAdmin ? '房间已被管理员关闭' : '房主已关闭房间');
    return { ok: true };
  });

  // ---------- History & stats ----------
  app.get('/api/history', async (req) => {
    const query = req.query as { limit?: string };
    const parsed = Number(query.limit ?? 30);
    const limit = Number.isFinite(parsed) ? Math.min(Math.max(Math.floor(parsed), 1), 100) : 30;
    const res = await pool.query<{
      id: string;
      room_id: string;
      room_name: string;
      hand_number: number;
      community_cards: string[];
      players: Array<{ userId: string; delta: number }>;
      message: string;
      played_at: Date;
    }>(
      `SELECT h.id, h.room_id, h.room_name, h.hand_number, h.community_cards, h.players, h.message, h.played_at
         FROM hands h
         JOIN hand_participants hp ON hp.hand_id = h.id
        WHERE hp.user_id = $1
        ORDER BY h.id DESC
        LIMIT $2`,
      [req.authUser!.id, limit],
    );
    const hands: HandSummary[] = res.rows.map((r) => {
      const me = (r.players ?? []).find((p) => p.userId === req.authUser!.id);
      return {
        id: Number(r.id),
        roomId: r.room_id,
        roomName: r.room_name,
        handNumber: r.hand_number,
        communityCards: r.community_cards ?? [],
        netDelta: me?.delta ?? 0,
        resultMessage: r.message,
        playedAt: new Date(r.played_at).getTime(),
      };
    });
    return { hands };
  });

  app.get('/api/history/:id', async (req) => {
    const { id } = req.params as { id: string };
    const handId = Number(id);
    if (!Number.isInteger(handId) || handId <= 0) throw new HttpError(400, '牌局编号无效');
    const res = await pool.query<{
      id: string;
      room_id: string;
      room_name: string;
      hand_number: number;
      community_cards: string[];
      players: Array<{
        userId: string;
        name: string;
        holeCards: string[];
        folded: boolean;
        startStack: number;
        endStack: number;
        delta: number;
        handLabel: string | null;
      }>;
      events: HandDetail['events'];
      pots: Array<{ amount: number; winners: string[] }>;
      message: string;
      played_at: Date;
    }>(
      `SELECT id, room_id, room_name, hand_number, community_cards, players, events, pots, message, played_at
         FROM hands WHERE id = $1`,
      [handId],
    );
    const row = res.rows[0];
    if (!row) throw new HttpError(404, '牌局记录不存在');
    const user = req.authUser!;
    const isAdmin = user.role === 'admin';
    const playerInHand = (row.players ?? []).some((p) => p.userId === user.id);
    if (!isAdmin) {
      if (!playerInHand) throw new HttpError(403, '无权查看该牌局记录');
      const part = await pool.query('SELECT 1 FROM hand_participants WHERE hand_id = $1 AND user_id = $2', [
        handId,
        user.id,
      ]);
      if (part.rowCount === 0) throw new HttpError(403, '无权查看该牌局记录');
    }
    const players = (row.players ?? []).map((p) => ({
      userId: p.userId,
      name: p.name,
      holeCards: isAdmin || p.userId === user.id || !p.folded ? p.holeCards : [],
      folded: p.folded,
      startStack: p.startStack,
      endStack: p.endStack,
      delta: p.delta,
      handLabel: p.handLabel,
    }));
    const hand: HandDetail = {
      id: Number(row.id),
      roomId: row.room_id,
      roomName: row.room_name,
      handNumber: row.hand_number,
      communityCards: row.community_cards ?? [],
      players,
      events: row.events ?? [],
      pots: row.pots ?? [],
      message: row.message,
      playedAt: new Date(row.played_at).getTime(),
    };
    return { hand };
  });

  app.get('/api/stats', async (req) => {
    const res = await pool.query<{ hands_played: number; hands_won: number; net_chips: string; biggest_win: string }>(
      'SELECT hands_played, hands_won, net_chips, biggest_win FROM user_stats WHERE user_id = $1',
      [req.authUser!.id],
    );
    const row = res.rows[0];
    const stats: PlayerStats = row
      ? {
          handsPlayed: row.hands_played,
          handsWon: row.hands_won,
          netChips: Number(row.net_chips),
          biggestWin: Number(row.biggest_win),
        }
      : { handsPlayed: 0, handsWon: 0, netChips: 0, biggestWin: 0 };
    return stats;
  });

  // ---------- Points, levels, items & rankings ----------
  app.get('/api/levels', async () => {
    return { levels: points.getLevels(), rules: points.getRules() };
  });

  app.get('/api/points/summary', async (req) => {
    const row = await fetchUser(req.authUser!.id);
    const levels = points.getLevels();
    const currentIdx = levels.findIndex((l) => l.level === row.level);
    const next = currentIdx >= 0 && currentIdx < levels.length - 1 ? levels[currentIdx + 1] : null;
    return {
      points: Number(row.points),
      level: row.level,
      levelName: points.levelName(row.level),
      onlineSeconds: Number(row.online_seconds ?? 0),
      nextLevelPoints: next ? next.minPoints : null,
      levels,
      rules: points.getRules(),
    };
  });

  app.get('/api/points/ledger', async (req) => {
    const query = req.query as { limit?: string };
    const parsed = Number(query.limit ?? 50);
    const limit = Number.isFinite(parsed) ? Math.min(Math.max(Math.floor(parsed), 1), 200) : 50;
    const entries = await points.listPointsEntries({ id: req.authUser!.id }, { limit });
    return { entries };
  });

  app.get('/api/items', async (req) => {
    const state = await points.getUserItemsState(req.authUser!.id);
    return state;
  });

  app.post('/api/items/:id/purchase', async (req) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({ method: z.enum(['chips', 'points']).default('chips') })
      .parse(req.body ?? {});
    const result = await points.purchaseItem(req.authUser!.id, id, body.method);
    const row = await fetchUser(req.authUser!.id);
    return {
      ok: true,
      item: result.item,
      awarded: result.awarded,
      spent: result.spent,
      method: body.method,
      points: result.points,
      balance: result.balance,
      user: mapDbUser(row, points.levelName(row.level)),
    };
  });

  app.post('/api/items/equip', async (req) => {
    const body = z
      .object({
        type: z.enum(['frame', 'title', 'theme']),
        itemId: z.string().min(1).max(64).nullable(),
      })
      .parse(req.body);
    const state = await points.setEquipped(req.authUser!.id, body.type as ItemType, body.itemId);
    const row = await fetchUser(req.authUser!.id);
    manager.updateUserEquipment(req.authUser!.id, {
      frame: state.equipped.frame,
      title: state.equipped.title,
    });
    return { ...state, user: mapDbUser(row, points.levelName(row.level)) };
  });

  app.get('/api/rankings', async (req) => {
    const query = req.query as { period?: string; limit?: string };
    const parsedPeriod = query.period === 'daily' || query.period === 'weekly' ? query.period : 'overall';
    const parsedLimit = Number(query.limit ?? 50);
    const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(Math.floor(parsedLimit), 1), 100) : 50;
    const rankings: RankingResponse = await points.getRankings(
      req.authUser!.id,
      parsedPeriod as RankingPeriod,
      limit,
    );
    return rankings;
  });

  // ---------- Admin ----------
  const itemInputSchema = z.object({
    id: z.string().trim().min(2).max(32).optional(),
    name: z.string().trim().min(1, '道具名称不能为空').max(30, '道具名称最多 30 个字符'),
    description: z.string().trim().max(200, '描述最多 200 个字符').default(''),
    type: z.enum(['frame', 'title', 'theme']),
    price: z.number().int('价格必须为整数').min(0, '价格不能为负').max(1000000000),
    pointsPrice: z.number().int('积分价格必须为整数').min(0, '积分价格不能为负').max(1000000000).default(0),
    pointsAward: z.number().int('奖励积分必须为整数').min(0, '奖励积分不能为负').max(1000000),
    active: z.boolean().default(true),
    payload: z
      .record(z.union([z.string().max(60), z.number().finite(), z.boolean()]))
      .default({}),
    sortOrder: z.number().int().min(0).max(100000).optional(),
  });

  app.get('/api/admin/points/rules', async (req) => {
    assertAdmin(req);
    return { rules: points.getRules() };
  });

  app.put('/api/admin/points/rules', async (req) => {
    assertAdmin(req);
    const body = z
      .object({
        handWinPointsPer100: z.number().finite().min(0).max(10000),
        handLossPointsPer100: z.number().finite().min(0).max(10000),
        onlinePointsPerMinute: z.number().finite().min(0).max(10000),
        onlineDailyCapMinutes: z.number().finite().min(0).max(1440),
      })
      .parse(req.body);
    const rules: PointsRules = await points.updateRules(body);
    return { rules };
  });

  app.get('/api/admin/levels', async (req) => {
    assertAdmin(req);
    return { levels: points.getLevels() };
  });

  app.put('/api/admin/levels', async (req) => {
    assertAdmin(req);
    const body = z
      .object({
        levels: z
          .array(
            z.object({
              name: z.string().trim().min(1, '等级名称不能为空').max(20, '等级名称最多 20 个字符'),
              minPoints: z.number().int('最低积分必须为整数').min(0).max(1000000000),
            }),
          )
          .min(1, '至少保留一个等级')
          .max(20, '最多 20 个等级'),
      })
      .parse(req.body);
    const levels = await points.replaceLevels(
      body.levels.map((l, idx) => ({ level: idx + 1, name: l.name, minPoints: l.minPoints })),
    );
    return { levels };
  });

  app.get('/api/admin/items', async (req) => {
    assertAdmin(req);
    const items: ItemDefinition[] = await points.listItems(true);
    return { items };
  });

  app.post('/api/admin/items', async (req) => {
    assertAdmin(req);
    const body = itemInputSchema.parse(req.body);
    const item = await points.createItem({ ...body, id: body.id, sortOrder: body.sortOrder });
    return { item };
  });

  app.put('/api/admin/items/:id', async (req) => {
    assertAdmin(req);
    const { id } = req.params as { id: string };
    const body = itemInputSchema.parse({ ...(req.body as object), id });
    const item = await points.updateItem(id, { ...body, sortOrder: body.sortOrder });
    return { item };
  });

  app.post('/api/admin/points/adjust', async (req) => {
    assertAdmin(req);
    const body = z
      .object({
        userId: z.string().min(1, '缺少用户 ID').max(100),
        delta: z
          .number()
          .int('调整值必须为整数')
          .min(-1000000)
          .max(1000000)
          .refine((v) => v !== 0, '调整值不能为 0'),
        note: z.string().trim().min(1, '请填写调整备注').max(200, '备注最多 200 个字符'),
      })
      .parse(req.body);
    const result = await points.adjustPoints({
      operatorId: req.authUser!.id,
      userId: body.userId,
      delta: body.delta,
      note: body.note,
    });
    const row = await fetchUser(body.userId);
    return { ok: true, ...result, user: mapDbUser(row, points.levelName(row.level)) };
  });

  app.post('/api/admin/points/recharge', async (req) => {
    assertAdmin(req);
    const body = z
      .object({
        userId: z.string().min(1, '缺少用户 ID').max(100),
        amount: z
          .number()
          .int('充值积分必须为整数')
          .min(1, '充值积分必须大于 0')
          .max(1000000, '单次充值不能超过 1000000'),
        note: z.string().trim().min(1, '请填写充值备注').max(200, '备注最多 200 个字符'),
      })
      .parse(req.body);
    const result = await points.rechargePoints({
      operatorId: req.authUser!.id,
      userId: body.userId,
      amount: body.amount,
      note: body.note,
    });
    const row = await fetchUser(body.userId);
    return { ok: true, ...result, user: mapDbUser(row, points.levelName(row.level)) };
  });

  app.get('/api/admin/points/ledger', async (req) => {
    assertAdmin(req);
    const query = req.query as { userId?: string; limit?: string };
    const parsed = Number(query.limit ?? 100);
    const limit = Number.isFinite(parsed) ? Math.min(Math.max(Math.floor(parsed), 1), 200) : 100;
    const entries: PointsEntry[] = await points.listPointsEntries(
      { all: true },
      { limit, userId: query.userId?.trim() || undefined },
    );
    return { entries };
  });

  app.get('/api/admin/overview', async (req) => {
    assertAdmin(req);
    const [usersRes, guestsRes, handsRes] = await Promise.all([
      pool.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM users'),
      pool.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM users WHERE kind = $1', ['guest']),
      pool.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM hands'),
    ]);
    const overview: AdminOverview = {
      users: Number(usersRes.rows[0].count),
      guests: Number(guestsRes.rows[0].count),
      rooms: manager.listAllRooms().length,
      hands: Number(handsRes.rows[0].count),
      onlineSockets: hub.onlineCount(),
    };
    return overview;
  });

  app.get('/api/admin/users', async (req) => {
    assertAdmin(req);
    const query = req.query as { search?: string };
    const search = (query.search ?? '').trim();
    let rows: UserRow[];
    if (search) {
      const pattern = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
      const res = await pool.query<UserRow>(
        `SELECT id, kind, identifier, display_name, avatar, role, banned, balance, points, level, online_seconds, equipped_frame, equipped_title, equipped_theme, created_at
           FROM users
          WHERE display_name ILIKE $1 ESCAPE '\\' OR identifier ILIKE $1 ESCAPE '\\' OR id = $2
          ORDER BY created_at DESC LIMIT 100`,
        [pattern, search],
      );
      rows = res.rows;
    } else {
      const res = await pool.query<UserRow>(
        `SELECT id, kind, identifier, display_name, avatar, role, banned, balance, points, level, online_seconds, equipped_frame, equipped_title, equipped_theme, created_at
           FROM users ORDER BY created_at DESC LIMIT 100`,
      );
      rows = res.rows;
    }
    const users: AdminUserRow[] = rows.map((r) => ({ ...mapUserRow(r, points.levelName(r.level)), banned: r.banned }));
    return { users };
  });

  app.post('/api/admin/users/:id/ban', async (req) => {
    assertAdmin(req);
    const { id } = req.params as { id: string };
    if (id === req.authUser!.id) throw new HttpError(400, '不能封禁自己');
    const res = await pool.query<UserRow>(
      `UPDATE users SET banned = TRUE WHERE id = $1
       RETURNING id, kind, identifier, display_name, avatar, role, banned, balance, points, level, online_seconds, equipped_frame, equipped_title, equipped_theme, created_at`,
      [id],
    );
    if (!res.rows[0]) throw new HttpError(404, '用户不存在');
    await manager.handleUserBanned(id);
    return { ok: true, user: { ...mapUserRow(res.rows[0], points.levelName(res.rows[0].level)), banned: true } };
  });

  app.post('/api/admin/users/:id/unban', async (req) => {
    assertAdmin(req);
    const { id } = req.params as { id: string };
    const res = await pool.query<UserRow>(
      `UPDATE users SET banned = FALSE WHERE id = $1
       RETURNING id, kind, identifier, display_name, avatar, role, banned, balance, points, level, online_seconds, equipped_frame, equipped_title, equipped_theme, created_at`,
      [id],
    );
    if (!res.rows[0]) throw new HttpError(404, '用户不存在');
    return { ok: true, user: { ...mapUserRow(res.rows[0], points.levelName(res.rows[0].level)), banned: false } };
  });

  app.get('/api/admin/rooms', async (req) => {
    assertAdmin(req);
    return { rooms: manager.listAllRooms() };
  });

  app.post('/api/admin/rooms/:id/close', async (req) => {
    assertAdmin(req);
    const { id } = req.params as { id: string };
    const runtime = manager.getRuntime(id.toUpperCase());
    if (!runtime) throw new HttpError(404, '房间不存在或已关闭');
    await manager.closeRoom(runtime, '房间已被管理员关闭');
    return { ok: true };
  });

  app.get('/api/admin/hands', async (req) => {
    assertAdmin(req);
    const query = req.query as { roomId?: string; limit?: string };
    const parsed = Number(query.limit ?? 100);
    const limit = Number.isFinite(parsed) ? Math.min(Math.max(Math.floor(parsed), 1), 200) : 100;
    const roomId = (query.roomId ?? '').trim().toUpperCase();
    const res = roomId
      ? await pool.query(
          `SELECT id, room_id, room_name, hand_number, community_cards, message, players, played_at
             FROM hands WHERE room_id = $1 ORDER BY id DESC LIMIT $2`,
          [roomId, limit],
        )
      : await pool.query(
          `SELECT id, room_id, room_name, hand_number, community_cards, message, players, played_at
             FROM hands ORDER BY id DESC LIMIT $1`,
          [limit],
        );
    const hands = res.rows.map((r) => ({
      id: Number(r.id),
      roomId: r.room_id,
      roomName: r.room_name,
      handNumber: r.hand_number,
      communityCards: r.community_cards ?? [],
      message: r.message,
      players: r.players ?? [],
      playedAt: new Date(r.played_at).getTime(),
    }));
    return { hands };
  });

  app.get('/api/admin/settings', async (req) => {
    assertAdmin(req);
    const res = await pool.query<{ value: { text: string; enabled: boolean } }>(
      `SELECT value FROM app_settings WHERE key = 'announcement'`,
    );
    const value = res.rows[0]?.value ?? { text: '', enabled: false };
    return { announcement: { text: value.text ?? '', enabled: !!value.enabled } };
  });

  app.put('/api/admin/settings', async (req) => {
    assertAdmin(req);
    const body = z
      .object({
        announcement: z.object({
          text: z.string().trim().max(500, '公告最多 500 字'),
          enabled: z.boolean(),
        }),
      })
      .parse(req.body);
    await pool.query(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES ('announcement', $1::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [JSON.stringify(body.announcement)],
    );
    return { announcement: body.announcement };
  });

  // ---------- Socket.IO ----------
  io.use(async (socket, next) => {
    try {
      const token = typeof socket.handshake.auth?.token === 'string' ? socket.handshake.auth.token : '';
      const payload = verifyToken(token, config.jwtSecret);
      if (!payload) return next(new Error('未登录或登录已过期'));
      const res = await pool.query<UserRow>(
        `SELECT id, kind, identifier, display_name, avatar, role, banned, balance, points, level, online_seconds, equipped_frame, equipped_title, equipped_theme, created_at
           FROM users WHERE id = $1`,
        [payload.sub],
      );
      const row = res.rows[0];
      if (!row) return next(new Error('用户不存在'));
      if (row.banned) return next(new Error('账号已被封禁'));
      socket.data.user = { id: row.id, role: row.role, name: row.display_name };
      next();
    } catch (err) {
      console.error('[socket auth] error', err);
      next(new Error('认证失败'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.data.user!;
    socket.join('lobby');
    socket.join(`user:${user.id}`);
    hub.add(socket);
    socket.emit('lobby:rooms', { rooms: manager.listPublicRooms() });
    manager.handleSocket(socket);
    socket.on('disconnect', () => {
      hub.remove(socket);
      manager.onSocketDisconnect(socket);
    });
  });

  const context: AppContext = {
    app,
    io,
    hub,
    manager,
    points,
    pool,
    config,
    async listen(port = config.port, host = config.host) {
      await app.listen({ port, host });
      const address = app.server.address();
      if (address && typeof address === 'object') {
        return `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${address.port}`;
      }
      return `http://${host}:${port}`;
    },
    async close() {
      manager.shutdown();
      await points.stopOnlineTracking();
      await new Promise<void>((resolve) => {
        io.close(() => resolve());
      });
      try {
        await app.close();
      } catch {
        // already closed by io.close
      }
      try {
        await kv.close();
      } catch {
        // ignore redis close errors
      }
      if (ownsPool) {
        await pool.end();
      }
    },
  };

  return context;
}
