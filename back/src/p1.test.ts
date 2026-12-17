import Redis from 'ioredis';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Activity, AdminDashboard, ClubDetail, ClubSummary, ReportItem, RoomBooking } from '@poker/protocol';
import { createApp, type AppContext } from './app';
import { createPool, runMigrations, type Pool } from './db';
import { api, guestLogin, TestClient, waitUntil } from './testUtils';

const TEST_CONFIG = {
  dailyChips: 10000,
  autoBotsEnabled: false,
  autoNextHandMs: 60000,
  afkTimeoutLimit: 3,
  otpRateLimitSec: 1,
  allowOtpDev: true,
  adminIdentifiers: ['admin@poker.local'],
  chatMinIntervalMs: 800,
  onlineTickMs: 100,
  bookingTickMs: 40,
  maxDevicesPerUser: 2,
};

let pool: Pool;
let redis: Redis;
let ctx: AppContext;
let baseUrl: string;
let clients: TestClient[] = [];

async function resetWorld(): Promise<void> {
  await pool.query(
    `TRUNCATE tournament_entries, tournaments, points_ledger, online_daily, user_items, items, hand_participants, hands, wallet_ledger,
              otp_codes, user_stats, rooms, room_bookings, club_members, clubs, login_devices,
              reports, activities, users RESTART IDENTITY CASCADE`,
  );
  await pool.query('DELETE FROM levels');
  const levels = [
    [1, '新手', 0],
    [2, '进阶', 100],
    [3, '高手', 300],
    [4, '大师', 800],
    [5, '传奇', 2000],
  ];
  for (const [level, name, minPoints] of levels) {
    await pool.query('INSERT INTO levels (level, name, min_points) VALUES ($1, $2, $3)', [
      level,
      name,
      minPoints,
    ]);
  }
  await pool.query(
    `INSERT INTO app_settings (key, value, updated_at)
     VALUES ('points_rules', $1::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [
      JSON.stringify({
        handWinPointsPer100: 20,
        handLossPointsPer100: 10,
        onlinePointsPerMinute: 2,
        onlineDailyCapMinutes: 120,
      }),
    ],
  );
  const keys = await redis.keys('otp:rl:*');
  if (keys.length > 0) await redis.del(...keys);
}

beforeAll(async () => {
  pool = createPool();
  redis = new Redis('redis://127.0.0.1:56379');
  await runMigrations(pool);
});

beforeEach(async () => {
  await resetWorld();
  ctx = await createApp({ pool, config: TEST_CONFIG });
  await ctx.points.reload();
  baseUrl = await ctx.listen(0, '127.0.0.1');
  clients = [];
});

afterEach(async () => {
  for (const c of clients) c.close();
  clients = [];
  await ctx.close();
});

afterAll(async () => {
  await redis.quit();
  await pool.end();
});

async function getAdminToken(): Promise<string> {
  await redis.del('otp:rl:admin@poker.local');
  const otp = await api<{ devCode: string }>(baseUrl, 'POST', '/api/auth/request-otp', undefined, {
    acceptedTerms: true,
    identifier: 'admin@poker.local',
  });
  if (otp.status !== 200) throw new Error(`admin otp failed: ${JSON.stringify(otp)}`);
  const verified = await api<{ token: string }>(baseUrl, 'POST', '/api/auth/verify-otp', undefined, {
    acceptedTerms: true,
    identifier: 'admin@poker.local',
    code: otp.body.devCode,
    displayName: '管理员',
  });
  if (verified.status !== 200) throw new Error(`admin verify failed: ${JSON.stringify(verified)}`);
  return verified.body.token;
}

async function otpLogin(
  identifier: string,
  deviceId?: string,
): Promise<{ status: number; body: { token?: string; user?: { id: string }; error?: string } }> {
  await redis.del(`otp:rl:${identifier}`);
  const otp = await api<{ devCode: string }>(baseUrl, 'POST', '/api/auth/request-otp', undefined, {
    acceptedTerms: true,
    identifier,
  });
  if (otp.status !== 200) throw new Error(`otp failed: ${JSON.stringify(otp)}`);
  const headers: Record<string, string> = deviceId ? { 'X-Device-Id': deviceId } : {};
  return api(baseUrl, 'POST', '/api/auth/verify-otp', undefined, {
    acceptedTerms: true,
    identifier,
    code: otp.body.devCode,
    displayName: '设备用户',
  }, headers);
}

async function addPoints(adminToken: string, userId: string, delta: number): Promise<void> {
  const res = await api(baseUrl, 'POST', '/api/admin/points/adjust', adminToken, {
    userId,
    delta,
    note: '测试调整',
  });
  if (res.status !== 200) throw new Error(`adjust failed: ${JSON.stringify(res)}`);
}

async function insertHand(
  roomId: string,
  roomName: string,
  handNumber: number,
  players: Array<{ userId: string; delta: number }>,
): Promise<void> {
  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO hands (room_id, room_name, hand_number, community_cards, players, events, pots, message, played_at)
     VALUES ($1, $2, $3, '[]'::jsonb, $4::jsonb, '[]'::jsonb, '[]'::jsonb, '测试牌局', NOW())
     RETURNING id`,
    [roomId, roomName, handNumber, JSON.stringify(players.map((p) => ({ ...p, name: p.userId })))],
  );
  for (const p of players) {
    await pool.query('INSERT INTO hand_participants (hand_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
      inserted.rows[0].id,
      p.userId,
    ]);
  }
}

