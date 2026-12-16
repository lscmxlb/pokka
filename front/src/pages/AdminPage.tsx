import { useEffect, useState, type FormEvent } from 'react';
import type {
  AdminDashboard,
  AdminUserRow,
  HandDetail,
  RoomSummary,
} from '@poker/protocol';
import { api, errorMessage } from '../lib/api';
import {
  formatChips,
  formatDateTime,
  formatSigned,
  phaseBadge,
} from '../lib/format';
import { useAuthStore } from '../store/auth';
import { pushToast } from '../store/toast';
import { Modal } from '../components/Modal';
import { CardsRow } from '../components/PlayingCard';
import { HandDetailView } from '../components/HandDetailView';
import { AdminItemsTab, AdminPointsTab, AdminRankingsTab } from './AdminGrowthTabs';
import {
  AdminActivitiesTab,
  AdminBookingsTab,
  AdminReportsTab,
  AdminRiskTab,
  AdminTournamentsTab,
  AdminTrendChart,
} from './AdminOpsTabs';

const TABS = [
  { key: 'overview', label: '数据看板' },
  { key: 'users', label: '用户' },
  { key: 'rooms', label: '房间' },
  { key: 'hands', label: '手牌' },
  { key: 'points', label: '积分等级' },
  { key: 'items', label: '道具' },
  { key: 'rankings', label: '排行榜' },
  { key: 'bookings', label: '预约' },
  { key: 'tournaments', label: '锦标赛' },
  { key: 'reports', label: '举报工单' },
  { key: 'activities', label: '运营活动' },
  { key: 'risk', label: '风控' },
  { key: 'settings', label: '配置' },
] as const;

type TabKey = (typeof TABS)[number]['key'];

