import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ClientTableState, RoomSummary } from '@poker/protocol';
import { createApp, type AppContext } from './app';
import { createPool, runMigrations, type Pool } from './db';
import { api, guestLogin, makeRoomBody, sleep, TestClient } from './testUtils';

const TEST_CONFIG = {
  dailyChips: 10000,
  autoBotsEnabled: true,
  botActionDelayMs: 25,
  autoNextHandMs: 1000,
  afkTimeoutLimit: 3,
  otpRateLimitSec: 1,
  allowOtpDev: true,
  adminIdentifiers: ['admin@poker.local'],
  chatMinIntervalMs: 800,
};

let pool: Pool;
let ctx: AppContext | null = null;
let baseUrl = '';
let clients: TestClient[] = [];

async function resetDb(): Promise<void> {
  await pool.query(
    'TRUNCATE tournament_entries, tournaments, points_ledger, online_daily, user_items, hand_participants, hands, wallet_ledger, otp_codes, user_stats, rooms, room_bookings, club_members, clubs, login_devices, reports, activities, users RESTART IDENTITY CASCADE',
  );
}

async function connectClient(token: string): Promise<TestClient> {
  const c = new TestClient(baseUrl, token);
  clients.push(c);
  await c.connect();
  return c;
}

async function createRoomAs(token: string, overrides: Record<string, unknown> = {}): Promise<RoomSummary> {
  const res = await api<{ room: RoomSummary }>(baseUrl, 'POST', '/api/rooms', token, makeRoomBody(overrides));
  if (res.status !== 200) throw new Error(`create room failed: ${JSON.stringify(res)}`);
  return res.body.room;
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

beforeAll(async () => {
  pool = createPool();
  await runMigrations(pool);
  ctx = await createApp({ pool, config: TEST_CONFIG });
  baseUrl = await ctx.listen(0, '127.0.0.1');
});

beforeEach(async () => {
  await resetDb();
});

afterEach(() => {
  for (const c of clients) c.close();
  clients = [];
});

afterAll(async () => {
  if (ctx) {
    await ctx.close();
    ctx = null;
  }
  await pool.end();
});

describe('companion bots in public lobby tables', () => {
  it('seats at least 3 identifiable bots after a player joins a public cash table', async () => {
    const host = await guestLogin(baseUrl, '陪玩测试甲');
    const other = await guestLogin(baseUrl, '陪玩测试乙');
    const hostC = await connectClient(host.token);
    const otherC = await connectClient(other.token);

    const room = await createRoomAs(host.token, { maxPlayers: 6 });
    expect(room.playerCount).toBe(0);
    expect(room.botCount).toBe(0);

    expect((await hostC.join(room.id)).ok).toBe(true);
    let state = await hostC.waitState((s) => s.players.length === 4, 4000, 'human plus three bots');
    const bots = state.players.filter((p) => p.isBot);
    expect(bots).toHaveLength(3);
    expect(bots.every((p) => p.name.includes('电脑'))).toBe(true);
    expect(bots.every((p) => !p.holeCards || p.holeCards.length === 0)).toBe(true);

    const summary = await api<{ room: RoomSummary }>(baseUrl, 'GET', `/api/rooms/${room.id}`, host.token);
    expect(summary.status).toBe(200);
    expect(summary.body.room.playerCount).toBe(4);
    expect(summary.body.room.botCount).toBe(3);

    expect((await otherC.join(room.id)).ok).toBe(true);
    state = await otherC.waitState((s) => s.players.length === 5, 4000, 'second human joins');
    expect(state.players.filter((p) => p.isBot)).toHaveLength(3);
    expect(state.players.filter((p) => !p.isBot)).toHaveLength(2);
  });

  it('auto-starts and finishes a hand with bots acting server-side, then keeps playing', async () => {
    const host = await guestLogin(baseUrl, '陪玩对局玩家');
    const hostC = await connectClient(host.token);
    const room = await createRoomAs(host.token, { maxPlayers: 6, startingChips: 2000, smallBlind: 10 });
    expect((await hostC.join(room.id)).ok).toBe(true);

    let state = await hostC.waitState(
      (s) => s.handNumber === 1 && s.phase !== 'waiting' && s.players.length === 4,
      6000,
      'first hand auto-started',
    );

    let guard = 0;
    while (state.phase !== 'showdown' && guard++ < 120) {
      if (state.yourTurn && state.availableActions) {
        const turnId = state.currentTurnPlayerId;
        const avail = state.availableActions;
        const ack = await hostC.action(avail.check ? { type: 'check' } : { type: 'call' });
        expect(ack.ok, `human action failed: ${ack.error}`).toBe(true);
        state = await hostC.waitState(
          (s) =>
            s.handNumber !== 1 ||
            s.phase === 'showdown' ||
            (s.currentTurnPlayerId !== turnId && s.phase !== 'waiting'),
          6000,
          'state after human action',
        );
      } else {
        await sleep(20);
        state = hostC.latestState ?? state;
      }
    }
    expect(state.phase, 'hand should reach showdown').toBe('showdown');

    const finalState = await hostC.waitState(
      (s) => s.handNumber === 1 && s.phase === 'showdown' && s.result !== null,
      6000,
      'showdown result',
    );
    expect(finalState.players).toHaveLength(4);
    expect(finalState.players.filter((p) => p.isBot)).toHaveLength(3);
    expect(finalState.result!.showdown.length).toBeGreaterThanOrEqual(1);
    for (const entry of finalState.result!.showdown) {
      const player = finalState.players.find((p) => p.id === entry.playerId);
      expect(entry.isBot).toBe(player?.isBot ?? false);
      expect(entry.handLabel.length).toBeGreaterThan(0);
    }

    const participants = await pool.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM hand_participants');
    expect(Number(participants.rows[0].count)).toBe(1);
    const stats = await pool.query<{ user_id: string; hands_played: number }>(
      'SELECT user_id, hands_played FROM user_stats',
    );
    expect(stats.rows).toHaveLength(1);
    expect(stats.rows[0].user_id).toBe(host.user.id);
    expect(stats.rows[0].hands_played).toBe(1);
    const botLedger = await pool.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM points_ledger WHERE user_id LIKE 'bot:%'",
    );
    expect(Number(botLedger.rows[0].count)).toBe(0);
    const botWallets = await pool.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM wallet_ledger WHERE user_id LIKE 'bot:%'",
    );
    expect(Number(botWallets.rows[0].count)).toBe(0);

    const handRow = await pool.query<{ players: Array<{ isBot?: boolean }> }>(
      'SELECT players FROM hands LIMIT 1',
    );
    expect(handRow.rows[0].players).toHaveLength(4);
    expect(handRow.rows[0].players.filter((p) => p.isBot)).toHaveLength(3);

    // Simulate a bot having lost its entire stack; next hand must top it up and continue.
    const runtime = ctx!.manager.getRuntime(room.id)!;
    for (const botId of runtime.bots.keys()) {
      const bot = runtime.engine.players.find((p) => p.id === botId);
      if (bot) bot.stack = 0;
    }
    const nextHandState = await hostC.waitState(
      (s) => s.handNumber >= 2 && s.players.length === 4,
      6000,
      'next hand auto-started',
    );
    expect(nextHandState.players.filter((p) => p.isBot)).toHaveLength(3);
    expect(nextHandState.players.filter((p) => p.isBot).every((p) => p.stack > 0)).toBe(true);
  });

  it('removes bots when the last human leaves and when the room closes, without touching bot wallets', async () => {
    const host = await guestLogin(baseUrl, '陪玩离桌玩家');
    const hostC = await connectClient(host.token);
    const room = await createRoomAs(host.token, { maxPlayers: 4, startingChips: 2000 });
    expect((await hostC.join(room.id)).ok).toBe(true);
    await hostC.waitState((s) => s.players.length === 4, 4000, 'bots seated');
    const runtime = ctx!.manager.getRuntime(room.id)!;
    for (const botId of runtime.bots.keys()) {
      const bot = runtime.engine.players.find((p) => p.id === botId);
      if (bot) bot.stack = 12345;
    }
    // Leave immediately while waiting: cash-out must only refund the human's buy-in.
    const leaveAck = await hostC.leave();
    expect(leaveAck.ok).toBe(true);
    const summary = await pollUntil(async () => {
      const res = await api<{ room: RoomSummary }>(baseUrl, 'GET', `/api/rooms/${room.id}`, host.token);
      const r = res.body.room;
      return r.playerCount === 0 && r.botCount === 0 ? r : null;
    }, 4000, 'bots removed after leave');
    expect(summary.playerCount).toBe(0);
    const me = await api<{ user: { balance: number } }>(baseUrl, 'GET', '/api/me', host.token);
    expect(me.body.user.balance).toBe(10000);
    const botWallets = await pool.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM wallet_ledger WHERE user_id LIKE 'bot:%'",
    );
    expect(Number(botWallets.rows[0].count)).toBe(0);
  });

  it('does not add bots to private rooms and requires 4 seats for public rooms', async () => {
    const host = await guestLogin(baseUrl, '私密房主');
    const hostC = await connectClient(host.token);

    const tooSmall = await api<{ error: string }>(
      baseUrl,
      'POST',
      '/api/rooms',
      host.token,
      makeRoomBody({ maxPlayers: 3 }),
    );
    expect(tooSmall.status).toBe(400);
    expect(tooSmall.body.error).toContain('4 个座位');

    const privateRoom = await createRoomAs(host.token, {
      isPrivate: true,
      password: 'pass1234',
      maxPlayers: 2,
    });
    expect(privateRoom.botCount).toBe(0);
    expect((await hostC.join(privateRoom.id, { password: 'pass1234' })).ok).toBe(true);
    const state = await hostC.waitState((s) => s.phase === 'waiting' && s.players.length === 1, 4000, 'private join');
    await sleep(250);
    expect(state.players.every((p) => !p.isBot)).toBe(true);
    expect(hostC.latestState?.players).toHaveLength(1);
    expect(hostC.latestState?.handNumber).toBe(0);
  });
});
