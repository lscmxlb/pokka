import Redis from 'ioredis';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ClientTableState, ItemsState, PointsEntry, RankingResponse, UserLevel } from '@poker/protocol';
import { createApp, type AppContext } from './app';
import { createPool, runMigrations, withTransaction, type Pool } from './db';
import {
  api,
  guestLogin,
  makeRoomBody,
  sleep,
  TestClient,
  waitUntil,
} from './testUtils';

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
};

const DEFAULT_LEVELS: UserLevel[] = [
  { level: 1, name: '新手', minPoints: 0 },
  { level: 2, name: '进阶', minPoints: 100 },
  { level: 3, name: '高手', minPoints: 300 },
  { level: 4, name: '大师', minPoints: 800 },
  { level: 5, name: '传奇', minPoints: 2000 },
];

const DEFAULT_RULES = {
  handWinPointsPer100: 20,
  handLossPointsPer100: 10,
  onlinePointsPerMinute: 2,
  onlineDailyCapMinutes: 120,
};

let pool: Pool;
let ctx: AppContext;
let baseUrl: string;
let clients: TestClient[] = [];

async function resetWorld(): Promise<void> {
  await pool.query(
    `TRUNCATE tournament_entries, tournaments, points_ledger, online_daily, user_items, items, hand_participants, hands,
              wallet_ledger, otp_codes, user_stats, rooms, room_bookings, club_members, clubs,
              login_devices, reports, activities, users RESTART IDENTITY CASCADE`,
  );
  await pool.query('DELETE FROM levels');
  for (const lv of DEFAULT_LEVELS) {
    await pool.query('INSERT INTO levels (level, name, min_points) VALUES ($1, $2, $3)', [
      lv.level,
      lv.name,
      lv.minPoints,
    ]);
  }
  await pool.query(
    `INSERT INTO items (id, name, description, type, price, points_award, active, payload, sort_order) VALUES
      ('frame_gold', '鎏金边框', '闪耀金色头像边框，彰显尊贵身份。', 'frame', 500, 50, TRUE, '{"color":"#e8b84a","glow":"#ffd978"}'::jsonb, 10),
      ('frame_emerald', '翡翠边框', '温润翡翠绿头像边框，沉稳雅致。', 'frame', 1200, 120, TRUE, '{"color":"#2fbf8f","glow":"#7ef0c8"}'::jsonb, 20),
      ('title_roller', '豪客', '大胆下注者的专属称号。', 'title', 800, 80, TRUE, '{"color":"#f0c36b"}'::jsonb, 30),
      ('title_lucky', '幸运星', '牌桌上的幸运之星。', 'title', 300, 30, TRUE, '{"color":"#8fd3ff"}'::jsonb, 40),
      ('theme_emerald', '翡翠牌桌', '将牌桌绒布更换为翡翠绿主题。', 'theme', 1500, 150, TRUE, '{"felt":"#0f5132","feltDark":"#093a24","accent":"#5fe0b0"}'::jsonb, 50),
      ('theme_midnight', '午夜牌桌', '深邃午夜蓝牌桌主题。', 'theme', 2000, 200, TRUE, '{"felt":"#1c2a5e","feltDark":"#0f1738","accent":"#8fb0ff"}'::jsonb, 60)`,
  );
  await pool.query(
    `INSERT INTO app_settings (key, value, updated_at)
     VALUES ('points_rules', $1::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [JSON.stringify(DEFAULT_RULES)],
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
  await pool.end();
});

async function connectClient(token: string): Promise<TestClient> {
  const c = new TestClient(baseUrl, token);
  clients.push(c);
  await c.connect();
  return c;
}

async function getAdminToken(): Promise<string> {
  const otp = await api<{ devCode: string }>(baseUrl, 'POST', '/api/auth/request-otp', undefined, {
    acceptedTerms: true,
    identifier: 'admin@poker.local',
  });
  if (otp.status !== 200) throw new Error(`admin otp failed: ${JSON.stringify(otp)}`);
  const verified = await api<{ token: string }>(baseUrl, 'POST', '/api/auth/verify-otp', undefined, {
    acceptedTerms: true,
    identifier: 'admin@poker.local',
    code: otp.body.devCode,
  });
  return verified.body.token;
}

async function setRules(token: string, rules: Partial<typeof DEFAULT_RULES> & Record<string, number>) {
  const res = await api(baseUrl, 'PUT', '/api/admin/points/rules', token, { ...DEFAULT_RULES, ...rules });
  if (res.status !== 200) throw new Error(`set rules failed: ${JSON.stringify(res)}`);
  await ctx.points.reload();
}

describe('points, levels and rankings', () => {
  it('initializes user points/level and supports admin rules, level thresholds, manual adjustment and audit', async () => {
    const player = await guestLogin(baseUrl, '积分玩家');
    const adminToken = await getAdminToken();

    const me = await api<{ user: { points: number; level: number; levelName: string; onlineSeconds: number } }>(
      baseUrl,
      'GET',
      '/api/me',
      player.token,
    );
    expect(me.status).toBe(200);
    expect(me.body.user).toMatchObject({ points: 0, level: 1, levelName: '新手', onlineSeconds: 0 });

    const forbidden = await api(baseUrl, 'GET', '/api/admin/points/rules', player.token);
    expect(forbidden.status).toBe(403);
    const forbiddenAdjust = await api(baseUrl, 'POST', '/api/admin/points/adjust', player.token, {
      userId: player.user.id,
      delta: 50,
      note: 'hack',
    });
    expect(forbiddenAdjust.status).toBe(403);

    const rulesRes = await api<{ rules: typeof DEFAULT_RULES }>(baseUrl, 'GET', '/api/admin/points/rules', adminToken);
    expect(rulesRes.status).toBe(200);
    expect(rulesRes.body.rules).toEqual(DEFAULT_RULES);
    const badRules = await api(baseUrl, 'PUT', '/api/admin/points/rules', adminToken, { ...DEFAULT_RULES, onlinePointsPerMinute: -1 });
    expect(badRules.status).toBe(400);

    // Manual adjustment + level up
    const adjust = await api<{ user: { points: number; level: number; levelName: string }; points: number; level: number }>(
      baseUrl,
      'POST',
      '/api/admin/points/adjust',
      adminToken,
      { userId: player.user.id, delta: 120, note: '活动奖励' },
    );
    expect(adjust.status).toBe(200);
    expect(adjust.body.points).toBe(120);
    expect(adjust.body.user).toMatchObject({ points: 120, level: 2, levelName: '进阶' });

    const badNote = await api(baseUrl, 'POST', '/api/admin/points/adjust', adminToken, {
      userId: player.user.id,
      delta: 10,
      note: '  ',
    });
    expect(badNote.status).toBe(400);
    const zeroDelta = await api(baseUrl, 'POST', '/api/admin/points/adjust', adminToken, {
      userId: player.user.id,
      delta: 0,
      note: 'zero',
    });
    expect(zeroDelta.status).toBe(400);
    const overDeduct = await api(baseUrl, 'POST', '/api/admin/points/adjust', adminToken, {
      userId: player.user.id,
      delta: -500,
      note: '扣太多',
    });
    expect(overDeduct.status).toBe(400);
    const missingUser = await api(baseUrl, 'POST', '/api/admin/points/adjust', adminToken, {
      userId: 'no-such-user',
      delta: 10,
      note: '不存在',
    });
    expect(missingUser.status).toBe(404);

    const ledger = await api<{ entries: PointsEntry[] }>(baseUrl, 'GET', '/api/admin/points/ledger?limit=10', adminToken);
    expect(ledger.status).toBe(200);
    expect(ledger.body.entries.length).toBe(1);
    expect(ledger.body.entries[0]).toMatchObject({
      userId: player.user.id,
      delta: 120,
      pointsAfter: 120,
      reason: 'admin_adjust',
      note: '活动奖励',
    });
    expect(typeof ledger.body.entries[0].operatorId).toBe('string');

    const myLedger = await api<{ entries: PointsEntry[] }>(baseUrl, 'GET', '/api/points/ledger', player.token);
    expect(myLedger.body.entries[0]).toMatchObject({ delta: 120, reason: 'admin_adjust', note: '活动奖励' });

    // Level threshold update recomputes user levels
    const badLevels = await api(baseUrl, 'PUT', '/api/admin/levels', adminToken, {
      levels: [
        { name: '甲', minPoints: 10 },
        { name: '乙', minPoints: 20 },
      ],
    });
    expect(badLevels.status).toBe(400);
    const nonIncreasing = await api(baseUrl, 'PUT', '/api/admin/levels', adminToken, {
      levels: [
        { name: '甲', minPoints: 0 },
        { name: '乙', minPoints: 0 },
      ],
    });
    expect(nonIncreasing.status).toBe(400);

    const newLevels = await api<{ levels: UserLevel[] }>(baseUrl, 'PUT', '/api/admin/levels', adminToken, {
      levels: [
        { name: '青铜', minPoints: 0 },
        { name: '白银', minPoints: 50 },
        { name: '黄金', minPoints: 200 },
      ],
    });
    expect(newLevels.status).toBe(200);
    expect(newLevels.body.levels.map((l) => l.level)).toEqual([1, 2, 3]);
    const meAfter = await api<{ user: { points: number; level: number; levelName: string } }>(
      baseUrl,
      'GET',
      '/api/me',
      player.token,
    );
    expect(meAfter.body.user).toMatchObject({ points: 120, level: 2, levelName: '白银' });

    const summary = await api<{ nextLevelPoints: number | null; levels: UserLevel[] }>(
      baseUrl,
      'GET',
      '/api/points/summary',
      player.token,
    );
    expect(summary.status).toBe(200);
    expect(summary.body.nextLevelPoints).toBe(200);
    expect(summary.body.levels).toHaveLength(3);

    // Rankings overall and daily include the adjustment
    const overall = await api<RankingResponse>(baseUrl, 'GET', '/api/rankings?period=overall', player.token);
    expect(overall.status).toBe(200);
    expect(overall.body.entries[0]).toMatchObject({
      rank: 1,
      userId: player.user.id,
      score: 120,
      levelName: '白银',
    });
    expect(overall.body.me?.rank).toBe(1);

    const daily = await api<RankingResponse>(baseUrl, 'GET', '/api/rankings?period=daily', player.token);
    expect(daily.body.period).toBe('daily');
    expect(daily.body.entries[0]).toMatchObject({ userId: player.user.id, score: 120 });
    const weekly = await api<RankingResponse>(baseUrl, 'GET', '/api/rankings?period=weekly', player.token);
    expect(weekly.body.entries[0]?.score).toBe(120);
    const invalidPeriod = await api<RankingResponse>(baseUrl, 'GET', '/api/rankings?period=yearly', player.token);
    expect(invalidPeriod.body.period).toBe('overall');

    // A second user ranks below
    const other = await guestLogin(baseUrl, '低分玩家');
    const overall2 = await api<RankingResponse>(baseUrl, 'GET', '/api/rankings', other.token);
    expect(overall2.body.entries).toHaveLength(2);
    expect(overall2.body.entries[1]).toMatchObject({ rank: 2, userId: other.user.id, score: 0 });
    expect(overall2.body.me?.rank).toBe(2);
  });

  it('purchases items with virtual chips, awards points, equips and applies levels/admin item management', async () => {
    const buyer = await guestLogin(baseUrl, '买家');
    const adminToken = await getAdminToken();

    const initial = await api<ItemsState>(baseUrl, 'GET', '/api/items', buyer.token);
    expect(initial.status).toBe(200);
    expect(initial.body.items.length).toBeGreaterThanOrEqual(6);
    expect(initial.body.owned).toEqual([]);
    expect(initial.body.equipped).toEqual({ frame: null, title: null, theme: null });
    expect(initial.body.items.every((it) => it.active)).toBe(true);
    expect(initial.body.items.some((it) => it.id === 'frame_gold')).toBe(true);

    // Purchase 500-chip frame with 50 award points
    const buy = await api<{
      balance: number;
      points: number;
      awarded: number;
      user: { balance: number; points: number; level: number };
    }>(baseUrl, 'POST', '/api/items/frame_gold/purchase', buyer.token);
    expect(buy.status).toBe(200);
    expect(buy.body.balance).toBe(9500);
    expect(buy.body.points).toBe(50);
    expect(buy.body.awarded).toBe(50);
    expect(buy.body.user.balance).toBe(9500);

    const wallet = await api<{ balance: number; entries: Array<{ reason: string; refId: string; delta: number }> }>(
      baseUrl,
      'GET',
      '/api/wallet/ledger',
      buyer.token,
    );
    expect(wallet.body.balance).toBe(9500);
    expect(wallet.body.entries[0]).toMatchObject({ reason: 'item_purchase', refId: 'frame_gold', delta: -500 });

    const duplicate = await api(baseUrl, 'POST', '/api/items/frame_gold/purchase', buyer.token);
    expect(duplicate.status).toBe(409);

    // Purchase a title with points award and check level progression (80+50=130 -> level 2)
    const buyTitle = await api<{ points: number; user: { level: number; levelName: string } }>(
      baseUrl,
      'POST',
      '/api/items/title_roller/purchase',
      buyer.token,
    );
    expect(buyTitle.status).toBe(200);
    expect(buyTitle.body.points).toBe(130);
    expect(buyTitle.body.user).toMatchObject({ level: 2, levelName: '进阶' });

    const ledger = await api<{ entries: PointsEntry[] }>(baseUrl, 'GET', '/api/points/ledger', buyer.token);
    const purchaseEntries = ledger.body.entries.filter((e) => e.reason === 'item_purchase');
    expect(purchaseEntries).toHaveLength(2);
    expect(purchaseEntries.some((e) => e.refId === 'item:frame_gold' && e.delta === 50)).toBe(true);

    // Equip validation
    const equipUnowned = await api(baseUrl, 'POST', '/api/items/equip', buyer.token, {
      type: 'frame',
      itemId: 'frame_emerald',
    });
    expect(equipUnowned.status).toBe(403);
    const equipWrongType = await api(baseUrl, 'POST', '/api/items/equip', buyer.token, {
      type: 'frame',
      itemId: 'title_roller',
    });
    expect(equipWrongType.status).toBe(400);
    const equip = await api<ItemsState & { user: { equippedFrame: string; equippedTitle: string } }>(
      baseUrl,
      'POST',
      '/api/items/equip',
      buyer.token,
      { type: 'frame', itemId: 'frame_gold' },
    );
    expect(equip.status).toBe(200);
    expect(equip.body.equipped.frame).toBe('frame_gold');
    expect(equip.body.user.equippedFrame).toBe('frame_gold');
    const equipTitle = await api<ItemsState>(baseUrl, 'POST', '/api/items/equip', buyer.token, {
      type: 'title',
      itemId: 'title_roller',
    });
    expect(equipTitle.body.equipped.title).toBe('title_roller');
    const unequip = await api<ItemsState>(baseUrl, 'POST', '/api/items/equip', buyer.token, {
      type: 'frame',
      itemId: null,
    });
    expect(unequip.body.equipped.frame).toBeNull();

    // Admin item management
    const forbiddenCreate = await api(baseUrl, 'POST', '/api/admin/items', buyer.token, {
      id: 'bad_item',
      name: 'Bad',
      type: 'frame',
      price: 1,
      pointsAward: 1,
    });
    expect(forbiddenCreate.status).toBe(403);
    const badItem = await api(baseUrl, 'POST', '/api/admin/items', adminToken, {
      id: 'Bad ID!',
      name: 'Bad',
      type: 'frame',
      price: 1,
      pointsAward: 1,
    });
    expect(badItem.status).toBe(400);
    const created = await api<{ item: { id: string; active: boolean; price: number } }>(
      baseUrl,
      'POST',
      '/api/admin/items',
      adminToken,
      {
        id: 'test_theme',
        name: '测试主题',
        description: '仅用于测试',
        type: 'theme',
        price: 100,
        pointsAward: 10,
        active: true,
        payload: { felt: '#123456' },
      },
    );
    expect(created.status).toBe(200);
    expect(created.body.item).toMatchObject({ id: 'test_theme', active: true, price: 100 });
    const duplicateId = await api(baseUrl, 'POST', '/api/admin/items', adminToken, {
      id: 'test_theme',
      name: '重复',
      type: 'theme',
      price: 100,
      pointsAward: 10,
    });
    expect(duplicateId.status).toBe(409);

    // Inactive items are hidden from players but visible to admin
    await api(baseUrl, 'PUT', '/api/admin/items/test_theme', adminToken, {
      name: '测试主题下架',
      description: '',
      type: 'theme',
      price: 120,
      pointsAward: 10,
      active: false,
      payload: {},
    });
    const publicAfter = await api<ItemsState>(baseUrl, 'GET', '/api/items', buyer.token);
    expect(publicAfter.body.items.some((it) => it.id === 'test_theme')).toBe(false);
    const adminItems = await api<{ items: Array<{ id: string; active: boolean; price: number }> }>(
      baseUrl,
      'GET',
      '/api/admin/items',
      adminToken,
    );
    expect(adminItems.body.items.find((it) => it.id === 'test_theme')).toMatchObject({ active: false, price: 120 });
    const buyInactive = await api(baseUrl, 'POST', '/api/items/test_theme/purchase', buyer.token);
    expect(buyInactive.status).toBe(404);

    // Insufficient chips
    await api(baseUrl, 'POST', '/api/admin/items', adminToken, {
      id: 'too_expensive',
      name: '天价道具',
      type: 'title',
      price: 50000,
      pointsAward: 500,
      active: true,
    });
    const broke = await api(baseUrl, 'POST', '/api/items/too_expensive/purchase', buyer.token);
    expect(broke.status).toBe(400);
    expect((broke.body as { error?: string }).error).toContain('余额不足');

    // Theme equip works
    await api(baseUrl, 'POST', '/api/admin/items', adminToken, {
      id: 'cheap_theme',
      name: '测试牌桌',
      description: '',
      type: 'theme',
      price: 50,
      pointsAward: 5,
      active: true,
      payload: { felt: '#224466' },
    });
    const buyTheme = await api<{ points: number }>(baseUrl, 'POST', '/api/items/cheap_theme/purchase', buyer.token);
    expect(buyTheme.status).toBe(200);
    expect(buyTheme.body.points).toBe(135);
    const equipTheme = await api<ItemsState & { user: { equippedTheme: string } }>(
      baseUrl,
      'POST',
      '/api/items/equip',
      buyer.token,
      { type: 'theme', itemId: 'cheap_theme' },
    );
    expect(equipTheme.status).toBe(200);
    expect(equipTheme.body.equipped.theme).toBe('cheap_theme');
    expect(equipTheme.body.user.equippedTheme).toBe('cheap_theme');
  });

  it('awards points from completed hands idempotently and shows equipped frame/title at table', async () => {
    const host = await guestLogin(baseUrl, '房主积分');
    const other = await guestLogin(baseUrl, '闲家积分');
    const adminToken = await getAdminToken();

    // Give host a frame and a title to equip, then verify table state carries them
    for (const itemId of ['frame_gold', 'title_lucky']) {
      const buy = await api(baseUrl, 'POST', `/api/items/${itemId}/purchase`, host.token);
      expect(buy.status).toBe(200);
    }
    const equipFrame = await api(baseUrl, 'POST', '/api/items/equip', host.token, {
      type: 'frame',
      itemId: 'frame_gold',
    });
    expect(equipFrame.status).toBe(200);
    await api(baseUrl, 'POST', '/api/items/equip', host.token, { type: 'title', itemId: 'title_lucky' });

    // Reset points to a clean baseline for hand settlement math
    await pool.query('DELETE FROM points_ledger');
    await pool.query('UPDATE users SET points = 0, level = 1');
    await ctx.points.reload();

    const hostC = await connectClient(host.token);
    const otherC = await connectClient(other.token);
    const roomRes = await api<{ room: { id: string } }>(
      baseUrl,
      'POST',
      '/api/rooms',
      host.token,
      makeRoomBody({ smallBlind: 10, startingChips: 2000, maxPlayers: 2, turnTimeoutSec: 30 }),
    );
    expect(roomRes.status).toBe(200);
    const roomId = roomRes.body.room.id;
    expect((await hostC.join(roomId)).ok).toBe(true);
    expect((await otherC.join(roomId)).ok).toBe(true);
    const preState = await hostC.waitState((s) => s.players.length === 2 && s.phase === 'waiting');
    const hostSeat = preState.players.find((p) => p.id === host.user.id)!;
    expect(hostSeat.frame).toBe('frame_gold');
    expect(hostSeat.title).toBe('title_lucky');

    expect((await hostC.start(roomId)).ok).toBe(true);
    const started = await hostC.waitState((s) => s.phase === 'preflop' && s.handNumber === 1 && s.currentTurnPlayerId !== null);
    const turnId = started.currentTurnPlayerId!;
    const actor = turnId === host.user.id ? hostC : otherC;
    expect((await actor.waitState((s) => s.currentTurnPlayerId === turnId && s.yourTurn)).yourTurn).toBe(true);
    expect((await actor.action({ type: 'fold' })).ok).toBe(true);

    const finished = await hostC.waitState((s) => s.phase === 'showdown' && s.result !== null);
    expect(finished.result).not.toBeNull();
    const winnerId = turnId === host.user.id ? other.user.id : host.user.id;
    const winnerToken = winnerId === host.user.id ? host.token : other.token;
    const loserToken = winnerId === host.user.id ? other.token : host.token;
    const winnerClient = winnerId === host.user.id ? hostC : otherC;
    const loserClient = winnerId === host.user.id ? otherC : hostC;

    // Blind is 10/20; when SB folds, winner gains small blind (10 chips) and loser loses 10 chips.
    let winnerPoints = -1;
    let loserPoints = -1;
    for (let i = 0; i < 50; i++) {
      const w = await api<{ user: { points: number } }>(baseUrl, 'GET', '/api/me', winnerToken);
      const l = await api<{ user: { points: number } }>(baseUrl, 'GET', '/api/me', loserToken);
      winnerPoints = w.body.user.points;
      loserPoints = l.body.user.points;
      if (winnerPoints === 2 && loserPoints === 0) break;
      await sleep(50);
    }
    // Winner gets round(10/100*20)=2 points; loser is clamped at 0 from -1
    expect(winnerPoints).toBe(2);
    expect(loserPoints).toBe(0);

    const winnerLedger = await api<{ entries: PointsEntry[] }>(baseUrl, 'GET', '/api/points/ledger', winnerToken);
    const handEntries = winnerLedger.body.entries.filter((e) => e.reason === 'hand_result');
    expect(handEntries).toHaveLength(1);
    expect(handEntries[0].delta).toBe(2);
    expect(handEntries[0].refId).toMatch(/^hand:\d+$/);

    // Idempotency: re-applying the same hand ref does not change points
    const handId = handEntries[0].refId!.split(':')[1];
    const dupResult = await withTransaction(pool, (client) =>
      ctx.points.awardHandResultTx(client, { handId, userId: winnerId, deltaChips: 10 }),
    );
    expect(dupResult?.duplicate).toBe(true);
    expect(dupResult?.applied).toBe(0);
    const winnerMe = await api<{ user: { points: number } }>(baseUrl, 'GET', '/api/me', winnerToken);
    expect(winnerMe.body.user.points).toBe(2);

    // Daily ranking score reflects hand outcome for the winner
    const daily = await api<RankingResponse>(baseUrl, 'GET', '/api/rankings?period=daily', winnerToken);
    expect(daily.body.me).toMatchObject({ userId: winnerId, score: 2, rank: 1 });

    // Loser has more chips now? Leave cleanly and ensure admin endpoint requires admin
    expect((await winnerClient.leave()).ok).toBe(true);
    expect((await loserClient.leave()).ok).toBe(true);
    const badAdmin = await api(baseUrl, 'GET', '/api/admin/points/ledger', host.token);
    expect(badAdmin.status).toBe(403);
    expect((await api(baseUrl, 'GET', '/api/admin/points/ledger', adminToken)).status).toBe(200);
  });

  it('accrues online points only while seated and connected, respects daily cap, and stops on disconnect', async () => {
    const user = await guestLogin(baseUrl, '在线玩家');
    const adminToken = await getAdminToken();
    // 600 points/min = 10 points/sec; cap 0.05 min = 3 seconds/day
    await setRules(adminToken, { onlinePointsPerMinute: 600, onlineDailyCapMinutes: 0.05 });

    const roomRes = await api<{ room: { id: string } }>(
      baseUrl,
      'POST',
      '/api/rooms',
      user.token,
      makeRoomBody({ smallBlind: 10, startingChips: 2000, maxPlayers: 3 }),
    );
    const roomId = roomRes.body.room.id;
    const client = await connectClient(user.token);

    // Connected but not seated: no online points
    await sleep(450);
    let me = await api<{ user: { points: number; onlineSeconds: number } }>(baseUrl, 'GET', '/api/me', user.token);
    expect(me.body.user.points).toBe(0);
    expect(me.body.user.onlineSeconds).toBe(0);

    expect((await client.join(roomId)).ok).toBe(true);
    // Wait about 2 seconds seated: ~20 points
    await sleep(2100);
    me = await api(baseUrl, 'GET', '/api/me', user.token);
    expect(me.body.user.points).toBeGreaterThanOrEqual(15);
    expect(me.body.user.points).toBeLessThanOrEqual(25);
    expect(me.body.user.onlineSeconds).toBeGreaterThanOrEqual(1);
    const firstPoints = me.body.user.points;
    const firstLedger = await api<{ entries: PointsEntry[] }>(baseUrl, 'GET', '/api/points/ledger', user.token);
    expect(firstLedger.body.entries.some((e) => e.reason === 'online_duration')).toBe(true);

    // Wait past daily cap (3 seconds total): points stop accruing at <= 30
    await sleep(2600);
    me = await api<{ user: { points: number; onlineSeconds: number } }>(baseUrl, 'GET', '/api/me', user.token);
    const cappedPoints = me.body.user.points;
    expect(cappedPoints).toBeLessThanOrEqual(31);
    expect(cappedPoints).toBeGreaterThanOrEqual(firstPoints);
    expect(me.body.user.onlineSeconds).toBeLessThanOrEqual(4);
    const cappedSeconds = me.body.user.onlineSeconds;

    await sleep(800);
    me = await api<{ user: { points: number; onlineSeconds: number } }>(baseUrl, 'GET', '/api/me', user.token);
    expect(me.body.user.points).toBe(cappedPoints);
    expect(me.body.user.onlineSeconds).toBe(cappedSeconds);

    // Disconnect and verify points/seconds stay frozen even after leaving cap aside
    client.close();
    await sleep(500);
    const afterDisconnect = await api<{ user: { points: number; onlineSeconds: number } }>(
      baseUrl,
      'GET',
      '/api/me',
      user.token,
    );
    expect(afterDisconnect.body.user.onlineSeconds).toBe(cappedSeconds);

    // Verify online_daily stored capped seconds
    const daily = await pool.query<{ seconds: number; points: string }>(
      'SELECT seconds, points FROM online_daily WHERE user_id = $1',
      [user.user.id],
    );
    expect(daily.rows[0].seconds).toBeLessThanOrEqual(3.01);
    expect(Number(daily.rows[0].points)).toBeLessThanOrEqual(30);
  });

  it('supports admin points recharge and purchasing items with a configurable points price', async () => {
    const player = await guestLogin(baseUrl, '积分充值玩家');
    const adminToken = await getAdminToken();

    const created = await api<{
      item: { id: string; price: number; pointsPrice: number; pointsAward: number };
    }>(baseUrl, 'POST', '/api/admin/items', adminToken, {
      id: 'points_frame',
      name: '积分边框',
      description: '可用积分购买',
      type: 'frame',
      price: 500,
      pointsPrice: 80,
      pointsAward: 10,
      active: true,
      payload: { color: '#ff00aa' },
    });
    expect(created.status).toBe(200);
    expect(created.body.item).toMatchObject({
      id: 'points_frame',
      price: 500,
      pointsPrice: 80,
      pointsAward: 10,
    });

    const noPoints = await api(baseUrl, 'POST', '/api/items/points_frame/purchase', player.token, {
      method: 'points',
    });
    expect(noPoints.status).toBe(400);
    expect((noPoints.body as { error?: string }).error).toContain('积分不足');

    const notSupported = await api(baseUrl, 'POST', '/api/items/frame_gold/purchase', player.token, {
      method: 'points',
    });
    expect(notSupported.status).toBe(400);
    expect((notSupported.body as { error?: string }).error).toContain('不支持积分购买');

    const badMethod = await api(baseUrl, 'POST', '/api/items/points_frame/purchase', player.token, {
      method: 'gold',
    });
    expect(badMethod.status).toBe(400);

    const forbiddenRecharge = await api(baseUrl, 'POST', '/api/admin/points/recharge', player.token, {
      userId: player.user.id,
      amount: 100,
      note: 'hack',
    });
    expect(forbiddenRecharge.status).toBe(403);
    const zeroAmount = await api(baseUrl, 'POST', '/api/admin/points/recharge', adminToken, {
      userId: player.user.id,
      amount: 0,
      note: 'zero',
    });
    expect(zeroAmount.status).toBe(400);
    const blankNote = await api(baseUrl, 'POST', '/api/admin/points/recharge', adminToken, {
      userId: player.user.id,
      amount: 10,
      note: '  ',
    });
    expect(blankNote.status).toBe(400);
    const missingUser = await api(baseUrl, 'POST', '/api/admin/points/recharge', adminToken, {
      userId: 'no-such-user',
      amount: 10,
      note: '不存在',
    });
    expect(missingUser.status).toBe(404);

    const recharge = await api<{
      points: number;
      applied: number;
      user: { points: number; level: number; levelName: string };
    }>(baseUrl, 'POST', '/api/admin/points/recharge', adminToken, {
      userId: player.user.id,
      amount: 100,
      note: '后台充值测试',
    });
    expect(recharge.status).toBe(200);
    expect(recharge.body.applied).toBe(100);
    expect(recharge.body.points).toBe(100);
    expect(recharge.body.user).toMatchObject({ points: 100, level: 2, levelName: '进阶' });

    const ledgerAfterRecharge = await api<{ entries: PointsEntry[] }>(
      baseUrl,
      'GET',
      '/api/points/ledger',
      player.token,
    );
    expect(ledgerAfterRecharge.body.entries[0]).toMatchObject({
      delta: 100,
      pointsAfter: 100,
      reason: 'recharge',
      note: '后台充值测试',
    });
    expect(typeof ledgerAfterRecharge.body.entries[0].operatorId).toBe('string');

    const buy = await api<{
      balance: number;
      points: number;
      spent: number;
      awarded: number;
      user: { balance: number; points: number; level: number; levelName: string };
    }>(baseUrl, 'POST', '/api/items/points_frame/purchase', player.token, { method: 'points' });
    expect(buy.status).toBe(200);
    expect(buy.body).toMatchObject({ balance: 10000, points: 20, spent: 80, awarded: 0 });
    expect(buy.body.user).toMatchObject({ balance: 10000, points: 20, level: 1, levelName: '新手' });

    const ledgerAfterBuy = await api<{ entries: PointsEntry[] }>(
      baseUrl,
      'GET',
      '/api/points/ledger',
      player.token,
    );
    expect(ledgerAfterBuy.body.entries[0]).toMatchObject({
      delta: -80,
      pointsAfter: 20,
      reason: 'item_purchase',
    });
    expect(ledgerAfterBuy.body.entries[0].note).toContain('使用 80 积分购买道具');

    const wallet = await api<{ balance: number; entries: unknown[] }>(
      baseUrl,
      'GET',
      '/api/wallet/ledger',
      player.token,
    );
    expect(wallet.body.balance).toBe(10000);
    expect(wallet.body.entries).toHaveLength(1);
    expect(wallet.body.entries[0]).toMatchObject({ reason: 'daily_grant', delta: 10000 });

    const itemsState = await api<ItemsState>(baseUrl, 'GET', '/api/items', player.token);
    expect(itemsState.body.owned).toContain('points_frame');

    const updated = await api<{ item: { pointsPrice: number } }>(
      baseUrl,
      'PUT',
      '/api/admin/items/points_frame',
      adminToken,
      {
        name: '积分边框',
        description: '已调整积分价格',
        type: 'frame',
        price: 500,
        pointsPrice: 120,
        pointsAward: 10,
        active: true,
        payload: { color: '#ff00aa' },
      },
    );
    expect(updated.status).toBe(200);
    expect(updated.body.item.pointsPrice).toBe(120);

    const duplicate = await api(baseUrl, 'POST', '/api/items/points_frame/purchase', player.token, {
      method: 'points',
    });
    expect(duplicate.status).toBe(409);
  });
});
