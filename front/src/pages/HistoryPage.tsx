import { useEffect, useState } from 'react';
import type { HandDetail, HandSummary } from '@poker/protocol';
import { api, errorMessage } from '../lib/api';
import { formatDateTime, formatSigned } from '../lib/format';
import { pushToast } from '../store/toast';
import { CardsRow } from '../components/PlayingCard';
import { HandDetailView } from '../components/HandDetailView';
import { useAuthStore } from '../store/auth';

export function HistoryPage() {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const [hands, setHands] = useState<HandSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<HandDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api<{ hands: HandSummary[] }>('/history?limit=50')
      .then((res) => {
        if (!cancelled) setHands(res.hands);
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
  }, []);

  const openHand = async (id: number) => {
    setSelectedId(id);
    setDetail(null);
    setDetailLoading(true);
    try {
      const res = await api<{ hand: HandDetail }>(`/history/${id}`);
      setDetail(res.hand);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
      setSelectedId(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const shareUrl = detail?.shareToken ? `${window.location.origin}/shared/hand/${detail.shareToken}` : '';

  const copyShareLink = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      pushToast('分享链接已复制', 'success');
    } catch {
      pushToast(`分享链接：${shareUrl}`, 'info', 8000);
    }
  };

  const createShare = async () => {
    if (!detail) return;
    setShareBusy(true);
    try {
      const res = await api<{ shareToken: string; sharePath: string }>(`/history/${detail.id}/share`, {
        method: 'POST',
      });
      setDetail((d) => (d ? { ...d, shared: true, shareToken: res.shareToken } : d));
      setHands((list) => list.map((h) => (h.id === detail.id ? { ...h, shared: true } : h)));
      const url = `${window.location.origin}${res.sharePath}`;
      try {
        await navigator.clipboard.writeText(url);
        pushToast('分享链接已生成并复制', 'success');
      } catch {
        pushToast(`分享链接已生成：${url}`, 'info', 8000);
      }
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setShareBusy(false);
    }
  };

  const revokeShare = async () => {
    if (!detail) return;
    setShareBusy(true);
    try {
      await api(`/history/${detail.id}/share`, { method: 'DELETE' });
      setDetail((d) => (d ? { ...d, shared: false, shareToken: null } : d));
      setHands((list) => list.map((h) => (h.id === detail.id ? { ...h, shared: false } : h)));
      pushToast('已取消分享，原链接已失效', 'success');
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setShareBusy(false);
    }
  };

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:py-8">
      <div className="mb-5">
        <h1 className="text-2xl font-bold tracking-[0.04em]">牌局记录</h1>
        <p className="mt-1 text-sm text-[var(--text-1)]">
          查看你参与过的每一手牌：公共牌、底牌、动作时间线与盈亏回放。
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-[350px_1fr]">
        <div className={`panel overflow-hidden ${selectedId ? 'hidden lg:block' : ''}`}>
          <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
            <span className="text-sm font-semibold">历史手牌</span>
            <span className="text-[11px] text-[var(--text-2)]">{hands.length} 手</span>
          </div>
          {loading ? (
            <div className="px-4 py-10 text-center text-sm text-[var(--text-2)]">加载中…</div>
          ) : hands.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm leading-6 text-[var(--text-2)]">
              还没有完成的手牌记录。
              <br />
              去大厅参与一局吧。
            </div>
          ) : (
            <div className="scroll-thin max-h-[calc(100vh-240px)] min-h-[200px] divide-y divide-white/5 overflow-y-auto">
              {hands.map((h) => (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => void openHand(h.id)}
                  className={`block w-full px-4 py-3 text-left transition-colors hover:bg-white/[0.04] ${
                    selectedId === h.id ? 'bg-[var(--gold-soft)]' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-[var(--text-0)]">
                        {h.roomName}
                        <span className="ml-1.5 font-mono text-[11px] text-[var(--gold)]">
                          #{h.roomId}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[var(--text-2)]">
                        <span>第 {h.handNumber} 手 · {formatDateTime(h.playedAt)}</span>
                        {h.shared && <span className="badge badge-gold !px-1.5 !py-0 !text-[10px]">已分享</span>}
                      </div>
                    </div>
                    <div
                      className={`shrink-0 text-sm font-semibold tabular-nums ${
                        h.netDelta > 0
                          ? 'text-[var(--success)]'
                          : h.netDelta < 0
                            ? 'text-[var(--danger)]'
                            : 'text-[var(--text-2)]'
                      }`}
                    >
                      {formatSigned(h.netDelta)}
                    </div>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <CardsRow cards={h.communityCards} size="xs" max={5} />
                    <span className="truncate text-[11px] text-[var(--text-2)]">
                      {h.resultMessage}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className={`panel p-4 sm:p-5 ${selectedId ? '' : 'hidden lg:block'}`}>
          {!selectedId ? (
            <div className="flex min-h-[280px] flex-col items-center justify-center gap-3 text-center">
              <span className="logo-mark">♠</span>
              <div className="text-sm text-[var(--text-1)]">从左侧选择一手牌查看详细回放</div>
            </div>
          ) : detailLoading ? (
            <div className="py-16 text-center text-sm text-[var(--text-2)]">加载回放中…</div>
          ) : detail ? (
            <>
              <button
                type="button"
                className="btn btn-ghost btn-sm mb-3 lg:hidden"
                onClick={() => {
                  setSelectedId(null);
                  setDetail(null);
                }}
              >
                ← 返回列表
              </button>

              <div className="mb-4 rounded-xl border border-[var(--line)] bg-black/20 p-3">
                {detail.shareToken ? (
                  <>
                    <div className="text-xs text-[var(--text-1)]">
                      公开分享链接已开启：任何获得链接的人都可以查看本手牌回放（弃牌玩家底牌已隐藏）。
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <input
                        readOnly
                        value={shareUrl}
                        className="input !min-h-[34px] min-w-0 flex-1 font-mono text-xs"
                        onFocus={(e) => e.currentTarget.select()}
                        aria-label="牌谱分享链接"
                      />
                      <button type="button" className="btn btn-sm" onClick={() => void copyShareLink()}>
                        复制链接
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        disabled={shareBusy}
                        onClick={() => void revokeShare()}
                      >
                        取消分享
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs leading-5 text-[var(--text-1)]">
                      生成公开分享链接，让好友无需登录即可查看这手牌的回放。可随时取消分享。
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={shareBusy}
                      onClick={() => void createShare()}
                    >
                      {shareBusy ? '生成中…' : '分享牌谱'}
                    </button>
                  </div>
                )}
              </div>

              <HandDetailView hand={detail} viewerId={userId} />
            </>
          ) : (
            <div className="py-16 text-center text-sm text-[var(--text-2)]">暂无数据</div>
          )}
        </div>
      </div>
    </main>
  );
}
