import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type {
  ItemDefinition,
  ItemType,
  ItemsState,
  PointsEntry,
  PointsRules,
  RankingEntry,
  RankingPeriod,
  PublicUser,
  UserLevel,
} from '@poker/protocol';
import { withTransaction, type Pool } from './db';
import { HttpError } from './errors';

export const DEFAULT_POINTS_RULES: PointsRules = {
  handWinPointsPer100: 20,
  handLossPointsPer100: 10,
  onlinePointsPerMinute: 2,
  onlineDailyCapMinutes: 120,
};

export const DEFAULT_LEVELS: UserLevel[] = [
  { level: 1, name: '新手', minPoints: 0 },
  { level: 2, name: '进阶', minPoints: 100 },
  { level: 3, name: '高手', minPoints: 300 },
  { level: 4, name: '大师', minPoints: 800 },
  { level: 5, name: '传奇', minPoints: 2000 },
];

interface ItemRow {
  id: string;
  name: string;
  description: string;
  type: ItemType;
  price: string;
  points_price: string;
  points_award: string;
  active: boolean;
  payload: Record<string, string | number | boolean> | null;
  sort_order: number;
}

export interface ItemInput {
  id?: string;
  name: string;
  description: string;
  type: ItemType;
  price: number;
  pointsPrice: number;
  pointsAward: number;
  active: boolean;
  payload: Record<string, string | number | boolean>;
  sortOrder?: number;
}

export interface ApplyPointsInput {
  userId: string;
  delta: number;
  reason: string;
  refId?: string | null;
  note?: string | null;
  operatorId?: string | null;
  clampAtZero?: boolean;
}

export interface ApplyPointsResult {
  applied: number;
  points: number;
  level: number;
  entryId: number | null;
  duplicate: boolean;
}

export interface OnlineUser {
  userId: string;
  connected: boolean;
}

export function mapItemRow(row: ItemRow): ItemDefinition {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    type: row.type,
    price: Number(row.price),
    pointsPrice: Number(row.points_price ?? 0),
    pointsAward: Number(row.points_award),
    active: row.active,
    payload: row.payload ?? {},
    sortOrder: row.sort_order,
  };
}

export function computeHandPoints(deltaChips: number, rules: PointsRules): number {
  if (!Number.isFinite(deltaChips) || deltaChips === 0) return 0;
  if (deltaChips > 0) {
    return Math.max(1, Math.round((deltaChips / 100) * rules.handWinPointsPer100));
  }
  return -Math.max(1, Math.round((Math.abs(deltaChips) / 100) * rules.handLossPointsPer100));
}

export class PointsService {
  private levels: UserLevel[] = [...DEFAULT_LEVELS];
  private rules: PointsRules = { ...DEFAULT_POINTS_RULES };
  private timer: NodeJS.Timeout | null = null;
  private seen = new Map<string, number>();
  private ticking = false;
  private provider: (() => OnlineUser[]) | null = null;

  constructor(
    private pool: Pool,
    private options: { onlineTickMs: number },
  ) {}

  async init(): Promise<void> {
    await this.reload();
  }

  async reload(): Promise<void> {
    const [levelsRes, rulesRes] = await Promise.all([
      this.pool.query<{ level: number; name: string; min_points: string }>(
        'SELECT level, name, min_points FROM levels ORDER BY min_points ASC, level ASC',
      ),
      this.pool.query<{ value: Partial<PointsRules> }>(
        `SELECT value FROM app_settings WHERE key = 'points_rules'`,
      ),
    ]);
    if (levelsRes.rows.length > 0) {
      this.levels = levelsRes.rows.map((r) => ({
        level: Number(r.level),
        name: r.name,
        minPoints: Number(r.min_points),
      }));
    }
    const raw = rulesRes.rows[0]?.value ?? {};
    this.rules = {
      handWinPointsPer100: this.sanitizeRule(raw.handWinPointsPer100, DEFAULT_POINTS_RULES.handWinPointsPer100),
      handLossPointsPer100: this.sanitizeRule(raw.handLossPointsPer100, DEFAULT_POINTS_RULES.handLossPointsPer100),
      onlinePointsPerMinute: this.sanitizeRule(raw.onlinePointsPerMinute, DEFAULT_POINTS_RULES.onlinePointsPerMinute),
      onlineDailyCapMinutes: this.sanitizeRule(
        raw.onlineDailyCapMinutes,
        DEFAULT_POINTS_RULES.onlineDailyCapMinutes,
      ),
    };
  }

