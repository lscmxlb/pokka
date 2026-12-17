import Redis from 'ioredis';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp, type AppContext } from './app';
import { createPool, runMigrations, type Pool } from './db';
import {
  api,
  guestLogin,
  makeRoomBody,
  sleep,
  TestClient,
  waitUntil,
} from './testUtils';
import type { ClientTableState } from '@poker/protocol';

const TEST_CONFIG = {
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

async function getWallet(
  token: string,
): Promise<{ balance: number; entries: Array<{ delta: number; reason: string; balanceAfter: number }> }> {
  const res = await api<{ balance: number; entries: Array<{ delta: number; reason: string; balanceAfter: number }> }>(
    baseUrl,
    'GET',
    '/api/wallet/ledger?limit=100',
    token,
  );
  if (res.status !== 200) throw new Error(`wallet fetch failed: ${JSON.stringify(res)}`);
  return res.body;
}

describe('realtime table gameplay', () => {
  it('plays a complete hand, persists history/stats, supports rebuy and cash-out', async () => {
    const hostUser = await guestLogin(baseUrl, '房主');
    const otherUser = await guestLogin(baseUrl, '玩家二');
    const spectator = await guestLogin(baseUrl, '旁观者');
    const hostC = await connectClient(hostUser.token);
    const otherC = await connectClient(otherUser.token);

    const roomId = await createRoomAs(hostUser.token, { name: '完整手牌测试' });

    const joinHost = await hostC.join(roomId);
    expect(joinHost.ok).toBe(true);
    let hostState = await hostC.waitState((s) => s.players.length === 1 && s.viewer?.playerId === hostUser.user.id);
    expect(hostState.phase).toBe('waiting');
    expect(hostState.viewer?.holeCards).toEqual([]);

    const joinOther = await otherC.join(roomId);
    expect(joinOther.ok).toBe(true);
    const otherState = await otherC.waitState((s) => s.players.length === 2);
    expect(otherState.viewer?.playerId).toBe(otherUser.user.id);
    expect(otherState.viewer?.holeCards).toEqual([]);
    const hiddenOpponent = otherState.players.find((p) => p.id === hostUser.user.id)!;
    expect(hiddenOpponent.holeCards).toBeNull();

    // out-of-turn action before the hand starts
    const premature = await otherC.action({ type: 'call' });
    expect(premature.ok).toBe(false);
    expect(premature.error).toBeTruthy();

    // wallets were debited at buy-in
    const hostWalletAfterBuyIn = await getWallet(hostUser.token);
    expect(hostWalletAfterBuyIn.balance).toBe(8000);
    expect(hostWalletAfterBuyIn.entries[0]).toMatchObject({ delta: -2000, reason: 'buy_in', balanceAfter: 8000 });

    const startAck = await hostC.start(roomId);
    expect(startAck.ok).toBe(true);
    hostState = await hostC.waitState((s) => s.phase === 'preflop' && s.handNumber === 1 && s.pot === 30);
    expect(hostState.smallBlind).toBe(10);
    expect(hostState.bigBlind).toBe(20);
    expect(hostState.players).toHaveLength(2);
    expect(hostState.viewer?.holeCards).toHaveLength(2);
    expect(hostState.players.find((p) => p.id !== hostUser.user.id)?.holeCards).toBeNull();

    // chat works and validates input
    const chatAck = await hostC.chat('大家好，开始啦');
    expect(chatAck.ok).toBe(true);
    await waitUntil(() => otherC.chats.some((m) => m.text === '大家好，开始啦'), 3000, 'chat delivered');
    const longChat = await hostC.chat('x'.repeat(121));
    expect(longChat.ok).toBe(false);
    const emptyChat = await hostC.chat('   ');
    expect(emptyChat.ok).toBe(false);

    // rebuy is rejected while a hand is in progress
    const rebuyMidHand = await hostC.rebuy();
    expect(rebuyMidHand.ok).toBe(false);
    expect(rebuyMidHand.error).toContain('牌局进行中');

    // play check/call to showdown
    let state = hostState;
    let guard = 0;
    while (state.phase !== 'showdown' && guard++ < 30) {
      const pid = state.currentTurnPlayerId!;
      const actor = pid === hostUser.user.id ? hostC : otherC;
      const cur = await actor.waitState(
        (s) => s.handNumber === 1 && s.currentTurnPlayerId === pid && s.yourTurn && s.availableActions !== null,
        6000,
        `turn of ${pid}`,
      );
      const avail = cur.availableActions!;
      expect(avail.fold).toBe(true);
      const action = avail.check ? ({ type: 'check' } as const) : ({ type: 'call' } as const);
      const ack = await actor.action(action);
      expect(ack.ok, `action failed: ${ack.error}`).toBe(true);
      state = await actor.waitState((s) => s !== cur && s.handNumber === 1, 6000, 'state after action');
    }

    expect(state.phase).toBe('showdown');
    const finalState = await hostC.waitState((s) => s.handNumber === 1 && s.phase === 'showdown' && s.result !== null);
    expect(finalState.communityCards).toHaveLength(5);
    expect(finalState.result!.showdown).toHaveLength(2);
    for (const entry of finalState.result!.showdown) {
      expect(entry.holeCards).toHaveLength(2);
      expect(entry.handLabel.length).toBeGreaterThan(0);
    }
    expect(finalState.result!.pots).toHaveLength(1);
    expect(finalState.result!.pots[0].amount).toBe(40);
    const deltas: Record<string, number> = Object.fromEntries(
      finalState.result!.showdown.map((e) => [e.playerId, e.won]),
    );
    expect(Object.values(deltas).reduce((a, b) => a + b, 0)).toBe(0);
    expect(finalState.players.reduce((a, b) => a + b.stack, 0)).toBe(4000);
    expect(finalState.autoNextAt).not.toBeNull();
    // both players receive the same public result
    const otherFinal = await otherC.waitState((s) => s.handNumber === 1 && s.phase === 'showdown' && s.result !== null);
    expect(otherFinal.result!.message).toBe(finalState.result!.message);
    expect(otherFinal.result!.showdown.every((e) => e.holeCards.length === 2)).toBe(true);

    // history
    const hostHistory = await api<{ hands: Array<{ id: number; netDelta: number; roomId: string }> }>(
      baseUrl,
      'GET',
      '/api/history',
      hostUser.token,
    );
    expect(hostHistory.status).toBe(200);
    expect(hostHistory.body.hands).toHaveLength(1);
    const handId = hostHistory.body.hands[0].id;
    expect(handId).toBeGreaterThan(0);
    expect(hostHistory.body.hands[0].netDelta).toBe(deltas[hostUser.user.id]);
    expect(hostHistory.body.hands[0].roomId).toBe(roomId);

    const otherHistory = await api<{ hands: Array<{ netDelta: number }> }>(baseUrl, 'GET', '/api/history', otherUser.token);
    expect(otherHistory.body.hands[0].netDelta).toBe(deltas[otherUser.user.id]);

    const spectatorHistory = await api<{ hands: unknown[] }>(baseUrl, 'GET', '/api/history', spectator.token);
    expect(spectatorHistory.body.hands).toHaveLength(0);

    const detail = await api<{
      hand: {
        communityCards: string[];
        players: Array<{ userId: string; holeCards: string[]; delta: number }>;
        events: Array<{ label: string }>;
        pots: Array<{ amount: number }>;
      };
    }>(baseUrl, 'GET', `/api/history/${handId}`, hostUser.token);
    expect(detail.status).toBe(200);
    expect(detail.body.hand.communityCards).toHaveLength(5);
    expect(detail.body.hand.players).toHaveLength(2);
    expect(detail.body.hand.players.every((p) => p.holeCards.length === 2)).toBe(true);
    expect(detail.body.hand.events.length).toBeGreaterThanOrEqual(5);

    const forbiddenDetail = await api(baseUrl, 'GET', `/api/history/${handId}`, spectator.token);
    expect(forbiddenDetail.status).toBe(403);
    const missingDetail = await api(baseUrl, 'GET', '/api/history/999999', hostUser.token);
    expect(missingDetail.status).toBe(404);
    const badDetail = await api(baseUrl, 'GET', '/api/history/abc', hostUser.token);
    expect(badDetail.status).toBe(400);

    // stats
    const hostStats = await api<{ handsPlayed: number; handsWon: number; netChips: number }>(
      baseUrl,
      'GET',
      '/api/stats',
      hostUser.token,
    );
    expect(hostStats.body.handsPlayed).toBe(1);
    expect(hostStats.body.netChips).toBe(deltas[hostUser.user.id]);
    expect(hostStats.body.handsWon).toBe(deltas[hostUser.user.id] > 0 ? 1 : 0);
    const otherStats = await api<{ handsPlayed: number; netChips: number }>(baseUrl, 'GET', '/api/stats', otherUser.token);
    expect(otherStats.body.handsPlayed).toBe(1);
    expect(otherStats.body.netChips + hostStats.body.netChips).toBe(0);

    // rebuy for the loser at showdown; a split pot leaves both at 2000, so play one folded hand first
    let loser = finalState.players.find((p) => p.stack < 2000);
    let loserHand = 1;
    if (!loser) {
      const restartAck = await hostC.start(roomId);
      expect(restartAck.ok, restartAck.error).toBe(true);
      const next = await hostC.waitState(
        (s) => s.handNumber === 2 && s.phase === 'preflop' && s.currentTurnPlayerId !== null,
        6000,
        'second hand preflop',
      );
      const pid = next.currentTurnPlayerId!;
      const actor = pid === hostUser.user.id ? hostC : otherC;
      await actor.waitState(
        (s) => s.handNumber === 2 && s.currentTurnPlayerId === pid && s.yourTurn && s.availableActions !== null,
        6000,
        'second hand turn',
      );
      const foldAck = await actor.action({ type: 'fold' });
      expect(foldAck.ok, foldAck.error).toBe(true);
      const settled = await hostC.waitState(
        (s) => s.handNumber === 2 && s.result !== null,
        6000,
        'second hand settled',
      );
      loser = settled.players.find((p) => p.stack < 2000);
      loserHand = 2;
    }
    expect(loser).toBeTruthy();
    const loserId = loser!.id;
    const loserUser = loserId === hostUser.user.id ? hostUser : otherUser;
    const loserC = loserId === hostUser.user.id ? hostC : otherC;
    const need = 2000 - loser!.stack;
    const walletBeforeRebuy = await getWallet(loserUser.token);
    const rebuyAck = await loserC.rebuy();
    expect(rebuyAck.ok, rebuyAck.error).toBe(true);
    await loserC.waitState((s) => s.handNumber === loserHand && s.players.find((p) => p.id === loserId)?.stack === 2000);
    const walletAfterRebuy = await getWallet(loserUser.token);
    expect(walletAfterRebuy.balance).toBe(walletBeforeRebuy.balance - need);
    expect(walletAfterRebuy.entries[0]).toMatchObject({ delta: -need, reason: 'rebuy' });
    const rebuyAgain = await loserC.rebuy();
    expect(rebuyAgain.ok).toBe(false);

    // leave at showdown cashes out the stack
    const winnerC = loserId === hostUser.user.id ? otherC : hostC;
    const leaveAck = await loserC.leave();
    expect(leaveAck.ok).toBe(true);
    const remaining = await winnerC.waitState(
      (s) => s.handNumber === loserHand && s.players.length === 1 && s.players[0].id !== loserId,
      5000,
      'loser removed',
    );
    expect(remaining.phase).toBe('showdown');
    expect(remaining.autoNextAt).toBeNull();
    const walletAfterLeave = await getWallet(loserUser.token);
    expect(walletAfterLeave.balance).toBe(walletAfterRebuy.balance + 2000);
    expect(walletAfterLeave.entries[0]).toMatchObject({ delta: 2000, reason: 'cash_out' });
    const ledgerSum = walletAfterLeave.entries.reduce((sum, e) => sum + e.delta, 0);
    expect(10000 + ledgerSum).toBe(walletAfterLeave.balance);

    const winnerLeave = await winnerC.leave();
    expect(winnerLeave.ok).toBe(true);
    await sleep(80);
    const roomAfter = await api<{ room: { playerCount: number } }>(baseUrl, 'GET', `/api/rooms/${roomId}`, hostUser.token);
    expect(roomAfter.body.room.playerCount).toBe(0);
  });

  it('enforces private room password (host bypasses) and rejects wrong password', async () => {
    const hostUser = await guestLogin(baseUrl, '私密房主');
    const guestUser = await guestLogin(baseUrl, '访客');
    const hostC = await connectClient(hostUser.token);
    const guestC = await connectClient(guestUser.token);
    const roomId = await createRoomAs(hostUser.token, { isPrivate: true, password: 'pass1234', maxPlayers: 2 });

    const noPassword = await guestC.join(roomId);
    expect(noPassword.ok).toBe(false);
    expect(noPassword.error).toContain('密码');
    const wrongPassword = await guestC.join(roomId, { password: 'wrong-password' });
    expect(wrongPassword.ok).toBe(false);
    expect(wrongPassword.error).toContain('密码');

    const hostJoin = await hostC.join(roomId);
    expect(hostJoin.ok).toBe(true);
    await hostC.waitState((s) => s.players.length === 1);

    const correct = await guestC.join(roomId, { password: 'pass1234' });
    expect(correct.ok).toBe(true);
    const st = await guestC.waitState((s) => s.players.length === 2 && s.viewer?.playerId === guestUser.user.id);
    expect(st.viewer?.playerId).toBe(guestUser.user.id);
    const hostJoinState = await hostC.waitState((s) => s.players.length === 2);
    expect(hostJoinState.players.find((p) => p.id === guestUser.user.id)?.holeCards).toBeNull();
  });

  it('handles pending leave mid-hand by auto-folding, settling and removing the player', async () => {
    const hostUser = await guestLogin(baseUrl, '留座者');
    const leaverUser = await guestLogin(baseUrl, '中途离场');
    const hostC = await connectClient(hostUser.token);
    const leaverC = await connectClient(leaverUser.token);
    const roomId = await createRoomAs(hostUser.token, { maxPlayers: 3 });

    expect((await hostC.join(roomId)).ok).toBe(true);
    expect((await leaverC.join(roomId)).ok).toBe(true);
    await hostC.waitState((s) => s.players.length === 2);

    expect((await hostC.start(roomId)).ok).toBe(true);
    const started = await hostC.waitState((s) => s.phase === 'preflop' && s.handNumber === 1);
    const actorId = started.currentTurnPlayerId!;
    const actorC = actorId === hostUser.user.id ? hostC : leaverC;
    const leavingId = actorId === hostUser.user.id ? leaverUser.user.id : hostUser.user.id;
    const leavingC = actorId === hostUser.user.id ? leaverC : hostC;
    const stayingC = actorId === hostUser.user.id ? hostC : leaverC;
    const stayingId = actorId === hostUser.user.id ? hostUser.user.id : leaverUser.user.id;

    const leaveAck = await leavingC.leave();
    expect(leaveAck.ok).toBe(true);

    // pendingLeave should be visible to the remaining player and the hand must not freeze
    const pendingState = await stayingC.waitState(
      (s) => s.players.find((p) => p.id === leavingId)?.pendingLeave === true,
      4000,
      'pendingLeave visible',
    );
    expect(pendingState.phase).toBe('preflop');

    const turnState = await actorC.waitState(
      (s) => s.yourTurn && s.availableActions !== null && s.currentTurnPlayerId === actorId,
      4000,
      'actor still has turn',
    );
    const action = turnState.availableActions!.check ? ({ type: 'check' } as const) : ({ type: 'call' } as const);
    const actAck = await actorC.action(action);
    expect(actAck.ok, actAck.error).toBe(true);

    const settled = await stayingC.waitState(
      (s) => s.phase === 'showdown' && s.players.length === 1 && s.players[0].id === stayingId,
      5000,
      'leaver cashed out and removed',
    );
    expect(settled.result).not.toBeNull();
    expect(settled.players.some((p) => p.id === leavingId)).toBe(false);

    const leaverWallet = await getWallet(leaverUser.token);
    const reasons = leaverWallet.entries.map((e) => e.reason);
    expect(reasons).toContain('buy_in');
    expect(reasons).toContain('cash_out');
    expect(10000 + leaverWallet.entries.reduce((sum, e) => sum + e.delta, 0)).toBe(leaverWallet.balance);
    expect(leaverWallet.balance).toBeLessThan(10000);

    const history = await api<{ hands: unknown[] }>(baseUrl, 'GET', '/api/history', stayingC === hostC ? hostUser.token : leaverUser.token);
    expect(history.body.hands.length).toBe(1);
    // leaverC also has the hand in their history
    const leaverHistory = await api<{ hands: unknown[] }>(baseUrl, 'GET', '/api/history', leaverUser.token);
    expect(leaverHistory.body.hands.length).toBe(1);
  });

  it('auto-acts on timeout and kicks after 3 consecutive timeouts with explicit table:kicked and settlement', async () => {
    const hostUser = await guestLogin(baseUrl, '超时玩家');
    const otherUser = await guestLogin(baseUrl, '耐心对手');
    const hostC = await connectClient(hostUser.token);
    const otherC = await connectClient(otherUser.token);
    const roomId = await createRoomAs(hostUser.token, { maxPlayers: 2, turnTimeoutSec: 10 });

    expect((await hostC.join(roomId)).ok).toBe(true);
    expect((await otherC.join(roomId)).ok).toBe(true);
    await otherC.waitState((s) => s.players.length === 2);

    const runtime = ctx.manager.getRuntime(roomId)!;
    runtime.engine.turnTimeoutSec = 1;

    // host never acts; the other player acts normally (check/call)
    let handNo = 1;
    expect((await otherC.start(roomId)).ok).toBe(true);
    const deadline = Date.now() + 15000;
    while (hostC.kicked.length === 0 && Date.now() < deadline) {
      const s = await otherC.waitState((st) => st.handNumber === handNo && st.phase !== 'waiting', 5000, 'hand state');
      if (s.phase === 'showdown') {
        if (!s.players.some((p) => p.id === hostUser.user.id)) break;
        if (s.players.filter((p) => p.stack > 0).length >= 2) {
          const ack = await otherC.start(roomId);
          if (ack.ok) {
            handNo += 1;
            await otherC.waitState((st) => st.handNumber === handNo && st.phase === 'preflop', 5000, 'next hand');
            continue;
          }
        }
        await sleep(40);
        continue;
      }
      if (s.currentTurnPlayerId === otherUser.user.id && s.yourTurn && s.availableActions) {
        const before = s;
        const action = s.availableActions.check ? ({ type: 'check' } as const) : ({ type: 'call' } as const);
        await otherC.action(action);
        await waitUntil(() => otherC.latestState !== before, 2000, 'other acted').catch(() => undefined);
        await sleep(25);
      } else {
        await sleep(40);
      }
    }

    const reason = await hostC.waitKicked(4000);
    expect(reason).toContain('连续 3 次超时');

    const afterKick = await otherC.waitState(
      (s) => s.phase === 'showdown' && !s.players.some((p) => p.id === hostUser.user.id),
      6000,
      'host removed after kick',
    );
    expect(afterKick.players).toHaveLength(1);
    expect(afterKick.players[0].id).toBe(otherUser.user.id);
    expect(afterKick.autoNextAt).toBeNull();

    // the hand in which the kick happened was still persisted and settled
    const otherHistory = await api<{ hands: unknown[] }>(baseUrl, 'GET', '/api/history', otherUser.token);
    const hostHistory = await api<{ hands: unknown[] }>(baseUrl, 'GET', '/api/history', hostUser.token);
    expect(otherHistory.body.hands.length).toBe(handNo);
    expect(hostHistory.body.hands.length).toBe(handNo);

    const hostWallet = await getWallet(hostUser.token);
    const reasons = hostWallet.entries.map((e) => e.reason);
    expect(reasons).toContain('buy_in');
    expect(reasons).toContain('cash_out');
    expect(10000 + hostWallet.entries.reduce((sum, e) => sum + e.delta, 0)).toBe(hostWallet.balance);
    expect(hostWallet.balance).toBeLessThan(10000);
  }, 20000);

  it('admin can force-close an active room and ban seated users with full refunds', async () => {
    const adminToken = await getAdminToken();
    const hostUser = await guestLogin(baseUrl, '被关桌房主');
    const otherUser = await guestLogin(baseUrl, '被封禁玩家');
    const hostC = await connectClient(hostUser.token);
    const otherC = await connectClient(otherUser.token);

    const roomId = await createRoomAs(hostUser.token, { maxPlayers: 3 });
    expect((await hostC.join(roomId)).ok).toBe(true);
    expect((await otherC.join(roomId)).ok).toBe(true);
    await hostC.waitState((s) => s.players.length === 2);
    expect((await hostC.start(roomId)).ok).toBe(true);
    await hostC.waitState((s) => s.phase === 'preflop' && s.handNumber === 1);

    const closeRes = await api<{ ok: boolean }>(baseUrl, 'POST', `/api/admin/rooms/${roomId}/close`, adminToken);
    expect(closeRes.status).toBe(200);
    const hostReason = await hostC.waitKicked(4000);
    const otherReason = await otherC.waitKicked(4000);
    expect(hostReason).toContain('管理员');
    expect(otherReason).toContain('管理员');

    const hostWallet = await getWallet(hostUser.token);
    expect(hostWallet.balance).toBe(10000);
    expect(hostWallet.entries.map((e) => e.reason)).toEqual(expect.arrayContaining(['buy_in', 'cash_out']));
    expect(hostWallet.entries[0]).toMatchObject({ delta: 2000, reason: 'cash_out' });

    const gone = await api(baseUrl, 'GET', `/api/rooms/${roomId}`, hostUser.token);
    expect(gone.status).toBe(404);

    const overview = await api<{ rooms: number; hands: number }>(baseUrl, 'GET', '/api/admin/overview', adminToken);
    expect(overview.body.rooms).toBe(0);
    expect(overview.body.hands).toBe(0);

    // Ban a seated user: gets kicked, removed, refunded and blocked from REST
    const room2 = await createRoomAs(hostUser.token, { maxPlayers: 2 });
    expect((await hostC.join(room2)).ok).toBe(true);
    expect((await otherC.join(room2)).ok).toBe(true);
    await hostC.waitState((s) => s.roomId === room2 && s.players.length === 2);

    const banRes = await api<{ ok: boolean; user: { banned: boolean } }>(
      baseUrl,
      'POST',
      `/api/admin/users/${otherUser.user.id}/ban`,
      adminToken,
    );
    expect(banRes.status).toBe(200);
    const banReason = await otherC.waitKicked(4000, 2);
    expect(banReason).toContain('封禁');
    await waitUntil(() => otherC.disconnectCount > 0, 3000, 'banned socket disconnected');
    const bannedMe = await api(baseUrl, 'GET', '/api/me', otherUser.token);
    expect(bannedMe.status).toBe(403);

    const hostStateAfterBan = await hostC.waitState(
      (s) => s.roomId === room2 && s.players.length === 1 && s.players[0].id === hostUser.user.id,
      4000,
      'banned player removed',
    );
    expect(hostStateAfterBan.players).toHaveLength(1);

    const unbanRes = await api(baseUrl, 'POST', `/api/admin/users/${otherUser.user.id}/unban`, adminToken);
    expect(unbanRes.status).toBe(200);
    const allowedMe = await api(baseUrl, 'GET', '/api/me', otherUser.token);
    expect(allowedMe.status).toBe(200);
    const otherWallet = await getWallet(otherUser.token);
    expect(otherWallet.balance).toBe(10000);
    expect(otherWallet.entries.map((e) => e.reason)).toEqual(expect.arrayContaining(['buy_in', 'cash_out']));
    const reconnect = await connectClient(otherUser.token);
    expect(reconnect.socket.connected).toBe(true);
  });
});
