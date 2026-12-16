import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type {
  PublicUser,
  TournamentDetail,
  TournamentEntry,
  TournamentStatus,
  TournamentSummary,
  TournamentType,
} from '@poker/protocol';
import { api, errorMessage } from '../lib/api';
import { formatChips, formatDateTime } from '../lib/format';
import { useAuthStore } from '../store/auth';
import { useTableStore } from '../store/table';
import { pushToast } from '../store/toast';

const TYPE_LABEL: Record<TournamentType, string> = {
  sng: 'SNG 坐满即开',
  mtt: 'MTT 定时开赛',
};

const STATUS_LABEL: Record<TournamentStatus, string> = {
  registering: '报名中',
  running: '进行中',
  finished: '已结束',
  cancelled: '已取消',
};

const STATUS_BADGE: Record<TournamentStatus, string> = {
  registering: 'badge badge-gold',
  running: 'badge badge-green',
  finished: 'badge',
  cancelled: 'badge badge-red',
};

const ENTRY_STATUS_LABEL: Record<TournamentEntry['status'], string> = {
  registered: '已报名',
  active: '参赛中',
  eliminated: '已淘汰',
  finished: '已完赛',
  refunded: '已退款',
};

function countdown(target: number | null, now: number): string {
  if (!target) return '';
  const diff = target - now;
  if (diff <= 0) return '即将开赛';
  const sec = Math.ceil(diff / 1000);
  if (sec < 60) return `${sec} 秒后开赛`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} 分 ${sec % 60} 秒后开赛`;
  const h = Math.floor(min / 60);
  return `${h} 小时 ${min % 60} 分后开赛`;
}

function entrySummary(entry: TournamentEntry | null): string | null {
  if (!entry) return null;
  if (entry.status === 'registered') return '已报名，等待开赛';
  if (entry.status === 'active') return '你正在参赛中，进入牌桌继续比赛';
  if (entry.status === 'finished') {
    return `已完赛：第 ${entry.rank ?? '-'} 名${entry.prize > 0 ? `，奖励 ${formatChips(entry.prize)} 筹码` : ''}`;
  }
  if (entry.status === 'eliminated') {
    return `已淘汰：第 ${entry.rank ?? '-'} 名${entry.prize > 0 ? `，奖励 ${formatChips(entry.prize)} 筹码` : ''}`;
  }
  if (entry.status === 'refunded') return '报名已取消，报名费已退回钱包';
  return null;
}

export function TournamentsPage() {
  const navigate = useNavigate();
  const setUser = useAuthStore((s) => s.setUser);
  const tournamentVersion = useTableStore((s) => s.tournamentVersion);
  const [list, setList] = useState<TournamentSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | TournamentStatus>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selected, setSelected] = useState<TournamentDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const load = async () => {
    setLoading(true);
    try {
      const res = await api<{ tournaments: TournamentSummary[] }>('/tournaments');
      setList(res.tournaments);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  };

  const refreshUser = async () => {
    try {
      const res = await api<{ user: PublicUser }>('/me');
      setUser(res.user);
    } catch {
      // ignore profile refresh errors
    }
  };

  const loadDetail = async (id: string) => {
    setDetailLoading(true);
    try {
      const res = await api<{ tournament: TournamentDetail }>(`/tournaments/${id}`);
      setSelected(res.tournament);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setDetailLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [tournamentVersion]);

  useEffect(() => {
    if (selected) void loadDetail(selected.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tournamentVersion]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const register = async (id: string) => {
    setBusyId(id);
    try {
      await api(`/tournaments/${id}/register`, { method: 'POST' });
      pushToast('报名成功，报名费已从钱包扣除', 'success');
      await Promise.all([load(), refreshUser()]);
      if (selected?.id === id) await loadDetail(id);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const unregister = async (id: string) => {
    setBusyId(id);
    try {
      await api(`/tournaments/${id}/unregister`, { method: 'POST' });
      pushToast('已取消报名，报名费已退回钱包', 'success');
      await Promise.all([load(), refreshUser()]);
      if (selected?.id === id) await loadDetail(id);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const openDetail = async (id: string) => {
    if (selected?.id === id) {
      setSelected(null);
      return;
    }
    await loadDetail(id);
  };

  const visible = list.filter((t) => filter === 'all' || t.status === filter);
  const runningCount = list.filter((t) => t.status === 'running').length;
  const registeringCount = list.filter((t) => t.status === 'registering').length;
  const finishedCount = list.filter((t) => t.status === 'finished').length;

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:py-8">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-[0.04em]">锦标赛</h1>
          <p className="mt-1 text-sm text-[var(--text-1)]">
            使用虚拟筹码报名参赛：SNG 坐满自动开赛，MTT 到点开赛；盲注随时间升级，淘汰后按名次发放奖励。
          </p>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => void load()} disabled={loading}>
          {loading ? '刷新中…' : '刷新赛事'}
        </button>
      </div>

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <div className="panel p-4">
          <div className="text-xs tracking-wider text-[var(--text-2)]">报名中赛事</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-[var(--gold)]">{registeringCount}</div>
        </div>
        <div className="panel p-4">
          <div className="text-xs tracking-wider text-[var(--text-2)]">进行中赛事</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-[var(--success)]">{runningCount}</div>
        </div>
        <div className="panel p-4">
          <div className="text-xs tracking-wider text-[var(--text-2)]">已结束赛事</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-[var(--text-0)]">{finishedCount}</div>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap gap-1.5">
        {(
          [
            ['all', '全部'],
            ['registering', '报名中'],
            ['running', '进行中'],
            ['finished', '已结束'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={`btn btn-sm ${filter === key ? 'btn-gold-fill' : 'btn-ghost'}`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {visible.map((t) => {
          const myEntry = t.myEntry;
          const mineRegistered = myEntry?.status === 'registered';
          const summary = entrySummary(myEntry);
          const estimatedPool = t.status === 'registering' ? t.buyIn * t.registeredCount : t.prizePool;
          const busy = busyId === t.id;
          return (
            <div key={t.id} className="panel flex flex-col p-5" data-testid={`tournament-card-${t.id}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={STATUS_BADGE[t.status]}>{STATUS_LABEL[t.status]}</span>
                    <span className="badge">{TYPE_LABEL[t.type]}</span>
                  </div>
                  <h2 className="mt-2 truncate text-lg font-semibold text-[var(--text-0)]">{t.name}</h2>
                  <div className="mt-0.5 font-mono text-[10px] text-[var(--text-2)]">{t.id}</div>
                </div>
                <div className="text-right">
                  <div className="text-[11px] text-[var(--text-2)]">奖池</div>
                  <div className="text-lg font-bold tabular-nums text-[var(--gold)]">
                    ◉ {formatChips(estimatedPool)}
                  </div>
                  {t.status === 'registering' && (
                    <div className="text-[10px] text-[var(--text-2)]">按已报名人数预估</div>
                  )}
                </div>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                <div className="rounded-lg border border-white/[0.05] bg-black/20 px-3 py-2">
                  <div className="text-[10px] text-[var(--text-2)]">报名费</div>
                  <div className="mt-0.5 font-semibold tabular-nums text-[var(--text-0)]">
                    {t.buyIn > 0 ? `◉ ${formatChips(t.buyIn)}` : '免费'}
                  </div>
                </div>
                <div className="rounded-lg border border-white/[0.05] bg-black/20 px-3 py-2">
                  <div className="text-[10px] text-[var(--text-2)]">初始筹码</div>
                  <div className="mt-0.5 font-semibold tabular-nums text-[var(--text-0)]">
                    {formatChips(t.startingChips)}
                  </div>
                </div>
                <div className="rounded-lg border border-white/[0.05] bg-black/20 px-3 py-2">
                  <div className="text-[10px] text-[var(--text-2)]">参赛人数</div>
                  <div className="mt-0.5 font-semibold tabular-nums text-[var(--text-0)]">
                    {t.status === 'registering'
                      ? `${t.registeredCount} / ${t.maxPlayers}`
                      : `${t.entryCount} / ${t.maxPlayers}`}
                  </div>
                </div>
                <div className="rounded-lg border border-white/[0.05] bg-black/20 px-3 py-2">
                  <div className="text-[10px] text-[var(--text-2)]">盲注升级</div>
                  <div className="mt-0.5 font-semibold tabular-nums text-[var(--text-0)]">
                    每 {t.blindLevelSec} 秒
                  </div>
                </div>
              </div>

              <div className="mt-3 space-y-1.5 text-xs leading-5 text-[var(--text-1)]">
                <div>
                  <span className="text-[var(--text-2)]">盲注结构：</span>
                  {t.blindLevels.map((l) => `${l.smallBlind}/${l.bigBlind}`).join(' → ')}
                </div>
                <div>
                  <span className="text-[var(--text-2)]">奖励比例：</span>
                  {t.prizePercentages.map((p, i) => `第 ${i + 1} 名 ${p}%`).join('，')}
                </div>
                <div>
                  <span className="text-[var(--text-2)]">开赛条件：</span>
                  {t.type === 'sng'
                    ? `满 ${t.maxPlayers} 人自动开赛${t.registeredCount >= t.maxPlayers && t.status === 'registering' ? '（即将开赛）' : ''}`
                    : t.startAt
                      ? `${formatDateTime(t.startAt)}${t.status === 'registering' ? `（${countdown(t.startAt, now)}）` : ''}`
                      : '由管理员手动开赛'}
                </div>
              </div>

              {summary && (
                <div
                  className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
                    myEntry?.status === 'finished' && myEntry.rank === 1
                      ? 'border-[rgba(212,168,83,0.5)] bg-[var(--gold-soft)] text-[#f0d9a6]'
                      : 'border-[rgba(95,191,143,0.3)] bg-[rgba(95,191,143,0.07)] text-[var(--text-1)]'
                  }`}
                >
                  {summary}
                </div>
              )}

              <div className="mt-4 flex flex-wrap items-center gap-2 pt-1">
                {t.status === 'registering' &&
                  (mineRegistered ? (
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      disabled={busy}
                      onClick={() => void unregister(t.id)}
                    >
                      {busy ? '处理中…' : '取消报名'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-gold-fill btn-sm"
                      disabled={busy || (!!myEntry && myEntry.status !== 'refunded')}
                      onClick={() => void register(t.id)}
                    >
                      {busy
                        ? '报名中…'
                        : t.buyIn > 0
                          ? `报名（◉ ${formatChips(t.buyIn)}）`
                          : '免费报名'}
                    </button>
                  ))}
                {t.status === 'running' && myEntry?.status === 'active' && t.roomId && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => navigate(`/table/${t.roomId}`)}
                  >
                    进入赛事牌桌
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm ml-auto"
                  disabled={detailLoading && selected?.id !== t.id}
                  onClick={() => void openDetail(t.id)}
                >
                  {selected?.id === t.id ? '收起详情' : '赛程与名单'}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {!loading && visible.length === 0 && (
        <div className="panel px-4 py-14 text-center text-sm text-[var(--text-2)]">
          当前筛选条件下暂无赛事，请等待管理员创建新的锦标赛。
        </div>
      )}
      {loading && visible.length === 0 && (
        <div className="panel px-4 py-14 text-center text-sm text-[var(--text-2)]">加载中…</div>
      )}

      {selected && (
        <div className="panel mt-5 p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="text-xs tracking-wider text-[var(--text-2)]">赛事详情</div>
              <h2 className="mt-1 text-lg font-semibold text-[var(--text-0)]">{selected.name}</h2>
              <p className="mt-1 text-xs text-[var(--text-1)]">
                {TYPE_LABEL[selected.type]} · {STATUS_LABEL[selected.status]} · 奖池 ◉{' '}
                {formatChips(selected.prizePool)}
                {selected.roomId ? ` · 牌桌 #${selected.roomId}` : ''}
              </p>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelected(null)}>
              关闭详情
            </button>
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1.2fr]">
            <div>
              <div className="text-sm font-semibold text-[var(--text-0)]">盲注结构</div>
              <div className="mt-2 overflow-hidden rounded-xl border border-white/[0.06]">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-white/5 text-left text-[10px] tracking-wider text-[var(--text-2)]">
                      <th className="px-3 py-2 font-normal">级别</th>
                      <th className="px-3 py-2 text-right font-normal">小盲 / 大盲</th>
                      <th className="px-3 py-2 text-right font-normal">持续时间</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selected.blindLevels.map((l) => (
                      <tr key={l.level} className="border-b border-white/5 last:border-b-0">
                        <td className="px-3 py-2 text-[var(--text-1)]">第 {l.level} 级</td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums text-[var(--text-0)]">
                          {formatChips(l.smallBlind)} / {formatChips(l.bigBlind)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-[var(--text-1)]">
                          {selected.blindLevelSec} 秒
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-[11px] leading-5 text-[var(--text-2)]">
                奖励按最终名次比例发放：{selected.prizePercentages.map((p, i) => `第 ${i + 1} 名 ${p}%`).join('，')}，向下取整且不超过总奖池。
              </p>
            </div>

            <div>
              <div className="text-sm font-semibold text-[var(--text-0)]">
                参赛名单（{selected.entries.length}）
              </div>
              <div className="scroll-thin mt-2 max-h-[320px] overflow-y-auto rounded-xl border border-white/[0.06]">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-white/5 text-left text-[10px] tracking-wider text-[var(--text-2)]">
                      <th className="px-3 py-2 font-normal">玩家</th>
                      <th className="px-3 py-2 font-normal">状态</th>
                      <th className="px-3 py-2 text-right font-normal">名次</th>
                      <th className="px-3 py-2 text-right font-normal">奖励</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selected.entries.map((e) => (
                      <tr key={e.userId} className="border-b border-white/5 last:border-b-0">
                        <td className="px-3 py-2 text-[var(--text-0)]">{e.displayName}</td>
                        <td className="px-3 py-2 text-[var(--text-1)]">
                          {ENTRY_STATUS_LABEL[e.status]}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-[var(--text-1)]">
                          {e.rank ? `第 ${e.rank} 名` : '—'}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-[var(--gold)]">
                          {e.prize > 0 ? `◉ ${formatChips(e.prize)}` : '—'}
                        </td>
                      </tr>
                    ))}
                    {selected.entries.length === 0 && (
                      <tr>
                        <td colSpan={4} className="px-3 py-8 text-center text-[var(--text-2)]">
                          暂无参赛玩家
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
