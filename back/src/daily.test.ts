import Redis from 'ioredis';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ClientTableState } from '@poker/protocol';
import { createApp, type AppContext } from './app';
import { createPool, runMigrations, type Pool } from './db';
import { api, guestLogin, makeRoomBody, sleep, TestClient, waitUntil } from './testUtils';

const TEST_CONFIG = {
  dailyChips: 2000,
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
let clients: TestClient[] = [];

async function resetDb(): Promise<void> {
  await pool.query(
    'TRUNCATE blackjack_round_participants, blackjack_rounds, tournament_entries, tournaments, points_ledger, online_daily, user_items, hand_participants, hands, wallet_ledger, otp_codes, user_stats, rooms, room_bookings, club_members, clubs, login_devices, reports, activities, users RESTART IDENTITY CASCADE',
  );
  const redis = new Redis('redis://127.0.0.1:56379');
  const keys = await redis.keys('otp:rl:*');
  if (keys.length > 0) await redis.del(...keys);
  await redis.quit();
}

beforeAll(async () => {
  pool = createPool();
  await runMigrations(pool);
});

beforeEach(async () => {
  await resetDb();
  ctx = await createApp({ pool, config: TEST_CONFIG });
  baseUrl = await ctx.listen(0, '127.0.0.1');
  clients = [];
});

afterEach(async () => {
  for (const c of clients) c.close();
  clients = [];
  await ctx.close();
});

afterAll(async () => {
  await pool.end();
});

function track(client: TestClient): TestClient {
  clients.push(client);
  return client;
}

async function connectClient(token: string): Promise<TestClient> {
  const c = track(new TestClient(baseUrl, token));
  await c.connect();
  return c;
}

async function createRoomAs(token: string, overrides: Record<string, unknown> = {}): Promise<string> {
  const res = await api<{ room: { id: string } }>(baseUrl, 'POST', '/api/rooms', token, makeRoomBody(overrides));
  if (res.status !== 200) throw new Error(`create room failed: ${JSON.stringify(res)}`);
  return res.body.room.id;
}

interface WalletView {
  balance: number;
  entries: Array<{ delta: number; reason: string; refId: string | null; balanceAfter: number }>;
}

async function getWallet(token: string): Promise<WalletView> {
  const res = await api<WalletView>(baseUrl, 'GET', '/api/wallet/ledger?limit=100', token);
  if (res.status !== 200) throw new Error(`wallet fetch failed: ${JSON.stringify(res)}`);
  return res.body;
}

function startAllInDriver(seats: Array<{ userId: string; client: TestClient }>): () => void {
  const inflight = new Set<string>();
  const lastKey = new Map<string, string>();
  const timer = setInterval(() => {
    for (const { userId, client } of seats) {
      const s: ClientTableState | null = client.latestState;
      if (!s || !s.availableActions || s.currentTurnPlayerId !== userId) continue;
      if (inflight.has(userId)) continue;
      const me = s.players.find((p) => p.id === userId);
      const key = `${s.handNumber}:${s.phase}:${s.currentBet}:${me?.totalContributed ?? 0}`;
      if (lastKey.get(userId) === key) continue;
      const aa = s.availableActions;
      let action: { type: 'fold' | 'check' | 'call' | 'raise'; to?: number } | null = null;
      if (aa.raise && aa.maxRaiseTo > s.currentBet) action = { type: 'raise', to: aa.maxRaiseTo };
      else if (aa.call) action = { type: 'call' };
      else if (aa.check) action = { type: 'check' };
      else if (aa.fold) action = { type: 'fold' };
      if (!action) continue;
      inflight.add(userId);
      void client
        .action(action)
        .then((res) => {
          if (res.ok) lastKey.set(userId, key);
        })
        .finally(() => {
          inflight.delete(userId);
        });
    }
  }, 15);
  return () => clearInterval(timer);
}

describe('daily chip grant', () => {
  it('grants guests and new registered users 2,000 once per natural day', async () => {
    const guest = await guestLogin(baseUrl, '每日游客');
    expect(guest.user.balance).toBe(2000);
    const guestWallet = await getWallet(guest.token);
    expect(guestWallet.balance).toBe(2000);
    expect(guestWallet.entries).toHaveLength(1);
    expect(guestWallet.entries[0]).toMatchObject({ reason: 'daily_grant', delta: 2000, balanceAfter: 2000 });
    expect(guestWallet.entries[0].refId).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    // Repeated read paths and socket reconnects never grant twice on the same day.
    for (let i = 0; i < 3; i++) {
      const me = await api<{ user: { balance: number } }>(baseUrl, 'GET', '/api/me', guest.token);
      expect(me.body.user.balance).toBe(2000);
      const again = await getWallet(guest.token);
      expect(again.balance).toBe(2000);
      expect(again.entries).toHaveLength(1);
    }
    const client = await connectClient(guest.token);
    await waitUntil(() => client.socket.connected, 3000, 'guest socket connected');
    await sleep(100);
    expect((await getWallet(guest.token)).balance).toBe(2000);

    const identifier = `daily-${Date.now()}@example.com`;
    const otp = await api<{ devCode: string }>(baseUrl, 'POST', '/api/auth/request-otp', undefined, {
      acceptedTerms: true,
      identifier,
    });
    expect(otp.status).toBe(200);
    const registered = await api<{ token: string; user: { balance: number; kind: string } }>(
      baseUrl,
      'POST',
      '/api/auth/verify-otp',
      undefined,
      { acceptedTerms: true, identifier, code: otp.body.devCode, displayName: '每日新用户' },
    );
    expect(registered.status).toBe(200);
    expect(registered.body.user.kind).toBe('registered');
    expect(registered.body.user.balance).toBe(2000);
    const registeredWallet = await getWallet(registered.body.token);
    expect(registeredWallet.balance).toBe(2000);
    expect(registeredWallet.entries).toHaveLength(1);
    expect(registeredWallet.entries[0]).toMatchObject({ reason: 'daily_grant', delta: 2000 });

    const meAfter = await api<{ user: { balance: number } }>(baseUrl, 'GET', '/api/me', registered.body.token);
    expect(meAfter.body.user.balance).toBe(2000);
    expect((await getWallet(registered.body.token)).entries).toHaveLength(1);
  });

  it('does not re-grant today after the 2,000 is lost, and re-grants only on the next day', async () => {
    const alice = await guestLogin(baseUrl, '当日玩家甲');
    const bob = await guestLogin(baseUrl, '当日玩家乙');
    const host = await guestLogin(baseUrl, '第二房主');
    const aliceC = await connectClient(alice.token);
    const bobC = await connectClient(bob.token);
    const hostC = await connectClient(host.token);

    const roomA = await createRoomAs(host.token, { name: '当日第一桌', startingChips: 2000, smallBlind: 10 });
    expect((await aliceC.join(roomA)).ok).toBe(true);
    expect((await bobC.join(roomA)).ok).toBe(true);
    await aliceC.waitState((s) => s.players.length === 2);
    await bobC.waitState((s) => s.players.length === 2);
    expect((await getWallet(alice.token)).balance).toBe(0);
    expect((await getWallet(bob.token)).balance).toBe(0);

    expect((await aliceC.start(roomA)).ok).toBe(true);
    const stop = startAllInDriver([
      { userId: alice.user.id, client: aliceC },
      { userId: bob.user.id, client: bobC },
    ]);
    let settled: ClientTableState;
    try {
      settled = await aliceC.waitState(
        (s) => s.handNumber === 1 && s.phase === 'showdown' && s.result !== null,
        12000,
        'daily all-in showdown',
      );
    } finally {
      stop();
    }
    const loser = settled.players.find((p) => p.stack === 0);
    expect(loser).toBeTruthy();
    const loserIsAlice = loser!.id === alice.user.id;
    const loserUser = loserIsAlice ? alice : bob;
    const loserC = loserIsAlice ? aliceC : bobC;
    const winnerC = loserIsAlice ? bobC : aliceC;

    expect((await loserC.leave()).ok).toBe(true);
    await winnerC.waitState((s) => s.handNumber === 1 && s.players.length === 1, 5000, 'loser left');
    expect((await getWallet(loserUser.token)).balance).toBe(0);

    // A brand-new room must not hand out a fresh 2,000 to a player who already lost today's grant.
    const roomB = await createRoomAs(host.token, { name: '当日第二桌', startingChips: 2000, smallBlind: 10 });
    const rejected = await loserC.join(roomB);
    expect(rejected.ok).toBe(false);
    expect(rejected.error).toContain('余额不足');
    const afterReject = await getWallet(loserUser.token);
    expect(afterReject.balance).toBe(0);
    expect(afterReject.entries.filter((e) => e.reason === 'daily_grant')).toHaveLength(1);
    const meAfterReject = await api<{ user: { balance: number } }>(baseUrl, 'GET', '/api/me', loserUser.token);
    expect(meAfterReject.body.user.balance).toBe(0);
    expect((await getWallet(loserUser.token)).entries.filter((e) => e.reason === 'daily_grant')).toHaveLength(1);

    // Advance the user's grant day to yesterday: next entry grants exactly one more 2,000.
    await pool.query(
      `UPDATE users SET last_daily_grant_day = last_daily_grant_day - 1 WHERE id = $1`,
      [loserUser.user.id],
    );
    const nextDayMe = await api<{ user: { balance: number } }>(baseUrl, 'GET', '/api/me', loserUser.token);
    expect(nextDayMe.body.user.balance).toBe(2000);
    const nextDayMeAgain = await api<{ user: { balance: number } }>(baseUrl, 'GET', '/api/me', loserUser.token);
    expect(nextDayMeAgain.body.user.balance).toBe(2000);
    let nextDayWallet = await getWallet(loserUser.token);
    expect(nextDayWallet.balance).toBe(2000);
    expect(nextDayWallet.entries.filter((e) => e.reason === 'daily_grant')).toHaveLength(2);

    const rejoin = await loserC.join(roomB);
    expect(rejoin.ok, rejoin.error).toBe(true);
    await loserC.waitState((s) => s.players.some((p) => p.id === loserUser.user.id), 4000, 'next-day seat');
    nextDayWallet = await getWallet(loserUser.token);
    expect(nextDayWallet.balance).toBe(0);
    expect(nextDayWallet.entries.filter((e) => e.reason === 'daily_grant')).toHaveLength(2);
    const meAfterJoin = await api<{ user: { balance: number } }>(baseUrl, 'GET', '/api/me', loserUser.token);
    expect(meAfterJoin.body.user.balance).toBe(0);
    expect((await getWallet(loserUser.token)).entries.filter((e) => e.reason === 'daily_grant')).toHaveLength(2);
    expect(hostC.socket.connected).toBe(true);
  }, 20000);
});
