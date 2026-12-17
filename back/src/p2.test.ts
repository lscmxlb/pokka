import Redis from 'ioredis';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  ClientTableState,
  RiskCollusionRow,
  TournamentDetail,
  TournamentSummary,
} from '@poker/protocol';
import { createApp, type AppContext } from './app';
import { createPool, runMigrations, type Pool } from './db';
import { computeCollusionRisk } from './risk';
import { api, guestLogin, sleep, TestClient, waitUntil } from './testUtils';

const TEST_CONFIG = {
  dailyChips: 10000,
  autoBotsEnabled: false,
  autoNextHandMs: 1500,
  afkTimeoutLimit: 3,
  otpRateLimitSec: 1,
  allowOtpDev: true,
  adminIdentifiers: ['admin@poker.local'],
  chatMinIntervalMs: 800,
  onlineTickMs: 100,
  bookingTickMs: 40,
  maxDevicesPerUser: 2,
  tournamentTickMs: 25,
  tournamentFinishDelayMs: 60,
};

let pool: Pool;
let redis: Redis;
let ctx: AppContext;
let baseUrl: string;
let clients: TestClient[] = [];

async function resetWorld(): Promise<void> {
  await pool.query(
    `TRUNCATE tournament_entries, tournaments, points_ledger, online_daily, user_items, items,
              hand_participants, hands, wallet_ledger, otp_codes, user_stats, rooms, room_bookings,
              club_members, clubs, login_devices, reports, activities, users RESTART IDENTITY CASCADE`,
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

async function pollUntil<T>(
  fn: () => Promise<T | null | undefined | false>,
  timeout = 8000,
  label = 'condition',
): Promise<T> {
  const start = Date.now();
  let lastErr: unknown = null;
  while (Date.now() - start < timeout) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (err) {
      lastErr = err;
    }
    await sleep(20);
  }
  throw new Error(`Timeout waiting for ${label}${lastErr ? `: ${String(lastErr)}` : ''}`);
}

function sngBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: '测试 SNG',
    type: 'sng',
    buyIn: 100,
    startingChips: 1000,
    maxPlayers: 2,
    turnTimeoutSec: 5,
    blindLevels: [
      { level: 1, smallBlind: 10, bigBlind: 20 },
      { level: 2, smallBlind: 20, bigBlind: 40 },
    ],
    blindLevelSec: 5,
    prizePercentages: [60, 40],
    ...overrides,
  };
}

function mttBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: '测试 MTT',
    type: 'mtt',
    buyIn: 100,
    startingChips: 1000,
    maxPlayers: 3,
    turnTimeoutSec: 5,
    blindLevels: [
      { level: 1, smallBlind: 10, bigBlind: 20 },
      { level: 2, smallBlind: 20, bigBlind: 40 },
    ],
    blindLevelSec: 1,
    prizePercentages: [70, 30],
    startAt: Date.now() + 400,
    ...overrides,
  };
}

async function createTournament(
  adminToken: string,
  body: Record<string, unknown>,
): Promise<TournamentDetail> {
  const res = await api<{ tournament: TournamentDetail }>(
    baseUrl,
    'POST',
    '/api/admin/tournaments',
    adminToken,
    body,
  );
  if (res.status !== 200) throw new Error(`create tournament failed: ${JSON.stringify(res)}`);
  return res.body.tournament;
}

async function getTournamentDetail(token: string | undefined, id: string): Promise<TournamentDetail> {
  const res = await api<{ tournament: TournamentDetail }>(baseUrl, 'GET', `/api/tournaments/${id}`, token);
  if (res.status !== 200) throw new Error(`get tournament failed: ${JSON.stringify(res)}`);
  return res.body.tournament;
}

async function register(tournamentId: string, token: string) {
  return api<{ tournament?: TournamentDetail; error?: string }>(
    baseUrl,
    'POST',
    `/api/tournaments/${tournamentId}/register`,
    token,
  );
}

async function unregister(tournamentId: string, token: string) {
  return api<{ tournament?: TournamentDetail; error?: string }>(
    baseUrl,
    'POST',
    `/api/tournaments/${tournamentId}/unregister`,
    token,
  );
}

async function balanceOf(token: string): Promise<number> {
  const res = await api<{ user: { balance: number } }>(baseUrl, 'GET', '/api/me', token);
  if (res.status !== 200) throw new Error(`me failed: ${JSON.stringify(res)}`);
  return res.body.user.balance;
}