export function AdminPage() {
  const user = useAuthStore((s) => s.user);
  const [tab, setTab] = useState<TabKey>('overview');

  if (user?.role !== 'admin') {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10">
        <div className="panel p-8 text-center">
          <div className="text-3xl text-[var(--danger)]">⛔</div>
          <h1 className="mt-3 text-lg font-semibold">需要管理员权限</h1>
          <p className="mt-2 text-sm text-[var(--text-1)]">
            当前账号无权访问管理后台。管理员邮箱命中服务端 ADMIN_IDENTIFIERS 白名单后自动获得权限。
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:py-8">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-[0.04em]">管理后台</h1>
          <p className="mt-1 text-sm text-[var(--text-1)]">
            平台数据看板、用户封禁、房间监管、手牌审计、积分等级、道具、排行榜、预约、锦标赛、举报工单、运营活动、风控与公告配置。
          </p>
        </div>
        <span className="badge badge-purple">管理员：{user.displayName}</span>
      </div>

      <div className="scroll-thin mb-4 flex gap-1 overflow-x-auto rounded-xl border border-[var(--line)] bg-black/25 p-1">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`shrink-0 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
              tab === t.key
                ? 'bg-[var(--gold-soft)] text-[var(--gold)]'
                : 'text-[var(--text-1)] hover:text-[var(--text-0)]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && <OverviewTab />}
      {tab === 'users' && <UsersTab />}
      {tab === 'rooms' && <RoomsTab />}
      {tab === 'hands' && <HandsTab />}
      {tab === 'points' && <AdminPointsTab />}
      {tab === 'items' && <AdminItemsTab />}
      {tab === 'rankings' && <AdminRankingsTab />}
      {tab === 'bookings' && <AdminBookingsTab />}
      {tab === 'tournaments' && <AdminTournamentsTab />}
      {tab === 'reports' && <AdminReportsTab />}
      {tab === 'activities' && <AdminActivitiesTab />}
      {tab === 'risk' && <AdminRiskTab />}
      {tab === 'settings' && <SettingsTab />}
    </main>
  );
}

function OverviewTab() {
  const [data, setData] = useState<AdminDashboard | null>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      setData(await api<AdminDashboard>('/admin/dashboard'));
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const cards = [
    { label: '用户总数', value: data?.users, hint: `其中游客 ${data?.guests ?? 0}` },
    { label: '开放房间', value: data?.rooms, hint: '当前内存中的活跃房间' },
    { label: '已完成手牌', value: data?.hands, hint: '已结算并入库的手数' },
    { label: '在线连接', value: data?.onlineSockets, hint: 'Socket.IO 实时连接数' },
    { label: '俱乐部数量', value: data?.clubs, hint: '已创建的俱乐部总数' },
    { label: '待开始预约', value: data?.scheduledBookings, hint: '尚未到点的订房预约' },
    { label: '待处理举报', value: data?.openReports, hint: '等待管理员处理的举报工单' },
    { label: '生效活动', value: data?.activities, hint: '当前启用且在有效期内的活动' },
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <span className="text-sm text-[var(--text-2)]">实时数据看板与近 7 日趋势</span>
        <button type="button" className="btn btn-sm" onClick={() => void load()} disabled={loading}>
          {loading ? '刷新中…' : '刷新数据'}
        </button>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((c) => (
          <div key={c.label} className="panel p-5">
            <div className="text-xs tracking-wider text-[var(--text-2)]">{c.label}</div>
            <div className="mt-2 text-3xl font-bold tabular-nums text-[var(--gold)]">
              {loading && !data ? '…' : formatChips(c.value ?? 0)}
            </div>
            <div className="mt-1.5 text-[11px] text-[var(--text-2)]">{c.hint}</div>
          </div>
        ))}
      </div>
      <AdminTrendChart trends={data?.trends ?? []} />
      <div className="panel p-5 text-xs leading-6 text-[var(--text-2)]">
        <div>· 封禁用户会立即断开其在线连接并被移出当前牌桌；解封后可重新登录。</div>
        <div>· 强制关闭房间会自动结算并返还房内所有玩家的剩余筹码。</div>
        <div>· 公告配置保存后，玩家刷新大厅或重新进入时即可看到最新公告。</div>
        <div>· 趋势数据按服务器数据库日期统计最近 7 天，钱包流水为每日绝对变动之和。</div>
      </div>
    </div>
  );
}

function UsersTab() {
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState('');
  const [loading, setLoading] = useState(false);
  const [target, setTarget] = useState<{ user: AdminUserRow; action: 'ban' | 'unban' } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async (q: string) => {
    setLoading(true);
    try {
      const res = await api<{ users: AdminUserRow[] }>(
        `/admin/users${q ? `?search=${encodeURIComponent(q)}` : ''}`,
      );
      setUsers(res.users);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load('');
  }, []);

  const submitSearch = (e: FormEvent) => {
    e.preventDefault();
    setApplied(search.trim());
    void load(search.trim());
  };

  const confirmAction = async () => {
    if (!target) return;
    setBusy(true);
    try {
      await api(`/admin/users/${target.user.id}/${target.action}`, { method: 'POST' });
      pushToast(target.action === 'ban' ? '用户已封禁并断开在线连接' : '用户已解封', 'success');
      setTarget(null);
      await load(applied);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <form onSubmit={submitSearch} className="flex flex-wrap gap-2">
        <input
          className="input max-w-xs flex-1"
          placeholder="按昵称 / 邮箱 / 手机号 / 用户ID 搜索"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button type="submit" className="btn btn-primary" disabled={loading}>
          搜索
        </button>
      </form>

      <div className="panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] text-sm">
            <thead>
              <tr className="border-b border-white/5 text-left text-[11px] tracking-wider text-[var(--text-2)]">
                <th className="px-4 py-2.5 font-normal">昵称 / ID</th>
                <th className="px-4 py-2.5 font-normal">标识</th>
                <th className="px-4 py-2.5 font-normal">类型 / 角色</th>
                <th className="px-4 py-2.5 text-right font-normal">余额</th>
                <th className="px-4 py-2.5 font-normal">状态</th>
                <th className="px-4 py-2.5 text-right font-normal">操作</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className="table-row-hover border-b border-white/5 last:border-b-0">
                  <td className="px-4 py-3">
                    <div className="font-medium text-[var(--text-0)]">{u.displayName}</div>
                    <div className="mt-0.5 font-mono text-[10px] text-[var(--text-2)]">{u.id}</div>
                  </td>
                  <td className="px-4 py-3 text-xs text-[var(--text-1)]">{u.identifier ?? '—'}</td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      <span className="badge">{u.kind === 'guest' ? '游客' : '注册'}</span>
                      {u.role === 'admin' && <span className="badge badge-purple">管理员</span>}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-[var(--text-1)]">
                    {formatChips(u.balance)}
                  </td>
                  <td className="px-4 py-3">
                    {u.banned ? (
                      <span className="badge badge-red">已封禁</span>
                    ) : (
                      <span className="badge badge-green">正常</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      className={`btn btn-sm ${u.banned ? 'btn-success' : 'btn-danger'}`}
                      onClick={() => setTarget({ user: u, action: u.banned ? 'unban' : 'ban' })}
                    >
                      {u.banned ? '解封' : '封禁'}
                    </button>
                  </td>
                </tr>
              ))}
              {!loading && users.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-sm text-[var(--text-2)]">
                    未找到匹配用户
                  </td>
                </tr>
              )}
              {loading && (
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

      {target && (
        <Modal
          title={target.action === 'ban' ? '封禁用户' : '解封用户'}
          onClose={() => setTarget(null)}
          widthClass="max-w-sm"
          footer={
            <>
              <button type="button" className="btn" onClick={() => setTarget(null)}>
                取消
              </button>
              <button
                type="button"
                className={`btn ${target.action === 'ban' ? 'btn-danger' : 'btn-success'}`}
                disabled={busy}
                onClick={confirmAction}
              >
                {busy ? '处理中…' : '确认'}
              </button>
            </>
          }
        >
          <p className="text-sm leading-6 text-[var(--text-1)]">
            {target.action === 'ban'
              ? `确认封禁「${target.user.displayName}」？封禁后其在线连接会立即断开，且禁止登录和入座。`
              : `确认解封「${target.user.displayName}」？解封后该用户可重新登录游戏。`}
          </p>
        </Modal>
      )}
    </div>
  );
}

function RoomsTab() {
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [closeTarget, setCloseTarget] = useState<RoomSummary | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api<{ rooms: RoomSummary[] }>('/admin/rooms');
      setRooms(res.rooms);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const confirmClose = async () => {
    if (!closeTarget) return;
    setBusy(true);
    try {
      await api(`/admin/rooms/${closeTarget.id}/close`, { method: 'POST' });
      pushToast(`房间 ${closeTarget.id} 已强制关闭并完成结算`, 'success');
      setCloseTarget(null);
      await load();
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-sm text-[var(--text-2)]">
          当前开放房间 {rooms.length} 个（含私密房间）
        </span>
        <button type="button" className="btn btn-sm" onClick={() => void load()} disabled={loading}>
          {loading ? '刷新中…' : '刷新'}
        </button>
      </div>
      <div className="panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-white/5 text-left text-[11px] tracking-wider text-[var(--text-2)]">
                <th className="px-4 py-2.5 font-normal">房间</th>
                <th className="px-4 py-2.5 font-normal">房主</th>
                <th className="px-4 py-2.5 font-normal">盲注 / 初始</th>
                <th className="px-4 py-2.5 font-normal">人数</th>
                <th className="px-4 py-2.5 font-normal">状态</th>
                <th className="px-4 py-2.5 font-normal">创建时间</th>
                <th className="px-4 py-2.5 text-right font-normal">操作</th>
              </tr>
            </thead>
            <tbody>
              {rooms.map((r) => {
                const badge = phaseBadge(r.phase);
                return (
                  <tr key={r.id} className="table-row-hover border-b border-white/5 last:border-b-0">
                    <td className="px-4 py-3">
                      <div className="font-medium text-[var(--text-0)]">
                        {r.name}
                        {r.isPrivate && <span className="badge ml-1.5">私密</span>}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-[var(--gold)]">#{r.id}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-[var(--text-1)]">{r.hostName}</td>
                    <td className="px-4 py-3 text-xs tabular-nums text-[var(--text-1)]">
                      {formatChips(r.smallBlind)}/{formatChips(r.bigBlind)} · 带入{' '}
                      {formatChips(r.startingChips)}
                    </td>
                    <td className="px-4 py-3 text-xs tabular-nums text-[var(--text-1)]">
                      {r.playerCount}/{r.maxPlayers}
                    </td>
                    <td className="px-4 py-3">
                      <span className={badge.cls}>{badge.label}</span>
                    </td>
                    <td className="px-4 py-3 text-xs tabular-nums text-[var(--text-2)]">
                      {formatDateTime(r.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => setCloseTarget(r)}
                      >
                        强制关闭
                      </button>
                    </td>
                  </tr>
                );
              })}
              {!loading && rooms.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm text-[var(--text-2)]">
                    当前没有开放中的房间
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {closeTarget && (
        <Modal
          title="强制关闭房间"
          onClose={() => setCloseTarget(null)}
          widthClass="max-w-sm"
          footer={
            <>
              <button type="button" className="btn" onClick={() => setCloseTarget(null)}>
                取消
              </button>
              <button type="button" className="btn btn-danger" disabled={busy} onClick={confirmClose}>
                {busy ? '关闭中…' : '确认强制关闭'}
              </button>
            </>
          }
        >
          <p className="text-sm leading-6 text-[var(--text-1)]">
            确认强制关闭房间「{closeTarget.name}」？房内所有玩家将收到踢出通知并自动结算返还筹码，进行中的手牌不会计入历史。
          </p>
        </Modal>
      )}
    </div>
  );
}

interface AdminHandRow {
  id: number;
  roomId: string;
  roomName: string;
  handNumber: number;
  communityCards: string[];
  message: string;
  players?: Array<{ name?: string; userId?: string; delta?: number }>;
  playedAt: number;
}

function HandsTab() {
  const [hands, setHands] = useState<AdminHandRow[]>([]);
  const [roomFilter, setRoomFilter] = useState('');
  const [applied, setApplied] = useState('');
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<HandDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const load = async (roomId: string) => {
    setLoading(true);
    try {
      const res = await api<{ hands: AdminHandRow[] }>(
        `/admin/hands${roomId ? `?roomId=${encodeURIComponent(roomId)}` : ''}`,
      );
      setHands(res.hands);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load('');
  }, []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const v = roomFilter.trim().toUpperCase();
    setApplied(v);
    void load(v);
  };

  const openDetail = async (id: number) => {
    setDetailLoading(true);
    try {
      const res = await api<{ hand: HandDetail }>(`/history/${id}`);
      setDetail(res.hand);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setDetailLoading(false);
    }
  };

  return (
    <div className="space-y-3">
      <form onSubmit={submit} className="flex flex-wrap gap-2">
        <input
          className="input max-w-[220px] flex-1 font-mono uppercase"
          placeholder="按房间号筛选，如 AB3K9Z"
          value={roomFilter}
          onChange={(e) => setRoomFilter(e.target.value.toUpperCase())}
        />
        <button type="submit" className="btn btn-primary" disabled={loading}>
          筛选
        </button>
        {applied && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setRoomFilter('');
              setApplied('');
              void load('');
            }}
          >
            清除筛选
          </button>
        )}
      </form>

      <div className="panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-white/5 text-left text-[11px] tracking-wider text-[var(--text-2)]">
                <th className="px-4 py-2.5 font-normal">时间</th>
                <th className="px-4 py-2.5 font-normal">房间</th>
                <th className="px-4 py-2.5 font-normal">手号</th>
                <th className="px-4 py-2.5 font-normal">公共牌</th>
                <th className="px-4 py-2.5 font-normal">结果</th>
                <th className="px-4 py-2.5 text-right font-normal">操作</th>
              </tr>
            </thead>
            <tbody>
              {hands.map((h) => (
                <tr key={h.id} className="table-row-hover border-b border-white/5 last:border-b-0">
                  <td className="px-4 py-3 text-xs tabular-nums text-[var(--text-2)]">
                    {formatDateTime(h.playedAt)}
                  </td>
                  <td className="px-4 py-3">
                    <div className="text-xs font-medium text-[var(--text-0)]">{h.roomName}</div>
                    <div className="font-mono text-[11px] text-[var(--gold)]">#{h.roomId}</div>
                  </td>
                  <td className="px-4 py-3 text-xs tabular-nums text-[var(--text-1)]">
                    第 {h.handNumber} 手
                  </td>
                  <td className="px-4 py-3">
                    <CardsRow cards={h.communityCards} size="xs" max={5} />
                  </td>
                  <td className="max-w-[220px] px-4 py-3 text-xs leading-5 text-[var(--text-1)]">
                    <div className="truncate" title={h.message}>
                      {h.message}
                    </div>
                    {h.players && h.players.length > 0 && (
                      <div className="mt-0.5 truncate text-[11px] text-[var(--text-2)]">
                        {h.players
                          .map((p) => `${p.name ?? '玩家'} ${formatSigned(p.delta ?? 0)}`)
                          .join(' / ')}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={detailLoading}
                      onClick={() => void openDetail(h.id)}
                    >
                      查看详情
                    </button>
                  </td>
                </tr>
              ))}
              {!loading && hands.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-sm text-[var(--text-2)]">
                    {applied ? `房间 #${applied} 暂无手牌记录` : '暂无手牌记录'}
                  </td>
                </tr>
              )}
              {loading && (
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
          title={`手牌详情 · ${detail.roomName} 第 ${detail.handNumber} 手`}
          onClose={() => setDetail(null)}
          widthClass="max-w-3xl"
        >
          <HandDetailView hand={detail} viewerId={null} />
        </Modal>
      )}
    </div>
  );
}

