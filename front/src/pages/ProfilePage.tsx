import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { PlayerStats, PointsEntry, PublicUser, ReportItem, ReportTargetType, UserLevel } from '@poker/protocol';
import { api, errorMessage } from '../lib/api';
import {
  AVATARS,
  formatChips,
  formatDateTime,
  formatDuration,
  formatSigned,
  pointsReasonLabel,
} from '../lib/format';
import { useAuthStore } from '../store/auth';
import { findItem, useCatalogStore } from '../store/catalog';
import { pushToast } from '../store/toast';
import { Avatar } from '../components/Avatar';

interface PointsSummary {
  points: number;
  level: number;
  levelName: string;
  onlineSeconds: number;
  nextLevelPoints: number | null;
  levels: UserLevel[];
  rules: {
    handWinPointsPer100: number;
    handLossPointsPer100: number;
    onlinePointsPerMinute: number;
    onlineDailyCapMinutes: number;
  };
}

export function ProfilePage() {
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const catalog = useCatalogStore((s) => s.items);
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [avatar, setAvatar] = useState(user?.avatar ?? 'spade');
  const [saving, setSaving] = useState(false);
  const [stats, setStats] = useState<PlayerStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(true);
  const [summary, setSummary] = useState<PointsSummary | null>(null);
  const [entries, setEntries] = useState<PointsEntry[]>([]);
  const [pointsLoading, setPointsLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    api<{ user: PublicUser }>('/me')
      .then((res) => {
        if (cancelled) return;
        setUser(res.user);
        setDisplayName(res.user.displayName);
        setAvatar(res.user.avatar);
      })
      .catch(() => {});
    api<PlayerStats>('/stats')
      .then((res) => {
        if (!cancelled) setStats(res);
      })
      .catch((err) => {
        if (!cancelled) pushToast(errorMessage(err), 'error');
      })
      .finally(() => {
        if (!cancelled) setStatsLoading(false);
      });
    api<PointsSummary>('/points/summary')
      .then((res) => {
        if (!cancelled) setSummary(res);
      })
      .catch(() => {});
    api<{ entries: PointsEntry[] }>('/points/ledger?limit=20')
      .then((res) => {
        if (!cancelled) setEntries(res.entries);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setPointsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [setUser]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const name = displayName.trim();
    if (name.length < 1 || name.length > 20) {
      pushToast('昵称长度需为 1-20 个字符', 'error');
      return;
    }
    setSaving(true);
    try {
      const res = await api<{ user: PublicUser }>('/me', {
        method: 'PATCH',
        body: { displayName: name, avatar },
      });
      setUser(res.user);
      pushToast('个人资料已更新', 'success');
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const statItems = [
    { label: '完成手数', value: stats ? formatChips(stats.handsPlayed) : '—', cls: 'text-[var(--text-0)]' },
    { label: '摊牌胜场', value: stats ? formatChips(stats.handsWon) : '—', cls: 'text-[var(--text-0)]' },
    {
      label: '净赢筹码',
      value: stats ? formatSigned(stats.netChips) : '—',
      cls:
        stats && stats.netChips > 0
          ? 'text-[var(--success)]'
          : stats && stats.netChips < 0
            ? 'text-[var(--danger)]'
            : 'text-[var(--text-0)]',
    },
    {
      label: '最大单局盈利',
      value: stats ? formatChips(stats.biggestWin) : '—',
      cls: 'text-[var(--gold)]',
    },
  ];

  const levels = summary?.levels ?? [];
  const currentLevelIdx = levels.findIndex((l) => l.level === (summary?.level ?? user?.level ?? 1));
  const currentLevel = currentLevelIdx >= 0 ? levels[currentLevelIdx] : null;
  const nextLevel = currentLevelIdx >= 0 && currentLevelIdx < levels.length - 1 ? levels[currentLevelIdx + 1] : null;
  const points = summary?.points ?? user?.points ?? 0;
  const progressPct = nextLevel && currentLevel
    ? Math.max(
        0,
        Math.min(
          100,
          ((points - currentLevel.minPoints) / Math.max(1, nextLevel.minPoints - currentLevel.minPoints)) * 100,
        ),
      )
    : 100;
  const equippedFrame = findItem(catalog, user?.equippedFrame);
  const equippedTitle = findItem(catalog, user?.equippedTitle);
  const equippedTheme = findItem(catalog, user?.equippedTheme);

  return (
    <main className="mx-auto max-w-5xl px-4 py-6 sm:py-8">
      <div className="mb-5">
        <h1 className="text-2xl font-bold tracking-[0.04em]">个人中心</h1>
        <p className="mt-1 text-sm text-[var(--text-1)]">
          管理你的昵称、头像，查看等级积分、积分流水与个人战绩统计。
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.1fr_1fr]">
        <div className="panel p-5 sm:p-6">
          <div className="flex items-center gap-3">
            <Avatar avatar={avatar} size="lg" frame={equippedFrame} />
            <div>
              <div className="flex flex-wrap items-center gap-2 text-base font-semibold text-[var(--text-0)]">
                {user?.displayName ?? '未登录'}
                <span className="badge badge-gold">
                  Lv{user?.level ?? 1} {user?.levelName ?? ''}
                </span>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-[var(--text-2)]">
                <span className="badge">{user?.kind === 'guest' ? '游客账号' : '注册账号'}</span>
                {user?.role === 'admin' && <span className="badge badge-purple">管理员</span>}
                {user?.identifier && <span>{user.identifier}</span>}
              </div>
            </div>
          </div>

          <form onSubmit={save} className="mt-6 space-y-4">
            <div>
              <label className="label" htmlFor="profile-name">
                昵称（1-20 个字符）
              </label>
              <input
                id="profile-name"
                className="input"
                maxLength={20}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
              />
            </div>
            <div>
              <div className="label">头像徽记</div>
              <div className="flex flex-wrap gap-2">
                {AVATARS.map((a) => (
                  <button
                    key={a}
                    type="button"
                    onClick={() => setAvatar(a)}
                    className={`rounded-xl border p-1 transition-all ${
                      avatar === a
                        ? 'border-[var(--gold)] bg-[var(--gold-soft)]'
                        : 'border-white/10 hover:border-white/25'
                    }`}
                    aria-label={`选择头像 ${a}`}
                    aria-pressed={avatar === a}
                  >
                    <Avatar avatar={a} size="md" active={avatar === a} />
                  </button>
                ))}
              </div>
            </div>
            <button type="submit" className="btn btn-gold-fill" disabled={saving}>
              {saving ? '保存中…' : '保存资料'}
            </button>
          </form>

          <div className="mt-5 rounded-xl border border-white/[0.06] bg-black/20 px-3.5 py-3 text-xs leading-5 text-[var(--text-2)]">
            {user?.kind === 'guest'
              ? '当前为游客账号，数据保存在本设备。建议退出后使用手机号或邮箱验证码登录，以长期保留昵称、头像、积分与战绩。'
              : '已绑定登录标识，可在任意设备使用验证码登录找回账号。'}
            {user?.createdAt && (
              <div className="mt-1">注册时间：{formatDateTime(user.createdAt)}</div>
            )}
          </div>
        </div>

        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            {statItems.map((item) => (
              <div key={item.label} className="panel p-4">
                <div className="text-xs tracking-wider text-[var(--text-2)]">{item.label}</div>
                <div className={`mt-2 text-2xl font-bold tabular-nums ${item.cls}`}>
                  {statsLoading ? '…' : item.value}
                </div>
              </div>
            ))}
          </div>

          <div className="panel p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm font-semibold text-[var(--text-0)]">积分与等级</div>
              <Link to="/items" className="text-xs text-[var(--gold)] hover:underline">
                佩戴道具 →
              </Link>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-[#8fd3ff]">★</span>
              <span className="text-3xl font-bold tabular-nums text-[var(--text-0)]">{formatChips(points)}</span>
              <span className="text-xs text-[var(--text-2)]">积分</span>
              <span className="badge badge-gold ml-auto">
                Lv{summary?.level ?? user?.level ?? 1} {summary?.levelName ?? user?.levelName ?? ''}
              </span>
            </div>
            <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-[linear-gradient(90deg,#8fd3ff,#f0c36b)] transition-all"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <div className="mt-1.5 flex justify-between text-[11px] text-[var(--text-2)]">
              {nextLevel ? (
                <>
                  <span>
                    距离 Lv{nextLevel.level} {nextLevel.name} 还需 {formatChips(Math.max(0, nextLevel.minPoints - points))} 积分
                  </span>
                  <span>{nextLevel.minPoints}</span>
                </>
              ) : (
                <span>已达到最高等级</span>
              )}
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {levels.map((lv) => (
                <span
                  key={lv.level}
                  className={`rounded-md border px-1.5 py-0.5 text-[10px] ${
                    lv.level === (summary?.level ?? user?.level ?? 1)
                      ? 'border-[var(--gold)] bg-[var(--gold-soft)] text-[var(--gold)]'
                      : 'border-white/10 text-[var(--text-2)]'
                  }`}
                  title={`${lv.minPoints} 积分`}
                >
                  Lv{lv.level} {lv.name}
                </span>
              ))}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-[var(--text-2)]">
              <div className="rounded-lg border border-white/[0.06] bg-black/20 px-3 py-2">
                累计在线时长
                <div className="mt-0.5 text-sm font-semibold text-[var(--text-0)]">
                  {formatDuration(summary?.onlineSeconds ?? user?.onlineSeconds ?? 0)}
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-black/20 px-3 py-2">
                在线积分规则
                <div className="mt-0.5 text-sm font-semibold text-[var(--text-0)]">
                  每分 +{summary?.rules.onlinePointsPerMinute ?? 0} 分
                </div>
              </div>
            </div>
            {summary && (
              <p className="mt-2.5 text-[11px] leading-5 text-[var(--text-2)]">
                积分来源：牌局净赢每 100 筹码 +{summary.rules.handWinPointsPer100} 分、净输每 100 筹码 -
                {summary.rules.handLossPointsPer100} 分；已入座且在线每分钟 +
                {summary.rules.onlinePointsPerMinute} 分（每日最多计入 {summary.rules.onlineDailyCapMinutes} 分钟）；
                虚拟筹码购买道具按道具配置奖励积分，也可消耗积分购买支持的道具；积分可由后台管理员充值。
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-1.5">
              {equippedFrame && <span className="badge badge-gold">边框：{equippedFrame.name}</span>}
              {equippedTitle && <span className="badge badge-gold">称号：{equippedTitle.name}</span>}
              {equippedTheme && <span className="badge badge-gold">主题：{equippedTheme.name}</span>}
              {!equippedFrame && !equippedTitle && !equippedTheme && (
                <span className="text-[11px] text-[var(--text-2)]">尚未佩戴道具</span>
              )}
            </div>
          </div>

          <div className="panel p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm font-semibold text-[var(--text-0)]">当前钱包余额</div>
              <Link to="/wallet" className="text-xs text-[var(--gold)] hover:underline">
                查看流水 →
              </Link>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-[var(--gold)]">◉</span>
              <span className="text-3xl font-bold tabular-nums text-[var(--text-0)]">
                {formatChips(user?.balance ?? 0)}
              </span>
            </div>
            <p className="mt-2 text-xs leading-5 text-[var(--text-2)]">
              统计口径：已完成手牌数、摊牌获胜次数、已结算手牌累计净额与单局最大盈利（均以虚拟筹码计）。
            </p>
          </div>
        </div>
      </div>

      <div className="panel mt-4 p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="text-sm font-semibold text-[var(--text-0)]">积分流水</div>
          <Link to="/rankings" className="text-xs text-[var(--gold)] hover:underline">
            查看排行榜 →
          </Link>
        </div>
        {pointsLoading ? (
          <div className="py-6 text-center text-sm text-[var(--text-2)]">加载中…</div>
        ) : entries.length === 0 ? (
          <div className="py-6 text-center text-sm text-[var(--text-2)]">
            暂无积分记录，参与牌局、在线游戏、购买道具或联系管理员充值即可获得积分
          </div>
        ) : (
          <div className="mt-3 divide-y divide-white/5">
            {entries.map((entry) => (
              <div key={entry.id} className="flex flex-wrap items-center gap-2 py-2.5 text-sm">
                <span className="badge">{pointsReasonLabel(entry.reason)}</span>
                <span className="min-w-0 flex-1 text-xs text-[var(--text-2)]">
                  {entry.note ?? entry.refId ?? '—'}
                </span>
                <span className="text-[11px] text-[var(--text-2)]">{formatDateTime(entry.createdAt)}</span>
                <span
                  className={`w-16 text-right font-semibold tabular-nums ${
                    entry.delta > 0 ? 'text-[var(--success)]' : 'text-[var(--danger)]'
                  }`}
                >
                  {formatSigned(entry.delta)}
                </span>
                <span className="w-20 text-right text-[11px] tabular-nums text-[var(--text-2)]">
                  余 {formatChips(entry.pointsAfter)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <ReportsPanel />
    </main>
  );
}

const REPORT_TARGET_LABEL: Record<ReportTargetType, string> = {
  user: '用户',
  room: '房间',
  hand: '牌局',
  other: '其他',
};

const REPORT_STATUS_LABEL: Record<ReportItem['status'], string> = {
  open: '待处理',
  resolved: '已处理',
  rejected: '已驳回',
};

const REPORT_STATUS_BADGE: Record<ReportItem['status'], string> = {
  open: 'badge badge-gold',
  resolved: 'badge badge-green',
  rejected: 'badge badge-red',
};

function ReportsPanel() {
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [targetType, setTargetType] = useState<ReportTargetType>('user');
  const [targetId, setTargetId] = useState('');
  const [reason, setReason] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api<{ reports: ReportItem[] }>('/reports/mine');
      setReports(res.reports);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedReason = reason.trim();
    if (targetType !== 'other' && !targetId.trim()) {
      pushToast('请填写举报对象编号', 'error');
      return;
    }
    if (!trimmedReason) {
      pushToast('请填写举报原因', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await api('/reports', {
        method: 'POST',
        body: {
          targetType,
          targetId: targetId.trim(),
          reason: trimmedReason,
          description: description.trim(),
        },
      });
      pushToast('举报已提交，管理员会尽快处理', 'success');
      setTargetId('');
      setReason('');
      setDescription('');
      await load();
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="panel mt-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-sm font-semibold text-[var(--text-0)]">举报与反馈</div>
          <p className="mt-0.5 text-xs text-[var(--text-2)]">
            遇到违规昵称、异常牌局或作弊嫌疑可在此提交举报，管理员处理后会记录处理备注。
          </p>
        </div>
        <span className="text-xs text-[var(--text-2)]">我的举报 {reports.length} 条</span>
      </div>

      <form onSubmit={submit} className="mt-4 grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="report-type">
            举报类型
          </label>
          <select
            id="report-type"
            className="select"
            value={targetType}
            onChange={(e) => setTargetType(e.target.value as ReportTargetType)}
          >
            <option value="user">用户</option>
            <option value="room">房间</option>
            <option value="hand">牌局</option>
            <option value="other">其他</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="report-target">
            对象编号{targetType === 'other' ? '（可选）' : ''}
          </label>
          <input
            id="report-target"
            className="input"
            maxLength={64}
            placeholder={
              targetType === 'user'
                ? '玩家用户 ID'
                : targetType === 'room'
                  ? '房间号，例如 AB3K9Z'
                  : targetType === 'hand'
                    ? '牌局记录编号'
                    : '可留空'
            }
            value={targetId}
            onChange={(e) => setTargetId(e.target.value)}
          />
        </div>
        <div className="sm:col-span-2">
          <label className="label" htmlFor="report-reason">
            举报原因
          </label>
          <input
            id="report-reason"
            className="input"
            maxLength={100}
            placeholder="例如：言语辱骂、恶意拖延、疑似伙牌"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        <div className="sm:col-span-2">
          <label className="label" htmlFor="report-desc">
            补充说明（可选）
          </label>
          <textarea
            id="report-desc"
            className="textarea min-h-[80px] resize-y"
            maxLength={500}
            placeholder="描述具体情况，便于管理员核实"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>
        <div className="sm:col-span-2 flex justify-end">
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? '提交中…' : '提交举报'}
          </button>
        </div>
      </form>

      <div className="mt-4 border-t border-white/5 pt-3">
        {loading ? (
          <div className="py-4 text-center text-sm text-[var(--text-2)]">加载举报记录…</div>
        ) : reports.length === 0 ? (
          <div className="py-4 text-center text-xs text-[var(--text-2)]">暂无举报记录</div>
        ) : (
          <div className="space-y-2">
            {reports.map((r) => (
              <div key={r.id} className="rounded-xl border border-white/[0.06] bg-black/20 px-3.5 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={REPORT_STATUS_BADGE[r.status]}>{REPORT_STATUS_LABEL[r.status]}</span>
                  <span className="badge">{REPORT_TARGET_LABEL[r.targetType]}</span>
                  {r.targetId && <span className="font-mono text-xs text-[var(--gold)]">{r.targetId}</span>}
                  <span className="text-sm font-medium text-[var(--text-0)]">{r.reason}</span>
                  <span className="ml-auto text-[11px] text-[var(--text-2)]">
                    {formatDateTime(r.createdAt)}
                  </span>
                </div>
                {r.description && (
                  <p className="mt-1.5 text-xs leading-5 text-[var(--text-1)]">{r.description}</p>
                )}
                {r.status !== 'open' && (
                  <div className="mt-1.5 text-[11px] leading-5 text-[var(--text-2)]">
                    处理结果：{r.adminNote || REPORT_STATUS_LABEL[r.status]}
                    {r.handledAt ? `（${formatDateTime(r.handledAt)}）` : ''}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