  private sanitizeRule(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
  }

  getLevels(): UserLevel[] {
    return this.levels.map((l) => ({ ...l }));
  }

  getRules(): PointsRules {
    return { ...this.rules };
  }

  levelForPoints(points: number): UserLevel {
    let matched = this.levels[0] ?? DEFAULT_LEVELS[0];
    for (const lv of this.levels) {
      if (points >= lv.minPoints) matched = lv;
      else break;
    }
    return matched;
  }

  levelName(level: number): string {
    return this.levels.find((l) => l.level === level)?.name ?? `Lv${level}`;
  }

  async updateRules(rules: PointsRules): Promise<PointsRules> {
    await this.pool.query(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES ('points_rules', $1::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [JSON.stringify(rules)],
    );
    await this.reload();
    return this.getRules();
  }

  async replaceLevels(input: UserLevel[]): Promise<UserLevel[]> {
    if (input.length === 0) throw new HttpError(400, '至少保留一个等级');
    const normalized = [...input]
      .map((l, idx) => ({ level: idx + 1, name: l.name.trim(), minPoints: l.minPoints }))
      .sort((a, b) => a.minPoints - b.minPoints);
    if (normalized.some((l) => !l.name)) throw new HttpError(400, '等级名称不能为空');
    if (normalized.some((l, idx) => idx > 0 && l.minPoints <= normalized[idx - 1].minPoints)) {
      throw new HttpError(400, '等级最低积分阈值必须严格递增');
    }
    if (normalized[0].minPoints !== 0) throw new HttpError(400, '第一个等级的最低积分必须为 0');

    await withTransaction(this.pool, async (client) => {
      await client.query('DELETE FROM levels');
      for (const lv of normalized) {
        await client.query('INSERT INTO levels (level, name, min_points) VALUES ($1, $2, $3)', [
          lv.level,
          lv.name,
          lv.minPoints,
        ]);
      }
      const users = await client.query<{ id: string; points: string }>(
        'SELECT id, points FROM users FOR UPDATE',
      );
      for (const u of users.rows) {
        const level = this.calcLevelFrom(normalized, Number(u.points));
        await client.query('UPDATE users SET level = $1 WHERE id = $2', [level, u.id]);
      }
    });
    await this.reload();
    return this.getLevels();
  }

  private calcLevelFrom(levels: UserLevel[], points: number): number {
    let matched = levels[0]?.level ?? 1;
    for (const lv of levels) {
      if (points >= lv.minPoints) matched = lv.level;
      else break;
    }
    return matched;
  }

  /**
   * Applies a points delta atomically on the given client. Returns null-safe result;
   * when refId collides for the same (user, reason), it is treated as already processed.
   */
  async applyDeltaTx(client: PoolClient, input: ApplyPointsInput): Promise<ApplyPointsResult> {
    const { userId, delta, reason, refId = null, note = null, operatorId = null, clampAtZero = false } = input;
    if (!Number.isInteger(delta)) throw new Error('Invalid points delta');

    if (refId !== null) {
      const dup = await client.query(
        'SELECT 1 FROM points_ledger WHERE user_id = $1 AND reason = $2 AND ref_id = $3',
        [userId, reason, refId],
      );
      if (dup.rowCount && dup.rowCount > 0) {
        const uRes = await client.query<{ points: string; level: number }>(
          'SELECT points, level FROM users WHERE id = $1',
          [userId],
        );
        const row = uRes.rows[0];
        return {
          applied: 0,
          points: row ? Number(row.points) : 0,
          level: row ? row.level : 1,
          entryId: null,
          duplicate: true,
        };
      }
    }

    const lock = await client.query<{ points: string }>(
      'SELECT points FROM users WHERE id = $1 FOR UPDATE',
      [userId],
    );
    if (!lock.rows[0]) throw new Error('用户不存在');
    const current = Number(lock.rows[0].points);
    let next = current + delta;
    if (next < 0) {
      if (clampAtZero) next = 0;
      else throw new HttpError(400, '积分不足，无法扣减');
    }
    const applied = next - current;
    if (applied === 0) {
      const level = this.levelForPoints(current).level;
      return { applied: 0, points: current, level, entryId: null, duplicate: false };
    }
    const level = this.levelForPoints(next).level;
    await client.query('UPDATE users SET points = $1, level = $2 WHERE id = $3', [next, level, userId]);
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO points_ledger (user_id, delta, points_after, reason, ref_id, note, operator_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [userId, applied, next, reason, refId, note, operatorId],
    );
    return { applied, points: next, level, entryId: Number(inserted.rows[0].id), duplicate: false };
  }

  async awardHandResultTx(
    client: PoolClient,
    input: { handId: string; userId: string; deltaChips: number },
  ): Promise<ApplyPointsResult | null> {
    if (!Number.isFinite(input.deltaChips) || input.deltaChips === 0) return null;
    const delta = computeHandPoints(input.deltaChips, this.rules);
    if (delta === 0) return null;
    const sign = delta > 0 ? '+' : '';
    const note = `牌局结算净${input.deltaChips > 0 ? '赢' : '输'} ${Math.abs(input.deltaChips)} 筹码（${sign}${delta} 积分）`;
    return this.applyDeltaTx(client, {
      userId: input.userId,
      delta,
      reason: 'hand_result',
      refId: `hand:${input.handId}`,
      note,
      clampAtZero: true,
    });
  }

  async awardBlackjackResultTx(
    client: PoolClient,
    input: { roundId: string; userId: string; deltaChips: number },
  ): Promise<ApplyPointsResult | null> {
    if (!Number.isFinite(input.deltaChips) || input.deltaChips === 0) return null;
    const delta = computeHandPoints(input.deltaChips, this.rules);
    if (delta === 0) return null;
    const sign = delta > 0 ? '+' : '';
    const note = `21点结算净${input.deltaChips > 0 ? '赢' : '输'} ${Math.abs(input.deltaChips)} 筹码（${sign}${delta} 积分）`;
    return this.applyDeltaTx(client, {
      userId: input.userId,
      delta,
      reason: 'hand_result',
      refId: `bj:${input.roundId}`,
      note,
      clampAtZero: true,
    });
  }

  async adjustPoints(input: {
    operatorId: string;
    userId: string;
    delta: number;
    note: string;
  }): Promise<ApplyPointsResult> {
    if (!Number.isInteger(input.delta) || input.delta === 0) {
      throw new HttpError(400, '调整积分必须为非零整数');
    }
    return withTransaction(this.pool, async (client) => {
      const exists = await client.query('SELECT 1 FROM users WHERE id = $1', [input.userId]);
      if (exists.rowCount === 0) throw new HttpError(404, '用户不存在');
      const res = await this.applyDeltaTx(client, {
        userId: input.userId,
        delta: input.delta,
        reason: 'admin_adjust',
        refId: `adjust:${randomUUID()}`,
        note: input.note,
        operatorId: input.operatorId,
        clampAtZero: false,
      });
      if (res.applied === 0) throw new HttpError(400, '调整未生效');
      return res;
    });
  }

  async rechargePoints(input: {
    operatorId: string;
    userId: string;
    amount: number;
    note: string;
  }): Promise<ApplyPointsResult> {
    if (!Number.isInteger(input.amount) || input.amount <= 0) {
      throw new HttpError(400, '充值积分必须为正整数');
    }
    return withTransaction(this.pool, async (client) => {
      const exists = await client.query('SELECT 1 FROM users WHERE id = $1', [input.userId]);
      if (exists.rowCount === 0) throw new HttpError(404, '用户不存在');
      const res = await this.applyDeltaTx(client, {
        userId: input.userId,
        delta: input.amount,
        reason: 'recharge',
        refId: `recharge:${randomUUID()}`,
        note: input.note,
        operatorId: input.operatorId,
        clampAtZero: false,
      });
      if (res.applied === 0) throw new HttpError(400, '充值未生效');
      return res;
    });
  }

  // ---------- Online duration ----------

  startOnlineTracking(provider: () => OnlineUser[]): void {
    this.provider = provider;
    if (this.timer || !(this.options.onlineTickMs > 0)) return;
    this.timer = setInterval(() => {
      void this.tickOnline();
    }, this.options.onlineTickMs);
    this.timer.unref?.();
  }

  async stopOnlineTracking(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    try {
      await this.tickOnline();
    } catch (err) {
      console.error('[points] online flush failed', err);
    }
    this.provider = null;
    this.seen.clear();
  }

  async tickOnline(now = Date.now()): Promise<void> {
    if (this.ticking || !this.provider) return;
    this.ticking = true;
    try {
      const active = this.provider().filter((u) => u.connected);
      const activeIds = new Set(active.map((u) => u.userId));
      for (const id of [...this.seen.keys()]) {
        if (!activeIds.has(id)) this.seen.delete(id);
      }
      const maxElapsedSec = (Math.max(this.options.onlineTickMs, 1000) / 1000) * 3;
      for (const u of active) {
        const prev = this.seen.get(u.userId) ?? now;
        this.seen.set(u.userId, now);
        const elapsedSec = Math.min(Math.max((now - prev) / 1000, 0), maxElapsedSec);
        if (elapsedSec <= 0) continue;
        await this.creditOnline(u.userId, elapsedSec);
      }
    } finally {
      this.ticking = false;
    }
  }

  private async creditOnline(userId: string, elapsedSec: number): Promise<void> {
    const rules = this.rules;
    const capSec = rules.onlineDailyCapMinutes * 60;
    if (capSec <= 0 || rules.onlinePointsPerMinute <= 0) return;
    await withTransaction(this.pool, async (client) => {
      await client.query(
        `INSERT INTO online_daily (user_id, day, seconds, points)
         VALUES ($1, CURRENT_DATE, 0, 0) ON CONFLICT DO NOTHING`,
        [userId],
      );
      const rowRes = await client.query<{ day: string; seconds: number; points: string }>(
        `SELECT day::text AS day, seconds, points FROM online_daily
          WHERE user_id = $1 AND day = CURRENT_DATE FOR UPDATE`,
        [userId],
      );
      const row = rowRes.rows[0];
      if (!row) return;
      const oldSeconds = Number(row.seconds);
      const newSeconds = Math.min(capSec, oldSeconds + elapsedSec);
      const credited = newSeconds - oldSeconds;
      if (credited <= 0) return;
      const oldPoints = Number(row.points);
      const newPoints = Math.floor((newSeconds * rules.onlinePointsPerMinute) / 60);
      await client.query(
        `UPDATE online_daily SET seconds = $1, points = $2, updated_at = NOW()
          WHERE user_id = $3 AND day = CURRENT_DATE`,
        [newSeconds, Math.max(oldPoints, newPoints), userId],
      );
      const wholeSecondDelta = Math.floor(newSeconds) - Math.floor(oldSeconds);
      if (wholeSecondDelta > 0) {
        await client.query('UPDATE users SET online_seconds = online_seconds + $1 WHERE id = $2', [
          wholeSecondDelta,
          userId,
        ]);
      }
      const award = Math.max(0, newPoints - oldPoints);
      if (award > 0) {
        await this.applyDeltaTx(client, {
          userId,
          delta: award,
          reason: 'online_duration',
          refId: `online:${row.day}:${newPoints}`,
          note: `在线时长奖励（当日累计 ${Math.floor(newSeconds / 60)} 分钟）`,
          clampAtZero: true,
        });
      }
    });
  }

  // ---------- Items ----------

  private async queryItems(includeInactive: boolean): Promise<ItemDefinition[]> {
    const res = await this.pool.query<ItemRow>(
      `SELECT id, name, description, type, price, points_price, points_award, active, payload, sort_order
         FROM items ${includeInactive ? '' : 'WHERE active = TRUE'}
        ORDER BY sort_order ASC, price ASC, id ASC`,
    );
    return res.rows.map(mapItemRow);
  }

  async listItems(includeInactive = false): Promise<ItemDefinition[]> {
    return this.queryItems(includeInactive);
  }

  async getItemRow(id: string): Promise<ItemRow | null> {
    const res = await this.pool.query<ItemRow>(
      `SELECT id, name, description, type, price, points_price, points_award, active, payload, sort_order
         FROM items WHERE id = $1`,
      [id],
    );
    return res.rows[0] ?? null;
  }

  async createItem(input: ItemInput): Promise<ItemDefinition> {
    const id = input.id?.trim();
    if (!id || !/^[a-z0-9_]{2,32}$/.test(id)) {
      throw new HttpError(400, '道具 ID 需为 2-32 位小写字母、数字或下划线');
    }
    if (input.pointsPrice < 0) throw new HttpError(400, '积分价格不能为负');
    const exists = await this.getItemRow(id);
    if (exists) throw new HttpError(409, '道具 ID 已存在');
    const res = await this.pool.query<ItemRow>(
      `INSERT INTO items (id, name, description, type, price, points_price, points_award, active, payload, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)
       RETURNING id, name, description, type, price, points_price, points_award, active, payload, sort_order`,
      [
        id,
        input.name,
        input.description,
        input.type,
        input.price,
        input.pointsPrice,
        input.pointsAward,
        input.active,
        JSON.stringify(input.payload ?? {}),
        input.sortOrder ?? 100,
      ],
    );
    return mapItemRow(res.rows[0]);
  }

  async updateItem(id: string, input: Omit<ItemInput, 'id'>): Promise<ItemDefinition> {
    const exists = await this.getItemRow(id);
    if (!exists) throw new HttpError(404, '道具不存在');
    if (input.pointsPrice < 0) throw new HttpError(400, '积分价格不能为负');
    const res = await this.pool.query<ItemRow>(
      `UPDATE items SET name=$1, description=$2, type=$3, price=$4, points_price=$5, points_award=$6,
                        active=$7, payload=$8::jsonb, sort_order=$9
        WHERE id=$10
        RETURNING id, name, description, type, price, points_price, points_award, active, payload, sort_order`,
      [
        input.name,
        input.description,
        input.type,
        input.price,
        input.pointsPrice,
        input.pointsAward,
        input.active,
        JSON.stringify(input.payload ?? {}),
        input.sortOrder ?? 100,
        id,
      ],
    );
    return mapItemRow(res.rows[0]);
  }

  async getUserItemsState(userId: string, includeInactive = false): Promise<ItemsState> {
    const [items, ownedRes, userRes] = await Promise.all([
      this.queryItems(includeInactive),
      this.pool.query<{ item_id: string }>('SELECT item_id FROM user_items WHERE user_id = $1', [userId]),
      this.pool.query<{
        equipped_frame: string | null;
        equipped_title: string | null;
        equipped_theme: string | null;
      }>(
        'SELECT equipped_frame, equipped_title, equipped_theme FROM users WHERE id = $1',
        [userId],
      ),
    ]);
    const owned = ownedRes.rows.map((r) => r.item_id);
    const ownedSet = new Set(owned);
    const u = userRes.rows[0];
    return {
      items: items.map((it) => ({ ...it, owned: ownedSet.has(it.id) })),
      owned,
      equipped: {
        frame: u?.equipped_frame ?? null,
        title: u?.equipped_title ?? null,
        theme: u?.equipped_theme ?? null,
      },
    };
  }

  async purchaseItem(
    userId: string,
    itemId: string,
    method: 'chips' | 'points' = 'chips',
  ): Promise<{ item: ItemDefinition; awarded: number; spent: number; points: number; balance: number }> {
    const row = await this.getItemRow(itemId);
    if (!row || !row.active) throw new HttpError(404, '道具不存在或已下架');
    const item = mapItemRow(row);

    return withTransaction(this.pool, async (client) => {
      const lock = await client.query<{ balance: string; points: string }>(
        'SELECT balance, points FROM users WHERE id = $1 FOR UPDATE',
        [userId],
      );
      const user = lock.rows[0];
      if (!user) throw new HttpError(404, '用户不存在');
      const owned = await client.query('SELECT 1 FROM user_items WHERE user_id = $1 AND item_id = $2', [
        userId,
        itemId,
      ]);
      if (owned.rowCount && owned.rowCount > 0) throw new HttpError(409, '你已拥有该道具');
      const balance = Number(user.balance);

      if (method === 'points') {
        if (item.pointsPrice <= 0) throw new HttpError(400, '该道具不支持积分购买');
        if (Number(user.points) < item.pointsPrice) throw new HttpError(400, '积分不足');
        await client.query('INSERT INTO user_items (user_id, item_id) VALUES ($1, $2)', [userId, itemId]);
        const result = await this.applyDeltaTx(client, {
          userId,
          delta: -item.pointsPrice,
          reason: 'item_purchase',
          refId: `item:${itemId}`,
          note: `使用 ${item.pointsPrice} 积分购买道具「${item.name}」`,
          clampAtZero: false,
        });
        if (result.duplicate) throw new HttpError(409, '你已拥有该道具');
        return {
          item,
          awarded: 0,
          spent: -result.applied,
          points: result.points,
          balance,
        };
      }

      if (balance < item.price) throw new HttpError(400, '筹码余额不足');
      const newBalance = balance - item.price;
      await client.query('UPDATE users SET balance = $1 WHERE id = $2', [newBalance, userId]);
      await client.query(
        `INSERT INTO wallet_ledger (user_id, delta, balance_after, reason, ref_id)
         VALUES ($1, $2, $3, 'item_purchase', $4)`,
        [userId, -item.price, newBalance, itemId],
      );
      await client.query('INSERT INTO user_items (user_id, item_id) VALUES ($1, $2)', [userId, itemId]);
      const result = await this.applyDeltaTx(client, {
        userId,
        delta: item.pointsAward,
        reason: 'item_purchase',
        refId: `item:${itemId}`,
        note: `购买道具「${item.name}」奖励 ${item.pointsAward} 积分`,
        clampAtZero: true,
      });
      return { item, awarded: result.applied, spent: 0, points: result.points, balance: newBalance };
    });
  }

  async setEquipped(userId: string, type: ItemType, itemId: string | null): Promise<ItemsState> {
    const column =
      type === 'frame' ? 'equipped_frame' : type === 'title' ? 'equipped_title' : 'equipped_theme';
    if (itemId === null) {
      await this.pool.query(`UPDATE users SET ${column} = NULL WHERE id = $1`, [userId]);
      return this.getUserItemsState(userId);
    }
    const row = await this.getItemRow(itemId);
    if (!row || !row.active) throw new HttpError(404, '道具不存在或已下架');
    if (row.type !== type) throw new HttpError(400, '道具类型不匹配');
    const owned = await this.pool.query('SELECT 1 FROM user_items WHERE user_id = $1 AND item_id = $2', [
      userId,
      itemId,
    ]);
    if (!owned.rowCount) throw new HttpError(403, '尚未拥有该道具');
    await this.pool.query(`UPDATE users SET ${column} = $1 WHERE id = $2`, [itemId, userId]);
    return this.getUserItemsState(userId);
  }

  // ---------- Ledger & rankings ----------

  async listPointsEntries(
    user: { id: string } | { all: true },
    options: { limit: number; userId?: string },
  ): Promise<PointsEntry[]> {
    const limit = Math.min(Math.max(Math.floor(options.limit), 1), 200);
    type LedgerRow = {
      id: string;
      user_id: string;
      user_name: string | null;
      delta: string;
      points_after: string;
      reason: string;
      ref_id: string | null;
      note: string | null;
      operator_id: string | null;
      operator_name: string | null;
      created_at: Date;
    };
    const res =
      'all' in user
        ? await this.pool.query<LedgerRow>(
            `SELECT pl.id, pl.user_id, u.display_name AS user_name, pl.delta, pl.points_after,
                    pl.reason, pl.ref_id, pl.note, pl.operator_id, op.display_name AS operator_name,
                    pl.created_at
               FROM points_ledger pl
               LEFT JOIN users u ON u.id = pl.user_id
               LEFT JOIN users op ON op.id = pl.operator_id
              ${options.userId ? 'WHERE pl.user_id = $1' : ''}
              ORDER BY pl.id DESC LIMIT $${options.userId ? 2 : 1}`,
            options.userId ? [options.userId, limit] : [limit],
          )
        : await this.pool.query<LedgerRow>(
            `SELECT pl.id, pl.user_id, u.display_name AS user_name, pl.delta, pl.points_after,
                    pl.reason, pl.ref_id, pl.note, pl.operator_id, op.display_name AS operator_name,
                    pl.created_at
               FROM points_ledger pl
               LEFT JOIN users u ON u.id = pl.user_id
               LEFT JOIN users op ON op.id = pl.operator_id
              WHERE pl.user_id = $1 ORDER BY pl.id DESC LIMIT $2`,
            [user.id, limit],
          );
    return res.rows.map((r) => ({
      id: Number(r.id),
      ...('all' in user ? { userId: r.user_id, userName: r.user_name } : {}),
      delta: Number(r.delta),
      pointsAfter: Number(r.points_after),
      reason: r.reason,
      refId: r.ref_id,
      note: r.note,
      operatorId: r.operator_id,
      operatorName: r.operator_name,
      createdAt: new Date(r.created_at).getTime(),
    }));
  }

  async getRankings(viewerId: string, period: RankingPeriod, limit = 50): Promise<{
    period: RankingPeriod;
    entries: RankingEntry[];
    me: RankingEntry | null;
  }> {
    const safeLimit = Math.min(Math.max(Math.floor(limit), 1), 100);
    type Row = {
      id: string;
      display_name: string;
      avatar: string;
      level: number;
      score: string;
      equipped_frame: string | null;
      equipped_title: string | null;
      rn: string;
    };
    let rows: Row[];
    if (period === 'overall') {
      const res = await this.pool.query<Row>(
        `WITH ranked AS (
           SELECT u.id, u.display_name, u.avatar, u.level, u.points AS score,
                  u.equipped_frame, u.equipped_title,
                  ROW_NUMBER() OVER (ORDER BY u.points DESC, u.created_at ASC, u.id ASC) AS rn
             FROM users u WHERE NOT u.banned AND u.role = 'player'
         )
         SELECT * FROM ranked WHERE rn <= $1 OR id = $2 ORDER BY rn ASC`,
        [safeLimit, viewerId],
      );
      rows = res.rows;
    } else {
      const cutoff = period === 'daily' ? "date_trunc('day', NOW())" : "date_trunc('week', NOW())";
      const res = await this.pool.query<Row>(
        `WITH scores AS (
           SELECT u.id, u.display_name, u.avatar, u.level, u.equipped_frame, u.equipped_title,
                  u.created_at, COALESCE(SUM(pl.delta), 0)::bigint AS score
             FROM users u
             LEFT JOIN points_ledger pl ON pl.user_id = u.id AND pl.created_at >= ${cutoff}
            WHERE NOT u.banned AND u.role = 'player'
            GROUP BY u.id
         ), ranked AS (
           SELECT id, display_name, avatar, level, score, equipped_frame, equipped_title,
                  ROW_NUMBER() OVER (ORDER BY score DESC, created_at ASC, id ASC) AS rn
             FROM scores
         )
         SELECT * FROM ranked WHERE rn <= $1 OR id = $2 ORDER BY rn ASC`,
        [safeLimit, viewerId],
      );
      rows = res.rows;
    }
    const mapRow = (r: Row, rank: number): RankingEntry => ({
      rank,
      userId: r.id,
      displayName: r.display_name,
      avatar: r.avatar,
      level: r.level,
      levelName: this.levelName(r.level),
      score: Number(r.score),
      frame: r.equipped_frame,
      title: r.equipped_title,
    });
    const entries = rows
      .filter((r) => Number(r.rn) <= safeLimit)
      .map((r) => mapRow(r, Number(r.rn)));
    const meRow = rows.find((r) => r.id === viewerId);
    return { period, entries, me: meRow ? mapRow(meRow, Number(meRow.rn)) : null };
  }

  async getUserPointsSummary(userId: string): Promise<Pick<PublicUser, 'points' | 'level' | 'levelName'>> {
    const res = await this.pool.query<{ points: string; level: number }>(
      'SELECT points, level FROM users WHERE id = $1',
      [userId],
    );
    const row = res.rows[0];
    const points = row ? Number(row.points) : 0;
    const level = row ? row.level : 1;
    return { points, level, levelName: this.levelName(level) };
  }
}
