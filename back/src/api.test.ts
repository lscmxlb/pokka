import Redis from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, type AppContext } from './app';
import { createPool, runMigrations, type Pool } from './db';
import { api, guestLogin, makeRoomBody, sleep } from './testUtils';

const TEST_CONFIG = {
  dailyChips: 10000,
  autoBotsEnabled: false,
  autoNextHandMs: 60000,
  afkTimeoutLimit: 3,
  otpRateLimitSec: 1,
  allowOtpDev: true,
  adminIdentifiers: ['admin@poker.local'],
  chatMinIntervalMs: 800,
};

let pool: Pool;
let ctx: AppContext;
let baseUrl: string;

async function resetDb(): Promise<void> {
  await pool.query(
    'TRUNCATE tournament_entries, tournaments, points_ledger, online_daily, user_items, hand_participants, hands, wallet_ledger, otp_codes, user_stats, rooms, room_bookings, club_members, clubs, login_devices, reports, activities, users RESTART IDENTITY CASCADE',
  );
  const redis = new Redis('redis://127.0.0.1:56379');
  const keys = await redis.keys('otp:rl:*');
  if (keys.length > 0) await redis.del(...keys);
  await redis.quit();
}

beforeAll(async () => {
  pool = createPool();
  await runMigrations(pool);
  await resetDb();
  ctx = await createApp({ pool, config: TEST_CONFIG });
  baseUrl = await ctx.listen(0, '127.0.0.1');
});

afterAll(async () => {
  await ctx.close();
  await pool.end();
});

describe('auth API', () => {
  it('guest login, /api/me and profile update', async () => {
    const res = await api<{ token: string; user: Record<string, unknown> }>(baseUrl, 'POST', '/api/auth/guest', undefined, {
      displayName: '  玩家甲  ',
      acceptedTerms: true,
    });
    expect(res.status).toBe(200);
    const body = res.body;
    expect(typeof body.token).toBe('string');
    expect(body.user.displayName).toBe('玩家甲');
    expect(body.user.kind).toBe('guest');
    expect(body.user.balance).toBe(10000);
    expect(body.user.role).toBe('player');

    const me = await api<{ user: Record<string, unknown> }>(baseUrl, 'GET', '/api/me', body.token);
    expect(me.status).toBe(200);
    expect(me.body.user.displayName).toBe('玩家甲');

    const patch = await api<{ user: Record<string, unknown> }>(baseUrl, 'PATCH', '/api/me', body.token, {
      displayName: '新名字',
      avatar: 'crown',
    });
    expect(patch.status).toBe(200);
    expect(patch.body.user.displayName).toBe('新名字');
    expect(patch.body.user.avatar).toBe('crown');

    const badAvatar = await api(baseUrl, 'PATCH', '/api/me', body.token, { avatar: 'not-an-avatar' });
    expect(badAvatar.status).toBe(400);

    const noAuth = await api(baseUrl, 'GET', '/api/me');
    expect(noAuth.status).toBe(401);

    const badName = await api(baseUrl, 'POST', '/api/auth/guest', undefined, { displayName: '', acceptedTerms: true });
    expect(badName.status).toBe(400);

    const badToken = await api(baseUrl, 'GET', '/api/me', 'invalid.token.here');
    expect(badToken.status).toBe(401);
  });

  it('OTP request, rate limit, verification and admin whitelist', async () => {
    const identifier = `player-${Date.now()}@example.com`;
    const reqOtp = await api<{ ok: boolean; devCode: string }>(baseUrl, 'POST', '/api/auth/request-otp', undefined, {
      acceptedTerms: true,
      identifier,
    });
    expect(reqOtp.status).toBe(200);
    expect(reqOtp.body.devCode).toMatch(/^\d{6}$/);

    const tooFast = await api(baseUrl, 'POST', '/api/auth/request-otp', undefined, { acceptedTerms: true, identifier });
    expect(tooFast.status).toBe(429);

    const wrong = await api(baseUrl, 'POST', '/api/auth/verify-otp', undefined, {
      acceptedTerms: true,
      identifier,
      code: reqOtp.body.devCode === '000000' ? '111111' : '000000',
    });
    expect(wrong.status).toBe(400);

    const ok = await api<{ token: string; user: Record<string, unknown> }>(baseUrl, 'POST', '/api/auth/verify-otp', undefined, {
      acceptedTerms: true,
      identifier,
      code: reqOtp.body.devCode,
      displayName: '手机玩家',
    });
    expect(ok.status).toBe(200);
    expect(ok.body.user.kind).toBe('registered');
    expect(ok.body.user.identifier).toBe(identifier);
    expect(ok.body.user.displayName).toBe('手机玩家');
    expect(ok.body.user.role).toBe('player');

    // Reusing the same code fails
    const replay = await api(baseUrl, 'POST', '/api/auth/verify-otp', undefined, {
      acceptedTerms: true,
      identifier,
      code: reqOtp.body.devCode,
    });
    expect(replay.status).toBe(400);

    const invalidEmail = await api(baseUrl, 'POST', '/api/auth/request-otp', undefined, { acceptedTerms: true, identifier: 'not-valid' });
    expect(invalidEmail.status).toBe(400);

    // Admin identifier is promoted to admin
    const adminOtp = await api<{ devCode: string }>(baseUrl, 'POST', '/api/auth/request-otp', undefined, {
      acceptedTerms: true,
      identifier: 'Admin@Poker.local',
    });
    expect(adminOtp.status).toBe(200);
    const admin = await api<{ token: string; user: Record<string, unknown> }>(baseUrl, 'POST', '/api/auth/verify-otp', undefined, {
      acceptedTerms: true,
      identifier: 'admin@poker.local',
      code: adminOtp.body.devCode,
    });
    expect(admin.status).toBe(200);
    expect(admin.body.user.role).toBe('admin');
  });
});

