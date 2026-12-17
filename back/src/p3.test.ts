import http from 'node:http';
import type { AddressInfo } from 'node:net';
import Redis from 'ioredis';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp, type AppContext } from './app';
import { createPool, runMigrations, type Pool } from './db';
import { api, guestLogin, makeRoomBody, sleep, TestClient } from './testUtils';
import type { ClientTableState, HandDetail, HandSummary } from '@poker/protocol';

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
let redis: Redis;
let ctx: AppContext | null = null;
let baseUrl = '';
let clients: TestClient[] = [];
let closeMock: (() => Promise<void>) | null = null;

async function resetDb(): Promise<void> {
  await pool.query(
    'TRUNCATE tournament_entries, tournaments, points_ledger, online_daily, user_items, hand_participants, hands, wallet_ledger, otp_codes, user_stats, rooms, room_bookings, club_members, clubs, login_devices, reports, activities, users RESTART IDENTITY CASCADE',
  );
  const keys = await redis.keys('otp:rl:*');
  if (keys.length > 0) await redis.del(...keys);
}

async function boot(overrides: Record<string, unknown> = {}): Promise<void> {
  if (ctx) {
    await ctx.close();
    ctx = null;
  }
  ctx = await createApp({ pool, config: { ...TEST_CONFIG, ...overrides } });
  baseUrl = await ctx.listen(0, '127.0.0.1');
}

beforeAll(async () => {
  pool = createPool();
  await runMigrations(pool);
  redis = new Redis('redis://127.0.0.1:56379');
});

beforeEach(async () => {
  await resetDb();
  ctx = null;
  clients = [];
});

afterEach(async () => {
  for (const c of clients) c.close();
  clients = [];
  if (ctx) {
    await ctx.close();
    ctx = null;
  }
  if (closeMock) {
    await closeMock();
    closeMock = null;
  }
});