describe('P1 room bookings', () => {
  it('creates, validates, conflicts, lists and cancels bookings', async () => {
    const player = await guestLogin(baseUrl, '预约玩家');
    const other = await guestLogin(baseUrl, '其他玩家');
    const adminToken = await getAdminToken();
    const now = Date.now();
    const base = {
      title: '晚间常规局',
      smallBlind: 10,
      startingChips: 2000,
      maxPlayers: 6,
      turnTimeoutSec: 30,
      allowRebuy: true,
      isPrivate: false,
    };

    const tooShort = await api(baseUrl, 'POST', '/api/bookings', player.token, {
      ...base,
      startAt: now + 60_000,
      endAt: now + 60_000 + 5 * 60_000,
    });
    expect(tooShort.status).toBe(400);
    const tooLong = await api(baseUrl, 'POST', '/api/bookings', player.token, {
      ...base,
      startAt: now + 60_000,
      endAt: now + 60_000 + 5 * 3600_000,
    });
    expect(tooLong.status).toBe(400);
    const past = await api(baseUrl, 'POST', '/api/bookings', player.token, {
      ...base,
      startAt: now - 5 * 60_000,
      endAt: now + 15 * 60_000,
    });
    expect(past.status).toBe(400);
    const farFuture = await api(baseUrl, 'POST', '/api/bookings', player.token, {
      ...base,
      startAt: now + 8 * 24 * 3600_000,
      endAt: now + 8 * 24 * 3600_000 + 30 * 60_000,
    });
    expect(farFuture.status).toBe(400);
    const lowChips = await api(baseUrl, 'POST', '/api/bookings', player.token, {
      ...base,
      startingChips: 200,
      smallBlind: 100,
      startAt: now + 60_000,
      endAt: now + 30 * 60_000,
    });
    expect(lowChips.status).toBe(400);
    const unauth = await api(baseUrl, 'POST', '/api/bookings', undefined, {
      ...base,
      startAt: now + 60_000,
      endAt: now + 30 * 60_000,
    });
    expect(unauth.status).toBe(401);

    const created = await api<{ booking: RoomBooking }>(baseUrl, 'POST', '/api/bookings', player.token, {
      ...base,
      startAt: now + 3600_000,
      endAt: now + 3600_000 + 60 * 60_000,
    });
    expect(created.status).toBe(200);
    expect(created.body.booking).toMatchObject({
      title: '晚间常规局',
      smallBlind: 10,
      bigBlind: 20,
      status: 'scheduled',
      roomId: null,
    });

    const conflict = await api(baseUrl, 'POST', '/api/bookings', player.token, {
      ...base,
      startAt: now + 3600_000 + 30 * 60_000,
      endAt: now + 3600_000 + 90 * 60_000,
    });
    expect(conflict.status).toBe(409);

    const mine = await api<{ bookings: RoomBooking[] }>(baseUrl, 'GET', '/api/bookings', player.token);
    expect(mine.status).toBe(200);
    expect(mine.body.bookings).toHaveLength(1);
    const bookingId = created.body.booking.id;

    const forbiddenCancel = await api(baseUrl, 'DELETE', `/api/bookings/${bookingId}`, other.token);
    expect(forbiddenCancel.status).toBe(403);
    const cancelled = await api<{ booking: RoomBooking }>(baseUrl, 'DELETE', `/api/bookings/${bookingId}`, player.token);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.booking.status).toBe('cancelled');
    const cancelAgain = await api(baseUrl, 'DELETE', `/api/bookings/${bookingId}`, player.token);
    expect(cancelAgain.status).toBe(409);
    const missingCancel = await api(baseUrl, 'DELETE', '/api/bookings/not-found', player.token);
    expect(missingCancel.status).toBe(404);

    const adminForbidden = await api(baseUrl, 'GET', '/api/admin/bookings', player.token);
    expect(adminForbidden.status).toBe(403);
    const adminList = await api<{ bookings: RoomBooking[] }>(baseUrl, 'GET', '/api/admin/bookings', adminToken);
    expect(adminList.status).toBe(200);
    expect(adminList.body.bookings).toHaveLength(1);
    expect(adminList.body.bookings[0].userName).toBe('预约玩家');
    expect(adminList.body.bookings[0].status).toBe('cancelled');
  });

  it('creates the room at start time and emits a booking reminder event', async () => {
    const player = await guestLogin(baseUrl, '到点玩家');
    const client = new TestClient(baseUrl, player.token);
    clients.push(client);
    await client.connect();

    const now = Date.now();
    const created = await api<{ booking: RoomBooking }>(baseUrl, 'POST', '/api/bookings', player.token, {
      title: '到点提醒局',
      smallBlind: 5,
      startingChips: 1000,
      maxPlayers: 4,
      turnTimeoutSec: 20,
      allowRebuy: false,
      isPrivate: true,
      startAt: now + 400,
      endAt: now + 15 * 60_000,
    });
    expect(created.status).toBe(200);
    const bookingId = created.body.booking.id;

    const reminder = await waitUntil(
      () => (client.bookingReminders.length > 0 ? client.bookingReminders[0] : null),
      6000,
      'booking reminder',
    );
    expect(reminder.roomId).toBeTruthy();
    expect(reminder.message).toContain('到点提醒局');
    expect(reminder.booking.id).toBe(bookingId);
    expect(reminder.booking.status).toBe('started');
    expect(reminder.booking.roomId).toBe(reminder.roomId);
    expect(reminder.booking.remindedAt).toBeGreaterThan(0);

    const mine = await api<{ bookings: RoomBooking[] }>(baseUrl, 'GET', '/api/bookings', player.token);
    expect(mine.body.bookings[0]).toMatchObject({ status: 'started', roomId: reminder.roomId });

    const room = await api<{ room: { id: string; hostId: string; name: string; isPrivate: boolean; smallBlind: number } }>(
      baseUrl,
      'GET',
      `/api/rooms/${reminder.roomId}`,
      player.token,
    );
    expect(room.status).toBe(200);
    expect(room.body.room).toMatchObject({
      id: reminder.roomId,
      hostId: player.user.id,
      name: '到点提醒局',
      isPrivate: true,
      smallBlind: 5,
    });
  });
});

