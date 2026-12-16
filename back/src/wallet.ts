import { InsufficientFundsError } from './errors';
import { withTransaction, type Pool } from './db';

/**
 * Atomically applies a wallet delta and writes a ledger entry.
 * Negative deltas fail with InsufficientFundsError when the balance is too low.
 */
export async function applyWalletDelta(
  pool: Pool,
  userId: string,
  delta: number,
  reason: string,
  refId: string | null = null,
): Promise<number> {
  if (!Number.isInteger(delta) || delta === 0) {
    throw new Error('Invalid wallet delta');
  }
  return withTransaction(pool, async (client) => {
    const update = await client.query<{ balance: string }>(
      `UPDATE users
         SET balance = balance + $1
       WHERE id = $2
         AND ($1 >= 0 OR balance >= -$1)
       RETURNING balance`,
      [delta, userId],
    );
    if (update.rowCount === 0) {
      // Either the user does not exist or the balance is insufficient.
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
  });
}
