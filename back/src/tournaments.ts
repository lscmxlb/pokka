import { randomUUID } from 'node:crypto';
import type {
  TournamentBlindLevel,
  TournamentDetail,
  TournamentEntry,
  TournamentEntryStatus,
  TournamentStatus,
  TournamentSummary,
  TournamentType,
} from '@poker/protocol';
import type { Config } from './config';
import { withTransaction, type Pool } from './db';
import { HttpError, InsufficientFundsError } from './errors';
import type { Hub } from './hub';
import type { RoomManager } from './roomManager';
import { applyWalletDeltaTx } from './wallet';

interface TournamentRow {
  id: string;
  name: string;
  type: TournamentType;
  status: TournamentStatus;
  buy_in: number;
  starting_chips: number;
  max_players: number;
  turn_timeout_sec: number;
  blind_levels: TournamentBlindLevel[];
  blind_level_sec: number;
  prize_percentages: number[];
  start_at: Date | string | null;
  room_id: string | null;
  created_by: string | null;
  prize_pool: string | number;
  created_at: Date | string;
  started_at: Date | string | null;
  finished_at: Date | string | null;
  registered_count?: number;
  entry_count?: number;
}

interface EntryRow {
  tournament_id: string;
  user_id: string;
  display_name?: string | null;
  status: TournamentEntryStatus;
  rank: number | null;
  prize: string | number;
  registered_at: Date | string;
  eliminated_at: Date | string | null;
}

interface StartEntryRow {
  user_id: string;
  display_name: string;
  avatar: string;
  equipped_frame: string | null;
  equipped_title: string | null;
}

export interface CreateTournamentInput {
  name: string;
  type: TournamentType;
  buyIn: number;
  startingChips: number;
  maxPlayers: number;
  turnTimeoutSec: number;
  blindLevels: TournamentBlindLevel[];
  blindLevelSec: number;
  prizePercentages: number[];
  startAt: number | null;
}

const TOURNAMENT_SELECT = `t.id, t.name, t.type, t.status, t.buy_in, t.starting_chips, t.max_players,
  t.turn_timeout_sec, t.blind_levels, t.blind_level_sec, t.prize_percentages, t.start_at, t.room_id,
  t.created_by, t.prize_pool, t.created_at, t.started_at, t.finished_at,
  (SELECT COUNT(*)::int FROM tournament_entries e WHERE e.tournament_id = t.id AND e.status = 'registered') AS registered_count,
  (SELECT COUNT(*)::int FROM tournament_entries e WHERE e.tournament_id = t.id AND e.status IN ('registered', 'active', 'eliminated', 'finished')) AS entry_count`;

function mapEntry(row: EntryRow): TournamentEntry {
  return {
    tournamentId: row.tournament_id,
    userId: row.user_id,
    displayName: row.display_name ?? '未知玩家',
    status: row.status,
    rank: row.rank,
    prize: Number(row.prize),
    registeredAt: new Date(row.registered_at).getTime(),
    eliminatedAt: row.eliminated_at ? new Date(row.eliminated_at).getTime() : null,
  };
}

function mapSummary(row: TournamentRow, myEntry: TournamentEntry | null): TournamentSummary {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    status: row.status,
    buyIn: Number(row.buy_in),
    startingChips: row.starting_chips,
    maxPlayers: row.max_players,
    turnTimeoutSec: row.turn_timeout_sec,
    blindLevels: Array.isArray(row.blind_levels) ? row.blind_levels : [],
    blindLevelSec: row.blind_level_sec,
    prizePercentages: Array.isArray(row.prize_percentages) ? row.prize_percentages : [],
    prizePool: Number(row.prize_pool),
    startAt: row.start_at ? new Date(row.start_at).getTime() : null,
    roomId: row.room_id,
    entryCount: Number(row.entry_count ?? 0),
    registeredCount: Number(row.registered_count ?? 0),
    createdBy: row.created_by,
    createdAt: new Date(row.created_at).getTime(),
    startedAt: row.started_at ? new Date(row.started_at).getTime() : null,
    finishedAt: row.finished_at ? new Date(row.finished_at).getTime() : null,
    myEntry,
  };
}

