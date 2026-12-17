import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import { Server } from 'socket.io';
import { randomBytes, randomUUID } from 'node:crypto';
import { z, ZodError } from 'zod';
import type {
  Activity,
  AdminDashboard,
  AdminOverview,
  AdminUserRow,
  AuthResponse,
  ClubDetail,
  ClubMemberInfo,
  ClubRankingEntry,
  ClubRole,
  ClubSummary,
  DashboardTrendPoint,
  ItemDefinition,
  ItemType,
  ClientToServerEvents,
  HandDetail,
  HandSummary,
  InterServerEvents,
  LoginDevice,
  PlayerStats,
  PointsEntry,
  PointsRules,
  PublicUser,
  RankingPeriod,
  RankingResponse,
  ReportItem,
  ReportStatus,
  ReportTargetType,
  RiskSameTableRow,
  RiskWinRateRow,
  ServerToClientEvents,
  SocketData,
  TournamentDetail,
  TournamentSummary,
  WalletEntry,
  BlackjackRoundDetail,
  BlackjackRoundSummary,
} from '@poker/protocol';
import { BlackjackManager } from './blackjackManager';
import { BookingService, BOOKING_SELECT, mapBookingRow, type BookingRow } from './bookings';
import { loadConfig, type Config } from './config';
import { createPool, withTransaction, type Pool } from './db';
import { HttpError } from './errors';
import { Hub, type AppServer } from './hub';
import { createKv } from './kv';
import { PointsService } from './points';
import { computeCollusionRisk, type CollusionHandInput } from './risk';
import { RoomManager, type CreateRoomInput } from './roomManager';
import { generateOtp, sha256, signToken, verifyToken } from './security';
import { TournamentService, type CreateTournamentInput } from './tournaments';
import { ensureDailyChipGrant } from './wallet';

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
const TERMS_VERSION = '1.0';
const SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;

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
  needs_daily_grant?: boolean;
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
  blackjack: BlackjackManager;
  points: PointsService;
  bookings: BookingService;
  tournaments: TournamentService;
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

const DEVICE_ID_RE = /^[A-Za-z0-9_-]{8,100}$/;
const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

interface ActivityRow {
  id: string;
  title: string;
  description: string;
  enabled: boolean;
  start_at: Date | string | null;
  end_at: Date | string | null;
  created_at: Date | string;
}

function mapActivityRow(row: ActivityRow): Activity {
  const startAt = row.start_at ? new Date(row.start_at).getTime() : null;
  const endAt = row.end_at ? new Date(row.end_at).getTime() : null;
  const now = Date.now();
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    enabled: row.enabled,
    startAt,
    endAt,
    active: row.enabled && (startAt === null || startAt <= now) && (endAt === null || endAt >= now),
    createdAt: new Date(row.created_at).getTime(),
  };
}

const ACTIVITY_SELECT = 'id, title, description, enabled, start_at, end_at, created_at';

interface ClubRow {
  id: string;
  name: string;
  description: string;
  owner_id: string;
  owner_name: string;
  invite_code: string;
  member_count: number;
  my_role: ClubRole | null;
  created_at: Date | string;
}

function mapClubRow(row: ClubRow): ClubSummary {
  const role = row.my_role;
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    ownerId: row.owner_id,
    ownerName: row.owner_name,
    inviteCode: role === 'owner' || role === 'admin' ? row.invite_code : null,
    memberCount: Number(row.member_count),
    myRole: role,
    createdAt: new Date(row.created_at).getTime(),
  };
}

interface ReportRow {
  id: string;
  reporter_id: string;
  reporter_name?: string | null;
  target_type: ReportTargetType;
  target_id: string;
  reason: string;
  description: string;
  status: ReportStatus;
  admin_note: string;
  handled_by: string | null;
  handled_by_name?: string | null;
  created_at: Date | string;
  handled_at: Date | string | null;
}

function mapReportRow(row: ReportRow): ReportItem {
  return {
    id: row.id,
    reporterId: row.reporter_id,
    reporterName: row.reporter_name ?? '未知用户',
    targetType: row.target_type,
    targetId: row.target_id,
    reason: row.reason,
    description: row.description,
    status: row.status,
    adminNote: row.admin_note ?? '',
    handledById: row.handled_by,
    handledByName: row.handled_by_name ?? null,
    createdAt: new Date(row.created_at).getTime(),
    handledAt: row.handled_at ? new Date(row.handled_at).getTime() : null,
  };
}

