import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { BlackjackRoundDetail, BlackjackRoundSummary, RoomSummary } from '@poker/protocol';
import { createApp, type AppContext } from './app';
import { createPool, runMigrations, type Pool } from './db';
import { api, guestLogin, sleep, TestClient, waitUntil } from './testUtils';

const TEST_CONFIG = {
  dailyChips: 10000,
  autoBotsEnabled: true,
  botActionDelayMs: 30,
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

async function connectClient(token: string): Promise<TestClient> {
  const c = new TestClient(baseUrl, token);
  clients.push(c);
  await c.connect();
  return c;
}

async function createBlackjackRoom(
  token: string,
  overrides: Record<string, unknown> = {},
): Promise<RoomSummary> {
  const res = await api<{ room: RoomSummary }>(baseUrl, 'POST', '/api/rooms', token, {
    gameType: 'blackjack',
    minBet: 10,
    maxBet: 500,
    startingChips: 2000,
    maxPlayers: 5,
    turnTimeoutSec: 30,
    allowRebuy: true,
    ...overrides,
  });
  if (res.status !== 200) throw new Error(`create blackjack room failed: ${JSON.stringify(res)}`);
  return res.body.room;
}

async function walletOf(token: string): Promise<{ balance: number; entries: Array<{ delta: number; reason: string; refId: string | null }> }> {
  const res = await api<{ balance: number; entries: Array<{ delta: number; reason: string; refId: string | null }> }>(
    baseUrl,
    'GET',
    '/api/wallet/ledger?limit=100',
    token,
  );
  if (res.status !== 200) throw new Error(`wallet fetch failed: ${JSON.stringify(res)}`);
  return res.body;
}

describe('blackjack rooms', () => {
  it('plays a private multiplayer round with paced dealing, persistence, history and cash-out', async () => {
    const host = await guestLogin(baseUrl, '二十一点甲');
    const other = await guestLogin(baseUrl, '二十一点乙');
    const outsider = await guestLogin(baseUrl, '旁观者');
    const hostC = await connectClient(host.token);
    const otherC = await connectClient(other.token);
    const outsiderC = await connectClient(outsider.token);

    const room = await createBlackjackRoom(host.token, {
      name: '私人21点',
      isPrivate: true,
      password: '2468',
      maxPlayers: 4,
    });
    expect(room.gameType).toBe('blackjack');
    expect(room.minBet).toBe(10);
    expect(room.maxBet).toBe(500);
    expect(room.phase).toBe('waiting');

    expect((await hostC.join(room.id, { password: '2468' })).ok).toBe(true);
    expect((await hostC.join(room.id)).ok).toBe(true);
    expect((await otherC.join(room.id, { password: '0000' })).ok).toBe(false);
    expect((await otherC.join(room.id, { password: '2468' })).ok).toBe(true);
    expect((await outsiderC.spectate(room.id)).ok).toBe(false);

    await hostC.waitBlackjackState((s) => s.players.length === 2, 4000, 'two seated');
    const hostWalletAfterBuyIn = await walletOf(host.token);
    expect(hostWalletAfterBuyIn.balance).toBe(8000);
    expect(hostWalletAfterBuyIn.entries[0]).toMatchObject({ delta: -2000, reason: 'buy_in' });

    const startAck = await hostC.start(room.id);
    expect(startAck.ok).toBe(true);
    let hostState = await hostC.waitBlackjackState((s) => s.phase === 'betting', 4000, 'betting phase');
    expect(hostState.roundNumber).toBe(1);
    expect(hostState.availableActions?.canBet).toBe(true);
    expect(hostState.minBet).toBe(10);
    expect(hostState.maxBet).toBe(500);

    const invalidBet = await hostC.action({ type: 'bet', amount: 5 });
    expect(invalidBet.ok).toBe(false);
    expect((await hostC.action({ type: 'bet', amount: 100 })).ok).toBe(true);
    expect((await otherC.action({ type: 'bet', amount: 50 })).ok).toBe(true);

    const dealing = await hostC.waitBlackjackState(
      (s) => s.phase === 'dealing' && s.dealerCards.length === 1,
      6000,
      'dealing with hidden hole card',
    );
    expect(dealing.dealerHoleHidden).toBe(true);
    expect(dealing.dealerCards).toHaveLength(1);

    let guard = 0;
    while (guard++ < 80) {
      const hs = hostC.latestBlackjack;
      const os = otherC.latestBlackjack;
      if (hs?.phase === 'settled') break;
      if (hs?.yourTurn) {
        const ack = await hostC.action({ type: 'stand' });
        expect(ack.ok, `host stand failed: ${ack.error}`).toBe(true);
      }
      if (os?.yourTurn) {
        const ack = await otherC.action({ type: 'stand' });
        expect(ack.ok, `other stand failed: ${ack.error}`).toBe(true);
      }
      await sleep(40);
    }

    hostState = await hostC.waitBlackjackState((s) => s.phase === 'settled', 8000, 'round settled');
    expect(guard).toBeLessThan(80);
    expect(hostState.dealerHoleHidden).toBe(false);
    expect(hostState.dealerCards.length).toBeGreaterThanOrEqual(2);
    expect(hostState.dealerValue).toBeGreaterThanOrEqual(4);
    expect(hostState.message).toBeTruthy();
    expect(hostState.players).toHaveLength(2);
    for (const p of hostState.players) {
      expect(p.hands).toHaveLength(1);
      expect(p.hands[0].cards.length).toBeGreaterThanOrEqual(2);
      expect(p.hands[0].outcome).toBeTruthy();
      expect(p.outcome).toBeTruthy();
    }
    const hostPlayer = hostState.players.find((p) => p.id === host.user.id)!;
    const otherPlayer = hostState.players.find((p) => p.id === other.user.id)!;
    expect(hostPlayer.stack + otherPlayer.stack).toBe(4000 + hostPlayer.net + otherPlayer.net);

    const history = await api<{ rounds: BlackjackRoundSummary[] }>(
      baseUrl,
      'GET',
      '/api/history/blackjack',
      host.token,
    );
    expect(history.status).toBe(200);
    expect(history.body.rounds).toHaveLength(1);
    expect(history.body.rounds[0].netDelta).toBe(hostPlayer.net);
    const detail = await api<{ round: BlackjackRoundDetail }>(
      baseUrl,
      'GET',
      `/api/history/blackjack/${history.body.rounds[0].id}`,
      host.token,
    );
    expect(detail.status).toBe(200);
    expect(detail.body.round.players).toHaveLength(2);
    expect(detail.body.round.dealerCards.length).toBeGreaterThanOrEqual(2);

    const statsRes = await api<{ handsPlayed: number }>(baseUrl, 'GET', '/api/stats', host.token);
    expect(statsRes.body.handsPlayed).toBe(1);

    const left = await hostC.leave();
    expect(left.ok).toBe(true);
    const hostWallet = await waitUntil(async () => {
      const w = await walletOf(host.token);
      return w.balance === 8000 + hostPlayer.stack ? w : null;
    }, 4000, 'host cashout');
    expect(hostWallet!.entries.some((e) => e.reason === 'cash_out' && e.delta === hostPlayer.stack)).toBe(true);
  });

  it('seats companion bots in public rooms and auto-plays rounds', async () => {
    const host = await guestLogin(baseUrl, '21点陪玩玩家');
    const hostC = await connectClient(host.token);
    const room = await createBlackjackRoom(host.token, { name: '公开21点', maxPlayers: 6 });
    expect((await hostC.join(room.id)).ok).toBe(true);

    let state = await hostC.waitBlackjackState(
      (s) => s.phase === 'betting' && s.players.length === 4,
      6000,
      'bot round betting',
    );
    expect(state.players.filter((p) => p.isBot)).toHaveLength(3);
    expect(state.availableActions?.canBet).toBe(true);
    expect((await hostC.action({ type: 'bet', amount: 50 })).ok).toBe(true);

    let guard = 0;
    while (guard++ < 100) {
      const s = hostC.latestBlackjack;
      if (s?.phase === 'settled') break;
      if (s?.yourTurn) {
        const ack = await hostC.action({ type: 'stand' });
        expect(ack.ok, `human stand failed: ${ack.error}`).toBe(true);
      }
      await sleep(40);
    }
    state = await hostC.waitBlackjackState((s) => s.phase === 'settled', 10000, 'bot round settled');
    expect(state.players).toHaveLength(4);
    const rounds = await waitUntil(async () => {
      const res = await api<{ rounds: BlackjackRoundSummary[] }>(
        baseUrl,
        'GET',
        '/api/history/blackjack',
        host.token,
      );
      return res.body.rounds.length >= 1 ? res.body.rounds : null;
    }, 4000, 'blackjack round persisted');
    expect(rounds).toHaveLength(1);

    const hostSeat = state.players.find((p) => p.id === host.user.id)!;
    const rebuy = await hostC.rebuy();
    if (hostSeat.stack < room.startingChips) expect(rebuy.ok).toBe(true);
    else expect(rebuy.ok).toBe(false);
    const summary = await api<{ room: RoomSummary }>(baseUrl, 'GET', `/api/rooms/${room.id}`, host.token);
    expect(summary.body.room.gameType).toBe('blackjack');
    expect(summary.body.room.botCount).toBe(3);

    const leave = await hostC.leave();
    expect(leave.ok).toBe(true);
    const hostRoom = ctx.blackjack.getRoomSummary(room.id);
    expect(hostRoom?.playerCount).toBe(0);
    expect(hostRoom?.botCount).toBe(0);
  });

  it('validates blackjack room configuration', async () => {
    const host = await guestLogin(baseUrl, '21点配置');
    const badMax = await api(baseUrl, 'POST', '/api/rooms', host.token, {
      gameType: 'blackjack',
      minBet: 100,
      maxBet: 50,
      startingChips: 5000,
      maxPlayers: 5,
      turnTimeoutSec: 30,
      isPrivate: true,
    });
    expect(badMax.status).toBe(400);
    const tooMany = await api(baseUrl, 'POST', '/api/rooms', host.token, {
      gameType: 'blackjack',
      minBet: 10,
      maxBet: 50,
      startingChips: 5000,
      maxPlayers: 8,
      turnTimeoutSec: 30,
      isPrivate: true,
    });
    expect(tooMany.status).toBe(400);
    const chipsTooLow = await api(baseUrl, 'POST', '/api/rooms', host.token, {
      gameType: 'blackjack',
      minBet: 10,
      maxBet: 600,
      startingChips: 500,
      maxPlayers: 5,
      turnTimeoutSec: 30,
      isPrivate: true,
    });
    expect(chipsTooLow.status).toBe(400);
    const publicSmall = await api(baseUrl, 'POST', '/api/rooms', host.token, {
      gameType: 'blackjack',
      minBet: 10,
      maxBet: 50,
      startingChips: 2000,
      maxPlayers: 3,
      turnTimeoutSec: 30,
    });
    expect(publicSmall.status).toBe(400);
  });
});
