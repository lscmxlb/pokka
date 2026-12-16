import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type {
  Activity,
  DashboardTrendPoint,
  LoginDevice,
  ReportItem,
  ReportStatus,
  ReportTargetType,
  RiskCollusionRow,
  RiskSameTableRow,
  RiskWinRateRow,
  RoomBooking,
  TournamentDetail,
  TournamentStatus,
  TournamentSummary,
  TournamentType,
} from '@poker/protocol';
import { api, errorMessage } from '../lib/api';
import { formatChips, formatDateTime, formatSigned } from '../lib/format';
import { pushToast } from '../store/toast';
import { Modal } from '../components/Modal';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toLocalInput(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

const BOOKING_STATUS_LABEL: Record<RoomBooking['status'], string> = {
  scheduled: '待开始',
  started: '已开始',
  cancelled: '已取消',
  expired: '已过期',
};

const REPORT_TARGET_LABEL: Record<ReportTargetType, string> = {
  user: '用户',
  room: '房间',
  hand: '牌局',
  other: '其他',
};

const REPORT_STATUS_LABEL: Record<ReportStatus, string> = {
  open: '待处理',
  resolved: '已处理',
  rejected: '已驳回',
};

const REPORT_STATUS_BADGE: Record<ReportStatus, string> = {
  open: 'badge badge-gold',
  resolved: 'badge badge-green',
  rejected: 'badge badge-red',
};

export function AdminTrendChart({ trends }: { trends: DashboardTrendPoint[] }) {
  const peakHands = Math.max(0, ...trends.map((t) => t.hands));
  const maxHands = Math.max(1, peakHands);
  const maxVolume = Math.max(1, ...trends.map((t) => t.walletVolume));
  return (
    <div className="panel p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-sm font-semibold text-[var(--text-0)]">近 7 日趋势</div>
          <p className="mt-0.5 text-xs text-[var(--text-2)]">
            柱高为每日完成手数；下方展示新增用户、积分变动与钱包流水规模。
          </p>
        </div>
        <span className="text-[11px] text-[var(--text-2)]">单日最高手数 {peakHands}</span>
      </div>
      <div className="mt-4 grid grid-cols-7 gap-1.5 sm:gap-3">
        {trends.map((t) => {
          const heightPct = Math.max(4, Math.round((t.hands / maxHands) * 100));
          return (
            <div
              key={t.date}
              className="flex min-w-0 flex-col items-center gap-1"
              title={`${t.date}｜手数 ${t.hands}｜新增用户 ${t.newUsers}｜积分变动 ${t.pointsDelta}｜钱包流水 ${t.walletVolume}`}
            >
              <div className="flex h-[120px] w-full items-end justify-center rounded-md bg-black/20 px-1 pt-1">
                <div
                  className="w-full max-w-[34px] rounded-t-md bg-[linear-gradient(180deg,#e6c47a,#c2953f)]"
                  style={{ height: `${heightPct}%` }}
                />
              </div>
              <div className="text-[10px] text-[var(--text-2)]">{t.date.slice(5)}</div>
              <div className="text-xs font-semibold tabular-nums text-[var(--text-0)]">{t.hands} 手</div>
              <div className="hidden w-full space-y-0.5 text-center text-[10px] leading-4 text-[var(--text-2)] sm:block">
                <div>新用户 {t.newUsers}</div>
                <div className={t.pointsDelta >= 0 ? 'text-[var(--success)]' : 'text-[var(--danger)]'}>
                  积分 {formatSigned(t.pointsDelta)}
                </div>
                <div>流水 {t.walletVolume >= maxVolume && maxVolume > 0 ? '峰值' : formatChips(t.walletVolume)}</div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function AdminBookingsTab() {
  const [bookings, setBookings] = useState<RoomBooking[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api<{ bookings: RoomBooking[] }>('/admin/bookings');
      setBookings(res.bookings);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-sm text-[var(--text-2)]">全部玩家的订房预约与系统到点创建结果</div>
        <button type="button" className="btn btn-sm" onClick={() => void load()} disabled={loading}>
          {loading ? '刷新中…' : '刷新'}
        </button>
      </div>
      <div className="panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] text-sm">
            <thead>
              <tr className="border-b border-white/5 text-left text-[11px] tracking-wider text-[var(--text-2)]">
                <th className="px-4 py-2.5 font-normal">预约 / 玩家</th>
                <th className="px-4 py-2.5 font-normal">开始时间</th>
                <th className="px-4 py-2.5 font-normal">时长</th>
                <th className="px-4 py-2.5 font-normal">配置</th>
                <th className="px-4 py-2.5 font-normal">状态</th>
                <th className="px-4 py-2.5 font-normal">牌桌</th>
              </tr>
            </thead>
            <tbody>
              {bookings.map((b) => (
                <tr key={b.id} className="table-row-hover border-b border-white/5 last:border-b-0">
                  <td className="px-4 py-3">
                    <div className="font-medium text-[var(--text-0)]">{b.title}</div>
                    <div className="mt-0.5 text-[11px] text-[var(--text-2)]">
                      {b.userName ?? b.userId}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-[var(--text-1)]">{formatDateTime(b.startAt)}</td>
                  <td className="px-4 py-3 text-xs tabular-nums text-[var(--text-1)]">
                    {Math.round((b.endAt - b.startAt) / 60000)} 分钟
                  </td>
                  <td className="px-4 py-3 text-xs text-[var(--text-1)]">
                    盲注 {formatChips(b.smallBlind)}/{formatChips(b.bigBlind)} · {b.maxPlayers} 人 · 初始{' '}
                    {formatChips(b.startingChips)}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`badge ${
                        b.status === 'scheduled'
                          ? 'badge-gold'
                          : b.status === 'started'
                            ? 'badge-green'
                            : b.status === 'cancelled'
                              ? 'badge-red'
                              : ''
                      }`}
                    >
                      {BOOKING_STATUS_LABEL[b.status]}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-[var(--gold)]">
                    {b.roomId ? `#${b.roomId}` : '—'}
                  </td>
                </tr>
              ))}
              {!loading && bookings.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-sm text-[var(--text-2)]">
                    暂无预约记录
                  </td>
                </tr>
              )}
              {loading && bookings.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-sm text-[var(--text-2)]">
                    加载中…
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function AdminReportsTab() {
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [filter, setFilter] = useState<'all' | ReportStatus>('all');
  const [loading, setLoading] = useState(true);
  const [target, setTarget] = useState<{ report: ReportItem; status: 'resolved' | 'rejected' } | null>(null);
  const [adminNote, setAdminNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async (status: 'all' | ReportStatus = filter) => {
    setLoading(true);
    try {
      const res = await api<{ reports: ReportItem[] }>(
        `/admin/reports${status === 'all' ? '' : `?status=${status}`}`,
      );
      setReports(res.reports);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load('all');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openHandle = (report: ReportItem, status: 'resolved' | 'rejected') => {
    setTarget({ report, status });
    setAdminNote('');
  };

  const submitHandle = async () => {
    if (!target) return;
    setBusy(true);
    try {
      await api(`/admin/reports/${target.report.id}`, {
        method: 'PATCH',
        body: { status: target.status, adminNote: adminNote.trim() },
      });
      pushToast(target.status === 'resolved' ? '举报已标记为已处理' : '举报已驳回', 'success');
      setTarget(null);
      await load();
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <select
          className="select max-w-[160px]"
          value={filter}
          onChange={(e) => {
            const v = e.target.value as 'all' | ReportStatus;
            setFilter(v);
            void load(v);
          }}
        >
          <option value="all">全部状态</option>
          <option value="open">待处理</option>
          <option value="resolved">已处理</option>
          <option value="rejected">已驳回</option>
        </select>
        <button type="button" className="btn btn-sm" onClick={() => void load()} disabled={loading}>
          {loading ? '刷新中…' : '刷新'}
        </button>
        <span className="ml-auto text-xs text-[var(--text-2)]">共 {reports.length} 条</span>
      </div>

      <div className="space-y-2.5">
        {reports.map((r) => (
          <div key={r.id} className="panel p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className={REPORT_STATUS_BADGE[r.status]}>{REPORT_STATUS_LABEL[r.status]}</span>
                <span className="badge">{REPORT_TARGET_LABEL[r.targetType]}</span>
                {r.targetId && <span className="font-mono text-xs text-[var(--gold)]">{r.targetId}</span>}
                <span className="text-sm font-semibold text-[var(--text-0)]">{r.reason}</span>
              </div>
              <span className="text-[11px] text-[var(--text-2)]">{formatDateTime(r.createdAt)}</span>
            </div>
            {r.description && (
              <p className="mt-2 text-xs leading-5 text-[var(--text-1)]">{r.description}</p>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-2)]">
              <span>举报人：{r.reporterName}</span>
              {r.handledByName && (
                <span>
                  处理人：{r.handledByName} · {r.handledAt ? formatDateTime(r.handledAt) : '—'}
                </span>
              )}
              {r.adminNote && <span>处理备注：{r.adminNote}</span>}
            </div>
            {r.status === 'open' && (
              <div className="mt-3 flex justify-end gap-2">
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => openHandle(r, 'rejected')}
                >
                  驳回
                </button>
                <button
                  type="button"
                  className="btn btn-success btn-sm"
                  onClick={() => openHandle(r, 'resolved')}
                >
                  标记已处理
                </button>
              </div>
            )}
          </div>
        ))}
        {!loading && reports.length === 0 && (
          <div className="panel px-4 py-12 text-center text-sm text-[var(--text-2)]">暂无举报记录</div>
        )}
        {loading && reports.length === 0 && (
          <div className="panel px-4 py-12 text-center text-sm text-[var(--text-2)]">加载中…</div>
        )}
      </div>

      {target && (
        <Modal
          title={target.status === 'resolved' ? '处理举报' : '驳回举报'}
          onClose={() => setTarget(null)}
          widthClass="max-w-md"
          footer={
            <>
              <button type="button" className="btn" onClick={() => setTarget(null)}>
                取消
              </button>
              <button
                type="button"
                className={`btn ${target.status === 'resolved' ? 'btn-success' : 'btn-danger'}`}
                disabled={busy}
                onClick={() => void submitHandle()}
              >
                {busy ? '提交中…' : '确认提交'}
              </button>
            </>
          }
        >
          <div className="space-y-3">
            <p className="text-sm leading-6 text-[var(--text-1)]">
              举报原因：{target.report.reason}
              {target.report.targetId ? `（${target.report.targetId}）` : ''}
            </p>
            <div>
              <label className="label" htmlFor="report-admin-note">
                处理备注（可选）
              </label>
              <textarea
                id="report-admin-note"
                className="textarea min-h-[90px] resize-y"
                maxLength={300}
                placeholder="填写处理说明，将展示给举报人"
                value={adminNote}
                onChange={(e) => setAdminNote(e.target.value)}
              />
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

export function AdminActivitiesTab() {
  const [activities, setActivities] = useState<Activity[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [startAt, setStartAt] = useState('');
  const [endAt, setEndAt] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Activity | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api<{ activities: Activity[] }>('/admin/activities');
      setActivities(res.activities);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setDescription('');
    setEnabled(true);
    setStartAt('');
    setEndAt('');
  };

  const startEdit = (a: Activity) => {
    setEditingId(a.id);
    setTitle(a.title);
    setDescription(a.description);
    setEnabled(a.enabled);
    setStartAt(a.startAt ? toLocalInput(a.startAt) : '');
    setEndAt(a.endAt ? toLocalInput(a.endAt) : '');
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      pushToast('请填写活动标题', 'error');
      return;
    }
    const startMs = startAt ? new Date(startAt).getTime() : null;
    const endMs = endAt ? new Date(endAt).getTime() : null;
    if (startAt && !Number.isFinite(startMs)) {
      pushToast('开始时间无效', 'error');
      return;
    }
    if (endAt && !Number.isFinite(endMs)) {
      pushToast('结束时间无效', 'error');
      return;
    }
    if (startMs !== null && endMs !== null && endMs <= startMs) {
      pushToast('结束时间必须晚于开始时间', 'error');
      return;
    }
    setSaving(true);
    try {
      await api(editingId ? `/admin/activities/${editingId}` : '/admin/activities', {
        method: editingId ? 'PUT' : 'POST',
        body: {
          title: title.trim(),
          description: description.trim(),
          enabled,
          startAt: startMs,
          endAt: endMs,
        },
      });
      pushToast(editingId ? '活动已更新' : '活动已创建', 'success');
      resetForm();
      await load();
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api(`/admin/activities/${deleteTarget.id}`, { method: 'DELETE' });
      pushToast('活动已删除', 'success');
      setDeleteTarget(null);
      if (editingId === deleteTarget.id) resetForm();
      await load();
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setDeleting(false);
    }
  };

  const statusLabel = (a: Activity) => {
    if (!a.enabled) return { label: '已停用', cls: 'badge' };
    if (a.active) return { label: '生效中', cls: 'badge badge-green' };
    if (a.startAt && a.startAt > Date.now()) return { label: '未开始', cls: 'badge badge-gold' };
    return { label: '已结束', cls: 'badge badge-red' };
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
      <form onSubmit={submit} className="panel h-fit space-y-3 p-4">
        <div className="flex items-center justify-between">
          <div className="text-sm font-semibold text-[var(--text-0)]">
            {editingId ? '编辑运营活动' : '新建运营活动'}
          </div>
          {editingId && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={resetForm}>
              取消编辑
            </button>
          )}
        </div>
        <div>
          <label className="label" htmlFor="activity-title">
            活动标题
          </label>
          <input
            id="activity-title"
            className="input"
            maxLength={40}
            placeholder="例如：周末双倍积分赛"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
        <div>
          <label className="label" htmlFor="activity-desc">
            活动说明
          </label>
          <textarea
            id="activity-desc"
            className="textarea min-h-[90px] resize-y"
            maxLength={300}
            placeholder="展示在大厅活动横幅中的说明"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="activity-start">
              开始时间（可选）
            </label>
            <input
              id="activity-start"
              type="datetime-local"
              className="input"
              value={startAt}
              onChange={(e) => setStartAt(e.target.value)}
            />
          </div>
          <div>
            <label className="label" htmlFor="activity-end">
              结束时间（可选）
            </label>
            <input
              id="activity-end"
              type="datetime-local"
              className="input"
              value={endAt}
              onChange={(e) => setEndAt(e.target.value)}
            />
          </div>
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-sm text-[var(--text-1)]">
          <input
            type="checkbox"
            className="h-4 w-4 accent-[#d4a853]"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          启用活动
        </label>
        <button type="submit" className="btn btn-gold-fill w-full" disabled={saving}>
          {saving ? '保存中…' : editingId ? '保存活动' : '创建活动'}
        </button>
        <p className="text-[11px] leading-5 text-[var(--text-2)]">
          启用且在生效时间内的活动会显示在玩家大厅顶部；留空时间表示长期有效。
        </p>
      </form>

      <div className="space-y-2.5">
        {activities.map((a) => {
          const badge = statusLabel(a);
          return (
            <div key={a.id} className="panel p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={badge.cls}>{badge.label}</span>
                    <span className="text-sm font-semibold text-[var(--text-0)]">{a.title}</span>
                  </div>
                  {a.description && (
                    <p className="mt-1.5 text-xs leading-5 text-[var(--text-1)]">{a.description}</p>
                  )}
                  <div className="mt-1.5 text-[11px] text-[var(--text-2)]">
                    {a.startAt ? formatDateTime(a.startAt) : '即日起'} ~{' '}
                    {a.endAt ? formatDateTime(a.endAt) : '长期有效'}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button type="button" className="btn btn-sm" onClick={() => startEdit(a)}>
                    编辑
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => setDeleteTarget(a)}
                  >
                    删除
                  </button>
                </div>
              </div>
            </div>
          );
        })}
        {!loading && activities.length === 0 && (
          <div className="panel px-4 py-12 text-center text-sm text-[var(--text-2)]">
            暂无运营活动，在左侧创建第一条活动吧
          </div>
        )}
        {loading && activities.length === 0 && (
          <div className="panel px-4 py-12 text-center text-sm text-[var(--text-2)]">加载中…</div>
        )}
      </div>

      {deleteTarget && (
        <Modal
          title="删除运营活动"
          onClose={() => setDeleteTarget(null)}
          widthClass="max-w-sm"
          footer={
            <>
              <button type="button" className="btn" onClick={() => setDeleteTarget(null)}>
                取消
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={deleting}
                onClick={() => void confirmDelete()}
              >
                {deleting ? '删除中…' : '确认删除'}
              </button>
            </>
          }
        >
          <p className="text-sm leading-6 text-[var(--text-1)]">
            确认删除活动「{deleteTarget.title}」？删除后玩家大厅将不再展示。
          </p>
        </Modal>
      )}
    </div>
  );
}

const TOURNAMENT_STATUS_LABEL: Record<TournamentStatus, string> = {
  registering: '报名中',
  running: '进行中',
  finished: '已结束',
  cancelled: '已取消',
};

const TOURNAMENT_TYPE_LABEL: Record<TournamentType, string> = {
  sng: 'SNG 坐满即开',
  mtt: 'MTT 定时开赛',
};

const TOURNAMENT_ENTRY_STATUS_LABEL: Record<TournamentDetail['entries'][number]['status'], string> = {
  registered: '已报名',
  active: '参赛中',
  eliminated: '已淘汰',
  finished: '已完赛',
  refunded: '已退款',
};

export function AdminTournamentsTab() {
  const [list, setList] = useState<TournamentSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [detail, setDetail] = useState<TournamentDetail | null>(null);
  const [name, setName] = useState('');
  const [type, setType] = useState<TournamentType>('sng');
  const [buyIn, setBuyIn] = useState(100);
  const [startingChips, setStartingChips] = useState(3000);
  const [maxPlayers, setMaxPlayers] = useState(6);
  const [turnTimeoutSec, setTurnTimeoutSec] = useState(30);
  const [blindLevelSec, setBlindLevelSec] = useState(300);
  const [blindLevelsText, setBlindLevelsText] = useState('10/20,20/40,40/80,80/160');
  const [prizeText, setPrizeText] = useState('50,30,20');
  const [startAtLocal, setStartAtLocal] = useState(() => toLocalInput(Date.now() + 30 * 60 * 1000));

  const load = async () => {
    setLoading(true);
    try {
      const res = await api<{ tournaments: TournamentSummary[] }>('/admin/tournaments');
      setList(res.tournaments);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const parseLevels = () =>
    blindLevelsText
      .split(/[,，\n]/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((pair, i) => {
        const [sb, bb] = pair.split('/').map((v) => Number(v.trim()));
        return { level: i + 1, smallBlind: sb, bigBlind: bb };
      });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const levels = parseLevels();
    if (levels.some((l) => !Number.isInteger(l.smallBlind) || !Number.isInteger(l.bigBlind))) {
      pushToast('盲注结构格式应为 小盲/大盲，用逗号分隔，例如 10/20,20/40', 'error');
      return;
    }
    const pcts = prizeText
      .split(/[,，\s]+/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n));
    let startAt: number | null = null;
    if (type === 'mtt') {
      const ms = new Date(startAtLocal).getTime();
      if (!Number.isFinite(ms)) {
        pushToast('请填写有效的 MTT 开赛时间', 'error');
        return;
      }
      startAt = ms;
    }
    setSubmitting(true);
    try {
      await api('/admin/tournaments', {
        method: 'POST',
        body: {
          name: name.trim(),
          type,
          buyIn,
          startingChips,
          maxPlayers,
          turnTimeoutSec,
          blindLevelSec,
          blindLevels: levels,
          prizePercentages: pcts.length > 0 ? pcts : undefined,
          startAt,
        },
      });
      pushToast('锦标赛已创建', 'success');
      setName('');
      await load();
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const start = async (id: string) => {
    setBusyId(id);
    try {
      await api(`/admin/tournaments/${id}/start`, { method: 'POST' });
      pushToast('锦标赛已开赛，参赛玩家已自动入座', 'success');
      await load();
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const cancel = async (id: string) => {
    setBusyId(id);
    try {
      await api(`/admin/tournaments/${id}/cancel`, { method: 'POST' });
      pushToast('锦标赛已取消，所有报名费已退回', 'success');
      await load();
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const openDetail = async (id: string) => {
    try {
      const res = await api<{ tournament: TournamentDetail }>(`/admin/tournaments/${id}`);
      setDetail(res.tournament);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    }
  };

  return (
    <div className="space-y-4">
      <form onSubmit={submit} className="panel space-y-4 p-5">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-0)]">创建锦标赛</h2>
          <p className="mt-1 text-xs leading-5 text-[var(--text-2)]">
            仅使用虚拟筹码报名与结算奖励。SNG（坐满即开）：报名满 maxPlayers 后自动开赛；MTT（定时开赛）：到达 startAt 时若至少 2 人报名则自动开赛，否则自动取消并全额退款。
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="sm:col-span-2">
            <label className="label" htmlFor="tour-name">
              赛事名称
            </label>
            <input
              id="tour-name"
              className="input"
              maxLength={30}
              placeholder="如：周末欢乐赛"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="label" htmlFor="tour-type">
              赛制
            </label>
            <select
              id="tour-type"
              className="input"
              value={type}
              onChange={(e) => setType(e.target.value as TournamentType)}
            >
              <option value="sng">SNG 坐满即开</option>
              <option value="mtt">MTT 定时开赛</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="tour-buyin">
              报名费（虚拟筹码）
            </label>
            <input
              id="tour-buyin"
              type="number"
              min={0}
              max={1000000}
              className="input"
              value={buyIn}
              onChange={(e) => setBuyIn(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
            />
          </div>
          <div>
            <label className="label" htmlFor="tour-chips">
              初始筹码
            </label>
            <input
              id="tour-chips"
              type="number"
              min={100}
              max={1000000}
              className="input"
              value={startingChips}
              onChange={(e) => setStartingChips(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
            />
          </div>
          <div>
            <label className="label" htmlFor="tour-max">
              最大人数（2-10）
            </label>
            <input
              id="tour-max"
              type="number"
              min={2}
              max={10}
              className="input"
              value={maxPlayers}
              onChange={(e) => setMaxPlayers(Math.floor(Number(e.target.value) || 2))}
            />
          </div>
          <div>
            <label className="label" htmlFor="tour-timeout">
              行动超时（秒）
            </label>
            <input
              id="tour-timeout"
              type="number"
              min={5}
              max={180}
              className="input"
              value={turnTimeoutSec}
              onChange={(e) => setTurnTimeoutSec(Math.floor(Number(e.target.value) || 30))}
            />
          </div>
          <div>
            <label className="label" htmlFor="tour-levelsec">
              盲注升级间隔（秒）
            </label>
            <input
              id="tour-levelsec"
              type="number"
              min={1}
              max={3600}
              className="input"
              value={blindLevelSec}
              onChange={(e) => setBlindLevelSec(Math.max(1, Math.floor(Number(e.target.value) || 300)))}
            />
          </div>
          <div className="sm:col-span-2">
            <label className="label" htmlFor="tour-levels">
              盲注结构（小盲/大盲，逗号分隔，逐级递增）
            </label>
            <input
              id="tour-levels"
              className="input font-mono"
              placeholder="10/20,20/40,40/80"
              value={blindLevelsText}
              onChange={(e) => setBlindLevelsText(e.target.value)}
              required
            />
            <div className="mt-1 text-[11px] text-[var(--text-2)]">
              要求大盲等于小盲的 2 倍，初始筹码不低于首级大盲的 10 倍。
            </div>
          </div>
          <div>
            <label className="label" htmlFor="tour-prize">
              奖励比例（%，逗号分隔，按名次）
            </label>
            <input
              id="tour-prize"
              className="input font-mono"
              placeholder="50,30,20"
              value={prizeText}
              onChange={(e) => setPrizeText(e.target.value)}
            />
          </div>
          {type === 'mtt' && (
            <div>
              <label className="label" htmlFor="tour-start">
                计划开赛时间
              </label>
              <input
                id="tour-start"
                type="datetime-local"
                className="input"
                value={startAtLocal}
                onChange={(e) => setStartAtLocal(e.target.value)}
                required
              />
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" className="btn btn-gold-fill" disabled={submitting}>
            {submitting ? '创建中…' : '创建锦标赛'}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => void load()} disabled={loading}>
            {loading ? '刷新中…' : '刷新列表'}
          </button>
        </div>
      </form>

      <div className="panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead>
              <tr className="border-b border-white/5 text-left text-[11px] tracking-wider text-[var(--text-2)]">
                <th className="px-4 py-2.5 font-normal">赛事</th>
                <th className="px-4 py-2.5 font-normal">赛制 / 状态</th>
                <th className="px-4 py-2.5 text-right font-normal">报名 / 人数</th>
                <th className="px-4 py-2.5 text-right font-normal">报名费 / 奖池</th>
                <th className="px-4 py-2.5 font-normal">时间</th>
                <th className="px-4 py-2.5 text-right font-normal">操作</th>
              </tr>
            </thead>
            <tbody>
              {list.map((t) => (
                <tr key={t.id} className="table-row-hover border-b border-white/5 last:border-b-0">
                  <td className="px-4 py-3">
                    <div className="font-medium text-[var(--text-0)]">{t.name}</div>
                    <div className="mt-0.5 font-mono text-[10px] text-[var(--text-2)]">
                      {t.id}
                      {t.roomId ? ` · 牌桌 #${t.roomId}` : ''}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      <span className="badge">{TOURNAMENT_TYPE_LABEL[t.type]}</span>
                      <span
                        className={`badge ${
                          t.status === 'running'
                            ? 'badge-green'
                            : t.status === 'registering'
                              ? 'badge-gold'
                              : t.status === 'cancelled'
                                ? 'badge-red'
                                : ''
                        }`}
                      >
                        {TOURNAMENT_STATUS_LABEL[t.status]}
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-right text-xs tabular-nums text-[var(--text-1)]">
                    {t.registeredCount} / {t.entryCount} / {t.maxPlayers}
                  </td>
                  <td className="px-4 py-3 text-right text-xs tabular-nums text-[var(--text-1)]">
                    <div>◉ {formatChips(t.buyIn)}</div>
                    <div className="text-[var(--gold)]">奖池 ◉ {formatChips(t.prizePool)}</div>
                  </td>
                  <td className="px-4 py-3 text-xs leading-5 text-[var(--text-2)]">
                    <div>创建 {formatDateTime(t.createdAt)}</div>
                    {t.type === 'mtt' && t.startAt && <div>开赛 {formatDateTime(t.startAt)}</div>}
                    {t.startedAt && <div>开始 {formatDateTime(t.startedAt)}</div>}
                    {t.finishedAt && <div>结束 {formatDateTime(t.finishedAt)}</div>}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex flex-wrap justify-end gap-1.5">
                      {t.status === 'registering' && (
                        <>
                          <button
                            type="button"
                            className="btn btn-success btn-sm"
                            disabled={busyId === t.id}
                            onClick={() => void start(t.id)}
                          >
                            手动开赛
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            disabled={busyId === t.id}
                            onClick={() => void cancel(t.id)}
                          >
                            取消退款
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void openDetail(t.id)}
                      >
                        详情
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && list.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-sm text-[var(--text-2)]">
                    尚未创建任何锦标赛
                  </td>
                </tr>
              )}
              {loading && list.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-sm text-[var(--text-2)]">
                    加载中…
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {detail && (
        <Modal
          title={`赛事详情 · ${detail.name}`}
          onClose={() => setDetail(null)}
          widthClass="max-w-2xl"
        >
          <div className="space-y-3 text-sm">
            <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
              <div className="rounded-lg border border-white/[0.06] bg-black/20 p-2.5">
                <div className="text-[10px] text-[var(--text-2)]">状态</div>
                <div className="mt-0.5 text-[var(--text-0)]">
                  {TOURNAMENT_STATUS_LABEL[detail.status]}
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-black/20 p-2.5">
                <div className="text-[10px] text-[var(--text-2)]">人数上限</div>
                <div className="mt-0.5 tabular-nums text-[var(--text-0)]">{detail.maxPlayers}</div>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-black/20 p-2.5">
                <div className="text-[10px] text-[var(--text-2)]">初始筹码</div>
                <div className="mt-0.5 tabular-nums text-[var(--text-0)]">
                  {formatChips(detail.startingChips)}
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-black/20 p-2.5">
                <div className="text-[10px] text-[var(--text-2)]">奖池</div>
                <div className="mt-0.5 tabular-nums text-[var(--gold)]">
                  ◉ {formatChips(detail.prizePool)}
                </div>
              </div>
            </div>
            <div className="text-xs leading-5 text-[var(--text-1)]">
              <div>
                盲注结构：
                {detail.blindLevels.map((l) => `${l.smallBlind}/${l.bigBlind}`).join(' → ')}（每{' '}
                {detail.blindLevelSec} 秒升级）
              </div>
              <div>
                奖励比例：
                {detail.prizePercentages.map((p, i) => `第 ${i + 1} 名 ${p}%`).join('，')}
              </div>
            </div>
            <div className="max-h-[260px] overflow-y-auto rounded-xl border border-white/[0.06]">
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
                  {detail.entries.map((e) => (
                    <tr key={e.userId} className="border-b border-white/5 last:border-b-0">
                      <td className="px-3 py-2 text-[var(--text-0)]">
                        {e.displayName}
                        <span className="ml-1.5 font-mono text-[10px] text-[var(--text-2)]">
                          {e.userId}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-[var(--text-1)]">
                        {TOURNAMENT_ENTRY_STATUS_LABEL[e.status]}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{e.rank ?? '—'}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-[var(--gold)]">
                        {e.prize > 0 ? `◉ ${formatChips(e.prize)}` : '—'}
                      </td>
                    </tr>
                  ))}
                  {detail.entries.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-3 py-8 text-center text-[var(--text-2)]">
                        暂无报名记录
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

export function AdminRiskTab() {
  const [days, setDays] = useState(30);
  const [minHands, setMinHands] = useState(5);
  const [sameTable, setSameTable] = useState<RiskSameTableRow[]>([]);
  const [sameLoading, setSameLoading] = useState(true);
  const [minRateHands, setMinRateHands] = useState(10);
  const [winRates, setWinRates] = useState<RiskWinRateRow[]>([]);
  const [rateLoading, setRateLoading] = useState(true);
  const [threshold, setThreshold] = useState(0.65);
  const [devices, setDevices] = useState<LoginDevice[]>([]);
  const [limitPerUser, setLimitPerUser] = useState(5);
  const [devicesLoading, setDevicesLoading] = useState(true);
  const [resettingUser, setResettingUser] = useState<string | null>(null);
  const [colDays, setColDays] = useState(30);
  const [colMinHands, setColMinHands] = useState(5);
  const [colMinScore, setColMinScore] = useState(40);
  const [collusion, setCollusion] = useState<RiskCollusionRow[]>([]);
  const [colLoading, setColLoading] = useState(true);
  const [colCriteria, setColCriteria] = useState<{
    minHands: number;
    minScore: number;
    days: number;
    weights: { overlap: number; opposite: number; transfer: number; direction: number };
    modelVersion: string;
  } | null>(null);

  const loadCollusion = async (
    d = colDays,
    m = colMinHands,
    s = colMinScore,
  ) => {
    setColLoading(true);
    try {
      const res = await api<{
        rows: RiskCollusionRow[];
        criteria: {
          minHands: number;
          minScore: number;
          days: number;
          weights: { overlap: number; opposite: number; transfer: number; direction: number };
          modelVersion: string;
        };
      }>(`/admin/risk/collusion?days=${d}&minHands=${m}&minScore=${s}`);
      setCollusion(res.rows);
      setColCriteria(res.criteria);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setColLoading(false);
    }
  };

  const loadSameTable = async (d = days, m = minHands) => {
    setSameLoading(true);
    try {
      const res = await api<{ rows: RiskSameTableRow[] }>(
        `/admin/risk/same-table?days=${d}&minHands=${m}`,
      );
      setSameTable(res.rows);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setSameLoading(false);
    }
  };

  const loadWinRates = async (d = days, m = minRateHands) => {
    setRateLoading(true);
    try {
      const res = await api<{ rows: RiskWinRateRow[]; criteria: { abnormalWinRate: number } }>(
        `/admin/risk/win-rates?days=${d}&minHands=${m}`,
      );
      setWinRates(res.rows);
      setThreshold(res.criteria.abnormalWinRate);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setRateLoading(false);
    }
  };

  const loadDevices = async () => {
    setDevicesLoading(true);
    try {
      const res = await api<{ devices: LoginDevice[]; limitPerUser: number }>('/admin/risk/devices');
      setDevices(res.devices);
      setLimitPerUser(res.limitPerUser);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setDevicesLoading(false);
    }
  };

  useEffect(() => {
    void loadSameTable(30, 5);
    void loadWinRates(30, 10);
    void loadDevices();
    void loadCollusion(30, 5, 40);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const groupedDevices = useMemo(() => {
    const map = new Map<string, { userId: string; userName: string; devices: LoginDevice[] }>();
    for (const d of devices) {
      const entry = map.get(d.userId) ?? { userId: d.userId, userName: d.userName, devices: [] };
      entry.devices.push(d);
      map.set(d.userId, entry);
    }
    return [...map.values()];
  }, [devices]);

  const resetDevices = async (userId: string, userName: string) => {
    setResettingUser(userId);
    try {
      const res = await api<{ ok: boolean; removed: number }>(`/admin/risk/devices/${userId}`, {
        method: 'DELETE',
      });
      pushToast(`已解绑 ${userName} 的 ${res.removed} 台设备`, 'success');
      await loadDevices();
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setResettingUser(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="panel p-4" data-testid="collusion-panel">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-[var(--text-0)]">进阶防伙牌模型（牌谱行为评分）</div>
            <p className="mt-0.5 max-w-2xl text-xs leading-5 text-[var(--text-2)]">
              基于最近牌谱统计玩家两两组合的频繁同桌、输赢反向、筹码转移与方向一致性，按样本量置信度缩放得到 0-100
              风险分。结果仅为人工复核线索，不自动处罚。
              {colCriteria && (
                <>
                  {' '}
                  模型版本 {colCriteria.modelVersion}，权重：同桌重叠 {colCriteria.weights.overlap} / 反向输赢{' '}
                  {colCriteria.weights.opposite} / 筹码转移 {colCriteria.weights.transfer} / 方向一致性{' '}
                  {colCriteria.weights.direction}。
                </>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="label" htmlFor="risk-col-days">
                统计天数
              </label>
              <input
                id="risk-col-days"
                type="number"
                min={1}
                max={180}
                className="input w-24"
                value={colDays}
                onChange={(e) => setColDays(Number(e.target.value) || 30)}
              />
            </div>
            <div>
              <label className="label" htmlFor="risk-col-min">
                最少共同手数
              </label>
              <input
                id="risk-col-min"
                type="number"
                min={1}
                max={500}
                className="input w-28"
                value={colMinHands}
                onChange={(e) => setColMinHands(Number(e.target.value) || 5)}
              />
            </div>
            <div>
              <label className="label" htmlFor="risk-col-score">
                标记分数阈值
              </label>
              <input
                id="risk-col-score"
                type="number"
                min={0}
                max={100}
                className="input w-24"
                value={colMinScore}
                onChange={(e) => setColMinScore(Number(e.target.value) || 0)}
              />
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={colLoading}
              onClick={() => void loadCollusion(colDays, colMinHands, colMinScore)}
            >
              {colLoading ? '分析中…' : '分析'}
            </button>
          </div>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead>
              <tr className="border-b border-white/5 text-left text-[11px] tracking-wider text-[var(--text-2)]">
                <th className="px-3 py-2 font-normal">玩家组合</th>
                <th className="px-3 py-2 text-right font-normal">风险分</th>
                <th className="px-3 py-2 font-normal">标记</th>
                <th className="px-3 py-2 text-right font-normal">共同手数</th>
                <th className="px-3 py-2 text-right font-normal">同桌重叠</th>
                <th className="px-3 py-2 text-right font-normal">反向输赢</th>
                <th className="px-3 py-2 text-right font-normal">筹码转移</th>
                <th className="px-3 py-2 text-right font-normal">方向一致性</th>
                <th className="px-3 py-2 font-normal">最近同桌</th>
              </tr>
            </thead>
            <tbody>
              {collusion.map((row) => (
                <tr
                  key={`${row.userIdA}-${row.userIdB}`}
                  className="border-b border-white/5 last:border-b-0"
                >
                  <td className="px-3 py-2.5">
                    <div className="text-[var(--text-0)]">
                      {row.nameA} <span className="text-[var(--text-2)]">vs</span> {row.nameB}
                    </div>
                    <div className="font-mono text-[10px] text-[var(--text-2)]">
                      {row.userIdA} · {row.userIdB} · 共同房间 {row.sharedRooms}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-[var(--text-0)]">
                    {row.score.toFixed(1)}
                  </td>
                  <td className="px-3 py-2.5">
                    {row.flagged ? (
                      <span className="badge badge-red">高风险</span>
                    ) : (
                      <span className="badge">正常</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-[var(--text-1)]">
                    {row.sharedHands}
                  </td>
                  <td className="px-3 py-2.5 text-right text-xs tabular-nums text-[var(--text-1)]">
                    <div>{(row.overlapRate * 100).toFixed(1)}%</div>
                    <div className="text-[10px] text-[var(--text-2)]">因子 {row.factors.overlap}</div>
                  </td>
                  <td className="px-3 py-2.5 text-right text-xs tabular-nums text-[var(--text-1)]">
                    <div>{(row.oppositeRate * 100).toFixed(1)}%</div>
                    <div className="text-[10px] text-[var(--text-2)]">因子 {row.factors.opposite}</div>
                  </td>
                  <td className="px-3 py-2.5 text-right text-xs tabular-nums text-[var(--text-1)]">
                    <div>{formatChips(Math.round(row.offsetChips))}</div>
                    <div className="text-[10px] text-[var(--text-2)]">
                      {(row.transferRate * 100).toFixed(1)}% · 因子 {row.factors.transfer}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-right text-xs tabular-nums text-[var(--text-1)]">
                    <div>{(row.directionConsistency * 100).toFixed(1)}%</div>
                    <div className="text-[10px] text-[var(--text-2)]">因子 {row.factors.direction}</div>
                  </td>
                  <td className="px-3 py-2.5 text-xs text-[var(--text-1)]">
                    {formatDateTime(row.lastPlayedAt)}
                  </td>
                </tr>
              ))}
              {!colLoading && collusion.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-3 py-8 text-center text-sm text-[var(--text-2)]">
                    当前条件下暂无两两共同手数达标的组合
                  </td>
                </tr>
              )}
              {colLoading && collusion.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-3 py-8 text-center text-sm text-[var(--text-2)]">
                    加载中…
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="panel p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-[var(--text-0)]">频繁同桌检测</div>
            <p className="mt-0.5 text-xs text-[var(--text-2)]">
              统计周期内共同参与手牌数达到阈值的玩家组合，便于人工复核是否存在伙牌嫌疑。
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="label" htmlFor="risk-same-days">
                统计天数
              </label>
              <input
                id="risk-same-days"
                type="number"
                min={1}
                max={180}
                className="input w-24"
                value={days}
                onChange={(e) => setDays(Number(e.target.value) || 30)}
              />
            </div>
            <div>
              <label className="label" htmlFor="risk-same-min">
                最少同桌手数
              </label>
              <input
                id="risk-same-min"
                type="number"
                min={1}
                max={500}
                className="input w-28"
                value={minHands}
                onChange={(e) => setMinHands(Number(e.target.value) || 5)}
              />
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={sameLoading}
              onClick={() => void loadSameTable(days, minHands)}
            >
              {sameLoading ? '查询中…' : '查询'}
            </button>
          </div>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[680px] text-sm">
            <thead>
              <tr className="border-b border-white/5 text-left text-[11px] tracking-wider text-[var(--text-2)]">
                <th className="px-3 py-2 font-normal">玩家 A</th>
                <th className="px-3 py-2 font-normal">玩家 B</th>
                <th className="px-3 py-2 text-right font-normal">同桌手数</th>
                <th className="px-3 py-2 text-right font-normal">同桌房间数</th>
                <th className="px-3 py-2 font-normal">最近同桌</th>
              </tr>
            </thead>
            <tbody>
              {sameTable.map((row) => (
                <tr key={`${row.userIdA}-${row.userIdB}`} className="border-b border-white/5 last:border-b-0">
                  <td className="px-3 py-2.5">
                    <div className="text-[var(--text-0)]">{row.nameA}</div>
                    <div className="font-mono text-[10px] text-[var(--text-2)]">{row.userIdA}</div>
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="text-[var(--text-0)]">{row.nameB}</div>
                    <div className="font-mono text-[10px] text-[var(--text-2)]">{row.userIdB}</div>
                  </td>
                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-[var(--gold)]">
                    {row.sharedHands}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-[var(--text-1)]">
                    {row.sharedRooms}
                  </td>
                  <td className="px-3 py-2.5 text-xs text-[var(--text-1)]">
                    {formatDateTime(row.lastPlayedAt)}
                  </td>
                </tr>
              ))}
              {!sameLoading && sameTable.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-3 py-8 text-center text-sm text-[var(--text-2)]">
                    当前条件下未检测到频繁同桌组合
                  </td>
                </tr>
              )}
              {sameLoading && sameTable.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-3 py-8 text-center text-sm text-[var(--text-2)]">
                    加载中…
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="panel p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-[var(--text-0)]">异常胜率报表</div>
            <p className="mt-0.5 text-xs text-[var(--text-2)]">
              统计周期内胜率达到 {Math.round(threshold * 100)}% 且手数达标的玩家会被标记为异常，仅供参考复核。
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="label" htmlFor="risk-rate-min">
                最少手数
              </label>
              <input
                id="risk-rate-min"
                type="number"
                min={1}
                max={500}
                className="input w-28"
                value={minRateHands}
                onChange={(e) => setMinRateHands(Number(e.target.value) || 10)}
              />
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={rateLoading}
              onClick={() => void loadWinRates(days, minRateHands)}
            >
              {rateLoading ? '查询中…' : '查询'}
            </button>
          </div>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-white/5 text-left text-[11px] tracking-wider text-[var(--text-2)]">
                <th className="px-3 py-2 font-normal">玩家</th>
                <th className="px-3 py-2 text-right font-normal">参与手数</th>
                <th className="px-3 py-2 text-right font-normal">获胜手数</th>
                <th className="px-3 py-2 text-right font-normal">胜率</th>
                <th className="px-3 py-2 text-right font-normal">净赢筹码</th>
                <th className="px-3 py-2 font-normal">标记</th>
              </tr>
            </thead>
            <tbody>
              {winRates.map((row) => (
                <tr key={row.userId} className="border-b border-white/5 last:border-b-0">
                  <td className="px-3 py-2.5">
                    <div className="text-[var(--text-0)]">{row.displayName}</div>
                    <div className="font-mono text-[10px] text-[var(--text-2)]">{row.userId}</div>
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-[var(--text-1)]">
                    {row.handsPlayed}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-[var(--text-1)]">
                    {row.handsWon}
                  </td>
                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-[var(--text-0)]">
                    {(row.winRate * 100).toFixed(1)}%
                  </td>
                  <td
                    className={`px-3 py-2.5 text-right tabular-nums ${
                      row.netChips >= 0 ? 'text-[var(--success)]' : 'text-[var(--danger)]'
                    }`}
                  >
                    {formatSigned(row.netChips)}
                  </td>
                  <td className="px-3 py-2.5">
                    {row.abnormal ? (
                      <span className="badge badge-red">异常高胜率</span>
                    ) : (
                      <span className="badge">正常</span>
                    )}
                  </td>
                </tr>
              ))}
              {!rateLoading && winRates.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-sm text-[var(--text-2)]">
                    当前条件下暂无达到手数门槛的玩家
                  </td>
                </tr>
              )}
              {rateLoading && winRates.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-sm text-[var(--text-2)]">
                    加载中…
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="panel p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-sm font-semibold text-[var(--text-0)]">登录设备管理</div>
            <p className="mt-0.5 text-xs text-[var(--text-2)]">
              注册账号默认最多同时绑定 {limitPerUser} 台设备；解绑全部设备后该玩家可在新设备重新登录。
            </p>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            disabled={devicesLoading}
            onClick={() => void loadDevices()}
          >
            {devicesLoading ? '刷新中…' : '刷新设备'}
          </button>
        </div>
        <div className="mt-3 space-y-2">
          {groupedDevices.map((group) => (
            <div
              key={group.userId}
              className="rounded-xl border border-white/[0.06] bg-black/20 px-3.5 py-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-sm font-medium text-[var(--text-0)]">{group.userName}</span>
                  <span className="ml-2 font-mono text-[10px] text-[var(--text-2)]">{group.userId}</span>
                  <span className="ml-2 text-[11px] text-[var(--text-2)]">
                    已绑定 {group.devices.length} / {limitPerUser} 台
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  disabled={resettingUser === group.userId}
                  onClick={() => void resetDevices(group.userId, group.userName)}
                >
                  {resettingUser === group.userId ? '解绑中…' : '解绑全部设备'}
                </button>
              </div>
              <div className="mt-2 space-y-1">
                {group.devices.map((d) => (
                  <div
                    key={d.deviceId}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-2)]"
                  >
                    <span className="font-mono text-[var(--text-1)]">{d.deviceId}</span>
                    <span>最近登录 {formatDateTime(d.lastSeenAt)}</span>
                    <span className="max-w-full truncate sm:max-w-[420px]">
                      {d.userAgent || '未知设备'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
          {!devicesLoading && groupedDevices.length === 0 && (
            <div className="py-8 text-center text-sm text-[var(--text-2)]">暂无绑定设备记录</div>
          )}
          {devicesLoading && groupedDevices.length === 0 && (
            <div className="py-8 text-center text-sm text-[var(--text-2)]">加载中…</div>
          )}
        </div>
      </div>
    </div>
  );
}