function SettingsTab() {
  const [text, setText] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api<{ announcement: { text: string; enabled: boolean } }>('/admin/settings')
      .then((res) => {
        if (cancelled) return;
        setText(res.announcement.text);
        setEnabled(res.announcement.enabled);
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

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (text.length > 500) {
      pushToast('公告最多 500 字', 'error');
      return;
    }
    setSaving(true);
    try {
      await api('/admin/settings', {
        method: 'PUT',
        body: { announcement: { text: text.trim(), enabled } },
      });
      pushToast('公告配置已保存', 'success');
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="panel max-w-2xl space-y-4 p-5">
      <div>
        <h2 className="text-base font-semibold text-[var(--text-0)]">大厅公告</h2>
        <p className="mt-1 text-xs text-[var(--text-2)]">
          启用后显示在玩家大厅顶部；玩家刷新大厅或重新进入大厅时拉取最新公告。
        </p>
      </div>
      {loading ? (
        <div className="py-6 text-sm text-[var(--text-2)]">加载中…</div>
      ) : (
        <>
          <div>
            <label className="label" htmlFor="announcement-text">
              公告内容（最多 500 字）
            </label>
            <textarea
              id="announcement-text"
              className="textarea min-h-[120px] resize-y"
              maxLength={500}
              placeholder="例如：欢迎来到 Poker Hall，本平台仅使用虚拟筹码，禁止任何形式的真钱交易。"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <div className="mt-1 text-right text-[11px] text-[var(--text-2)]">
              {text.length} / 500
            </div>
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-[var(--text-1)]">
            <input
              type="checkbox"
              className="h-4 w-4 accent-[#d4a853]"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            启用公告展示
          </label>
          <button type="submit" className="btn btn-gold-fill" disabled={saving}>
            {saving ? '保存中…' : '保存公告配置'}
          </button>
        </>
      )}
    </form>
  );
}