afterAll(async () => {
  await redis.quit();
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

async function playHandToShowdown(
  hostC: TestClient,
  hostId: string,
  otherC: TestClient,
  otherId: string,
  alreadyStarted = false,
): Promise<ClientTableState> {
  if (!alreadyStarted) {
    const startAck = await hostC.start(
      (hostC.latestState as ClientTableState | null)?.roomId ?? '',
    );
    expect(startAck.ok, `start failed: ${startAck.error}`).toBe(true);
  }
  let state = await hostC.waitState(
    (s) => s.phase === 'preflop' && s.handNumber === 1 && s.viewer?.holeCards.length === 2,
    6000,
    'preflop dealt',
  );
  let guard = 0;
  while (state.phase !== 'showdown' && guard++ < 40) {
    const pid = state.currentTurnPlayerId!;
    const actor = pid === hostId ? hostC : otherC;
    const cur = await actor.waitState(
      (s) => s.handNumber === 1 && s.currentTurnPlayerId === pid && s.yourTurn && s.availableActions !== null,
      6000,
      `turn ${pid}`,
    );
    const avail = cur.availableActions!;
    const action = avail.check ? ({ type: 'check' } as const) : ({ type: 'call' } as const);
    const ack = await actor.action(action);
    expect(ack.ok, `action failed: ${ack.error}`).toBe(true);
    state = await actor.waitState((s) => s !== cur && s.handNumber === 1, 6000, 'state after action');
  }
  expect(state.phase).toBe('showdown');
  return hostC.waitState(
    (s) => s.handNumber === 1 && s.phase === 'showdown' && s.result !== null,
    6000,
    'showdown state',
  );
}

async function playFoldHand(hostC: TestClient, hostId: string, otherC: TestClient, otherId: string): Promise<void> {
  const roomId = (hostC.latestState as ClientTableState).roomId;
  const startAck = await hostC.start(roomId);
  expect(startAck.ok, `start failed: ${startAck.error}`).toBe(true);
  let state = await hostC.waitState((s) => s.phase === 'preflop' && s.handNumber === 1, 6000, 'preflop');
  const pid = state.currentTurnPlayerId!;
  expect([hostId, otherId]).toContain(pid);
  const actor = pid === hostId ? hostC : otherC;
  await actor.waitState(
    (s) => s.handNumber === 1 && s.currentTurnPlayerId === pid && s.yourTurn && s.availableActions !== null,
    6000,
    'turn to fold',
  );
  const foldAck = await actor.action({ type: 'fold' });
  expect(foldAck.ok, `fold failed: ${foldAck.error}`).toBe(true);
  state = await hostC.waitState(
    (s) => s.handNumber === 1 && s.phase === 'showdown' && s.result !== null,
    6000,
    'showdown after fold',
  );
  expect(state.result).not.toBeNull();
  expect(roomId).toBeTruthy();
}

interface MockDelivery {
  url: string;
  deliveries: Array<{ authorization?: string; contentType?: string; body: { identifier: string; code: string; ttlSec: number; purpose: string } }>;
  setFail: (fail: boolean) => void;
}

async function startMockDelivery(): Promise<MockDelivery> {
  const deliveries: MockDelivery['deliveries'] = [];
  let fail = false;
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      try {
        deliveries.push({
          authorization: req.headers.authorization,
          contentType: req.headers['content-type'],
          body: JSON.parse(raw),
        });
      } catch {
        deliveries.push({ body: { identifier: '', code: '', ttlSec: 0, purpose: '' } });
      }
      if (fail) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end('{"error":"provider down"}');
      } else {
        res.writeHead(204);
        res.end();
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  closeMock = () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  return {
    url: `http://127.0.0.1:${port}/deliver`,
    deliveries,
    setFail: (value: boolean) => {
      fail = value;
    },
  };
}

describe('v1.5 auth compliance & OTP delivery', () => {
  it('requires accepted terms and records consent for guest and OTP logins', async () => {
    const mock = await startMockDelivery();
    await boot({
      allowOtpDev: false,
      otpDeliveryUrl: mock.url,
      otpDeliveryToken: 'deliver-secret',
      otpRateLimitSec: 1,
    });

    const guestNoTerms = await api(baseUrl, 'POST', '/api/auth/guest', undefined, { displayName: '未同意用户' });
    expect(guestNoTerms.status).toBe(400);
    expect((guestNoTerms.body as { error: string }).error).toContain('用户协议');

    const guest = await api<{ token: string; user: { id: string } }>(
      baseUrl,
      'POST',
      '/api/auth/guest',
      undefined,
      { displayName: '同意用户', acceptedTerms: true },
    );
    expect(guest.status).toBe(200);
    const guestRow = await pool.query<{ terms_version: string | null; terms_accepted_at: Date | null }>(
      'SELECT terms_version, terms_accepted_at FROM users WHERE id = $1',
      [guest.body.user.id],
    );
    expect(guestRow.rows[0].terms_version).toBe('1.0');
    expect(guestRow.rows[0].terms_accepted_at).not.toBeNull();

    const identifier = `compliance-${Date.now()}@example.com`;
    const otpNoTerms = await api(baseUrl, 'POST', '/api/auth/request-otp', undefined, { identifier });
    expect(otpNoTerms.status).toBe(400);
    expect((otpNoTerms.body as { error: string }).error).toContain('用户协议');
    expect(mock.deliveries).toHaveLength(0);

    const otp = await api<{ ok: boolean; devCode?: string }>(
      baseUrl,
      'POST',
      '/api/auth/request-otp',
      undefined,
      { identifier, acceptedTerms: true },
    );
    expect(otp.status).toBe(200);
    expect(otp.body.ok).toBe(true);
    expect(otp.body.devCode).toBeUndefined();
    expect(mock.deliveries).toHaveLength(1);
    expect(mock.deliveries[0].authorization).toBe('Bearer deliver-secret');
    expect(mock.deliveries[0].contentType).toContain('application/json');
    expect(mock.deliveries[0].body.identifier).toBe(identifier.toLowerCase());
    expect(mock.deliveries[0].body.code).toMatch(/^\d{6}$/);
    expect(mock.deliveries[0].body.ttlSec).toBe(300);
    expect(mock.deliveries[0].body.purpose).toBe('login');
    const deliveredCode = mock.deliveries[0].body.code;

    const verifyNoTerms = await api(baseUrl, 'POST', '/api/auth/verify-otp', undefined, {
      identifier,
      code: deliveredCode,
    });
    expect(verifyNoTerms.status).toBe(400);
    expect((verifyNoTerms.body as { error: string }).error).toContain('用户协议');

    const verified = await api<{ token: string; user: { id: string; kind: string } }>(
      baseUrl,
      'POST',
      '/api/auth/verify-otp',
      undefined,
      { identifier, code: deliveredCode, displayName: '通道用户', acceptedTerms: true },
    );
    expect(verified.status).toBe(200);
    expect(verified.body.user.kind).toBe('registered');
    const regRow = await pool.query<{ terms_version: string | null; terms_accepted_at: Date | null }>(
      'SELECT terms_version, terms_accepted_at FROM users WHERE id = $1',
      [verified.body.user.id],
    );
    expect(regRow.rows[0].terms_version).toBe('1.0');
    expect(regRow.rows[0].terms_accepted_at).not.toBeNull();
  });

  it('returns 502 and clears rate limit when OTP delivery fails, allowing immediate retry', async () => {
    const mock = await startMockDelivery();
    await boot({
      allowOtpDev: false,
      otpDeliveryUrl: mock.url,
      otpRateLimitSec: 60,
    });
    const identifier = `retry-${Date.now()}@example.com`;
    mock.setFail(true);
    const failed = await api<{ error: string }>(baseUrl, 'POST', '/api/auth/request-otp', undefined, {
      identifier,
      acceptedTerms: true,
    });
    expect(failed.status).toBe(502);
    expect(failed.body.error).toContain('验证码发送失败');

    mock.setFail(false);
    const retried = await api<{ ok: boolean }>(baseUrl, 'POST', '/api/auth/request-otp', undefined, {
      identifier,
      acceptedTerms: true,
    });
    expect(retried.status).toBe(200);
    expect(mock.deliveries).toHaveLength(2);
    const code = mock.deliveries[1].body.code;
    const verified = await api<{ token: string }>(baseUrl, 'POST', '/api/auth/verify-otp', undefined, {
      identifier,
      code,
      acceptedTerms: true,
    });
    expect(verified.status).toBe(200);
  });
});

describe('v1.5 spectator mode', () => {
  it('hides all hole cards from spectators, increments watcher count, blocks actions and supports taking a seat', async () => {
    await boot();
    const hostUser = await guestLogin(baseUrl, '观战房主');
    const otherUser = await guestLogin(baseUrl, '观战玩家乙');
    const watcher = await guestLogin(baseUrl, '观战路人');
    const hostC = await connectClient(hostUser.token);
    const otherC = await connectClient(otherUser.token);
    const watchC = await connectClient(watcher.token);
    const roomId = await createRoomAs(hostUser.token, { name: '观战测试桌', maxPlayers: 4 });
    expect((await hostC.join(roomId)).ok).toBe(true);
    expect((await otherC.join(roomId)).ok).toBe(true);
    const startAck = await hostC.start(roomId);
    expect(startAck.ok).toBe(true);
    await hostC.waitState((s) => s.phase === 'preflop' && s.handNumber === 1 && s.viewer?.holeCards.length === 2);

    const spectateAck = await watchC.spectate(roomId);
    expect(spectateAck.ok, `spectate failed: ${spectateAck.error}`).toBe(true);
    const spectated = await watchC.waitState((s) => s.roomId === roomId && s.spectating, 6000, 'spectator state');
    expect(spectated.viewer).toBeNull();
    expect(spectated.yourTurn).toBe(false);
    expect(spectated.availableActions).toBeNull();
    expect(spectated.spectatorCount).toBe(1);
    expect(spectated.players.length).toBe(2);
    expect(spectated.players.every((p) => p.holeCards === null)).toBe(true);
    expect(spectated.phase).toBe('preflop');

    const hostWithWatcher = await hostC.waitState(
      (s) => s.spectatorCount === 1 && s.spectating === false,
      6000,
      'host sees spectator count',
    );
    expect(hostWithWatcher.viewer?.holeCards).toHaveLength(2);
    expect(hostWithWatcher.players.find((p) => p.id === otherUser.user.id)?.holeCards).toBeNull();

    const actionAck = await watchC.action({ type: 'fold' });
    expect(actionAck.ok).toBe(false);
    const chatAck = await watchC.chat('旁观者发言');
    expect(chatAck.ok).toBe(false);
    const startAgain = await watchC.start(roomId);
    expect(startAgain.ok).toBe(false);
    const rebuyAck = await watchC.rebuy();
    expect(rebuyAck.ok).toBe(false);

    const showdown = await playHandToShowdown(hostC, hostUser.user.id, otherC, otherUser.user.id, true);
    expect(showdown.phase).toBe('showdown');
    const spectatorShowdown = await watchC.waitState(
      (s) => s.phase === 'showdown' && s.result !== null && s.handNumber === 1,
      6000,
      'spectator showdown',
    );
    expect(spectatorShowdown.spectating).toBe(true);
    expect(spectatorShowdown.viewer).toBeNull();
    expect(spectatorShowdown.players.every((p) => p.holeCards === null)).toBe(true);
    expect(spectatorShowdown.result?.showdown.every((e) => e.holeCards.length === 0)).toBe(true);

    const seatAck = await watchC.join(roomId);
    expect(seatAck.ok, `seat after spectating failed: ${seatAck.error}`).toBe(true);
    const seated = await watchC.waitState(
      (s) => s.roomId === roomId && !s.spectating && s.viewer?.playerId === watcher.user.id,
      6000,
      'seated after spectating',
    );
    expect(seated.spectatorCount).toBe(0);
    expect(seated.players).toHaveLength(3);
    const hostAfterSeat = await hostC.waitState(
      (s) => s.spectatorCount === 0 && s.players.length === 3,
      6000,
      'host sees spectator become player',
    );
    expect(hostAfterSeat.players.find((p) => p.id === watcher.user.id)).toBeTruthy();
  });

  it('rejects private rooms and seated users, cleans up watchers on disconnect and close', async () => {
    await boot();
    const hostUser = await guestLogin(baseUrl, '观战房主二');
    const otherUser = await guestLogin(baseUrl, '观战路人二');
    const hostC = await connectClient(hostUser.token);
    const roomId = await createRoomAs(hostUser.token, { name: '公开观战桌' });
    expect((await hostC.join(roomId)).ok).toBe(true);
    await hostC.waitState((s) => s.players.length === 1);

    const seatedSpectate = await hostC.spectate(roomId);
    expect(seatedSpectate.ok).toBe(false);
    expect(seatedSpectate.error).toContain('离开当前牌桌');

    const privateRoomId = await createRoomAs(otherUser.token, {
      name: '私密测试桌',
      isPrivate: true,
      password: 'secret1',
    });
    const privateSpectate = await hostC.spectate(privateRoomId);
    expect(privateSpectate.ok).toBe(false);
    expect(privateSpectate.error).toContain('仅公开现金牌桌');

    const watcher1 = await connectClient(otherUser.token);
    const ok = await watcher1.spectate(roomId);
    expect(ok.ok).toBe(true);
    await watcher1.waitState((s) => s.spectating && s.spectatorCount === 1);
    await hostC.waitState((s) => s.spectatorCount === 1);
    watcher1.close();
    await hostC.waitState((s) => s.spectatorCount === 0, 6000, 'spectator count after disconnect');

    const watcher2 = await connectClient(otherUser.token);
    expect((await watcher2.spectate(roomId)).ok).toBe(true);
    await watcher2.waitState((s) => s.spectating && s.spectatorCount === 1);
    await hostC.waitState((s) => s.spectatorCount === 1);
    const closeRes = await api(baseUrl, 'DELETE', `/api/rooms/${roomId}`, hostUser.token);
    expect(closeRes.status).toBe(200);
    const reason = await watcher2.waitKicked(6000);
    expect(reason).toContain('房主已关闭');
  });
});

describe('v1.5 hand sharing', () => {
  it('lets participants create/revoke public replay links with folded hole cards hidden', async () => {
    await boot();
    const hostUser = await guestLogin(baseUrl, '分享房主');
    const otherUser = await guestLogin(baseUrl, '分享玩家乙');
    const outsider = await guestLogin(baseUrl, '无关路人');
    const hostC = await connectClient(hostUser.token);
    const otherC = await connectClient(otherUser.token);
    const roomId = await createRoomAs(hostUser.token, { name: '牌谱分享测试桌' });
    expect((await hostC.join(roomId)).ok).toBe(true);
    expect((await otherC.join(roomId)).ok).toBe(true);
    await hostC.waitState((s) => s.players.length === 2);
    await playFoldHand(hostC, hostUser.user.id, otherC, otherUser.user.id);

    const hands = await pollUntil(async () => {
      const res = await api<{ hands: HandSummary[] }>(baseUrl, 'GET', '/api/history?limit=10', hostUser.token);
      return res.status === 200 && res.body.hands.length > 0 ? res.body.hands : null;
    }, 8000, 'hand history persisted');
    const handId = hands[0].id;
    expect(hands[0].shared).toBe(false);

    const forbiddenDetail = await api(baseUrl, 'GET', `/api/history/${handId}`, outsider.token);
    expect(forbiddenDetail.status).toBe(403);
    const forbiddenShare = await api(baseUrl, 'POST', `/api/history/${handId}/share`, outsider.token);
    expect(forbiddenShare.status).toBe(403);

    const share = await api<{ shareToken: string; sharePath: string }>(
      baseUrl,
      'POST',
      `/api/history/${handId}/share`,
      hostUser.token,
    );
    expect(share.status).toBe(200);
    expect(share.body.shareToken).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    expect(share.body.sharePath).toBe(`/shared/hand/${share.body.shareToken}`);

    const again = await api<{ shareToken: string }>(baseUrl, 'POST', `/api/history/${handId}/share`, hostUser.token);
    expect(again.status).toBe(200);
    expect(again.body.shareToken).toBe(share.body.shareToken);

    const detail = await api<{ hand: HandDetail }>(baseUrl, 'GET', `/api/history/${handId}`, hostUser.token);
    expect(detail.status).toBe(200);
    expect(detail.body.hand.shared).toBe(true);
    expect(detail.body.hand.shareToken).toBe(share.body.shareToken);

    const summaryAfter = await api<{ hands: HandSummary[] }>(baseUrl, 'GET', '/api/history?limit=10', otherUser.token);
    expect(summaryAfter.status).toBe(200);
    expect(summaryAfter.body.hands[0].shared).toBe(true);

    const publicRes = await api<{ hand: HandDetail }>(
      baseUrl,
      'GET',
      `/api/shared/hands/${share.body.shareToken}`,
    );
    expect(publicRes.status).toBe(200);
    const publicHand = publicRes.body.hand;
    expect(publicHand.id).toBe(handId);
    expect(publicHand.shared).toBe(true);
    expect(publicHand.shareToken).toBeNull();
    expect(publicHand.communityCards).toEqual(detail.body.hand.communityCards);
    const folded = publicHand.players.filter((p) => p.folded);
    const live = publicHand.players.filter((p) => !p.folded);
    expect(folded.length).toBeGreaterThan(0);
    expect(live.length).toBeGreaterThan(0);
    for (const p of folded) expect(p.holeCards).toEqual([]);
    for (const p of live) expect(p.holeCards).toHaveLength(2);

    const invalid = await api(baseUrl, 'GET', '/api/shared/hands/not-a-valid-token');
    expect(invalid.status).toBe(404);

    const forbiddenRevoke = await api(baseUrl, 'DELETE', `/api/history/${handId}/share`, outsider.token);
    expect(forbiddenRevoke.status).toBe(403);
    const revoke = await api(baseUrl, 'DELETE', `/api/history/${handId}/share`, hostUser.token);
    expect(revoke.status).toBe(200);
    const afterRevoke = await api(baseUrl, 'GET', `/api/shared/hands/${share.body.shareToken}`);
    expect(afterRevoke.status).toBe(404);
    const detailAfter = await api<{ hand: HandDetail }>(baseUrl, 'GET', `/api/history/${handId}`, hostUser.token);
    expect(detailAfter.body.hand.shared).toBe(false);
    expect(detailAfter.body.hand.shareToken).toBeNull();
  });
});