describe('P1 clubs', () => {
  it('supports club creation, invite join, permissions and rankings', async () => {
    const owner = await guestLogin(baseUrl, '俱乐部会长');
    const memberA = await guestLogin(baseUrl, '俱乐部管理');
    const memberB = await guestLogin(baseUrl, '俱乐部成员');
    const outsider = await guestLogin(baseUrl, '路人玩家');
    const adminToken = await getAdminToken();

    const badCreate = await api(baseUrl, 'POST', '/api/clubs', owner.token, { name: '' });
    expect(badCreate.status).toBe(400);
    const created = await api<{ club: ClubSummary }>(baseUrl, 'POST', '/api/clubs', owner.token, {
      name: '深夜牌友会',
      description: '每周五晚固定局',
    });
    expect(created.status).toBe(200);
    const club = created.body.club;
    expect(club).toMatchObject({ name: '深夜牌友会', myRole: 'owner', memberCount: 1 });
    expect(club.inviteCode).toMatch(/^[A-Z2-9]{8}$/);

    const notMemberDetail = await api(baseUrl, 'GET', `/api/clubs/${club.id}`, outsider.token);
    expect(notMemberDetail.status).toBe(403);
    const invalidJoin = await api(baseUrl, 'POST', '/api/clubs/join', outsider.token, { code: 'ZZZZZZZZ' });
    expect(invalidJoin.status).toBe(404);

    const joinA = await api<{ club: ClubSummary }>(baseUrl, 'POST', '/api/clubs/join', memberA.token, {
      code: club.inviteCode!.toLowerCase(),
    });
    expect(joinA.status).toBe(200);
    expect(joinA.body.club.myRole).toBe('member');
    expect(joinA.body.club.inviteCode).toBeNull();
    const joinADup = await api(baseUrl, 'POST', '/api/clubs/join', memberA.token, { code: club.inviteCode });
    expect(joinADup.status).toBe(409);
    const joinB = await api(baseUrl, 'POST', '/api/clubs/join', memberB.token, { code: club.inviteCode });
    expect(joinB.status).toBe(200);

    const myClubs = await api<{ clubs: ClubSummary[] }>(baseUrl, 'GET', '/api/clubs', memberA.token);
    expect(myClubs.status).toBe(200);
    expect(myClubs.body.clubs).toHaveLength(1);
    expect(myClubs.body.clubs[0].memberCount).toBe(3);

    await addPoints(adminToken, memberA.user.id, 150);
    await addPoints(adminToken, memberB.user.id, 50);
    const detail = await api<ClubDetail>(baseUrl, 'GET', `/api/clubs/${club.id}`, memberA.token);
    expect(detail.status).toBe(200);
    expect(detail.body.members).toHaveLength(3);
    expect(detail.body.club.inviteCode).toBeNull();
    expect(detail.body.rankings.map((r) => r.displayName)).toEqual(['俱乐部管理', '俱乐部成员', '俱乐部会长']);
    expect(detail.body.rankings[0]).toMatchObject({ rank: 1, points: 150, level: 2, levelName: '进阶' });
    const ownerDetail = await api<ClubDetail>(baseUrl, 'GET', `/api/clubs/${club.id}`, owner.token);
    expect(ownerDetail.body.club.inviteCode).toBe(club.inviteCode);

    const memberEdit = await api(baseUrl, 'PATCH', `/api/clubs/${club.id}`, memberA.token, { name: '改名' });
    expect(memberEdit.status).toBe(403);
    const ownerEdit = await api<{ club: ClubSummary }>(baseUrl, 'PATCH', `/api/clubs/${club.id}`, owner.token, {
      name: '深夜牌友会2',
      description: '新简介',
    });
    expect(ownerEdit.status).toBe(200);
    expect(ownerEdit.body.club).toMatchObject({ name: '深夜牌友会2', description: '新简介' });

    const promoteByMember = await api(baseUrl, 'PATCH', `/api/clubs/${club.id}/members/${memberB.user.id}`, memberA.token, {
      role: 'admin',
    });
    expect(promoteByMember.status).toBe(403);
    const promoteOwner = await api(baseUrl, 'PATCH', `/api/clubs/${club.id}/members/${owner.user.id}`, owner.token, {
      role: 'admin',
    });
    expect(promoteOwner.status).toBe(400);
    const promoteA = await api(baseUrl, 'PATCH', `/api/clubs/${club.id}/members/${memberA.user.id}`, owner.token, {
      role: 'admin',
    });
    expect(promoteA.status).toBe(200);
    const promoteB = await api(baseUrl, 'PATCH', `/api/clubs/${club.id}/members/${memberB.user.id}`, owner.token, {
      role: 'admin',
    });
    expect(promoteB.status).toBe(200);

    const adminRemoveOwner = await api(baseUrl, 'DELETE', `/api/clubs/${club.id}/members/${owner.user.id}`, memberA.token);
    expect(adminRemoveOwner.status).toBe(400);
    const adminRemoveAdmin = await api(baseUrl, 'DELETE', `/api/clubs/${club.id}/members/${memberB.user.id}`, memberA.token);
    expect(adminRemoveAdmin.status).toBe(403);
    const demoteB = await api(baseUrl, 'PATCH', `/api/clubs/${club.id}/members/${memberB.user.id}`, owner.token, {
      role: 'member',
    });
    expect(demoteB.status).toBe(200);
    const adminRemoveMember = await api(baseUrl, 'DELETE', `/api/clubs/${club.id}/members/${memberB.user.id}`, memberA.token);
    expect(adminRemoveMember.status).toBe(200);
    const removedDetail = await api(baseUrl, 'GET', `/api/clubs/${club.id}`, memberB.token);
    expect(removedDetail.status).toBe(403);
    const removeMissing = await api(baseUrl, 'DELETE', `/api/clubs/${club.id}/members/${memberB.user.id}`, owner.token);
    expect(removeMissing.status).toBe(404);

    const rejoinB = await api(baseUrl, 'POST', '/api/clubs/join', memberB.token, { code: club.inviteCode });
    expect(rejoinB.status).toBe(200);
    const ownerLeave = await api(baseUrl, 'POST', `/api/clubs/${club.id}/leave`, owner.token);
    expect(ownerLeave.status).toBe(400);
    const memberLeave = await api(baseUrl, 'POST', `/api/clubs/${club.id}/leave`, memberB.token);
    expect(memberLeave.status).toBe(200);
    const leaveAgain = await api(baseUrl, 'POST', `/api/clubs/${club.id}/leave`, memberB.token);
    expect(leaveAgain.status).toBe(404);

    const memberDisband = await api(baseUrl, 'DELETE', `/api/clubs/${club.id}`, memberA.token);
    expect(memberDisband.status).toBe(403);
    const disband = await api(baseUrl, 'DELETE', `/api/clubs/${club.id}`, owner.token);
    expect(disband.status).toBe(200);
    const gone = await api(baseUrl, 'GET', `/api/clubs/${club.id}`, owner.token);
    expect(gone.status).toBe(404);
  });
});

