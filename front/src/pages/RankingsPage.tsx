import { useEffect, useState } from 'react';
import type { RankingPeriod, RankingResponse } from '@poker/protocol';
import { api, errorMessage } from '../lib/api';
import { useAuthStore } from '../store/auth';
import { pushToast } from '../store/toast';
import { useCatalogStore } from '../store/catalog';
import { RankingBoard, RANKING_PERIOD_TABS } from '../components/RankingBoard';

export function RankingsPage() {
  const user = useAuthStore((s) => s.user);
  const catalogLoaded = useCatalogStore((s) => s.loaded);
  const loadCatalog = useCatalogStore((s) => s.load);
  const [period, setPeriod] = useState<RankingPeriod>('overall');
  const [data, setData] = useState<RankingResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!catalogLoaded) void loadCatalog();
  }, [catalogLoaded, loadCatalog]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api<RankingResponse>(`/rankings?period=${period}&limit=50`)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) pushToast(errorMessage(err), 'error');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [period]);

  const activeTab = RANKING_PERIOD_TABS.find((t) => t.key === period) ?? RANKING_PERIOD_TABS[0];

  return (
    <main className="mx-auto max-w-4xl px-4 py-6 sm:py-8">
      <div className="mb-5">
        <h1 className="text-2xl font-bold tracking-[0.04em]">排行榜</h1>
        <p className="mt-1 text-sm text-[var(--text-1)]">
          通过牌局输赢、在线时长与购买道具积累积分提升等级，榜单仅统计普通玩家。
        </p>
      </div>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 rounded-xl border border-[var(--line)] bg-black/25 p-1">
          {RANKING_PERIOD_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setPeriod(t.key)}
              className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
                period === t.key
                  ? 'bg-[var(--gold-soft)] text-[var(--gold)]'
                  : 'text-[var(--text-1)] hover:text-[var(--text-0)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="text-xs text-[var(--text-2)]">{activeTab.hint}</div>
      </div>

      {loading && !data ? (
        <div className="panel px-4 py-10 text-center text-sm text-[var(--text-2)]">加载中…</div>
      ) : (
        <RankingBoard
          entries={data?.entries ?? []}
          me={data?.me ?? null}
          scoreLabel={activeTab.scoreLabel}
          currentUserId={user?.id}
        />
      )}
    </main>
  );
}