describe('rooms API', () => {
  it('validates create parameters, visibility and deletion permissions', async () => {
    const host = await guestLogin(baseUrl, '房主甲');
    const other = await guestLogin(baseUrl, '路人乙');

    const badSb = await api(baseUrl, 'POST', '/api/rooms', host.token, makeRoomBody({ smallBlind: 0 }));
    expect(badSb.status).toBe(400);

    const badBb = await api(baseUrl, 'POST', '/api/rooms', host.token, makeRoomBody({ smallBlind: 10, bigBlind: 30 }));
    expect(badBb.status).toBe(400);
    expect((badBb.body as { error: string }).error).toContain('大盲');

    const badChips = await api(
      baseUrl,
      'POST',
      '/api/rooms',
      host.token,
      makeRoomBody({ smallBlind: 10, startingChips: 300 }),
    );
    expect(badChips.status).toBe(400);

    const badPlayers = await api(baseUrl, 'POST', '/api/rooms', host.token, makeRoomBody({ maxPlayers: 1 }));
    expect(badPlayers.status).toBe(400);

    const created = await api<{ room: { id: string; name: string; bigBlind: number; phase: string; playerCount: number } }>(
      baseUrl,
      'POST',
      '/api/rooms',
      host.token,
      makeRoomBody({ name: '夜场牌桌' }),
    );
    expect(created.status).toBe(200);
    const room = created.body.room;
    expect(room.name).toBe('夜场牌桌');
    expect(room.bigBlind).toBe(20);
    expect(room.phase).toBe('waiting');
    expect(room.playerCount).toBe(0);
    expect(room.id).toMatch(/^[A-Z0-9]{6}$/);

    const list = await api<{ rooms: Array<{ id: string }> }>(baseUrl, 'GET', '/api/rooms', other.token);
    expect(list.status).toBe(200);
    expect(list.body.rooms.some((r) => r.id === room.id)).toBe(true);

    const detail = await api<{ room: { id: string } }>(baseUrl, 'GET', `/api/rooms/${room.id}`, other.token);
    expect(detail.status).toBe(200);
    expect(detail.body.room.id).toBe(room.id);

    const privateRoom = await api<{ room: { id: string; isPrivate: boolean } }>(
      baseUrl,
      'POST',
      '/api/rooms',
      host.token,
      makeRoomBody({ isPrivate: true, password: 'pass1234' }),
    );
    expect(privateRoom.status).toBe(200);
    expect(privateRoom.body.room.isPrivate).toBe(true);
    const list2 = await api<{ rooms: Array<{ id: string }> }>(baseUrl, 'GET', '/api/rooms', other.token);
    expect(list2.body.rooms.some((r) => r.id === privateRoom.body.room.id)).toBe(false);
    // Private rooms are still reachable by ID (for invite links)
    const privateDetail = await api(baseUrl, 'GET', `/api/rooms/${privateRoom.body.room.id}`, other.token);
    expect(privateDetail.status).toBe(200);

    const forbidden = await api(baseUrl, 'DELETE', `/api/rooms/${room.id}`, other.token);
    expect(forbidden.status).toBe(403);

    const deleted = await api<{ ok: boolean }>(baseUrl, 'DELETE', `/api/rooms/${room.id}`, host.token);
    expect(deleted.status).toBe(200);
    expect(deleted.body.ok).toBe(true);

    const gone = await api(baseUrl, 'GET', `/api/rooms/${room.id}`, other.token);
    expect(gone.status).toBe(404);
  });
});

