import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { HandDetail } from '@poker/protocol';
import { api, errorMessage } from '../lib/api';
import { HandDetailView } from '../components/HandDetailView';

export function SharedHandPage() {
  const { token } = useParams<{ token: string }>();
  const [hand, setHand] = useState<HandDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api<{ hand: HandDetail }>(`/shared/hands/${encodeURIComponent(token ?? '')}`)
      .then((res) => {
        if (!cancelled) setHand(res.hand);
      })
      .catch((err) => {
        if (!cancelled) setError(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b border-[var(--line)] bg-[rgba(8,19,15,0.9)] backdrop-blur">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3">
          <Link to="/" className="flex items-center gap-2">
            <span className="logo-mark !h-8 !w-8 !text-base">♠</span>
            <span className="text-sm font-bold tracking-[0.16em] text-[var(--gold)]">POKER HALL</span>
          </Link>
          <Link to="/" className="btn btn-ghost btn-sm">
            进入大厅
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-6 sm:py-8">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-bold tracking-[0.04em]">公开牌谱分享</h1>
            <p className="mt-1 text-xs leading-5 text-[var(--text-2)]">
              该页面由牌局参与者主动分享，仅展示公共牌、动作时间线与未弃牌玩家的底牌。
            </p>
          </div>
          <span className="badge badge-gold">只读回放</span>
        </div>

        <div className="panel p-4 sm:p-5">
          {loading ? (
            <div className="py-16 text-center text-sm text-[var(--text-2)]">加载牌谱中…</div>
          ) : error || !hand ? (
            <div className="py-14 text-center">
              <div className="text-3xl text-[var(--gold)]">♠</div>
              <h2 className="mt-3 text-lg font-semibold">分享链接无效或已取消</h2>
              <p className="mt-2 text-sm text-[var(--text-1)]">{error ?? '该牌谱可能已被分享者取消分享。'}</p>
              <Link to="/" className="btn btn-primary mt-5">
                进入大厅
              </Link>
            </div>
          ) : (
            <HandDetailView hand={hand} viewerId={null} />
          )}
        </div>

        <p className="mt-4 text-center text-[11px] leading-5 text-[var(--text-2)]">
          Poker Hall 仅提供虚拟筹码娱乐体验，不支持任何形式的真钱交易。未成年人禁止使用。
        </p>
      </main>
    </div>
  );
}
