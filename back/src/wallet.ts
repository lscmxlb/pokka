import { InsufficientFundsError } from './errors';
import { withTransaction, type Pool, type PoolClient } from './db';

/**
 * Atomically applies a wallet delta and writes a ledger entry using an existing transaction client.
 * Negative deltas fail with InsufficientFundsError when the balance is too low.
 */
export async function applyWalletDeltaTx(
  client: PoolClient,
  userId: string,
  delta: number,
  reason: string,
  refId: string | null = null,
): Promise<number> {
  if (!Number.isInteger(delta) || delta === 0) {
    throw new Error('Invalid wallet delta');
  }
  const update = await client.query<{ balance: string }>(
    `UPDATE users
       SET balance = balance + $1
     WHERE id = $2
       AND ($1 >= 0 OR balance >= -$1)
     RETURNING balance`,
    [delta, userId],
  );
  if (update.rowCount === 0) {
    const exists = await client.query('SELECT 1 FROM users WHERE id = $1', [userId]);
    if (exists.rowCount === 0) throw new Error('用户不存在');
    throw new InsufficientFundsError();
  }
  const balance = Number(update.rows[0].balance);
  await client.query(
    `INSERT INTO wallet_ledger (user_id, delta, balance_after, reason, ref_id)
     VALUES ($1, $2, $3, $4, $5)`,
    [userId, delta, balance, reason, refId],
  );
  return balance;
}

/**
 * Atomically applies a wallet delta and writes a ledger entry.
 */
export async function applyWalletDelta(
  pool: Pool,
  userId: string,
  delta: number,
  reason: string,
  refId: string | null = null,
): Promise<number> {
  return withTransaction(pool, (client) => applyWalletDeltaTx(client, userId, delta, reason, refId));
}

/**
 * Credits the once-per-day virtual chip allowance (Asia/Shanghai calendar day).
 * Returns the new balance when granted, or null if already granted today.
 */
export async function ensureDailyChipGrant(pool: Pool, userId: string, amount: number): Promise<number | null> {
  if (!Number.isInteger(amount) || amount <= 0) return null;
  return withTransaction(pool, async (client) => {
    const update = await client.query<{ balance: string; grant_day: string }>(
      `UPDATE users
          SET balance = balance + $2,
              last_daily_grant_day = (NOW() AT TIME ZONE 'Asia/Shanghai')::date
        WHERE id = $1
          AND last_daily_grant_day IS DISTINCT FROM (NOW() AT TIME ZONE 'Asia/Shanghai')::date
        RETURNING balance, last_daily_grant_day::text AS grant_day`,
      [userId, amount],
    );
    if (update.rowCount === 0) return null;
    const balance = Number(update.rows[0].balance);
    await client.query(
      `INSERT INTO wallet_ledger (user_id, delta, balance_after, reason, ref_id)
       VALUES ($1, $2, $3, 'daily_grant', $4)`,
      [userId, amount, balance, update.rows[0].grant_day],
    );
    return balance;
  });
}