describe('wallet, settings and admin API', () => {
  let adminToken = '';

  async function ensureAdmin(): Promise<string> {
    if (adminToken) return adminToken;
    for (let attempt = 0; attempt < 5; attempt++) {
      const otp = await api<{ devCode: string }>(baseUrl, 'POST', '/api/auth/request-otp', undefined, {
        acceptedTerms: true,
        identifier: 'admin@poker.local',
      });
      if (otp.status === 200) {
        const verified = await api<{ token: string }>(baseUrl, 'POST', '/api/auth/verify-otp', undefined, {
          acceptedTerms: true,
          identifier: 'admin@poker.local',
          code: otp.body.devCode,
        });
        adminToken = verified.body.token;
        return adminToken;
      }
      await sleep(600);
    }
    throw new Error('failed to get admin token');
  }

  it('wallet ledger, stats and public settings for a fresh user', async () => {
    const user = await guestLogin(baseUrl, '新玩家');
    const ledger = await api<{ balance: number; entries: Array<{ reason: string; delta: number }> }>(
      baseUrl,
      'GET',
      '/api/wallet/ledger',
      user.token,
    );
    expect(ledger.status).toBe(200);
    expect(ledger.body.balance).toBe(10000);
    expect(ledger.body.entries).toHaveLength(1);
    expect(ledger.body.entries[0]).toMatchObject({ reason: 'daily_grant', delta: 10000 });

    const stats = await api<{ handsPlayed: number; netChips: number }>(baseUrl, 'GET', '/api/stats', user.token);
    expect(stats.status).toBe(200);
    expect(stats.body.handsPlayed).toBe(0);
    expect(stats.body.netChips).toBe(0);

    const settings = await api<{ announcement: { text: string; enabled: boolean } }>(
      baseUrl,
      'GET',
      '/api/settings',
      user.token,
    );
    expect(settings.status).toBe(200);
    expect(typeof settings.body.announcement.text).toBe('string');
    expect(settings.body.announcement.enabled).toBe(true);
  });

  it('admin overview, user search, ban/unban and announcement editing', async () => {
    const token = await ensureAdmin();
    const user = await guestLogin(baseUrl, '待封禁用户');

    const forbidden = await api(baseUrl, 'GET', '/api/admin/overview', user.token);
    expect(forbidden.status).toBe(403);

    const overview = await api<{ users: number; guests: number; rooms: number; hands: number; onlineSockets: number }>(
      baseUrl,
      'GET',
      '/api/admin/overview',
      token,
    );
    expect(overview.status).toBe(200);
    expect(overview.body.users).toBeGreaterThanOrEqual(1);
    expect(overview.body.guests).toBeGreaterThanOrEqual(1);
    expect(overview.body.hands).toBe(0);

    const search = await api<{ users: Array<{ id: string; displayName: string; banned: boolean }> }>(
      baseUrl,
      'GET',
      `/api/admin/users?search=${encodeURIComponent('待封禁')}`,
      token,
    );
    expect(search.status).toBe(200);
    expect(search.body.users.some((u) => u.id === user.user.id)).toBe(true);

    const selfId = (await api<{ user: { id: string } }>(baseUrl, 'GET', '/api/me', token)).body.user.id;
    const selfBan = await api(baseUrl, 'POST', `/api/admin/users/${selfId}/ban`, token);
    expect(selfBan.status).toBe(400);

    const ban = await api<{ ok: boolean; user: { banned: boolean } }>(
      baseUrl,
      'POST',
      `/api/admin/users/${user.user.id}/ban`,
      token,
    );
    expect(ban.status).toBe(200);
    expect(ban.body.user.banned).toBe(true);

    const blocked = await api(baseUrl, 'GET', '/api/me', user.token);
    expect(blocked.status).toBe(403);

    const unban = await api(baseUrl, 'POST', `/api/admin/users/${user.user.id}/unban`, token);
    expect(unban.status).toBe(200);

    const allowed = await api(baseUrl, 'GET', '/api/me', user.token);
    expect(allowed.status).toBe(200);

    const original = await api<{ announcement: { text: string; enabled: boolean } }>(
      baseUrl,
      'GET',
      '/api/admin/settings',
      token,
    );
    expect(original.status).toBe(200);

    const updated = await api<{ announcement: { text: string; enabled: boolean } }>(
      baseUrl,
      'PUT',
      '/api/admin/settings',
      token,
      { announcement: { text: '测试公告：仅限虚拟筹码', enabled: true } },
    );
    expect(updated.status).toBe(200);
    const pub = await api<{ announcement: { text: string; enabled: boolean } }>(
      baseUrl,
      'GET',
      '/api/settings',
      user.token,
    );
    expect(pub.body.announcement.text).toBe('测试公告：仅限虚拟筹码');

    // restore original announcement
    await api(baseUrl, 'PUT', '/api/admin/settings', token, { announcement: original.body.announcement });
    await sleep(10);
  });
});