async function insertHand(
  roomId: string,
  handNumber: number,
  players: Array<{ userId: string; delta: number; name?: string }>,
): Promise<void> {
  await pool.query(
    `INSERT INTO hands (room_id, room_name, hand_number, community_cards, players, events, pots, message, played_at)
     VALUES ($1, '测试房间', $2, '[]'::jsonb, $3::jsonb, '[]'::jsonb, '[]'::jsonb, '测试牌局', NOW())`,
    [roomId, handNumber, JSON.stringify(players.map((p) => ({ ...p, name: p.name ?? p.userId })))],
  );
}

function startAllInDriver(
  seats: Array<{ userId: string; client: TestClient }>,
): () => void {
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

describe('P2 tournaments', () => {
  it('validates tournament creation and admin permissions', async () => {
    const adminToken = await getAdminToken();
    const player = await guestLogin(baseUrl, '赛事权限玩家');

    const forbiddenCreate = await api(baseUrl, 'POST', '/api/admin/tournaments', player.token, sngBody());
    expect(forbiddenCreate.status).toBe(403);
    const forbiddenList = await api(baseUrl, 'GET', '/api/admin/tournaments', player.token);
    expect(forbiddenList.status).toBe(403);
    const forbiddenCancel = await api(
      baseUrl,
      'POST',
      '/api/admin/tournaments/TRNOTEXIST/cancel',
      player.token,
    );
    expect(forbiddenCancel.status).toBe(403);

    const badName = await api(baseUrl, 'POST', '/api/admin/tournaments', adminToken, sngBody({ name: '  ' }));
    expect(badName.status).toBe(400);
    const badBigBlind = await api(
      baseUrl,
      'POST',
      '/api/admin/tournaments',
      adminToken,
      sngBody({ blindLevels: [{ level: 1, smallBlind: 10, bigBlind: 25 }] }),
    );
    expect(badBigBlind.status).toBe(400);
    expect((badBigBlind.body as { error: string }).error).toContain('大盲');
    const lowChips = await api(
      baseUrl,
      'POST',
      '/api/admin/tournaments',
      adminToken,
      sngBody({ startingChips: 150 }),
    );
    expect(lowChips.status).toBe(400);
    expect((lowChips.body as { error: string }).error).toContain('10 倍');
    const badPrize = await api(
      baseUrl,
      'POST',
      '/api/admin/tournaments',
      adminToken,
      sngBody({ prizePercentages: [70, 50] }),
    );
    expect(badPrize.status).toBe(400);
    expect((badPrize.body as { error: string }).error).toContain('奖励比例');
    const badMax = await api(baseUrl, 'POST', '/api/admin/tournaments', adminToken, sngBody({ maxPlayers: 11 }));
    expect(badMax.status).toBe(400);
    const mttMissingStart = await api(
      baseUrl,
      'POST',
      '/api/admin/tournaments',
      adminToken,
      mttBody({ startAt: null }),
    );
    expect(mttMissingStart.status).toBe(400);
    expect((mttMissingStart.body as { error: string }).error).toContain('开赛时间');
    const mttPastStart = await api(
      baseUrl,
      'POST',
      '/api/admin/tournaments',
      adminToken,
      mttBody({ startAt: Date.now() - 1000 }),
    );
    expect(mttPastStart.status).toBe(400);

    const sng = await createTournament(adminToken, sngBody({ name: '周末 SNG' }));
    expect(sng).toMatchObject({
      name: '周末 SNG',
      type: 'sng',
      status: 'registering',
      buyIn: 100,
      maxPlayers: 2,
      prizePool: 0,
      registeredCount: 0,
      entryCount: 0,
      startAt: null,
      roomId: null,
    });
    expect(sng.id).toMatch(/^TR[0-9A-F]{10}$/);

    const mtt = await createTournament(adminToken, mttBody({ name: '定时 MTT' }));
    expect(mtt.type).toBe('mtt');
    expect(mtt.startAt).toBeGreaterThan(Date.now());

    const adminList = await api<{ tournaments: TournamentSummary[] }>(
      baseUrl,
      'GET',
      '/api/admin/tournaments',
      adminToken,
    );
    expect(adminList.status).toBe(200);
    expect(adminList.body.tournaments.map((t) => t.id).sort()).toEqual([sng.id, mtt.id].sort());

    const publicList = await api<{ tournaments: TournamentSummary[] }>(
      baseUrl,
      'GET',
      '/api/tournaments',
      player.token,
    );
    expect(publicList.status).toBe(200);
    expect(publicList.body.tournaments).toHaveLength(2);
    expect(publicList.body.tournaments.find((t) => t.id === sng.id)?.myEntry).toBeNull();

    const notFound = await api(baseUrl, 'GET', '/api/tournaments/TRNOTEXIST', player.token);
    expect(notFound.status).toBe(404);
  });

  it('handles registration, refunds, admin cancel and manual start requirements', async () => {
    const adminToken = await getAdminToken();
    const player = await guestLogin(baseUrl, '报名玩家');
    const t = await createTournament(adminToken, sngBody({ name: '取消测试 SNG', maxPlayers: 3 }));

    expect(await balanceOf(player.token)).toBe(10000);
    const reg1 = await register(t.id, player.token);
    expect(reg1.status).toBe(200);
    expect(reg1.body.tournament?.myEntry).toMatchObject({ status: 'registered', userId: player.user.id, rank: null, prize: 0 });
    expect(reg1.body.tournament?.registeredCount).toBe(1);
    expect(await balanceOf(player.token)).toBe(9900);

    const dup = await register(t.id, player.token);
    expect(dup.status).toBe(409);
    expect(dup.body.error).toContain('已报名');

    const unreg = await unregister(t.id, player.token);
    expect(unreg.status).toBe(200);
    expect(unreg.body.tournament?.myEntry?.status).toBe('refunded');
    expect(unreg.body.tournament?.registeredCount).toBe(0);
    expect(await balanceOf(player.token)).toBe(10000);

    const unregAgain = await unregister(t.id, player.token);
    expect(unregAgain.status).toBe(409);
    expect(unregAgain.body.error).toContain('尚未报名');

    // Re-register after refund is allowed and deducts the buy-in again.
    const regAgain = await register(t.id, player.token);
    expect(regAgain.status).toBe(200);
    expect(regAgain.body.tournament?.myEntry?.status).toBe('registered');
    expect(await balanceOf(player.token)).toBe(9900);

    const startShort = await api<{ error: string }>(
      baseUrl,
      'POST',
      `/api/admin/tournaments/${t.id}/start`,
      adminToken,
    );
    expect(startShort.status).toBe(400);
    expect(startShort.body.error).toContain('至少需要 2 名');
    await sleep(80);
    expect((await getTournamentDetail(adminToken, t.id)).status).toBe('registering');

    const cancelled = await api<{ tournament: TournamentDetail }>(
      baseUrl,
      'POST',
      `/api/admin/tournaments/${t.id}/cancel`,
      adminToken,
    );
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.tournament.status).toBe('cancelled');
    expect(cancelled.body.tournament.entries[0]).toMatchObject({ status: 'refunded', userId: player.user.id });
    expect(await balanceOf(player.token)).toBe(10000);

    const ledger = await pool.query<{ reason: string; delta: string }>(
      `SELECT reason, delta FROM wallet_ledger WHERE user_id = $1 ORDER BY id ASC`,
      [player.user.id],
    );
    expect(ledger.rows.map((r) => [r.reason, Number(r.delta)])).toEqual([
      ['daily_grant', 10000],
      ['tournament_buyin', -100],
      ['tournament_refund', 100],
      ['tournament_buyin', -100],
      ['tournament_refund', 100],
    ]);

    const regCancelled = await register(t.id, player.token);
    expect(regCancelled.status).toBe(409);
    const cancelAgain = await api(baseUrl, 'POST', `/api/admin/tournaments/${t.id}/cancel`, adminToken);
    expect(cancelAgain.status).toBe(409);
    const startCancelled = await api(baseUrl, 'POST', `/api/admin/tournaments/${t.id}/start`, adminToken);
    expect(startCancelled.status).toBe(409);
  });

  it('auto-starts a full SNG, enforces tournament table rules, settles prizes and closes the room', async () => {
    const adminToken = await getAdminToken();
    const alice = await guestLogin(baseUrl, '赛事玩家甲');
    const bob = await guestLogin(baseUrl, '赛事玩家乙');
    const outsider = await guestLogin(baseUrl, '围观路人');
    const t = await createTournament(adminToken, sngBody({ name: '双人 SNG', maxPlayers: 2 }));

    expect((await register(t.id, alice.token)).status).toBe(200);
    expect((await register(t.id, bob.token)).status).toBe(200);

    const running = await pollUntil(async () => {
      const detail = await getTournamentDetail(alice.token, t.id);
      return detail.status === 'running' ? detail : null;
    }, 6000, 'SNG running');
    expect(running.roomId).toBeTruthy();
    expect(running.prizePool).toBe(200);
    expect(running.entries.every((e) => e.status === 'active')).toBe(true);
    const roomId = running.roomId!;

    const regAfterStart = await register(t.id, outsider.token);
    expect(regAfterStart.status).toBe(409);
    expect(regAfterStart.body.error).toContain('已开始');

    // Public lobby hides tournament rooms.
    const publicRooms = await api<{ rooms: Array<{ id: string }> }>(baseUrl, 'GET', '/api/rooms', alice.token);
    expect(publicRooms.status).toBe(200);
    expect(publicRooms.body.rooms.some((r) => r.id === roomId)).toBe(false);

    // Tournament room cannot be closed via ordinary room/admin room endpoints.
    const deleteRoom = await api<{ error: string }>(baseUrl, 'DELETE', `/api/rooms/${roomId}`, adminToken);
    expect(deleteRoom.status).toBe(409);
    expect(deleteRoom.body.error).toContain('赛事管理');
    const adminClose = await api<{ error: string }>(
      baseUrl,
      'POST',
      `/api/admin/rooms/${roomId}/close`,
      adminToken,
    );
    expect(adminClose.status).toBe(409);
    expect(adminClose.body.error).toContain('赛事管理');

    const finishedEvents = new Map<string, Array<{ tournamentId: string; name: string; rank: number; prize: number }>>();
    finishedEvents.set(alice.user.id, []);
    finishedEvents.set(bob.user.id, []);
    const seatAlice = new TestClient(baseUrl, alice.token);
    const seatBob = new TestClient(baseUrl, bob.token);
    const watcher = new TestClient(baseUrl, outsider.token);
    clients.push(seatAlice, seatBob, watcher);
    seatAlice.socket.on('tournament:finished', (payload) => finishedEvents.get(alice.user.id)!.push(payload));
    seatBob.socket.on('tournament:finished', (payload) => finishedEvents.get(bob.user.id)!.push(payload));
    await seatAlice.connect();
    await seatBob.connect();
    await watcher.connect();

    const outsiderJoin = await watcher.join(roomId);
    expect(outsiderJoin.ok).toBe(false);
    expect(outsiderJoin.error).toContain('仅限参赛玩家');

    // Existing entries resume their tournament seat without additional wallet deduction.
    const joinA = await seatAlice.join(roomId);
    const joinB = await seatBob.join(roomId);
    expect(joinA.ok).toBe(true);
    expect(joinB.ok).toBe(true);
    const stateA = await seatAlice.waitState((s) => s.kind === 'tournament' && s.players.length === 2, 4000, 'seat A');
    expect(stateA.tournamentId).toBe(t.id);
    expect(stateA.tournamentLevel).toBe(1);
    expect(await balanceOf(alice.token)).toBe(9900);
    expect(await balanceOf(bob.token)).toBe(9900);

    const leave = await seatAlice.leave();
    expect(leave.ok).toBe(false);
    expect(leave.error).toContain('无法主动离桌');
    const rebuy = await seatAlice.rebuy();
    expect(rebuy.ok).toBe(false);
    expect(rebuy.error).toContain('不支持补码');

    const stopDriver = startAllInDriver([
      { userId: alice.user.id, client: seatAlice },
      { userId: bob.user.id, client: seatBob },
    ]);
    let finishedDetail: TournamentDetail;
    try {
      finishedDetail = await pollUntil(async () => {
        const detail = await getTournamentDetail(adminToken, t.id);
        return detail.status === 'finished' ? detail : null;
      }, 12000, 'SNG finished');
    } finally {
      stopDriver();
    }
    expect(finishedDetail.roomId).toBe(roomId);
    expect(finishedDetail.prizePool).toBe(200);
    expect(finishedDetail.finishedAt).toBeGreaterThan(0);
    const winnerEntry = finishedDetail.entries.find((e) => e.rank === 1)!;
    const runnerUp = finishedDetail.entries.find((e) => e.rank === 2)!;
    expect(winnerEntry).toMatchObject({ status: 'finished', rank: 1, prize: 120 });
    expect(runnerUp).toMatchObject({ status: 'eliminated', rank: 2, prize: 80 });
    expect(new Set([winnerEntry.userId, runnerUp.userId])).toEqual(new Set([alice.user.id, bob.user.id]));
    expect(winnerEntry.eliminatedAt).toBeNull();
    expect(runnerUp.eliminatedAt).toBeGreaterThan(0);

    const winnerToken = winnerEntry.userId === alice.user.id ? alice.token : bob.token;
    const loserToken = winnerEntry.userId === alice.user.id ? bob.token : alice.token;
    expect(await balanceOf(winnerToken)).toBe(10020);
    expect(await balanceOf(loserToken)).toBe(9980);
    expect((await balanceOf(winnerToken)) + (await balanceOf(loserToken))).toBe(20000);

    const prizeLedger = await pool.query<{ user_id: string; delta: string; reason: string; ref_id: string }>(
      `SELECT user_id, delta, reason, ref_id FROM wallet_ledger
        WHERE reason = 'tournament_prize' AND ref_id = $1 ORDER BY delta DESC`,
      [t.id],
    );
    expect(prizeLedger.rows.map((r) => [r.user_id, Number(r.delta)])).toEqual([
      [winnerEntry.userId, 120],
      [runnerUp.userId, 80],
    ]);

    const winnerEvents = finishedEvents.get(winnerEntry.userId)!;
    const loserEvents = finishedEvents.get(runnerUp.userId)!;
    expect(winnerEvents).toHaveLength(1);
    expect(winnerEvents[0]).toEqual({ tournamentId: t.id, name: '双人 SNG', rank: 1, prize: 120 });
    expect(loserEvents).toHaveLength(1);
    expect(loserEvents[0]).toEqual({ tournamentId: t.id, name: '双人 SNG', rank: 2, prize: 80 });

    // Player who retains a seat cannot be topped up or leave; eliminated player was kicked.
    const loserClient = winnerEntry.userId === alice.user.id ? seatBob : seatAlice;
    expect(loserClient.kicked.some((reason) => reason.includes('淘汰'))).toBe(true);

    // Room closes after the configured delay and winner is notified to leave.
    await waitUntil(() => !ctx.manager.getRuntime(roomId), 4000, 'tournament room closed');

    const startFinished = await api(baseUrl, 'POST', `/api/admin/tournaments/${t.id}/start`, adminToken);
    expect(startFinished.status).toBe(409);
    const cancelFinished = await api(baseUrl, 'POST', `/api/admin/tournaments/${t.id}/cancel`, adminToken);
    expect(cancelFinished.status).toBe(409);
  });

  it('auto-cancels underfilled MTT with refunds and auto-starts qualified MTT with blind escalation', async () => {
    const adminToken = await getAdminToken();
    const solo = await guestLogin(baseUrl, '单人 MTT');
    const p1 = await guestLogin(baseUrl, '定时玩家甲');
    const p2 = await guestLogin(baseUrl, '定时玩家乙');

    const lonely = await createTournament(
      adminToken,
      mttBody({ name: '人数不足 MTT', startAt: Date.now() + 300, maxPlayers: 3 }),
    );
    expect((await register(lonely.id, solo.token)).status).toBe(200);
    expect(await balanceOf(solo.token)).toBe(9900);
    const cancelled = await pollUntil(async () => {
      const detail = await getTournamentDetail(solo.token, lonely.id);
      return detail.status === 'cancelled' ? detail : null;
    }, 5000, 'MTT auto cancelled');
    expect(cancelled.entries[0]).toMatchObject({ status: 'refunded', userId: solo.user.id });
    expect(await balanceOf(solo.token)).toBe(10000);
    expect(cancelled.roomId).toBeNull();
    const soloLedger = await pool.query<{ reason: string; delta: string }>(
      `SELECT reason, delta FROM wallet_ledger WHERE user_id = $1 ORDER BY id ASC`,
      [solo.user.id],
    );
    expect(soloLedger.rows.map((r) => [r.reason, Number(r.delta)])).toEqual([
      ['daily_grant', 10000],
      ['tournament_buyin', -100],
      ['tournament_refund', 100],
    ]);

    const scheduled = await createTournament(
      adminToken,
      mttBody({ name: '定时升级 MTT', startAt: Date.now() + 350, maxPlayers: 3, blindLevelSec: 1 }),
    );
    expect((await register(scheduled.id, p1.token)).status).toBe(200);
    expect((await register(scheduled.id, p2.token)).status).toBe(200);
    const running = await pollUntil(async () => {
      const detail = await getTournamentDetail(p1.token, scheduled.id);
      return detail.status === 'running' ? detail : null;
    }, 5000, 'MTT running');
    expect(running.roomId).toBeTruthy();
    expect(running.prizePool).toBe(200);
    const roomId = running.roomId!;

    const c1 = new TestClient(baseUrl, p1.token);
    const c2 = new TestClient(baseUrl, p2.token);
    clients.push(c1, c2);
    await c1.connect();
    await c2.connect();
    expect((await c1.join(roomId)).ok).toBe(true);
    expect((await c2.join(roomId)).ok).toBe(true);
    const s1 = await c1.waitState((s) => s.kind === 'tournament' && s.players.length === 2, 4000, 'MTT seat 1');
    await c2.waitState((s) => s.kind === 'tournament' && s.players.length === 2, 4000, 'MTT seat 2');
    expect(s1.tournamentLevel).toBe(1);
    expect(s1.smallBlind).toBe(10);
    expect(s1.bigBlind).toBe(20);
    expect(s1.nextBlindUpAt).toBeGreaterThan(0);

    // End the first hand so the pending blind level up can be applied between hands.
    const actor = s1.currentTurnPlayerId === p1.user.id ? c1 : c2;
    const fold = await actor.action({ type: 'fold' });
    expect(fold.ok).toBe(true);

    const upgraded = await c1.waitState(
      (s) => s.tournamentLevel === 2 && s.smallBlind === 20 && s.bigBlind === 40,
      5000,
      'blind escalation',
    );
    expect(upgraded.nextBlindUpAt).toBeNull();
    await waitUntil(
      () => c1.toasts.some((toast) => toast.message.includes('盲注升级至 20/40')),
      3000,
      'blind upgrade toast',
    );

    const cancelRunning = await api(baseUrl, 'POST', `/api/admin/tournaments/${scheduled.id}/cancel`, adminToken);
    expect(cancelRunning.status).toBe(409);
    const registerRunning = await register(scheduled.id, solo.token);
    expect(registerRunning.status).toBe(409);
  });
});