interface StoredHandPlayer {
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

interface HandRow {
  id: string;
  room_id: string;
  room_name: string;
  hand_number: number;
  community_cards: string[];
  players: StoredHandPlayer[];
  events: HandDetail['events'];
  pots: Array<{ amount: number; winners: string[] }>;
  message: string;
  share_token: string | null;
  played_at: Date | string;
}

function generateInviteCode(length = 8): string {
  const bytes = randomBytes(length);
  let code = '';
  for (let i = 0; i < length; i += 1) {
    code += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
  }
  return code;
}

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
  const blackjack = new BlackjackManager({ pool, io, hub, config, points });
  await blackjack.init();
  manager.setBlackjackManager(blackjack);
  points.startOnlineTracking(() => manager.listOnlineSeatedUsers());
  const bookings = new BookingService(pool, manager, hub, config.bookingTickMs);
  bookings.start();
  const tournaments = new TournamentService(pool, manager, hub, config);
  tournaments.setBroadcaster((tournamentId) => {
    io.to('lobby').emit('tournament:update', { tournamentId });
  });
  tournaments.start();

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
    if (method === 'GET' && path === '/api/settings') return;
    if (method === 'GET' && path.startsWith('/api/shared/hands/')) return;
    if (!path.startsWith('/api/')) return;
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      throw new HttpError(401, '请先登录');
    }
    const payload = verifyToken(header.slice(7), config.jwtSecret);
    if (!payload) throw new HttpError(401, '登录已过期，请重新登录');
    const res = await pool.query<UserRow>(
      `SELECT id, kind, identifier, display_name, avatar, role, banned, balance, points, level, online_seconds, equipped_frame, equipped_title, equipped_theme, created_at,
              (last_daily_grant_day IS DISTINCT FROM (NOW() AT TIME ZONE 'Asia/Shanghai')::date) AS needs_daily_grant
         FROM users WHERE id = $1`,
      [payload.sub],
    );
    const row = res.rows[0];
    if (!row) throw new HttpError(401, '用户不存在，请重新登录');
    if (row.banned) throw new HttpError(403, '账号已被封禁');
    if (row.needs_daily_grant) {
      const balance = await ensureDailyChipGrant(pool, row.id, config.dailyChips);
      if (balance !== null) row.balance = String(balance);
    }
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

  function normalizeDeviceId(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    return DEVICE_ID_RE.test(trimmed) ? trimmed : null;
  }

  function readDeviceId(req: FastifyRequest): string | null {
    const header = req.headers['x-device-id'];
    return normalizeDeviceId(Array.isArray(header) ? header[0] : header);
  }

  async function trackLoginDevice(
    user: { id: string; kind: 'guest' | 'registered' },
    deviceId: string | null,
    userAgent: string,
  ): Promise<void> {
    if (!deviceId || user.kind !== 'registered') return;
    const existing = await pool.query(
      'SELECT 1 FROM login_devices WHERE user_id = $1 AND device_id = $2',
      [user.id, deviceId],
    );
    if (existing.rowCount && existing.rowCount > 0) {
      await pool.query(
        `UPDATE login_devices SET last_seen_at = NOW(), user_agent = $3
          WHERE user_id = $1 AND device_id = $2`,
        [user.id, deviceId, userAgent.slice(0, 300)],
      );
      return;
    }
    const countRes = await pool.query<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM login_devices WHERE user_id = $1',
      [user.id],
    );
    if (countRes.rows[0].count >= config.maxDevicesPerUser) {
      throw new HttpError(
        403,
        `登录设备数已达上限（${config.maxDevicesPerUser} 台），请联系管理员解绑旧设备后再试`,
      );
    }
    await pool.query(
      `INSERT INTO login_devices (user_id, device_id, user_agent, first_seen_at, last_seen_at)
       VALUES ($1, $2, $3, NOW(), NOW())
       ON CONFLICT (user_id, device_id) DO UPDATE
         SET last_seen_at = NOW(), user_agent = EXCLUDED.user_agent`,
      [user.id, deviceId, userAgent.slice(0, 300)],
    );
  }

  function requireAcceptedTerms(value: boolean | undefined): void {
    if (value !== true) {
      throw new HttpError(400, '请先阅读并同意用户协议与隐私政策');
    }
  }

  async function fetchHandRow(handId: number): Promise<HandRow | null> {
    const res = await pool.query<HandRow>(
      `SELECT id, room_id, room_name, hand_number, community_cards, players, events, pots, message,
              share_token, played_at
         FROM hands WHERE id = $1`,
      [handId],
    );
    return res.rows[0] ?? null;
  }

  async function assertHandAccess(user: DbUser, handId: number, row: HandRow): Promise<void> {
    if (user.role === 'admin') return;
    if (!(row.players ?? []).some((p) => p.userId === user.id)) {
      throw new HttpError(403, '无权查看该牌局记录');
    }
    const part = await pool.query('SELECT 1 FROM hand_participants WHERE hand_id = $1 AND user_id = $2', [
      handId,
      user.id,
    ]);
    if (part.rowCount === 0) throw new HttpError(403, '无权查看该牌局记录');
  }

  function buildHandDetail(
    row: HandRow,
    opts: { viewerId: string; isAdmin: boolean; publicShare: boolean },
  ): HandDetail {
    const players = (row.players ?? []).map((p) => {
      const showCards = opts.publicShare
        ? !p.folded
        : opts.isAdmin || p.userId === opts.viewerId || !p.folded;
      return {
        userId: p.userId,
        name: p.name,
        holeCards: showCards ? p.holeCards : [],
        folded: p.folded,
        startStack: p.startStack,
        endStack: p.endStack,
        delta: p.delta,
        handLabel: p.handLabel,
        isBot: Boolean(p.isBot),
      };
    });
    return {
      id: Number(row.id),
      roomId: row.room_id,
      roomName: row.room_name,
      handNumber: row.hand_number,
      communityCards: row.community_cards ?? [],
      players,
      events: row.events ?? [],
      pots: row.pots ?? [],
      message: row.message,
      shared: opts.publicShare ? true : Boolean(row.share_token),
      shareToken: opts.publicShare ? null : row.share_token ?? null,
      playedAt: new Date(row.played_at).getTime(),
    };
  }

  // ---------- Health ----------
  app.get('/api/health', async () => ({ ok: true, time: Date.now() }));

  // ---------- Auth ----------
  app.post('/api/auth/guest', async (req) => {
    const body = z
      .object({ displayName: displayNameSchema, acceptedTerms: z.boolean().optional() })
      .parse(req.body);
    requireAcceptedTerms(body.acceptedTerms);
    const id = randomUUID();
    await pool.query(
      `INSERT INTO users (id, kind, identifier, display_name, avatar, role, balance, terms_accepted_at, terms_version)
       VALUES ($1, 'guest', NULL, $2, $3, 'player', 0, NOW(), $4)`,
      [id, body.displayName, randomAvatar(), TERMS_VERSION],
    );
    await ensureDailyChipGrant(pool, id, config.dailyChips);
    return issueAuth(await fetchUser(id));
  });

  app.post('/api/auth/request-otp', async (req) => {
    const body = z
      .object({ identifier: identifierSchema, acceptedTerms: z.boolean().optional() })
      .parse(req.body);
    requireAcceptedTerms(body.acceptedTerms);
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
    if (config.otpDeliveryUrl) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), config.otpDeliveryTimeoutMs);
      try {
        const delivery = await fetch(config.otpDeliveryUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(config.otpDeliveryToken ? { Authorization: `Bearer ${config.otpDeliveryToken}` } : {}),
          },
          body: JSON.stringify({ identifier, code, ttlSec: config.otpTtlSec, purpose: 'login' }),
          signal: controller.signal,
        });
        if (!delivery.ok) throw new Error(`delivery responded HTTP ${delivery.status}`);
      } catch (err) {
        console.error('[otp] delivery failed', err);
        await kv.del(`otp:rl:${identifier}`);
        await pool.query('DELETE FROM otp_codes WHERE identifier = $1', [identifier]);
        throw new HttpError(502, '验证码发送失败，请稍后重试');
      } finally {
        clearTimeout(timer);
      }
    }
    return config.allowOtpDev ? { ok: true, devCode: code } : { ok: true };
  });

  app.post('/api/auth/verify-otp', async (req) => {
    const body = z
      .object({
        identifier: identifierSchema,
        code: z.string().trim().regex(/^\d{6}$/, '验证码为 6 位数字'),
        displayName: displayNameSchema.optional(),
        acceptedTerms: z.boolean().optional(),
      })
      .parse(req.body);
    requireAcceptedTerms(body.acceptedTerms);
    const identifier = normalizeIdentifier(body.identifier);
    const otpRes = await pool.query<{ code_hash: string; expires_at: Date; expired: boolean }>(
      `SELECT code_hash, expires_at, (expires_at < NOW()) AS expired FROM otp_codes WHERE identifier = $1`,
      [identifier],
    );
    const otp = otpRes.rows[0];
    if (!otp || otp.expired) throw new HttpError(400, '验证码错误或已过期');
    const expected = sha256(`${identifier}:${body.code}`);
    if (otp.code_hash !== expected) throw new HttpError(400, '验证码错误或已过期');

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
        `UPDATE users SET role = $1, display_name = $2, terms_accepted_at = NOW(), terms_version = $4 WHERE id = $3
         RETURNING id, kind, identifier, display_name, avatar, role, banned, balance, points, level, online_seconds, equipped_frame, equipped_title, equipped_theme, created_at`,
        [role, displayName, existing.rows[0].id, TERMS_VERSION],
      );
      row = updated.rows[0];
    } else {
      const namePart = identifier.includes('@')
        ? identifier.split('@')[0].replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 8)
        : identifier.slice(-4);
      const displayName = body.displayName ?? `玩家${namePart || identifier.slice(-4)}`;
      const inserted = await pool.query<UserRow>(
        `INSERT INTO users (id, kind, identifier, display_name, avatar, role, balance, terms_accepted_at, terms_version)
         VALUES ($1, 'registered', $2, $3, $4, $5, 0, NOW(), $6)
         RETURNING id, kind, identifier, display_name, avatar, role, banned, balance, points, level, online_seconds, equipped_frame, equipped_title, equipped_theme, created_at`,
        [randomUUID(), identifier, displayName, randomAvatar(), isAdmin ? 'admin' : 'player', TERMS_VERSION],
      );
      row = inserted.rows[0];
    }
    if (row.banned) throw new HttpError(403, '账号已被封禁');
    await ensureDailyChipGrant(pool, row.id, config.dailyChips);
    row = await fetchUser(row.id);
    await trackLoginDevice(
      { id: row.id, kind: row.kind },
      readDeviceId(req),
      String(req.headers['user-agent'] ?? ''),
    );
    await pool.query('DELETE FROM otp_codes WHERE identifier = $1', [identifier]);
    return issueAuth(row);
  });

  // ---------- Me ----------
  app.get('/api/me', async (req) => {
    await ensureDailyChipGrant(pool, req.authUser!.id, config.dailyChips);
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
    await ensureDailyChipGrant(pool, req.authUser!.id, config.dailyChips);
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
    const [res, activityRes] = await Promise.all([
      pool.query<{ value: { text: string; enabled: boolean } }>(
        `SELECT value FROM app_settings WHERE key = 'announcement'`,
      ),
      pool.query<ActivityRow>(
        `SELECT ${ACTIVITY_SELECT} FROM activities
          WHERE enabled = TRUE
            AND (start_at IS NULL OR start_at <= NOW())
            AND (end_at IS NULL OR end_at >= NOW())
          ORDER BY created_at DESC LIMIT 10`,
      ),
    ]);
    const value = res.rows[0]?.value ?? { text: '', enabled: false };
    return {
      announcement: { text: value.text ?? '', enabled: !!value.enabled },
      activities: activityRes.rows.map(mapActivityRow),
    };
  });

  // ---------- Tournaments ----------
  app.get('/api/tournaments', async (req) => {
    const list = await tournaments.listForUser(req.authUser!.id);
    return { tournaments: list };
  });

  app.get('/api/tournaments/:id', async (req) => {
    const { id } = req.params as { id: string };
    const tournament = await tournaments.getDetail(id, req.authUser!.id);
    return { tournament };
  });

  app.post('/api/tournaments/:id/register', async (req) => {
    const { id } = req.params as { id: string };
    const tournament = await tournaments.register(id, req.authUser!.id);
    return { tournament };
  });

  app.post('/api/tournaments/:id/unregister', async (req) => {
    const { id } = req.params as { id: string };
    const tournament = await tournaments.unregister(id, req.authUser!.id);
    return { tournament };
  });

  // ---------- Rooms ----------
  const createRoomSchema = z.object({
    name: z.string().trim().min(1, '房名不能为空').max(24, '房名最多 24 个字符').optional(),
    gameType: z.enum(['holdem', 'blackjack']).optional(),
    minBet: z.number().int('最低下注必须为整数').min(1, '最低下注至少为 1').max(100000, '最低下注最多为 100000').optional(),
    maxBet: z.number().int('最高下注必须为整数').min(1, '最高下注至少为 1').max(200000, '最高下注最多为 200000').optional(),
    smallBlind: z.number().int('小盲必须为整数').min(1, '小盲至少为 1').max(5000, '小盲最多为 5000').optional(),
    bigBlind: z.number().int('大盲必须为整数').optional(),
    startingChips: z.number().int('初始筹码必须为整数').min(200, '初始筹码至少为 200').max(200000, '初始筹码最多为 200000'),
    maxPlayers: z.number().int('人数必须为整数').min(2, '至少 2 人').max(10, '最多 10 人'),
    turnTimeoutSec: z.number().int('倒计时必须为整数').min(10, '倒计时至少 10 秒').max(180, '倒计时最多 180 秒'),
    allowRebuy: z.boolean().optional(),
    isPrivate: z.boolean().optional(),
    password: z.string().max(32, '密码最多 32 个字符').optional(),
  });

  app.get('/api/rooms', async () => {
    return { rooms: manager.listPublicLobbyRooms() };
  });

  app.post('/api/rooms', async (req) => {
    const body = createRoomSchema.parse(req.body);
    const gameType = body.gameType ?? 'holdem';
    const isPrivate = body.isPrivate ?? false;
    const password = body.password?.length ? body.password : undefined;
    if (password && password.length < 4) {
      throw new HttpError(400, '房间密码至少 4 位');
    }
    if (password && !isPrivate) {
      throw new HttpError(400, '只有私密房间可以设置密码');
    }
    if (gameType === 'blackjack') {
      if (body.maxPlayers > 7) throw new HttpError(400, '21点牌桌最多 7 人');
      if (config.autoBotsEnabled && !isPrivate && body.maxPlayers < 4) {
        throw new HttpError(400, '公开牌桌至少需要 4 个座位（含 3 名电脑陪玩）');
      }
      const minBet = body.minBet ?? 10;
      const maxBet = body.maxBet ?? 500;
      if (maxBet < minBet) throw new HttpError(400, '最高下注不能低于最低下注');
      if (body.startingChips < maxBet) {
        throw new HttpError(400, `初始筹码必须不少于最高下注（至少 ${maxBet}）`);
      }
      const room = await blackjack.createRoom(
        { id: req.authUser!.id, displayName: req.authUser!.displayName },
        {
          name: body.name,
          minBet,
          maxBet,
          startingChips: body.startingChips,
          maxPlayers: body.maxPlayers,
          turnTimeoutSec: body.turnTimeoutSec,
          allowRebuy: body.allowRebuy ?? true,
          isPrivate,
          password,
        },
      );
      return { room };
    }
    if (body.smallBlind === undefined) throw new HttpError(400, '小盲不能为空');
    const bigBlind = body.bigBlind ?? body.smallBlind * 2;
    if (bigBlind !== body.smallBlind * 2) {
      throw new HttpError(400, '大盲必须等于小盲的 2 倍');
    }
    if (body.startingChips < bigBlind * 20) {
      throw new HttpError(400, `初始筹码必须不少于大盲的 20 倍（至少 ${bigBlind * 20}）`);
    }
    if (config.autoBotsEnabled && !isPrivate && body.maxPlayers < 4) {
      throw new HttpError(400, '公开牌桌至少需要 4 个座位（含 3 名电脑陪玩）');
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
    const roomId = id.toUpperCase();
    const room = manager.getRoomSummary(roomId) ?? blackjack.getRoomSummary(roomId);
    if (!room) throw new HttpError(404, '房间不存在或已关闭');
    return { room };
  });

  app.delete('/api/rooms/:id', async (req) => {
    const { id } = req.params as { id: string };
    const roomId = id.toUpperCase();
    const bjRuntime = blackjack.getRuntime(roomId);
    if (bjRuntime) {
      const bjSummary = blackjack.getRoomSummary(roomId)!;
      const user = req.authUser!;
      const isAdmin = user.role === 'admin';
      if (!isAdmin && bjSummary.hostId !== user.id) {
        throw new HttpError(403, '只有房主或管理员可以关闭房间');
      }
      const active = ['betting', 'dealing', 'player_turns', 'dealer_turn'].includes(bjSummary.phase);
      if (!isAdmin && active) throw new HttpError(409, '牌局进行中，无法关闭房间');
      await blackjack.closeRoom(bjRuntime, isAdmin ? '房间已被管理员关闭' : '房主已关闭房间');
      return { ok: true };
    }
    const runtime = manager.getRuntime(roomId);
    const summary = manager.getRoomSummary(roomId);
    if (!runtime || !summary) throw new HttpError(404, '房间不存在或已关闭');
    if (summary.kind === 'tournament') throw new HttpError(409, '赛事牌桌请通过赛事管理操作');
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

  // ---------- Bookings ----------
  const bookingInputSchema = z.object({
    title: z.string().trim().min(1, '预约名称不能为空').max(30, '预约名称最多 30 个字符'),
    smallBlind: z.number().int('小盲必须为整数').min(1, '小盲至少为 1').max(5000, '小盲最多为 5000'),
    startingChips: z
      .number()
      .int('初始筹码必须为整数')
      .min(200, '初始筹码至少为 200')
      .max(200000, '初始筹码最多为 200000'),
    maxPlayers: z.number().int('人数必须为整数').min(2, '至少 2 人').max(10, '最多 10 人'),
    turnTimeoutSec: z.number().int('倒计时必须为整数').min(10, '倒计时至少 10 秒').max(180, '倒计时最多 180 秒'),
    allowRebuy: z.boolean().optional(),
    isPrivate: z.boolean().optional(),
    startAt: z.number().int('开始时间无效'),
    endAt: z.number().int('结束时间无效'),
  });

  app.get('/api/bookings', async (req) => {
    const res = await pool.query<BookingRow>(
      `SELECT ${BOOKING_SELECT} FROM room_bookings
        WHERE user_id = $1 ORDER BY start_at DESC LIMIT 50`,
      [req.authUser!.id],
    );
    return { bookings: res.rows.map(mapBookingRow) };
  });

  app.post('/api/bookings', async (req) => {
    const body = bookingInputSchema.parse(req.body);
    const now = Date.now();
    if (body.startAt < now - 60_000) throw new HttpError(400, '预约开始时间不能早于当前时间');
    if (body.startAt > now + 7 * 24 * 3600 * 1000) throw new HttpError(400, '最多提前 7 天预约');
    const duration = body.endAt - body.startAt;
    if (duration < 10 * 60 * 1000) throw new HttpError(400, '预约时长至少 10 分钟');
    if (duration > 4 * 3600 * 1000) throw new HttpError(400, '预约时长最多 4 小时');
    const bigBlind = body.smallBlind * 2;
    if (body.startingChips < bigBlind * 20) {
      throw new HttpError(400, `初始筹码必须不少于大盲的 20 倍（至少 ${bigBlind * 20}）`);
    }
    if (config.autoBotsEnabled && !(body.isPrivate ?? false) && body.maxPlayers < 4) {
      throw new HttpError(400, '公开牌桌至少需要 4 个座位（含 3 名电脑陪玩）');
    }
    const conflict = await pool.query(
      `SELECT id FROM room_bookings
        WHERE user_id = $1 AND status = 'scheduled' AND start_at < $3 AND end_at > $2
        LIMIT 1`,
      [req.authUser!.id, new Date(body.startAt), new Date(body.endAt)],
    );
    if (conflict.rowCount && conflict.rowCount > 0) {
      throw new HttpError(409, '该时间段已有预约，请调整时间');
    }
    const activeCount = await pool.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM room_bookings WHERE user_id = $1 AND status = 'scheduled'",
      [req.authUser!.id],
    );
    if (activeCount.rows[0].count >= 20) {
      throw new HttpError(400, '最多同时保留 20 条待开始预约');
    }
    const inserted = await pool.query<BookingRow>(
      `INSERT INTO room_bookings
         (id, user_id, title, small_blind, big_blind, starting_chips, max_players, turn_timeout_sec,
          allow_rebuy, is_private, start_at, end_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       RETURNING ${BOOKING_SELECT}`,
      [
        randomUUID(),
        req.authUser!.id,
        body.title,
        body.smallBlind,
        bigBlind,
        body.startingChips,
        body.maxPlayers,
        body.turnTimeoutSec,
        body.allowRebuy ?? true,
        body.isPrivate ?? false,
        new Date(body.startAt),
        new Date(body.endAt),
      ],
    );
    return { booking: mapBookingRow(inserted.rows[0]) };
  });

  app.delete('/api/bookings/:id', async (req) => {
    const { id } = req.params as { id: string };
    const existing = await pool.query<BookingRow>(
      `SELECT ${BOOKING_SELECT} FROM room_bookings WHERE id = $1`,
      [id],
    );
    const row = existing.rows[0];
    if (!row) throw new HttpError(404, '预约不存在');
    if (row.user_id !== req.authUser!.id && req.authUser!.role !== 'admin') {
      throw new HttpError(403, '无权取消该预约');
    }
    if (row.status !== 'scheduled') throw new HttpError(409, '仅待开始的预约可以取消');
    const updated = await pool.query<BookingRow>(
      `UPDATE room_bookings SET status = 'cancelled'
        WHERE id = $1 AND status = 'scheduled' RETURNING ${BOOKING_SELECT}`,
      [id],
    );
    if (!updated.rows[0]) throw new HttpError(409, '预约状态已变化，请刷新后重试');
    return { booking: mapBookingRow(updated.rows[0]) };
  });

  // ---------- Clubs ----------
  async function loadClubDetail(clubId: string, userId: string): Promise<ClubDetail> {
    const clubRes = await pool.query<ClubRow>(
      `SELECT c.id, c.name, c.description, c.owner_id, u.display_name AS owner_name, c.invite_code, c.created_at,
              (SELECT COUNT(*)::int FROM club_members cm2 WHERE cm2.club_id = c.id) AS member_count,
              cm.role AS my_role
         FROM clubs c
         JOIN users u ON u.id = c.owner_id
         LEFT JOIN club_members cm ON cm.club_id = c.id AND cm.user_id = $2
        WHERE c.id = $1`,
      [clubId, userId],
    );
    const row = clubRes.rows[0];
    if (!row) throw new HttpError(404, '俱乐部不存在');
    if (!row.my_role) throw new HttpError(403, '你不是该俱乐部成员');
    const membersRes = await pool.query<{
      user_id: string;
      role: ClubRole;
      joined_at: Date | string;
      display_name: string;
      avatar: string;
      level: number;
      points: string;
    }>(
      `SELECT cm.user_id, cm.role, cm.joined_at, u.display_name, u.avatar, u.level, u.points
         FROM club_members cm
         JOIN users u ON u.id = cm.user_id
        WHERE cm.club_id = $1
        ORDER BY CASE cm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, cm.joined_at ASC`,
      [clubId],
    );
    const members: ClubMemberInfo[] = membersRes.rows.map((m) => ({
      userId: m.user_id,
      displayName: m.display_name,
      avatar: m.avatar,
      level: m.level,
      levelName: points.levelName(m.level),
      points: Number(m.points),
      role: m.role,
      joinedAt: new Date(m.joined_at).getTime(),
    }));
    const sorted = [...members].sort(
      (a, b) =>
        b.points - a.points ||
        b.level - a.level ||
        a.joinedAt - b.joinedAt ||
        a.userId.localeCompare(b.userId),
    );
    const rankings: ClubRankingEntry[] = sorted.map((m, idx) => ({
      rank: idx + 1,
      userId: m.userId,
      displayName: m.displayName,
      avatar: m.avatar,
      level: m.level,
      levelName: m.levelName,
      points: m.points,
      role: m.role,
    }));
    const club = mapClubRow({ ...row, member_count: members.length });
    return { club, members, rankings };
  }

  app.get('/api/clubs', async (req) => {
    const res = await pool.query<ClubRow>(
      `SELECT c.id, c.name, c.description, c.owner_id, u.display_name AS owner_name, c.invite_code, c.created_at,
              (SELECT COUNT(*)::int FROM club_members cm2 WHERE cm2.club_id = c.id) AS member_count,
              cm.role AS my_role
         FROM club_members cm
         JOIN clubs c ON c.id = cm.club_id
         JOIN users u ON u.id = c.owner_id
        WHERE cm.user_id = $1
        ORDER BY cm.joined_at DESC`,
      [req.authUser!.id],
    );
    return { clubs: res.rows.map(mapClubRow) };
  });

  app.post('/api/clubs', async (req) => {
    const user = req.authUser!;
    const body = z
      .object({
        name: z.string().trim().min(1, '俱乐部名称不能为空').max(30, '俱乐部名称最多 30 个字符'),
        description: z.string().trim().max(200, '俱乐部简介最多 200 个字符').default(''),
      })
      .parse(req.body);
    const ownedRes = await pool.query<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM clubs WHERE owner_id = $1',
      [user.id],
    );
    if (ownedRes.rows[0].count >= 10) throw new HttpError(400, '最多创建 10 个俱乐部');
    const club = await withTransaction(pool, async (client) => {
      let code = generateInviteCode();
      for (let i = 0; i < 5; i += 1) {
        const check = await client.query('SELECT 1 FROM clubs WHERE invite_code = $1', [code]);
        if (check.rowCount === 0) break;
        if (i === 4) throw new HttpError(500, '生成邀请码失败，请重试');
        code = generateInviteCode();
      }
      const id = randomUUID();
      const inserted = await client.query<{ created_at: Date | string }>(
        `INSERT INTO clubs (id, name, description, owner_id, invite_code)
         VALUES ($1, $2, $3, $4, $5) RETURNING created_at`,
        [id, body.name, body.description, user.id, code],
      );
      await client.query("INSERT INTO club_members (club_id, user_id, role) VALUES ($1, $2, 'owner')", [
        id,
        user.id,
      ]);
      return mapClubRow({
        id,
        name: body.name,
        description: body.description,
        owner_id: user.id,
        owner_name: user.displayName,
        invite_code: code,
        member_count: 1,
        my_role: 'owner',
        created_at: inserted.rows[0].created_at,
      });
    });
    return { club };
  });

  app.post('/api/clubs/join', async (req) => {
    const user = req.authUser!;
    const body = z
      .object({ code: z.string().trim().min(4, '请输入邀请码').max(20, '邀请码格式不正确') })
      .parse(req.body);
    const code = body.code.toUpperCase();
    const clubRes = await pool.query<ClubRow>(
      `SELECT c.id, c.name, c.description, c.owner_id, u.display_name AS owner_name, c.invite_code, c.created_at,
              (SELECT COUNT(*)::int FROM club_members cm2 WHERE cm2.club_id = c.id) AS member_count,
              NULL::text AS my_role
         FROM clubs c JOIN users u ON u.id = c.owner_id
        WHERE c.invite_code = $1`,
      [code],
    );
    const row = clubRes.rows[0];
    if (!row) throw new HttpError(404, '邀请码无效');
    const existing = await pool.query('SELECT 1 FROM club_members WHERE club_id = $1 AND user_id = $2', [
      row.id,
      user.id,
    ]);
    if (existing.rowCount && existing.rowCount > 0) throw new HttpError(409, '你已在该俱乐部中');
    if (Number(row.member_count) >= 200) throw new HttpError(409, '俱乐部成员已达上限（200 人）');
    await pool.query(
      "INSERT INTO club_members (club_id, user_id, role) VALUES ($1, $2, 'member') ON CONFLICT DO NOTHING",
      [row.id, user.id],
    );
    return {
      club: mapClubRow({ ...row, member_count: Number(row.member_count) + 1, my_role: 'member' }),
    };
  });

  app.get('/api/clubs/:id', async (req) => {
    const { id } = req.params as { id: string };
    return loadClubDetail(id, req.authUser!.id);
  });

  app.patch('/api/clubs/:id', async (req) => {
    const user = req.authUser!;
    const { id } = req.params as { id: string };
    const clubRes = await pool.query<{ owner_id: string }>('SELECT owner_id FROM clubs WHERE id = $1', [id]);
    if (!clubRes.rows[0]) throw new HttpError(404, '俱乐部不存在');
    if (clubRes.rows[0].owner_id !== user.id) throw new HttpError(403, '只有俱乐部所有者可以修改资料');
    const body = z
      .object({
        name: z.string().trim().min(1, '俱乐部名称不能为空').max(30, '俱乐部名称最多 30 个字符').optional(),
        description: z.string().trim().max(200, '俱乐部简介最多 200 个字符').optional(),
      })
      .parse(req.body);
    if (body.name === undefined && body.description === undefined) {
      throw new HttpError(400, '没有需要修改的内容');
    }
    const sets: string[] = [];
    const params: unknown[] = [];
    if (body.name !== undefined) {
      params.push(body.name);
      sets.push(`name = $${params.length}`);
    }
    if (body.description !== undefined) {
      params.push(body.description);
      sets.push(`description = $${params.length}`);
    }
    params.push(id);
    await pool.query(`UPDATE clubs SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
    const detail = await loadClubDetail(id, user.id);
    return { club: detail.club };
  });

  app.delete('/api/clubs/:id', async (req) => {
    const user = req.authUser!;
    const { id } = req.params as { id: string };
    const clubRes = await pool.query<{ owner_id: string }>('SELECT owner_id FROM clubs WHERE id = $1', [id]);
    if (!clubRes.rows[0]) throw new HttpError(404, '俱乐部不存在');
    if (clubRes.rows[0].owner_id !== user.id) throw new HttpError(403, '只有俱乐部所有者可以解散俱乐部');
    await pool.query('DELETE FROM clubs WHERE id = $1', [id]);
    return { ok: true };
  });

  app.patch('/api/clubs/:id/members/:userId', async (req) => {
    const user = req.authUser!;
    const { id, userId } = req.params as { id: string; userId: string };
    const body = z.object({ role: z.enum(['admin', 'member']) }).parse(req.body);
    const clubRes = await pool.query<{ owner_id: string }>('SELECT owner_id FROM clubs WHERE id = $1', [id]);
    if (!clubRes.rows[0]) throw new HttpError(404, '俱乐部不存在');
    if (clubRes.rows[0].owner_id !== user.id) throw new HttpError(403, '只有俱乐部所有者可以调整管理员');
    if (userId === clubRes.rows[0].owner_id) throw new HttpError(400, '不能修改俱乐部所有者角色');
    const target = await pool.query('SELECT 1 FROM club_members WHERE club_id = $1 AND user_id = $2', [
      id,
      userId,
    ]);
    if (target.rowCount === 0) throw new HttpError(404, '成员不存在');
    await pool.query('UPDATE club_members SET role = $1 WHERE club_id = $2 AND user_id = $3', [
      body.role,
      id,
      userId,
    ]);
    return { ok: true, role: body.role };
  });

  app.delete('/api/clubs/:id/members/:userId', async (req) => {
    const user = req.authUser!;
    const { id, userId } = req.params as { id: string; userId: string };
    const clubRes = await pool.query<{ owner_id: string }>('SELECT owner_id FROM clubs WHERE id = $1', [id]);
    if (!clubRes.rows[0]) throw new HttpError(404, '俱乐部不存在');
    const ownerId = clubRes.rows[0].owner_id;
    if (userId === ownerId) throw new HttpError(400, '不能移除俱乐部所有者');
    const actor = await pool.query<{ role: ClubRole }>(
      'SELECT role FROM club_members WHERE club_id = $1 AND user_id = $2',
      [id, user.id],
    );
    const actorRole = actor.rows[0]?.role;
    if (!actorRole) throw new HttpError(403, '你不是该俱乐部成员');
    const target = await pool.query<{ role: ClubRole }>(
      'SELECT role FROM club_members WHERE club_id = $1 AND user_id = $2',
      [id, userId],
    );
    if (!target.rows[0]) throw new HttpError(404, '成员不存在');
    if (actorRole === 'member') throw new HttpError(403, '无权移除成员');
    if (actorRole === 'admin' && target.rows[0].role !== 'member') {
      throw new HttpError(403, '管理员只能移除普通成员');
    }
    await pool.query('DELETE FROM club_members WHERE club_id = $1 AND user_id = $2', [id, userId]);
    return { ok: true };
  });

  app.post('/api/clubs/:id/leave', async (req) => {
    const user = req.authUser!;
    const { id } = req.params as { id: string };
    const membership = await pool.query<{ role: ClubRole }>(
      'SELECT role FROM club_members WHERE club_id = $1 AND user_id = $2',
      [id, user.id],
    );
    const role = membership.rows[0]?.role;
    if (!role) throw new HttpError(404, '你不在该俱乐部中');
    if (role === 'owner') throw new HttpError(400, '俱乐部所有者不能退出，请先解散俱乐部');
    await pool.query('DELETE FROM club_members WHERE club_id = $1 AND user_id = $2', [id, user.id]);
    return { ok: true };
  });

  // ---------- Reports (user) ----------
  app.post('/api/reports', async (req) => {
    const user = req.authUser!;
    const body = z
      .object({
        targetType: z.enum(['user', 'room', 'hand', 'other']),
        targetId: z.string().trim().max(64, '对象编号最多 64 个字符').default(''),
        reason: z.string().trim().min(1, '请填写举报原因').max(100, '举报原因最多 100 个字符'),
        description: z.string().trim().max(500, '补充说明最多 500 个字').default(''),
      })
      .parse(req.body);
    if (body.targetType !== 'other' && !body.targetId) {
      throw new HttpError(400, '请填写举报对象编号');
    }
    const openRes = await pool.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM reports WHERE reporter_id = $1 AND status = 'open'",
      [user.id],
    );
    if (openRes.rows[0].count >= 20) throw new HttpError(400, '待处理举报过多，请等待管理员处理');
    const inserted = await pool.query<ReportRow>(
      `INSERT INTO reports (id, reporter_id, target_type, target_id, reason, description)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, reporter_id, target_type, target_id, reason, description, status, admin_note,
                 handled_by, created_at, handled_at`,
      [
        randomUUID(),
        user.id,
        body.targetType,
        body.targetId,
        body.reason,
        body.description,
      ],
    );
    const report = mapReportRow({
      ...inserted.rows[0],
      reporter_name: user.displayName,
      handled_by_name: null,
    });
    return { report };
  });

  app.get('/api/reports/mine', async (req) => {
    const res = await pool.query<ReportRow>(
      `SELECT r.id, r.reporter_id, reporter.display_name AS reporter_name, r.target_type, r.target_id,
              r.reason, r.description, r.status, r.admin_note, r.handled_by,
              handler.display_name AS handled_by_name, r.created_at, r.handled_at
         FROM reports r
         JOIN users reporter ON reporter.id = r.reporter_id
         LEFT JOIN users handler ON handler.id = r.handled_by
        WHERE r.reporter_id = $1
        ORDER BY r.created_at DESC LIMIT 100`,
      [req.authUser!.id],
    );
    return { reports: res.rows.map(mapReportRow) };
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
      share_token: string | null;
      played_at: Date;
    }>(
      `SELECT h.id, h.room_id, h.room_name, h.hand_number, h.community_cards, h.players, h.message,
              h.share_token, h.played_at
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
        shared: Boolean(r.share_token),
        playedAt: new Date(r.played_at).getTime(),
      };
    });
    return { hands };
  });

  app.get('/api/history/blackjack', async (req) => {
    const query = req.query as { limit?: string };
    const parsed = Number(query.limit ?? 30);
    const limit = Number.isFinite(parsed) ? Math.min(Math.max(Math.floor(parsed), 1), 100) : 30;
    const res = await pool.query<{
      id: string;
      room_id: string;
      room_name: string;
      round_number: number;
      dealer_cards: string[];
      players: Array<{ userId: string; delta: number; outcome: string | null }>;
      message: string;
      played_at: Date;
    }>(
      `SELECT r.id, r.room_id, r.room_name, r.round_number, r.dealer_cards, r.players, r.message, r.played_at
         FROM blackjack_rounds r
         JOIN blackjack_round_participants rp ON rp.round_id = r.id
        WHERE rp.user_id = $1
        ORDER BY r.id DESC
        LIMIT $2`,
      [req.authUser!.id, limit],
    );
    const rounds: BlackjackRoundSummary[] = res.rows.map((r) => {
      const me = (r.players ?? []).find((p) => p.userId === req.authUser!.id);
      return {
        id: Number(r.id),
        roomId: r.room_id,
        roomName: r.room_name,
        roundNumber: r.round_number,
        dealerCards: r.dealer_cards ?? [],
        netDelta: me?.delta ?? 0,
        outcome: me?.outcome ?? null,
        resultMessage: r.message,
        playedAt: new Date(r.played_at).getTime(),
      };
    });
    return { rounds };
  });

  app.get('/api/history/blackjack/:id', async (req) => {
    const { id } = req.params as { id: string };
    const roundId = Number(id);
    if (!Number.isInteger(roundId) || roundId <= 0) throw new HttpError(400, '牌局编号无效');
    const user = req.authUser!;
    const res = await pool.query<{
      id: string;
      room_id: string;
      room_name: string;
      round_number: number;
      dealer_cards: string[];
      players: BlackjackRoundDetail['players'];
      message: string;
      played_at: Date;
    }>(
      `SELECT id, room_id, room_name, round_number, dealer_cards, players, message, played_at
         FROM blackjack_rounds WHERE id = $1`,
      [roundId],
    );
    const row = res.rows[0];
    if (!row) throw new HttpError(404, '牌局记录不存在');
    if (user.role !== 'admin') {
      const part = await pool.query(
        'SELECT 1 FROM blackjack_round_participants WHERE round_id = $1 AND user_id = $2',
        [roundId, user.id],
      );
      if (part.rowCount === 0) throw new HttpError(403, '无权查看该牌局记录');
    }
    const me = (row.players ?? []).find((p) => p.userId === user.id);
    const detail: BlackjackRoundDetail = {
      id: Number(row.id),
      roomId: row.room_id,
      roomName: row.room_name,
      roundNumber: row.round_number,
      dealerCards: row.dealer_cards ?? [],
      netDelta: me?.delta ?? 0,
      outcome: me?.outcome ?? null,
      resultMessage: row.message,
      playedAt: new Date(row.played_at).getTime(),
      players: row.players ?? [],
    };
    return { round: detail };
  });

  app.get('/api/history/:id', async (req) => {
    const { id } = req.params as { id: string };
    const handId = Number(id);
    if (!Number.isInteger(handId) || handId <= 0) throw new HttpError(400, '牌局编号无效');
    const row = await fetchHandRow(handId);
    if (!row) throw new HttpError(404, '牌局记录不存在');
    const user = req.authUser!;
    await assertHandAccess(user, handId, row);
    return {
      hand: buildHandDetail(row, {
        viewerId: user.id,
        isAdmin: user.role === 'admin',
        publicShare: false,
      }),
    };
  });

  app.post('/api/history/:id/share', async (req) => {
    const { id } = req.params as { id: string };
    const handId = Number(id);
    if (!Number.isInteger(handId) || handId <= 0) throw new HttpError(400, '牌局编号无效');
    const row = await fetchHandRow(handId);
    if (!row) throw new HttpError(404, '牌局记录不存在');
    const user = req.authUser!;
    await assertHandAccess(user, handId, row);
    let token = row.share_token;
    if (!token) {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const candidate = randomBytes(18).toString('base64url');
        try {
          const updated = await pool.query<{ share_token: string }>(
            `UPDATE hands SET share_token = $1, shared_by = $2, shared_at = NOW()
              WHERE id = $3 AND share_token IS NULL RETURNING share_token`,
            [candidate, user.id, handId],
          );
          if (updated.rows[0]) {
            token = updated.rows[0].share_token;
            break;
          }
        } catch {
          // token collision, retry with a new candidate
        }
      }
      if (!token) {
        const again = await fetchHandRow(handId);
        token = again?.share_token ?? null;
      }
      if (!token) throw new HttpError(500, '生成分享链接失败，请稍后重试');
    }
    return { shareToken: token, sharePath: `/shared/hand/${token}` };
  });

  app.delete('/api/history/:id/share', async (req) => {
    const { id } = req.params as { id: string };
    const handId = Number(id);
    if (!Number.isInteger(handId) || handId <= 0) throw new HttpError(400, '牌局编号无效');
    const row = await fetchHandRow(handId);
    if (!row) throw new HttpError(404, '牌局记录不存在');
    await assertHandAccess(req.authUser!, handId, row);
    await pool.query('UPDATE hands SET share_token = NULL, shared_by = NULL, shared_at = NULL WHERE id = $1', [
      handId,
    ]);
    return { ok: true };
  });

  app.get('/api/shared/hands/:token', async (req) => {
    const { token } = req.params as { token: string };
    if (!SHARE_TOKEN_RE.test(token)) throw new HttpError(404, '分享链接无效或已取消');
    const res = await pool.query<HandRow>(
      `SELECT id, room_id, room_name, hand_number, community_cards, players, events, pots, message,
              share_token, played_at
         FROM hands WHERE share_token = $1`,
      [token],
    );
    const row = res.rows[0];
    if (!row) throw new HttpError(404, '分享链接无效或已取消');
    return {
      hand: buildHandDetail(row, { viewerId: '', isAdmin: false, publicShare: true }),
    };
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

  // ---------- Admin: bookings / reports / activities / risk ----------
  app.get('/api/admin/bookings', async (req) => {
    assertAdmin(req);
    const res = await pool.query<BookingRow>(
      `SELECT b.id, b.user_id, u.display_name AS user_name, b.title, b.small_blind, b.big_blind,
              b.starting_chips, b.max_players, b.turn_timeout_sec, b.allow_rebuy, b.is_private,
              b.start_at, b.end_at, b.status, b.room_id, b.reminded_at, b.created_at
         FROM room_bookings b
         JOIN users u ON u.id = b.user_id
        ORDER BY b.start_at DESC LIMIT 200`,
    );
    return { bookings: res.rows.map(mapBookingRow) };
  });

  app.get('/api/admin/reports', async (req) => {
    assertAdmin(req);
    const query = req.query as { status?: string };
    const status = query.status;
    const filter = status === 'open' || status === 'resolved' || status === 'rejected' ? status : null;
    const res = await pool.query<ReportRow>(
      `SELECT r.id, r.reporter_id, reporter.display_name AS reporter_name, r.target_type, r.target_id,
              r.reason, r.description, r.status, r.admin_note, r.handled_by,
              handler.display_name AS handled_by_name, r.created_at, r.handled_at
         FROM reports r
         JOIN users reporter ON reporter.id = r.reporter_id
         LEFT JOIN users handler ON handler.id = r.handled_by
        WHERE ($1::text IS NULL OR r.status = $1)
        ORDER BY CASE r.status WHEN 'open' THEN 0 ELSE 1 END, r.created_at DESC
        LIMIT 200`,
      [filter],
    );
    return { reports: res.rows.map(mapReportRow) };
  });

  app.patch('/api/admin/reports/:id', async (req) => {
    assertAdmin(req);
    const { id } = req.params as { id: string };
    const body = z
      .object({
        status: z.enum(['resolved', 'rejected']),
        adminNote: z.string().trim().max(300, '处理备注最多 300 个字').default(''),
      })
      .parse(req.body);
    const updated = await pool.query<ReportRow>(
      `UPDATE reports
          SET status = $1, admin_note = $2, handled_by = $3, handled_at = NOW()
        WHERE id = $4
        RETURNING id, reporter_id, target_type, target_id, reason, description, status, admin_note,
                  handled_by, created_at, handled_at`,
      [body.status, body.adminNote, req.authUser!.id, id],
    );
    if (!updated.rows[0]) throw new HttpError(404, '举报不存在');
    const reporter = await fetchUser(updated.rows[0].reporter_id);
    return {
      report: mapReportRow({
        ...updated.rows[0],
        reporter_name: reporter.display_name,
        handled_by_name: req.authUser!.displayName,
      }),
    };
  });

  const activityInputSchema = z.object({
    title: z.string().trim().min(1, '活动标题不能为空').max(40, '活动标题最多 40 个字符'),
    description: z.string().trim().max(300, '活动描述最多 300 个字符').default(''),
    enabled: z.boolean().default(true),
    startAt: z.number().int('开始时间无效').nullable().optional(),
    endAt: z.number().int('结束时间无效').nullable().optional(),
  });

  app.get('/api/admin/activities', async (req) => {
    assertAdmin(req);
    const res = await pool.query<ActivityRow>(
      `SELECT ${ACTIVITY_SELECT} FROM activities ORDER BY created_at DESC LIMIT 100`,
    );
    return { activities: res.rows.map(mapActivityRow) };
  });

  app.post('/api/admin/activities', async (req) => {
    assertAdmin(req);
    const body = activityInputSchema.parse(req.body);
    const startAt = body.startAt ?? null;
    const endAt = body.endAt ?? null;
    if (startAt !== null && endAt !== null && endAt <= startAt) {
      throw new HttpError(400, '活动结束时间必须晚于开始时间');
    }
    const inserted = await pool.query<ActivityRow>(
      `INSERT INTO activities (id, title, description, enabled, start_at, end_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING ${ACTIVITY_SELECT}`,
      [
        randomUUID(),
        body.title,
        body.description,
        body.enabled,
        startAt === null ? null : new Date(startAt),
        endAt === null ? null : new Date(endAt),
      ],
    );
    return { activity: mapActivityRow(inserted.rows[0]) };
  });

  app.put('/api/admin/activities/:id', async (req) => {
    assertAdmin(req);
    const { id } = req.params as { id: string };
    const body = activityInputSchema.parse(req.body);
    const startAt = body.startAt ?? null;
    const endAt = body.endAt ?? null;
    if (startAt !== null && endAt !== null && endAt <= startAt) {
      throw new HttpError(400, '活动结束时间必须晚于开始时间');
    }
    const updated = await pool.query<ActivityRow>(
      `UPDATE activities
          SET title = $1, description = $2, enabled = $3, start_at = $4, end_at = $5
        WHERE id = $6
        RETURNING ${ACTIVITY_SELECT}`,
      [
        body.title,
        body.description,
        body.enabled,
        startAt === null ? null : new Date(startAt),
        endAt === null ? null : new Date(endAt),
        id,
      ],
    );
    if (!updated.rows[0]) throw new HttpError(404, '活动不存在');
    return { activity: mapActivityRow(updated.rows[0]) };
  });

  app.delete('/api/admin/activities/:id', async (req) => {
    assertAdmin(req);
    const { id } = req.params as { id: string };
    const res = await pool.query('DELETE FROM activities WHERE id = $1', [id]);
    if (!res.rowCount) throw new HttpError(404, '活动不存在');
    return { ok: true };
  });

  const tournamentInputSchema = z.object({
    name: z.string().trim().min(1, '赛事名称不能为空').max(30, '赛事名称最多 30 个字符'),
    type: z.enum(['sng', 'mtt']),
    buyIn: z.number().int('报名费必须为整数').min(0, '报名费不能为负').max(1000000, '报名费最多 1000000'),
    startingChips: z.number().int('初始筹码必须为整数').min(100, '初始筹码至少 100').max(1000000, '初始筹码最多 1000000'),
    maxPlayers: z.number().int('人数必须为整数').min(2, '至少 2 人').max(10, '最多 10 人'),
    turnTimeoutSec: z.number().int('倒计时必须为整数').min(5, '倒计时至少 5 秒').max(180, '倒计时最多 180 秒'),
    blindLevels: z
      .array(
        z.object({
          level: z.number().int().min(1).max(50),
          smallBlind: z.number().int().min(1).max(100000),
          bigBlind: z.number().int().min(2).max(200000),
        }),
      )
      .min(1, '至少需要 1 个盲注级别')
      .max(20, '最多 20 个盲注级别'),
    blindLevelSec: z.number().int('升级间隔必须为整数').min(1, '升级间隔至少 1 秒').max(3600, '升级间隔最多 3600 秒'),
    prizePercentages: z.array(z.number().finite().min(0).max(100)).min(1).max(10).optional(),
    startAt: z.number().int('开赛时间无效').nullable().optional(),
  });

  function validateTournamentInput(raw: z.infer<typeof tournamentInputSchema>): CreateTournamentInput {
    const levels = [...raw.blindLevels]
      .map((l) => ({ level: Math.floor(l.level), smallBlind: Math.floor(l.smallBlind), bigBlind: Math.floor(l.bigBlind) }))
      .sort((a, b) => a.level - b.level);
    for (let i = 0; i < levels.length; i += 1) {
      if (levels[i].bigBlind !== levels[i].smallBlind * 2) {
        throw new HttpError(400, '每个盲注级别的大盲必须等于小盲的 2 倍');
      }
      if (i > 0 && (levels[i].level === levels[i - 1].level || levels[i].smallBlind <= levels[i - 1].smallBlind)) {
        throw new HttpError(400, '盲注级别编号与盲注额必须严格递增');
      }
    }
    if (raw.startingChips < levels[0].bigBlind * 10) {
      throw new HttpError(400, `初始筹码必须不少于首个大盲的 10 倍（至少 ${levels[0].bigBlind * 10}）`);
    }
    const percentages = raw.prizePercentages ?? [50, 30, 20];
    const totalPct = percentages.reduce((sum, v) => sum + v, 0);
    if (totalPct <= 0 || totalPct > 100) {
      throw new HttpError(400, '奖励比例之和必须大于 0 且不超过 100');
    }
    let startAt: number | null = null;
    if (raw.type === 'mtt') {
      if (raw.startAt === undefined || raw.startAt === null) {
        throw new HttpError(400, 'MTT 定时赛必须设置开赛时间');
      }
      if (raw.startAt <= Date.now()) throw new HttpError(400, '开赛时间必须晚于当前时间');
      startAt = raw.startAt;
    }
    return {
      name: raw.name,
      type: raw.type,
      buyIn: raw.buyIn,
      startingChips: raw.startingChips,
      maxPlayers: raw.maxPlayers,
      turnTimeoutSec: raw.turnTimeoutSec,
      blindLevels: levels,
      blindLevelSec: raw.blindLevelSec,
      prizePercentages: percentages,
      startAt,
    };
  }

  app.get('/api/admin/tournaments', async (req) => {
    assertAdmin(req);
    const list = await tournaments.listAll();
    return { tournaments: list };
  });

  app.post('/api/admin/tournaments', async (req) => {
    const admin = assertAdmin(req);
    const input = validateTournamentInput(tournamentInputSchema.parse(req.body));
    const tournament = await tournaments.create(admin.id, input);
    return { tournament };
  });

  app.get('/api/admin/tournaments/:id', async (req) => {
    assertAdmin(req);
    const { id } = req.params as { id: string };
    const tournament = await tournaments.getDetail(id, null);
    return { tournament };
  });

  app.post('/api/admin/tournaments/:id/start', async (req) => {
    assertAdmin(req);
    const { id } = req.params as { id: string };
    const tournament = await tournaments.startTournament(id);
    return { tournament };
  });

  app.post('/api/admin/tournaments/:id/cancel', async (req) => {
    assertAdmin(req);
    const { id } = req.params as { id: string };
    const tournament = await tournaments.cancel(id);
    return { tournament };
  });

  app.get('/api/admin/risk/same-table', async (req) => {
    assertAdmin(req);
    const query = req.query as { days?: string; minHands?: string };
    const daysRaw = Number(query.days ?? 30);
    const days = Number.isFinite(daysRaw) ? Math.min(Math.max(Math.floor(daysRaw), 1), 180) : 30;
    const minRaw = Number(query.minHands ?? 5);
    const minHands = Number.isFinite(minRaw) ? Math.min(Math.max(Math.floor(minRaw), 1), 500) : 5;
    const res = await pool.query<{
      user_a: string;
      user_b: string;
      name_a: string | null;
      name_b: string | null;
      shared_hands: number;
      shared_rooms: number;
      last_played_at: Date | string;
    }>(
      `SELECT pair.user_a, pair.user_b, pair.shared_hands, pair.shared_rooms, pair.last_played_at,
              ua.display_name AS name_a, ub.display_name AS name_b
         FROM (
           SELECT LEAST(a.user_id, b.user_id) AS user_a,
                  GREATEST(a.user_id, b.user_id) AS user_b,
                  COUNT(DISTINCT h.id)::int AS shared_hands,
                  COUNT(DISTINCT h.room_id)::int AS shared_rooms,
                  MAX(h.played_at) AS last_played_at
             FROM hands h
             JOIN hand_participants a ON a.hand_id = h.id
             JOIN hand_participants b ON b.hand_id = h.id AND a.user_id < b.user_id
            WHERE h.played_at >= NOW() - ($1::int * INTERVAL '1 day')
            GROUP BY 1, 2
           HAVING COUNT(DISTINCT h.id) >= $2::int
         ) pair
         LEFT JOIN users ua ON ua.id = pair.user_a
         LEFT JOIN users ub ON ub.id = pair.user_b
        ORDER BY pair.shared_hands DESC, pair.last_played_at DESC
        LIMIT 100`,
      [days, minHands],
    );
    const rows: RiskSameTableRow[] = res.rows.map((r) => ({
      userIdA: r.user_a,
      nameA: r.name_a ?? '未知用户',
      userIdB: r.user_b,
      nameB: r.name_b ?? '未知用户',
      sharedHands: r.shared_hands,
      sharedRooms: r.shared_rooms,
      lastPlayedAt: new Date(r.last_played_at).getTime(),
    }));
    return { rows, criteria: { days, minHands } };
  });

  app.get('/api/admin/risk/win-rates', async (req) => {
    assertAdmin(req);
    const query = req.query as { days?: string; minHands?: string };
    const daysRaw = Number(query.days ?? 30);
    const days = Number.isFinite(daysRaw) ? Math.min(Math.max(Math.floor(daysRaw), 1), 180) : 30;
    const minRaw = Number(query.minHands ?? 10);
    const minHands = Number.isFinite(minRaw) ? Math.min(Math.max(Math.floor(minRaw), 1), 500) : 10;
    const res = await pool.query<{
      user_id: string;
      display_name: string;
      hands_played: number;
      hands_won: number;
      net_chips: string;
      biggest_win: string;
    }>(
      `SELECT x.user_id, x.display_name, x.hands_played, x.hands_won, x.net_chips, x.biggest_win
         FROM (
           SELECT hp.user_id, MAX(u.display_name) AS display_name,
                  COUNT(*)::int AS hands_played,
                  COUNT(*) FILTER (WHERE COALESCE((pl->>'delta')::bigint, 0) > 0)::int AS hands_won,
                  COALESCE(SUM(COALESCE((pl->>'delta')::bigint, 0)), 0)::bigint AS net_chips,
                  COALESCE(MAX(COALESCE((pl->>'delta')::bigint, 0)), 0)::bigint AS biggest_win
             FROM hands h
             JOIN hand_participants hp ON hp.hand_id = h.id
             JOIN users u ON u.id = hp.user_id
             LEFT JOIN LATERAL (
               SELECT elem AS pl
                 FROM jsonb_array_elements(h.players) AS elem
                WHERE elem->>'userId' = hp.user_id
                LIMIT 1
             ) pj ON TRUE
            WHERE h.played_at >= NOW() - ($1::int * INTERVAL '1 day')
            GROUP BY hp.user_id
           HAVING COUNT(*) >= $2::int
         ) x
        ORDER BY (x.hands_won::float / NULLIF(x.hands_played, 0)) DESC, x.hands_played DESC
        LIMIT 100`,
      [days, minHands],
    );
    const threshold = 0.65;
    const rows: RiskWinRateRow[] = res.rows.map((r) => {
      const winRate = r.hands_played > 0 ? r.hands_won / r.hands_played : 0;
      return {
        userId: r.user_id,
        displayName: r.display_name,
        handsPlayed: r.hands_played,
        handsWon: r.hands_won,
        winRate,
        netChips: Number(r.net_chips),
        biggestWin: Number(r.biggest_win),
        abnormal: r.hands_played >= minHands && winRate >= threshold,
      };
    });
    return { rows, criteria: { days, minHands, abnormalWinRate: threshold } };
  });

  app.get('/api/admin/risk/collusion', async (req) => {
    assertAdmin(req);
    const query = req.query as { days?: string; minHands?: string; minScore?: string };
    const daysRaw = Number(query.days ?? 30);
    const days = Number.isFinite(daysRaw) ? Math.min(Math.max(Math.floor(daysRaw), 1), 180) : 30;
    const minRaw = Number(query.minHands ?? 5);
    const minHands = Number.isFinite(minRaw) ? Math.min(Math.max(Math.floor(minRaw), 1), 500) : 5;
    const scoreRaw = Number(query.minScore ?? 40);
    const minScore = Number.isFinite(scoreRaw) ? Math.min(Math.max(Math.floor(scoreRaw), 0), 100) : 40;
    const handsRes = await pool.query<{ room_id: string; played_at: Date | string; players: unknown }>(
      `SELECT room_id, played_at, players
         FROM hands
        WHERE played_at >= NOW() - ($1::int * INTERVAL '1 day')
        ORDER BY played_at DESC, id DESC
        LIMIT 5000`,
      [days],
    );
    const inputs: CollusionHandInput[] = handsRes.rows.map((r) => ({
      roomId: r.room_id,
      playedAt: new Date(r.played_at).getTime(),
      players: Array.isArray(r.players)
        ? (r.players as Array<{ userId?: unknown; name?: unknown; delta?: unknown }>)
            .filter((p) => p && typeof p.userId === 'string')
            .map((p) => ({
              userId: String(p.userId),
              name: typeof p.name === 'string' ? p.name : undefined,
              delta: Number(p.delta ?? 0),
            }))
        : [],
    }));
    const { rows, criteria } = computeCollusionRisk(inputs, { minHands, minScore, days });
    const ids = [...new Set(rows.flatMap((r) => [r.userIdA, r.userIdB]))];
    if (ids.length > 0) {
      const namesRes = await pool.query<{ id: string; display_name: string }>(
        'SELECT id, display_name FROM users WHERE id = ANY($1::text[])',
        [ids],
      );
      const nameMap = new Map(namesRes.rows.map((r) => [r.id, r.display_name]));
      for (const row of rows) {
        row.nameA = nameMap.get(row.userIdA) ?? row.nameA;
        row.nameB = nameMap.get(row.userIdB) ?? row.nameB;
      }
    }
    return { rows, criteria };
  });

  app.get('/api/admin/risk/devices', async (req) => {
    assertAdmin(req);
    const res = await pool.query<{
      user_id: string;
      user_name: string;
      device_id: string;
      user_agent: string;
      first_seen_at: Date | string;
      last_seen_at: Date | string;
    }>(
      `SELECT d.user_id, u.display_name AS user_name, d.device_id, d.user_agent,
              d.first_seen_at, d.last_seen_at
         FROM login_devices d
         JOIN users u ON u.id = d.user_id
        ORDER BY d.last_seen_at DESC
        LIMIT 300`,
    );
    const devices: LoginDevice[] = res.rows.map((r) => ({
      userId: r.user_id,
      userName: r.user_name,
      deviceId: r.device_id,
      userAgent: r.user_agent,
      firstSeenAt: new Date(r.first_seen_at).getTime(),
      lastSeenAt: new Date(r.last_seen_at).getTime(),
    }));
    return { devices, limitPerUser: config.maxDevicesPerUser };
  });

  app.delete('/api/admin/risk/devices/:userId', async (req) => {
    assertAdmin(req);
    const { userId } = req.params as { userId: string };
    const res = await pool.query('DELETE FROM login_devices WHERE user_id = $1', [userId]);
    return { ok: true, removed: res.rowCount ?? 0 };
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
      rooms: manager.listAllRooms().length + blackjack.listAllRooms().length,
      hands: Number(handsRes.rows[0].count),
      onlineSockets: hub.onlineCount(),
    };
    return overview;
  });

  app.get('/api/admin/dashboard', async (req) => {
    assertAdmin(req);
    const [
      usersRes,
      guestsRes,
      handsRes,
      clubsRes,
      bookingsRes,
      reportsRes,
      activitiesRes,
      trendsRes,
    ] = await Promise.all([
      pool.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM users'),
      pool.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM users WHERE kind = $1', ['guest']),
      pool.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM hands'),
      pool.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM clubs'),
      pool.query<{ count: string }>(
        "SELECT COUNT(*)::text AS count FROM room_bookings WHERE status = 'scheduled'",
      ),
      pool.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM reports WHERE status = 'open'"),
      pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM activities
          WHERE enabled = TRUE
            AND (start_at IS NULL OR start_at <= NOW())
            AND (end_at IS NULL OR end_at >= NOW())`,
      ),
      pool.query<{
        date: string;
        new_users: number;
        hands: number;
        points_delta: string;
        wallet_volume: string;
      }>(
        `WITH days AS (
           SELECT generate_series(CURRENT_DATE - INTERVAL '6 days', CURRENT_DATE, INTERVAL '1 day')::date AS day
         )
         SELECT to_char(d.day, 'YYYY-MM-DD') AS date,
                (SELECT COUNT(*)::int FROM users u WHERE u.created_at::date = d.day) AS new_users,
                (SELECT COUNT(*)::int FROM hands h WHERE h.played_at::date = d.day) AS hands,
                (SELECT COALESCE(SUM(pl.delta), 0)::bigint FROM points_ledger pl WHERE pl.created_at::date = d.day) AS points_delta,
                (SELECT COALESCE(SUM(ABS(wl.delta)), 0)::bigint FROM wallet_ledger wl WHERE wl.created_at::date = d.day) AS wallet_volume
           FROM days d
          ORDER BY d.day ASC`,
      ),
    ]);
    const trends: DashboardTrendPoint[] = trendsRes.rows.map((r) => ({
      date: r.date,
      newUsers: r.new_users,
      hands: r.hands,
      pointsDelta: Number(r.points_delta),
      walletVolume: Number(r.wallet_volume),
    }));
    const dashboard: AdminDashboard = {
      users: Number(usersRes.rows[0].count),
      guests: Number(guestsRes.rows[0].count),
      rooms: manager.listAllRooms().length + blackjack.listAllRooms().length,
      hands: Number(handsRes.rows[0].count),
      onlineSockets: hub.onlineCount(),
      clubs: Number(clubsRes.rows[0].count),
      scheduledBookings: Number(bookingsRes.rows[0].count),
      openReports: Number(reportsRes.rows[0].count),
      activities: Number(activitiesRes.rows[0].count),
      trends,
    };
    return dashboard;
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
    const rooms = [...manager.listAllRooms(), ...blackjack.listAllRooms()].sort(
      (a, b) => b.createdAt - a.createdAt,
    );
    return { rooms };
  });

  app.post('/api/admin/rooms/:id/close', async (req) => {
    assertAdmin(req);
    const { id } = req.params as { id: string };
    const roomId = id.toUpperCase();
    const bjRuntime = blackjack.getRuntime(roomId);
    if (bjRuntime) {
      await blackjack.closeRoom(bjRuntime, '房间已被管理员关闭');
      return { ok: true };
    }
    const runtime = manager.getRuntime(roomId);
    if (!runtime) throw new HttpError(404, '房间不存在或已关闭');
    if (runtime.kind === 'tournament') throw new HttpError(409, '赛事牌桌请通过赛事管理操作');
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
        `SELECT id, kind, identifier, display_name, avatar, role, banned, balance, points, level, online_seconds, equipped_frame, equipped_title, equipped_theme, created_at,
                (last_daily_grant_day IS DISTINCT FROM (NOW() AT TIME ZONE 'Asia/Shanghai')::date) AS needs_daily_grant
           FROM users WHERE id = $1`,
        [payload.sub],
      );
      const row = res.rows[0];
      if (!row) return next(new Error('用户不存在'));
      if (row.banned) return next(new Error('账号已被封禁'));
      if (row.needs_daily_grant) {
        await ensureDailyChipGrant(pool, row.id, config.dailyChips);
      }
      const deviceId = normalizeDeviceId(
        typeof socket.handshake.auth?.deviceId === 'string' ? socket.handshake.auth.deviceId : undefined,
      );
      try {
        await trackLoginDevice(
          { id: row.id, kind: row.kind },
          deviceId,
          String(socket.handshake.headers['user-agent'] ?? ''),
        );
      } catch (err) {
        if (err instanceof HttpError) return next(new Error(err.message));
        throw err;
      }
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
    socket.emit('lobby:rooms', { rooms: manager.listPublicLobbyRooms() });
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
    blackjack,
    points,
    bookings,
    tournaments,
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
      tournaments.stop();
      bookings.stop();
      blackjack.shutdown();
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