describe('P1 reports and activities', () => {
  it('handles user reports and admin processing workflow', async () => {
    const reporter = await guestLogin(baseUrl, '举报玩家');
    const target = await guestLogin(baseUrl, '被举报玩家');
    const adminToken = await getAdminToken();

    const missingTarget = await api(baseUrl, 'POST', '/api/reports', reporter.token, {
      targetType: 'user',
      reason: '恶意拖延',
    });
    expect(missingTarget.status).toBe(400);
    const missingReason = await api(baseUrl, 'POST', '/api/reports', reporter.token, {
      targetType: 'other',
      reason: '  ',
    });
    expect(missingReason.status).toBe(400);
    const badType = await api(baseUrl, 'POST', '/api/reports', reporter.token, {
      targetType: 'wallet',
      targetId: 'x',
      reason: 'x',
    });
    expect(badType.status).toBe(400);

    const first = await api<{ report: ReportItem }>(baseUrl, 'POST', '/api/reports', reporter.token, {
      targetType: 'user',
      targetId: target.user.id,
      reason: '言语辱骂',
      description: '在牌桌聊天中多次辱骂他人',
    });
    expect(first.status).toBe(200);
    expect(first.body.report).toMatchObject({
      reporterId: reporter.user.id,
      reporterName: '举报玩家',
      targetType: 'user',
      targetId: target.user.id,
      status: 'open',
      adminNote: '',
      handledById: null,
    });
    const second = await api<{ report: ReportItem }>(baseUrl, 'POST', '/api/reports', reporter.token, {
      targetType: 'other',
      reason: '功能建议',
    });
    expect(second.status).toBe(200);
    expect(second.body.report.targetId).toBe('');

    const mine = await api<{ reports: ReportItem[] }>(baseUrl, 'GET', '/api/reports/mine', reporter.token);
    expect(mine.status).toBe(200);
    expect(mine.body.reports).toHaveLength(2);

    const forbidden = await api(baseUrl, 'GET', '/api/admin/reports', reporter.token);
    expect(forbidden.status).toBe(403);
    const openList = await api<{ reports: ReportItem[] }>(baseUrl, 'GET', '/api/admin/reports?status=open', adminToken);
    expect(openList.status).toBe(200);
    expect(openList.body.reports).toHaveLength(2);

    const badStatus = await api(baseUrl, 'PATCH', `/api/admin/reports/${first.body.report.id}`, adminToken, {
      status: 'open',
    });
    expect(badStatus.status).toBe(400);
    const missingReport = await api(baseUrl, 'PATCH', '/api/admin/reports/not-found', adminToken, {
      status: 'resolved',
    });
    expect(missingReport.status).toBe(404);
    const resolved = await api<{ report: ReportItem }>(
      baseUrl,
      'PATCH',
      `/api/admin/reports/${first.body.report.id}`,
      adminToken,
      { status: 'resolved', adminNote: '已警告该玩家' },
    );
    expect(resolved.status).toBe(200);
    expect(resolved.body.report).toMatchObject({
      status: 'resolved',
      adminNote: '已警告该玩家',
      handledByName: '管理员',
    });
    expect(resolved.body.report.handledAt).toBeGreaterThan(0);

    const resolvedList = await api<{ reports: ReportItem[] }>(
      baseUrl,
      'GET',
      '/api/admin/reports?status=resolved',
      adminToken,
    );
    expect(resolvedList.body.reports).toHaveLength(1);
    const rejectedList = await api<{ reports: ReportItem[] }>(
      baseUrl,
      'GET',
      '/api/admin/reports?status=rejected',
      adminToken,
    );
    expect(rejectedList.body.reports).toHaveLength(0);
    const mineAfter = await api<{ reports: ReportItem[] }>(baseUrl, 'GET', '/api/reports/mine', reporter.token);
    expect(mineAfter.body.reports.find((r) => r.id === first.body.report.id)).toMatchObject({
      status: 'resolved',
      adminNote: '已警告该玩家',
    });
  });

  it('manages activities, filters public settings and builds admin dashboard', async () => {
    const player = await guestLogin(baseUrl, '看板玩家');
    const player2 = await guestLogin(baseUrl, '看板玩家二');
    const adminToken = await getAdminToken();
    const now = Date.now();

    const forbidden = await api(baseUrl, 'GET', '/api/admin/activities', player.token);
    expect(forbidden.status).toBe(403);
    const forbiddenDashboard = await api(baseUrl, 'GET', '/api/admin/dashboard', player.token);
    expect(forbiddenDashboard.status).toBe(403);

    const invalid = await api(baseUrl, 'POST', '/api/admin/activities', adminToken, {
      title: '错误时间活动',
      startAt: now + 10_000,
      endAt: now,
    });
    expect(invalid.status).toBe(400);

    const active = await api<{ activity: Activity }>(baseUrl, 'POST', '/api/admin/activities', adminToken, {
      title: '周末双倍积分',
      description: '周末所有牌局积分翻倍',
      enabled: true,
    });
    expect(active.status).toBe(200);
    expect(active.body.activity).toMatchObject({ title: '周末双倍积分', enabled: true, active: true });
    const disabled = await api<{ activity: Activity }>(baseUrl, 'POST', '/api/admin/activities', adminToken, {
      title: '关闭的活动',
      enabled: false,
    });
    expect(disabled.status).toBe(200);
    const future = await api<{ activity: Activity }>(baseUrl, 'POST', '/api/admin/activities', adminToken, {
      title: '未来活动',
      enabled: true,
      startAt: now + 24 * 3600_000,
      endAt: now + 48 * 3600_000,
    });
    expect(future.status).toBe(200);
    expect(future.body.activity.active).toBe(false);
    const expired = await api<{ activity: Activity }>(baseUrl, 'POST', '/api/admin/activities', adminToken, {
      title: '过期活动',
      enabled: true,
      startAt: now - 48 * 3600_000,
      endAt: now - 24 * 3600_000,
    });
    expect(expired.status).toBe(200);
    expect(expired.body.activity.active).toBe(false);

    const settings = await api<{ activities: Activity[] }>(baseUrl, 'GET', '/api/settings');
    expect(settings.status).toBe(200);
    expect(settings.body.activities.map((a) => a.title)).toEqual(['周末双倍积分']);

    const adminList = await api<{ activities: Activity[] }>(baseUrl, 'GET', '/api/admin/activities', adminToken);
    expect(adminList.body.activities).toHaveLength(4);

    const badUpdate = await api(baseUrl, 'PUT', `/api/admin/activities/${active.body.activity.id}`, adminToken, {
      title: '周末双倍积分',
      enabled: true,
      startAt: now + 10_000,
      endAt: now + 5_000,
    });
    expect(badUpdate.status).toBe(400);
    const updated = await api<{ activity: Activity }>(
      baseUrl,
      'PUT',
      `/api/admin/activities/${active.body.activity.id}`,
      adminToken,
      {
        title: '周末三倍积分',
        description: '升级活动',
        enabled: true,
        startAt: now - 3600_000,
        endAt: now + 3600_000,
      },
    );
    expect(updated.status).toBe(200);
    expect(updated.body.activity).toMatchObject({ title: '周末三倍积分', active: true });
    const updatedSettings = await api<{ activities: Activity[] }>(baseUrl, 'GET', '/api/settings');
    expect(updatedSettings.body.activities.map((a) => a.title)).toEqual(['周末三倍积分']);

    const missingUpdate = await api(baseUrl, 'PUT', '/api/admin/activities/not-found', adminToken, {
      title: '不存在',
      enabled: true,
    });
    expect(missingUpdate.status).toBe(404);
    const removed = await api(baseUrl, 'DELETE', `/api/admin/activities/${active.body.activity.id}`, adminToken);
    expect(removed.status).toBe(200);
    const removedAgain = await api(baseUrl, 'DELETE', `/api/admin/activities/${active.body.activity.id}`, adminToken);
    expect(removedAgain.status).toBe(404);
    const emptySettings = await api<{ activities: Activity[] }>(baseUrl, 'GET', '/api/settings');
    expect(emptySettings.body.activities).toHaveLength(0);

    // Prepare data for dashboard counts and trends
    const club = await api<{ club: ClubSummary }>(baseUrl, 'POST', '/api/clubs', player.token, { name: '看板俱乐部' });
    expect(club.status).toBe(200);
    await api(baseUrl, 'POST', '/api/bookings', player.token, {
      title: '看板预约',
      smallBlind: 10,
      startingChips: 2000,
      maxPlayers: 4,
      turnTimeoutSec: 30,
      startAt: Date.now() + 3600_000,
      endAt: Date.now() + 7200_000,
    });
    await api(baseUrl, 'POST', '/api/reports', player.token, {
      targetType: 'other',
      reason: '看板举报',
    });
    await addPoints(adminToken, player2.user.id, 75);

    const dashboard = await api<AdminDashboard>(baseUrl, 'GET', '/api/admin/dashboard', adminToken);
    expect(dashboard.status).toBe(200);
    expect(dashboard.body).toMatchObject({
      users: 3,
      guests: 2,
      rooms: 0,
      hands: 0,
      clubs: 1,
      scheduledBookings: 1,
      openReports: 1,
      activities: 0,
    });
    expect(dashboard.body.trends).toHaveLength(7);
    for (const point of dashboard.body.trends) {
      expect(point.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(typeof point.newUsers).toBe('number');
      expect(typeof point.hands).toBe('number');
      expect(typeof point.pointsDelta).toBe('number');
      expect(typeof point.walletVolume).toBe('number');
    }
    const totalPointsDelta = dashboard.body.trends.reduce((sum, p) => sum + p.pointsDelta, 0);
    expect(totalPointsDelta).toBe(75);
    const totalNewUsers = dashboard.body.trends.reduce((sum, p) => sum + p.newUsers, 0);
    expect(totalNewUsers).toBe(3);
  });
});

describe('P1 risk control', () => {
  it('reports frequent same-table pairs and abnormal win rates', async () => {
    const a = await guestLogin(baseUrl, '风控玩家A');
    const b = await guestLogin(baseUrl, '风控玩家B');
    const c = await guestLogin(baseUrl, '风控玩家C');
    const adminToken = await getAdminToken();

    for (let i = 1; i <= 6; i += 1) {
      const aWins = i <= 5;
      await insertHand(`ROOM${i % 2 === 0 ? 'B' : 'A'}`, '风控房间', i, [
        { userId: a.user.id, delta: aWins ? 100 : -80 },
        { userId: b.user.id, delta: aWins ? -100 : 80 },
      ]);
    }
    for (let i = 1; i <= 2; i += 1) {
      await insertHand('ROOMC', '风控房间C', i, [
        { userId: a.user.id, delta: 50 },
        { userId: c.user.id, delta: -50 },
      ]);
    }

    const forbidden = await api(baseUrl, 'GET', '/api/admin/risk/same-table', a.token);
    expect(forbidden.status).toBe(403);
    const sameTable = await api<{
      rows: Array<{
        userIdA: string;
        nameA: string;
        userIdB: string;
        nameB: string;
        sharedHands: number;
        sharedRooms: number;
        lastPlayedAt: number;
      }>;
      criteria: { days: number; minHands: number };
    }>(baseUrl, 'GET', '/api/admin/risk/same-table?days=30&minHands=5', adminToken);
    expect(sameTable.status).toBe(200);
    expect(sameTable.body.criteria).toEqual({ days: 30, minHands: 5 });
    expect(sameTable.body.rows).toHaveLength(1);
    expect(sameTable.body.rows[0]).toMatchObject({
      nameA: expect.any(String),
      nameB: expect.any(String),
      sharedHands: 6,
      sharedRooms: 2,
    });
    expect([sameTable.body.rows[0].userIdA, sameTable.body.rows[0].userIdB].sort()).toEqual(
      [a.user.id, b.user.id].sort(),
    );
    expect(sameTable.body.rows[0].lastPlayedAt).toBeGreaterThan(0);

    const sameTableLow = await api<{ rows: Array<{ sharedHands: number }> }>(
      baseUrl,
      'GET',
      '/api/admin/risk/same-table?days=30&minHands=2',
      adminToken,
    );
    expect(sameTableLow.body.rows).toHaveLength(2);
    expect(sameTableLow.body.rows[0].sharedHands).toBe(6);

    const winRates = await api<{
      rows: Array<{
        userId: string;
        displayName: string;
        handsPlayed: number;
        handsWon: number;
        winRate: number;
        netChips: number;
        biggestWin: number;
        abnormal: boolean;
      }>;
      criteria: { days: number; minHands: number; abnormalWinRate: number };
    }>(baseUrl, 'GET', '/api/admin/risk/win-rates?days=30&minHands=5', adminToken);
    expect(winRates.status).toBe(200);
    expect(winRates.body.criteria).toEqual({ days: 30, minHands: 5, abnormalWinRate: 0.65 });
    expect(winRates.body.rows).toHaveLength(2);
    const rowA = winRates.body.rows.find((r) => r.userId === a.user.id)!;
    const rowB = winRates.body.rows.find((r) => r.userId === b.user.id)!;
    expect(rowA).toMatchObject({
      displayName: '风控玩家A',
      handsPlayed: 8,
      handsWon: 7,
      netChips: 520,
      biggestWin: 100,
      abnormal: true,
    });
    expect(rowA.winRate).toBeCloseTo(7 / 8, 5);
    expect(rowB).toMatchObject({
      displayName: '风控玩家B',
      handsPlayed: 6,
      handsWon: 1,
      netChips: -420,
      biggestWin: 80,
      abnormal: false,
    });
    expect(rowB.winRate).toBeCloseTo(1 / 6, 5);

    const winRatesLow = await api<{ rows: Array<{ userId: string; abnormal: boolean }> }>(
      baseUrl,
      'GET',
      '/api/admin/risk/win-rates?days=30&minHands=2',
      adminToken,
    );
    expect(winRatesLow.body.rows).toHaveLength(3);
    expect(winRatesLow.body.rows.find((r) => r.userId === c.user.id)?.abnormal).toBe(false);
  });

  it('enforces login device limits, tracks registered logins and allows admin reset', async () => {
    const identifier = 'device-test@example.com';
    const d1 = await otpLogin(identifier, 'device-aaaa-0001');
    expect(d1.status).toBe(200);
    const userId = d1.body.user!.id;

    const d2 = await otpLogin(identifier, 'device-bbbb-0002');
    expect(d2.status).toBe(200);
    expect(d2.body.user!.id).toBe(userId);
    const d3 = await otpLogin(identifier, 'device-cccc-0003');
    expect(d3.status).toBe(403);
    expect(d3.body.error).toContain('登录设备数已达上限（2 台）');
    const d1Again = await otpLogin(identifier, 'device-aaaa-0001');
    expect(d1Again.status).toBe(200);

    const adminToken = await getAdminToken();
    const forbidden = await api(baseUrl, 'GET', '/api/admin/risk/devices', d1.body.token);
    expect(forbidden.status).toBe(403);
    const listed = await api<{
      devices: Array<{ userId: string; userName: string; deviceId: string; userAgent: string }>;
      limitPerUser: number;
    }>(baseUrl, 'GET', '/api/admin/risk/devices', adminToken);
    expect(listed.status).toBe(200);
    expect(listed.body.limitPerUser).toBe(2);
    const userDevices = listed.body.devices.filter((d) => d.userId === userId);
    expect(userDevices.map((d) => d.deviceId).sort()).toEqual(['device-aaaa-0001', 'device-bbbb-0002']);

    const rejectedSocket = new TestClient(baseUrl, d2.body.token!, { deviceId: 'device-cccc-0003' });
    clients.push(rejectedSocket);
    await expect(rejectedSocket.connect()).rejects.toThrow();

    const reset = await api<{ ok: boolean; removed: number }>(
      baseUrl,
      'DELETE',
      `/api/admin/risk/devices/${userId}`,
      adminToken,
    );
    expect(reset.status).toBe(200);
    expect(reset.body.removed).toBe(2);

    const d3After = await otpLogin(identifier, 'device-cccc-0003');
    expect(d3After.status).toBe(200);
    const socket = new TestClient(baseUrl, d3After.body.token!, { deviceId: 'device-cccc-0003' });
    clients.push(socket);
    await socket.connect();
    expect(socket.socket.connected).toBe(true);

    const guest = await guestLogin(baseUrl, '游客不记录设备');
    const guestClient = new TestClient(baseUrl, guest.token);
    clients.push(guestClient);
    await guestClient.connect();
    const listedAfter = await api<{ devices: Array<{ userId: string; deviceId: string }> }>(
      baseUrl,
      'GET',
      '/api/admin/risk/devices',
      adminToken,
    );
    expect(listedAfter.body.devices.filter((d) => d.userId === guest.user.id)).toHaveLength(0);
  });
});