describe('P2 collusion risk model', () => {
  it('scores collusive pairs above threshold and normal pairs below', () => {
    const hands = [];
    for (let i = 0; i < 6; i += 1) {
      hands.push({
        roomId: 'SCORE',
        playedAt: 1000 + i,
        players: [
          { userId: 'a', delta: 100 },
          { userId: 'b', delta: -100 },
        ],
      });
    }
    for (let i = 0; i < 5; i += 1) {
      hands.push({
        roomId: 'NORMAL',
        playedAt: 2000 + i,
        players: [
          { userId: 'c', delta: 10 },
          { userId: 'd', delta: 10 },
        ],
      });
    }
    const result = computeCollusionRisk(hands, { minHands: 5, minScore: 40, days: 30 });
    expect(result.criteria).toEqual({
      days: 30,
      minHands: 5,
      minScore: 40,
      weights: { overlap: 30, opposite: 20, transfer: 25, direction: 15 },
      modelVersion: 'collusion-heuristic-v1',
    });
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({
      userIdA: 'a',
      userIdB: 'b',
      sharedHands: 6,
      score: 90,
      flagged: true,
      factors: { overlap: 30, opposite: 20, transfer: 25, direction: 15 },
    });
    expect(result.rows[1]).toMatchObject({
      userIdA: 'c',
      userIdB: 'd',
      sharedHands: 5,
      score: 30,
      flagged: false,
      factors: { overlap: 30, opposite: 0, transfer: 0, direction: 0 },
    });

    const stricter = computeCollusionRisk(hands, { minHands: 5, minScore: 91, days: 30 });
    expect(stricter.rows.every((row) => !row.flagged)).toBe(true);
    const fewer = computeCollusionRisk(hands, { minHands: 7, minScore: 40, days: 30 });
    expect(fewer.rows).toHaveLength(0);
    const partial = computeCollusionRisk(hands.slice(3, 5), { minHands: 5, minScore: 40, days: 30 });
    expect(partial.rows).toHaveLength(0);
  });

  it('exposes the collusion endpoint to admins with thresholds, factors and names', async () => {
    const adminToken = await getAdminToken();
    const a = await guestLogin(baseUrl, '伙牌嫌疑A');
    const b = await guestLogin(baseUrl, '伙牌嫌疑B');
    const c = await guestLogin(baseUrl, '普通玩家C');
    const d = await guestLogin(baseUrl, '普通玩家D');

    for (let i = 1; i <= 6; i += 1) {
      await insertHand(i % 2 === 0 ? 'ROOMB' : 'ROOMA', i, [
        { userId: a.user.id, delta: i <= 5 ? 100 : -80, name: a.user.displayName },
        { userId: b.user.id, delta: i <= 5 ? -100 : 80, name: b.user.displayName },
      ]);
    }
    for (let i = 1; i <= 5; i += 1) {
      await insertHand('ROOMC', i, [
        { userId: c.user.id, delta: 10, name: c.user.displayName },
        { userId: d.user.id, delta: 10, name: d.user.displayName },
      ]);
    }

    const forbidden = await api(baseUrl, 'GET', '/api/admin/risk/collusion', a.token);
    expect(forbidden.status).toBe(403);

    const res = await api<{
      rows: RiskCollusionRow[];
      criteria: {
        days: number;
        minHands: number;
        minScore: number;
        weights: { overlap: number; opposite: number; transfer: number; direction: number };
        modelVersion: string;
      };
    }>(baseUrl, 'GET', '/api/admin/risk/collusion?days=30&minHands=5&minScore=40', adminToken);
    expect(res.status).toBe(200);
    expect(res.body.criteria).toMatchObject({
      days: 30,
      minHands: 5,
      minScore: 40,
      modelVersion: 'collusion-heuristic-v1',
      weights: { overlap: 30, opposite: 20, transfer: 25, direction: 15 },
    });
    expect(res.body.rows).toHaveLength(2);
    const top = res.body.rows[0];
    expect(new Set([top.userIdA, top.userIdB])).toEqual(new Set([a.user.id, b.user.id]));
    expect(top).toMatchObject({
      sharedHands: 6,
      sharedRooms: 2,
      oppositeHands: 6,
      offsetChips: 580,
      overlapRate: 1,
      oppositeRate: 1,
      transferRate: 1,
      directionConsistency: 0.667,
      score: 85,
      flagged: true,
      factors: { overlap: 30, opposite: 20, transfer: 25, direction: 10 },
    });
    expect([top.nameA, top.nameB].sort()).toEqual(['伙牌嫌疑A', '伙牌嫌疑B']);
    expect(top.lastPlayedAt).toBeGreaterThan(0);

    const normal = res.body.rows[1];
    expect(new Set([normal.userIdA, normal.userIdB])).toEqual(new Set([c.user.id, d.user.id]));
    expect(normal).toMatchObject({
      sharedHands: 5,
      sharedRooms: 1,
      oppositeHands: 0,
      offsetChips: 0,
      score: 30,
      flagged: false,
      factors: { overlap: 30, opposite: 0, transfer: 0, direction: 0 },
    });
    expect([normal.nameA, normal.nameB].sort()).toEqual(['普通玩家C', '普通玩家D']);

    const strict = await api<{ rows: RiskCollusionRow[]; criteria: { minScore: number } }>(
      baseUrl,
      'GET',
      '/api/admin/risk/collusion?days=30&minHands=5&minScore=91',
      adminToken,
    );
    expect(strict.status).toBe(200);
    expect(strict.body.criteria.minScore).toBe(91);
    expect(strict.body.rows.every((row) => !row.flagged)).toBe(true);

    const clamped = await api<{ rows: RiskCollusionRow[]; criteria: { days: number; minHands: number; minScore: number } }>(
      baseUrl,
      'GET',
      '/api/admin/risk/collusion?days=999&minHands=0&minScore=250',
      adminToken,
    );
    expect(clamped.status).toBe(200);
    expect(clamped.body.criteria).toMatchObject({ days: 180, minHands: 1, minScore: 100 });
  });
});