function payoutForRank(t: TournamentRow, rank: number): number {
  const percentages = Array.isArray(t.prize_percentages) ? t.prize_percentages : [];
  const entryCount = Number(t.entry_count ?? 0);
  const slots = Math.min(percentages.length, Math.max(entryCount, 1));
  if (rank < 1 || rank > slots) return 0;
  const pct = Number(percentages[rank - 1]) || 0;
  return Math.floor((Number(t.prize_pool) * pct) / 100);
}

export class TournamentService {
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private locks = new Map<string, Promise<void>>();

  constructor(
    private pool: Pool,
    private manager: RoomManager,
    private hub: Hub,
    private config: Config,
  ) {
    this.manager.setTournamentHandHandler((info) => this.handleHandSettled(info));
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, Math.max(20, this.config.tournamentTickMs));
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async withLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(id) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => gate);
    this.locks.set(id, tail);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.locks.get(id) === tail) this.locks.delete(id);
    }
  }

  private async notifyLobby(tournamentId: string): Promise<void> {
    // hub only exposes per-user emits, so use the manager's room broadcast channel via a direct query-free path.
    // The app passes its io into notifyUpdate via setBroadcaster to avoid storing Fastify-specific state here.
    if (this.broadcaster) {
      this.broadcaster(tournamentId);
      return;
    }
    void tournamentId;
  }

  private broadcaster: ((tournamentId: string) => void) | null = null;

  setBroadcaster(broadcaster: (tournamentId: string) => void): void {
    this.broadcaster = broadcaster;
  }

  private mapEntryRow(row: EntryRow): TournamentEntry {
    return mapEntry(row);
  }

  async listForUser(userId: string): Promise<TournamentSummary[]> {
    const res = await this.pool.query<TournamentRow>(
      `SELECT ${TOURNAMENT_SELECT} FROM tournaments t ORDER BY
         CASE t.status WHEN 'running' THEN 0 WHEN 'registering' THEN 1 WHEN 'finished' THEN 2 ELSE 3 END,
         t.created_at DESC LIMIT 100`,
    );
    const mine = await this.pool.query<EntryRow>(
      `SELECT te.tournament_id, te.user_id, u.display_name, te.status, te.rank, te.prize,
              te.registered_at, te.eliminated_at
         FROM tournament_entries te
         JOIN tournaments t ON t.id = te.tournament_id
         JOIN users u ON u.id = te.user_id
        WHERE te.user_id = $1
          AND t.status IN ('registering', 'running', 'finished')`,
      [userId],
    );
    const mineMap = new Map(mine.rows.map((r) => [r.tournament_id, this.mapEntryRow(r)]));
    return res.rows.map((row) => mapSummary(row, mineMap.get(row.id) ?? null));
  }

  async listAll(): Promise<TournamentSummary[]> {
    const res = await this.pool.query<TournamentRow>(
      `SELECT ${TOURNAMENT_SELECT} FROM tournaments t ORDER BY t.created_at DESC LIMIT 100`,
    );
    return res.rows.map((row) => mapSummary(row, null));
  }

  async getDetail(tournamentId: string, userId: string | null): Promise<TournamentDetail> {
    const res = await this.pool.query<TournamentRow>(
      `SELECT ${TOURNAMENT_SELECT} FROM tournaments t WHERE t.id = $1`,
      [tournamentId],
    );
    const row = res.rows[0];
    if (!row) throw new HttpError(404, '赛事不存在');
    const entriesRes = await this.pool.query<EntryRow>(
      `SELECT te.tournament_id, te.user_id, u.display_name, te.status, te.rank, te.prize,
              te.registered_at, te.eliminated_at
         FROM tournament_entries te
         JOIN users u ON u.id = te.user_id
        WHERE te.tournament_id = $1
        ORDER BY CASE te.status
                   WHEN 'active' THEN 0 WHEN 'finished' THEN 1 WHEN 'registered' THEN 2
                   WHEN 'eliminated' THEN 3 ELSE 4 END,
                 CASE WHEN te.rank IS NULL THEN 1 ELSE 0 END, te.rank ASC, te.registered_at ASC`,
      [tournamentId],
    );
    const entries = entriesRes.rows.map((r) => this.mapEntryRow(r));
    const myEntry = userId ? entries.find((e) => e.userId === userId) ?? null : null;
    return { ...mapSummary(row, myEntry), entries };
  }

  async create(creatorId: string, input: CreateTournamentInput): Promise<TournamentDetail> {
    const id = `TR${randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`;
    const res = await this.pool.query<TournamentRow>(
      `INSERT INTO tournaments (id, name, type, buy_in, starting_chips, max_players, turn_timeout_sec,
                                blind_levels, blind_level_sec, prize_percentages, start_at, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10::jsonb,$11,$12)
       RETURNING id, name, type, status, buy_in, starting_chips, max_players, turn_timeout_sec,
                 blind_levels, blind_level_sec, prize_percentages, start_at, room_id, created_by,
                 prize_pool, created_at, started_at, finished_at`,
      [
        id,
        input.name,
        input.type,
        input.buyIn,
        input.startingChips,
        input.maxPlayers,
        input.turnTimeoutSec,
        JSON.stringify(input.blindLevels),
        input.blindLevelSec,
        JSON.stringify(input.prizePercentages),
        input.startAt === null ? null : new Date(input.startAt),
        creatorId,
      ],
    );
    void res;
    await this.notifyLobby(id);
    return this.getDetail(id, creatorId);
  }

  async register(tournamentId: string, userId: string): Promise<TournamentDetail> {
    let autoStart = false;
    await this.withLock(tournamentId, async () => {
      await withTransaction(this.pool, async (client) => {
        const tRes = await client.query<TournamentRow>(
          `SELECT * FROM tournaments WHERE id = $1 FOR UPDATE`,
          [tournamentId],
        );
        const t = tRes.rows[0];
        if (!t) throw new HttpError(404, '赛事不存在');
        if (t.status !== 'registering') throw new HttpError(409, '赛事已开始或已结束，无法报名');
        if (t.start_at && new Date(t.start_at).getTime() <= Date.now()) {
          throw new HttpError(409, '赛事已到开赛时间，无法报名');
        }
        const existing = await client.query<EntryRow>(
          `SELECT tournament_id, user_id, status, rank, prize, registered_at, eliminated_at
             FROM tournament_entries WHERE tournament_id = $1 AND user_id = $2 FOR UPDATE`,
          [tournamentId, userId],
        );
        if (existing.rows[0] && existing.rows[0].status !== 'refunded') {
          throw new HttpError(409, existing.rows[0].status === 'registered' ? '已报名该赛事' : '已参与过该赛事，无法重复报名');
        }
        const countRes = await client.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count FROM tournament_entries WHERE tournament_id = $1 AND status = 'registered'`,
          [tournamentId],
        );
        const count = Number(countRes.rows[0]?.count ?? 0);
        if (count >= t.max_players) throw new HttpError(409, '赛事人数已满');
        if (existing.rows[0]) {
          await client.query(
            `UPDATE tournament_entries
                SET status = 'registered', rank = NULL, prize = 0, registered_at = NOW(), eliminated_at = NULL
              WHERE tournament_id = $1 AND user_id = $2`,
            [tournamentId, userId],
          );
        } else {
          await client.query(
            `INSERT INTO tournament_entries (tournament_id, user_id, status) VALUES ($1, $2, 'registered')`,
            [tournamentId, userId],
          );
        }
        if (t.buy_in > 0) {
          try {
            await applyWalletDeltaTx(client, userId, -t.buy_in, 'tournament_buyin', tournamentId);
          } catch (err) {
            if (err instanceof InsufficientFundsError) {
              throw new HttpError(400, `筹码余额不足，报名需要 ${t.buy_in}`);
            }
            throw err;
          }
        }
        autoStart = t.type === 'sng' && count + 1 >= t.max_players;
      });
    });
    await this.notifyLobby(tournamentId);
    if (autoStart) void this.tick();
    return this.getDetail(tournamentId, userId);
  }

  async unregister(tournamentId: string, userId: string): Promise<TournamentDetail> {
    await this.withLock(tournamentId, async () => {
      await withTransaction(this.pool, async (client) => {
        const tRes = await client.query<TournamentRow>(
          `SELECT * FROM tournaments WHERE id = $1 FOR UPDATE`,
          [tournamentId],
        );
        const t = tRes.rows[0];
        if (!t) throw new HttpError(404, '赛事不存在');
        if (t.status !== 'registering') throw new HttpError(409, '赛事已开始，无法取消报名');
        const existing = await client.query<EntryRow>(
          `SELECT tournament_id, user_id, status, rank, prize, registered_at, eliminated_at
             FROM tournament_entries WHERE tournament_id = $1 AND user_id = $2 FOR UPDATE`,
          [tournamentId, userId],
        );
        if (!existing.rows[0] || existing.rows[0].status !== 'registered') {
          throw new HttpError(409, '尚未报名该赛事');
        }
        await client.query(
          `UPDATE tournament_entries SET status = 'refunded', eliminated_at = NOW()
            WHERE tournament_id = $1 AND user_id = $2`,
          [tournamentId, userId],
        );
        if (t.buy_in > 0) {
          await applyWalletDeltaTx(client, userId, t.buy_in, 'tournament_refund', tournamentId);
        }
      });
    });
    await this.notifyLobby(tournamentId);
    return this.getDetail(tournamentId, userId);
  }

  async cancel(tournamentId: string, reason = '赛事已被管理员取消'): Promise<TournamentDetail> {
    await this.withLock(tournamentId, async () => {
      await this.cancelLocked(tournamentId, reason);
    });
    await this.notifyLobby(tournamentId);
    return this.getDetail(tournamentId, null);
  }

  private async cancelLocked(tournamentId: string, _reason: string): Promise<boolean> {
    return withTransaction(this.pool, async (client) => {
      const tRes = await client.query<TournamentRow>(
        `SELECT * FROM tournaments WHERE id = $1 FOR UPDATE`,
        [tournamentId],
      );
      const t = tRes.rows[0];
      if (!t) throw new HttpError(404, '赛事不存在');
      if (t.status !== 'registering') throw new HttpError(409, '仅报名中的赛事可以取消');
      const entries = await client.query<{ user_id: string }>(
        `SELECT user_id FROM tournament_entries WHERE tournament_id = $1 AND status = 'registered'`,
        [tournamentId],
      );
      for (const e of entries.rows) {
        await client.query(
          `UPDATE tournament_entries SET status = 'refunded', eliminated_at = NOW()
            WHERE tournament_id = $1 AND user_id = $2`,
          [tournamentId, e.user_id],
        );
        if (t.buy_in > 0) {
          await applyWalletDeltaTx(client, e.user_id, t.buy_in, 'tournament_refund', tournamentId);
        }
      }
      await client.query(
        `UPDATE tournaments SET status = 'cancelled', finished_at = NOW() WHERE id = $1`,
        [tournamentId],
      );
      return true;
    });
  }

  async startTournament(tournamentId: string): Promise<TournamentDetail> {
    await this.withLock(tournamentId, async () => {
      await this.startLocked(tournamentId);
    });
    await this.notifyLobby(tournamentId);
    return this.getDetail(tournamentId, null);
  }

  private async startLocked(tournamentId: string): Promise<void> {
    const tRes = await this.pool.query<TournamentRow>(
      `SELECT ${TOURNAMENT_SELECT} FROM tournaments t WHERE t.id = $1`,
      [tournamentId],
    );
    const t = tRes.rows[0];
    if (!t) throw new HttpError(404, '赛事不存在');
    if (t.status !== 'registering') throw new HttpError(409, '当前状态无法开赛');
    const entriesRes = await this.pool.query<StartEntryRow>(
      `SELECT te.user_id, u.display_name, u.avatar, u.equipped_frame, u.equipped_title
         FROM tournament_entries te
         JOIN users u ON u.id = te.user_id
        WHERE te.tournament_id = $1 AND te.status = 'registered'
        ORDER BY te.registered_at ASC`,
      [tournamentId],
    );
    const entries = entriesRes.rows;
    if (entries.length < 2) throw new HttpError(400, '至少需要 2 名参赛玩家才能开赛');
    const levels = Array.isArray(t.blind_levels) ? t.blind_levels : [];
    if (levels.length === 0) throw new HttpError(400, '赛事缺少盲注结构');
    let hostId = t.created_by && entries.some((e) => e.user_id === t.created_by) ? t.created_by : entries[0].user_id;
    let hostName = entries.find((e) => e.user_id === hostId)?.display_name ?? '赛事裁判';
    if (t.created_by) {
      const creator = await this.pool.query<{ display_name: string }>(
        `SELECT display_name FROM users WHERE id = $1`,
        [t.created_by],
      );
      if (creator.rows[0]) {
        hostId = t.created_by;
        hostName = creator.rows[0].display_name;
      }
    }
    const room = await this.manager.createRoom(
      { id: hostId, displayName: hostName },
      {
        name: `锦标赛 · ${t.name}`,
        smallBlind: levels[0].smallBlind,
        bigBlind: levels[0].bigBlind,
        startingChips: t.starting_chips,
        maxPlayers: t.max_players,
        turnTimeoutSec: t.turn_timeout_sec,
        allowRebuy: false,
        isPrivate: true,
        kind: 'tournament',
        tournamentId: t.id,
      },
    );
    const now = Date.now();
    const prizePool = Number(t.buy_in) * entries.length;
    try {
      await withTransaction(this.pool, async (client) => {
        const updated = await client.query(
          `UPDATE tournaments
              SET status = 'running', started_at = $2, room_id = $3, prize_pool = $4
            WHERE id = $1 AND status = 'registering'`,
          [t.id, new Date(now), room.id, prizePool],
        );
        if (!updated.rowCount) throw new HttpError(409, '当前状态无法开赛');
        for (const e of entries) {
          await client.query(
            `UPDATE tournament_entries SET status = 'active' WHERE tournament_id = $1 AND user_id = $2`,
            [t.id, e.user_id],
          );
        }
      });
    } catch (err) {
      const runtime = this.manager.getRuntime(room.id);
      if (runtime) await this.manager.closeRoom(runtime, '赛事开赛失败');
      throw err;
    }
    const first = levels[0];
    const hasNext = levels.length > 1;
    const nextBlindUpAt = hasNext ? now + t.blind_level_sec * 1000 : null;
    this.manager.setRoomBlinds(room.id, first.smallBlind, first.bigBlind, first.level, nextBlindUpAt);
    await this.manager.seatTournamentEntries(
      room.id,
      entries.map((e) => ({
        userId: e.user_id,
        displayName: e.display_name,
        avatar: e.avatar,
        frame: e.equipped_frame,
        title: e.equipped_title,
      })),
    );
    const started = await this.manager.startTournamentRoomHand(room.id);
    if (!started.ok) {
      console.error(`[tournament ${t.id}] failed to start first hand: ${started.error}`);
    }
  }

  private async escalateBlinds(tournamentId: string): Promise<void> {
    await this.withLock(tournamentId, async () => {
      const res = await this.pool.query<TournamentRow>(
        `SELECT ${TOURNAMENT_SELECT} FROM tournaments t WHERE t.id = $1`,
        [tournamentId],
      );
      const t = res.rows[0];
      if (!t || t.status !== 'running' || !t.room_id || !t.started_at) return;
      const room = this.manager.getRuntime(t.room_id);
      if (!room || room.closing) return;
      const levels = Array.isArray(t.blind_levels) ? t.blind_levels : [];
      if (levels.length === 0) return;
      const elapsed = Date.now() - new Date(t.started_at).getTime();
      const index = Math.min(levels.length - 1, Math.max(0, Math.floor(elapsed / (t.blind_level_sec * 1000))));
      const level = levels[index];
      if (room.tournamentLevel === level.level) return;
      const nextBlindUpAt =
        index < levels.length - 1
          ? new Date(t.started_at).getTime() + (index + 1) * t.blind_level_sec * 1000
          : null;
      const applied = this.manager.setRoomBlinds(
        room.id,
        level.smallBlind,
        level.bigBlind,
        level.level,
        nextBlindUpAt,
      );
      if (applied) {
        this.manager.notifyRoom(t.room_id, {
          message: `盲注升级至 ${level.smallBlind}/${level.bigBlind}（第 ${level.level} 级）`,
          kind: 'info',
        });
      }
    });
  }

  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      // SNG: auto start when full.
      const sngRes = await this.pool.query<{ id: string }>(
        `SELECT t.id FROM tournaments t
          WHERE t.status = 'registering' AND t.type = 'sng'
            AND (SELECT COUNT(*) FROM tournament_entries e WHERE e.tournament_id = t.id AND e.status = 'registered') >= t.max_players
          LIMIT 20`,
      );
      for (const row of sngRes.rows) {
        try {
          await this.startTournament(row.id);
        } catch (err) {
          if (!(err instanceof HttpError)) console.error('[tournament] sng auto start failed', err);
        }
      }
      // MTT: start at scheduled time or cancel with refunds when short of players.
      const mttRes = await this.pool.query<{ id: string }>(
        `SELECT id FROM tournaments
          WHERE status = 'registering' AND type = 'mtt' AND start_at IS NOT NULL AND start_at <= NOW()
          LIMIT 20`,
      );
      for (const row of mttRes.rows) {
        await this.withLock(row.id, async () => {
          const countRes = await this.pool.query<{ count: string }>(
            `SELECT COUNT(*)::text AS count FROM tournament_entries WHERE tournament_id = $1 AND status = 'registered'`,
            [row.id],
          );
          if (Number(countRes.rows[0]?.count ?? 0) >= 2) {
            await this.startLocked(row.id);
          } else {
            await this.cancelLocked(row.id, '参赛人数不足，赛事自动取消');
          }
        });
        await this.notifyLobby(row.id);
      }
      // Running tournaments: blind level progression.
      const runningRes = await this.pool.query<{ id: string }>(
        `SELECT id FROM tournaments WHERE status = 'running' LIMIT 50`,
      );
      for (const row of runningRes.rows) {
        await this.escalateBlinds(row.id);
      }
    } catch (err) {
      console.error('[tournament] tick failed', err);
    } finally {
      this.ticking = false;
    }
  }

  private async handleHandSettled(info: {
    roomId: string;
    tournamentId: string;
    players: Array<{ userId: string; stack: number; pendingLeave: boolean }>;
  }): Promise<void> {
    await this.withLock(info.tournamentId, async () => {
      const res = await this.pool.query<TournamentRow>(
        `SELECT ${TOURNAMENT_SELECT} FROM tournaments t WHERE t.id = $1`,
        [info.tournamentId],
      );
      const t = res.rows[0];
      if (!t || t.status !== 'running' || t.room_id !== info.roomId) return;
      const activeRes = await this.pool.query<EntryRow>(
        `SELECT te.tournament_id, te.user_id, u.display_name, te.status, te.rank, te.prize,
                te.registered_at, te.eliminated_at
           FROM tournament_entries te
           JOIN users u ON u.id = te.user_id
          WHERE te.tournament_id = $1 AND te.status = 'active'`,
        [info.tournamentId],
      );
      const active = activeRes.rows.map((r) => this.mapEntryRow(r));
      if (active.length === 0) return;
      const snapMap = new Map(info.players.map((p) => [p.userId, p]));
      const eliminated = active
        .filter((e) => {
          const snap = snapMap.get(e.userId);
          return !snap || snap.stack <= 0 || snap.pendingLeave;
        })
        .sort((a, b) => (snapMap.get(b.userId)?.stack ?? 0) - (snapMap.get(a.userId)?.stack ?? 0));
      const alive = active.filter((e) => !eliminated.some((x) => x.userId === e.userId));
      if (eliminated.length === 0) return;

      const aliveBefore = active.length;
      const rankByUser = new Map<string, number>();
      eliminated.forEach((e, i) => rankByUser.set(e.userId, aliveBefore - i));
      const winner = alive.length === 1 ? alive[0] : null;
      if (winner) rankByUser.set(winner.userId, 1);
      if (alive.length === 0) {
        // Degenerate case: promote the highest-stacked eliminated entry to winner.
        const promoted = eliminated[0];
        const rest = eliminated.slice(1);
        rest.forEach((e, i) => rankByUser.set(e.userId, 2 + i));
        rankByUser.set(promoted.userId, 1);
      }

      const finished = alive.length <= 1;
      const notices: Array<{ userId: string; rank: number; prize: number }> = [];
      await withTransaction(this.pool, async (client) => {
        const lockRes = await client.query<{ status: string }>(
          `SELECT status FROM tournaments WHERE id = $1 FOR UPDATE`,
          [info.tournamentId],
        );
        if (lockRes.rows[0]?.status !== 'running') return;
        for (const e of eliminated) {
          const rank = rankByUser.get(e.userId) ?? aliveBefore;
          const prize = payoutForRank(t, rank);
          const isPromoted = alive.length === 0 && e.userId === eliminated[0].userId;
          await client.query(
            `UPDATE tournament_entries
                SET status = $3, rank = $4, prize = $5, eliminated_at = CASE WHEN $3 = 'finished' THEN NULL ELSE NOW() END
              WHERE tournament_id = $1 AND user_id = $2`,
            [info.tournamentId, e.userId, isPromoted ? 'finished' : 'eliminated', rank, prize],
          );
          if (prize > 0) {
            await applyWalletDeltaTx(client, e.userId, prize, 'tournament_prize', info.tournamentId);
          }
          notices.push({ userId: e.userId, rank, prize });
        }
        if (winner) {
          const prize = payoutForRank(t, 1);
          await client.query(
            `UPDATE tournament_entries SET status = 'finished', rank = 1, prize = $3
              WHERE tournament_id = $1 AND user_id = $2`,
            [info.tournamentId, winner.userId, prize],
          );
          if (prize > 0) {
            await applyWalletDeltaTx(client, winner.userId, prize, 'tournament_prize', info.tournamentId);
          }
          notices.push({ userId: winner.userId, rank: 1, prize });
        }
        if (finished) {
          await client.query(
            `UPDATE tournaments SET status = 'finished', finished_at = NOW() WHERE id = $1`,
            [info.tournamentId],
          );
        }
      });

      for (const e of eliminated) {
        const rank = rankByUser.get(e.userId) ?? aliveBefore;
        const prize = notices.find((n) => n.userId === e.userId)?.prize ?? 0;
        this.manager.removeTournamentPlayer(
          info.roomId,
          e.userId,
          `你已被淘汰，获得第 ${rank} 名${prize > 0 ? `，奖励 ${prize} 筹码` : ''}`,
        );
      }

      const aliveCount = Math.max(0, aliveBefore - eliminated.length);
      for (const n of notices) {
        this.hub.emitToUser(n.userId, 'tournament:finished', {
          tournamentId: t.id,
          name: t.name,
          rank: n.rank,
          prize: n.prize,
        });
      }
      if (finished) {
        const championName = winner?.displayName ?? eliminated[0]?.displayName ?? '冠军';
        this.manager.notifyRoom(info.roomId, {
          message: `赛事结束，冠军：${championName}`,
          kind: 'success',
        });
        if (this.broadcaster) this.broadcaster(t.id);
        setTimeout(() => {
          const runtime = this.manager.getRuntime(info.roomId);
          if (runtime) {
            void this.manager.closeRoom(runtime, `赛事「${t.name}」已结束，冠军：${championName}`);
          }
        }, Math.max(0, this.config.tournamentFinishDelayMs)).unref?.();
      } else {
        this.manager.notifyRoom(info.roomId, {
          message: `淘汰结算完成，剩余 ${aliveCount} 名选手`,
          kind: 'info',
        });
        if (this.broadcaster) this.broadcaster(t.id);
      }
    });
  }
}
