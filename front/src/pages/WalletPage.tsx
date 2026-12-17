import { useEffect, useState } from 'react';
import type { WalletEntry } from '@poker/protocol';
import { api, errorMessage } from '../lib/api';
import { formatChips, formatDateTime, formatSigned, reasonLabel } from '../lib/format';
import { useAuthStore } from '../store/auth';
import { pushToast } from '../store/toast';

export function WalletPage() {
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const [balance, setBalance] = useState(user?.balance ?? 0);
  const [entries, setEntries] = useState<WalletEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api<{ balance: number; entries: WalletEntry[] }>('/wallet/ledger?limit=100');
      setBalance(res.balance);
      setEntries(res.entries);
      if (user) setUser({ ...user, balance: res.balance });
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <main className="mx-auto max-w-5xl px-4 py-6 sm:py-8">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-[0.04em]">我的钱包</h1>
          <p className="mt-1 text-sm text-[var(--text-1)]">
            每笔买入、补码、离桌结算均记录在流水账本中，余额变动事务保证一致。
          </p>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => void load()} disabled={loading}>
          刷新
        </button>
      </div>

      <div className="panel mb-5 flex flex-wrap items-center justify-between gap-4 p-5">
        <div>
          <div className="text-xs tracking-wider text-[var(--text-2)]">当前可用筹码</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-[var(--gold)]">◉</span>
            <span className="text-4xl font-bold tabular-nums tracking-wide text-[var(--text-0)]">
              {formatChips(balance)}
            </span>
          </div>
        </div>
        <div className="max-w-sm rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3 text-xs leading-5 text-[var(--text-2)]">
          本平台仅使用虚拟筹码娱乐，不支持充值、提现、兑换或任何形式的真钱交易。
        </div>
      </div>

      <div className="panel overflow-hidden">
        <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
          <span className="text-sm font-semibold">筹码流水</span>
          <span className="text-[11px] text-[var(--text-2)]">最近 {entries.length} 条</span>
        </div>
        {loading ? (
          <div className="px-4 py-10 text-center text-sm text-[var(--text-2)]">加载中…</div>
        ) : entries.length === 0 ? (
          <div className="px-4 py-10 text-center text-sm text-[var(--text-2)]">
            暂无流水记录，去大厅开一桌试试吧。
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="border-b border-white/5 text-left text-[11px] tracking-wider text-[var(--text-2)]">
                  <th className="px-4 py-2.5 font-normal">时间</th>
                  <th className="px-4 py-2.5 font-normal">类型</th>
                  <th className="px-4 py-2.5 text-right font-normal">变动</th>
                  <th className="px-4 py-2.5 text-right font-normal">变动后余额</th>
                  <th className="px-4 py-2.5 font-normal">关联房间</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id} className="table-row-hover border-b border-white/5 last:border-b-0">
                    <td className="px-4 py-3 text-xs tabular-nums text-[var(--text-1)]">
                      {formatDateTime(e.createdAt)}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`badge ${
                          e.reason === 'buy_in' || e.reason === 'rebuy'
                            ? 'badge-gold'
                            : e.reason === 'daily_grant' ||
                                e.reason === 'cash_out' ||
                                e.reason === 'refund'
                              ? 'badge-green'
                              : ''
                        }`}
                      >
                        {reasonLabel(e.reason)}
                      </span>
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-semibold tabular-nums ${
                        e.delta > 0
                          ? 'text-[var(--success)]'
                          : e.delta < 0
                            ? 'text-[var(--danger)]'
                            : 'text-[var(--text-2)]'
                      }`}
                    >
                      {formatSigned(e.delta)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-[var(--text-0)]">
                      {formatChips(e.balanceAfter)}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-[var(--text-2)]">
                      {e.refId ? `#${e.refId}` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </main>
  );
}
