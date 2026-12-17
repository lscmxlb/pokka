import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { Activity, GameType, PublicUser, RoomBooking, RoomSummary } from '@poker/protocol';
import { api, errorMessage } from '../lib/api';
import { formatChips, formatDateTime, formatTime, phaseBadge } from '../lib/format';
import { useAuthStore } from '../store/auth';
import { useTableStore } from '../store/table';
import { pushToast } from '../store/toast';
import { Modal } from '../components/Modal';

const BLIND_PRESETS = [1, 2, 5, 10, 25, 50, 100, 200];
const MAX_PLAYERS_OPTIONS = [2, 3, 4, 5, 6, 7, 8, 9, 10];
const BLACKJACK_LIMIT_PRESETS = [
  { minBet: 10, maxBet: 200 },
  { minBet: 20, maxBet: 500 },
  { minBet: 50, maxBet: 1000 },
  { minBet: 100, maxBet: 2000 },
];
const TIMEOUT_OPTIONS = [15, 20, 30, 45, 60, 90, 120];
const BOOKING_DURATION_OPTIONS = [30, 60, 90, 120, 180, 240];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toLocalInput(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function nextBookingSlot(): string {
  const d = new Date(Date.now() + 5 * 60_000);
  d.setSeconds(0, 0);
  const rem = d.getMinutes() % 15;
  if (rem !== 0) d.setMinutes(d.getMinutes() + (15 - rem));
  return toLocalInput(d.getTime());
}

const BOOKING_STATUS_LABEL: Record<RoomBooking['status'], string> = {
  scheduled: '待开始',
  started: '已开始',
  cancelled: '已取消',
  expired: '已过期',
};

export function LobbyPage() {
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const rooms = useTableStore((s) => s.rooms);
  const bookingReminder = useTableStore((s) => s.bookingReminder);
  const clearBookingReminder = useTableStore((s) => s.clearBookingReminder);
  const navigate = useNavigate();

  const [announcement, setAnnouncement] = useState<{ text: string; enabled: boolean } | null>(null);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [bookings, setBookings] = useState<RoomBooking[]>([]);
  const [cancelingBookingId, setCancelingBookingId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [showBooking, setShowBooking] = useState(false);
  const [showJoin, setShowJoin] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RoomSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [gameFilter, setGameFilter] = useState<'all' | GameType>('all');

  const loadBookings = async () => {
    try {
      const res = await api<{ bookings: RoomBooking[] }>('/bookings');
      setBookings(res.bookings);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    }
  };

  useEffect(() => {
    let cancelled = false;
    api<{ rooms: RoomSummary[] }>('/rooms')
      .then((res) => {
        if (cancelled) return;
        useTableStore.setState({ rooms: res.rooms });
        setLoaded(true);
      })
      .catch((err) => {
        if (!cancelled) {
          setLoaded(true);
          pushToast(errorMessage(err), 'error');
        }
      });
    api<{ announcement: { text: string; enabled: boolean }; activities?: Activity[] }>('/settings')
      .then((res) => {
        if (cancelled) return;
        setAnnouncement(res.announcement);
        setActivities(res.activities ?? []);
      })
      .catch(() => {});
    api<{ user: PublicUser }>('/me')
      .then((res) => {
        if (!cancelled) setUser(res.user);
      })
      .catch(() => {});
    void loadBookings();
    return () => {
      cancelled = true;
    };
  }, [setUser]);

  useEffect(() => {
    if (bookingReminder) void loadBookings();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookingReminder]);

  const cancelBooking = async (id: string) => {
    setCancelingBookingId(id);
    try {
      await api(`/bookings/${id}`, { method: 'DELETE' });
      pushToast('预约已取消', 'success');
      await loadBookings();
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setCancelingBookingId(null);
    }
  };

  const sortedRooms = useMemo(() => {
    return [...rooms].sort((a, b) => {
      const aw = a.phase === 'waiting' ? 0 : 1;
      const bw = b.phase === 'waiting' ? 0 : 1;
      if (aw !== bw) return aw - bw;
      return b.createdAt - a.createdAt;
    });
  }, [rooms]);

  const filteredRooms = useMemo(
    () => (gameFilter === 'all' ? sortedRooms : sortedRooms.filter((r) => r.gameType === gameFilter)),
    [sortedRooms, gameFilter],
  );
  const holdemCount = rooms.filter((r) => r.gameType !== 'blackjack').length;
  const blackjackCount = rooms.filter((r) => r.gameType === 'blackjack').length;

  const submitJoinCode = (e: FormEvent) => {
    e.preventDefault();
    const code = joinCode.trim().toUpperCase();
    if (!code) {
      setJoinError('请输入房间号');
      return;
    }
    if (!/^[A-Z0-9]{4,12}$/.test(code)) {
      setJoinError('房间号格式不正确（字母与数字）');
      return;
    }
    setJoinError(null);
    setShowJoin(false);
    navigate(`/table/${code}`);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api(`/rooms/${deleteTarget.id}`, { method: 'DELETE' });
      pushToast('房间已关闭', 'success');
      setDeleteTarget(null);
      const res = await api<{ rooms: RoomSummary[] }>('/rooms');
      useTableStore.setState({ rooms: res.rooms });
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:py-8">
      {announcement?.enabled && announcement.text && (
        <div className="panel mb-6 flex items-start gap-3 px-4 py-3">
          <span className="badge badge-gold shrink-0">公告</span>
          <p className="text-sm leading-6 text-[var(--text-1)]">{announcement.text}</p>
        </div>
      )}

      {bookingReminder && (
        <div className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-[rgba(212,168,83,0.5)] bg-[var(--gold-soft)] px-4 py-3">
          <span className="badge badge-gold shrink-0">预约提醒</span>
          <p className="min-w-0 flex-1 text-sm leading-6 text-[#f0d9a6]">{bookingReminder.message}</p>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => navigate(`/table/${bookingReminder.roomId}`)}
          >
            进入牌桌
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={clearBookingReminder}>
            关闭
          </button>
        </div>
      )}

      {activities.length > 0 && (
        <div className="mb-6 grid gap-3 sm:grid-cols-2">
          {activities.map((activity) => (
            <div
              key={activity.id}
              className="panel border-[rgba(143,211,255,0.22)] bg-[linear-gradient(135deg,rgba(143,211,255,0.09),rgba(0,0,0,0.15))] px-4 py-3"
            >
              <div className="flex items-center gap-2">
                <span className="badge badge-blue shrink-0">活动</span>
                <span className="truncate text-sm font-semibold text-[var(--text-0)]">{activity.title}</span>
              </div>
              {activity.description && (
                <p className="mt-1.5 text-xs leading-5 text-[var(--text-1)]">{activity.description}</p>
              )}
              {(activity.startAt || activity.endAt) && (
                <div className="mt-1.5 text-[11px] text-[var(--text-2)]">
                  {activity.startAt ? formatDateTime(activity.startAt) : '即日起'} ~{' '}
                  {activity.endAt ? formatDateTime(activity.endAt) : '长期有效'}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-[0.04em] text-[var(--text-0)]">
            牌桌大厅 <span className="mx-1 text-[var(--gold)]">·</span>{' '}
            <span className="text-[var(--gold)]">{sortedRooms.length}</span> 桌在线
          </h1>
          <p className="mt-1 text-sm text-[var(--text-1)]">
            德州扑克与 21 点同桌牌局任你选择。公开牌桌入座后自动安排至少 3 名电脑陪玩，私密牌局输入房号与密码即可约好友开桌。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className="btn" onClick={() => setShowBooking(true)}>
            订房预约
          </button>
          <button type="button" className="btn" onClick={() => setShowJoin(true)}>
            输入房号加入
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setShowCreate(true)}>
            + 创建牌桌
          </button>
        </div>
      </div>

      {bookings.length > 0 && (
        <div className="panel mb-6 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-semibold text-[var(--text-0)]">我的订房预约</div>
              <p className="mt-0.5 text-xs text-[var(--text-2)]">
                预约到点后会自动创建牌桌并通过站内消息提醒你进入。
              </p>
            </div>
            <button type="button" className="btn btn-sm" onClick={() => setShowBooking(true)}>
              + 新建预约
            </button>
          </div>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            {bookings.map((booking) => (
              <div
                key={booking.id}
                className="rounded-xl border border-white/[0.06] bg-black/20 px-3.5 py-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-[var(--text-0)]">
                      {booking.title}
                    </div>
                    <div className="mt-0.5 text-xs text-[var(--text-2)]">
                      开始 {formatDateTime(booking.startAt)}
                    </div>
                  </div>
                  <span
                    className={`badge shrink-0 ${
                      booking.status === 'scheduled'
                        ? 'badge-gold'
                        : booking.status === 'started'
                          ? 'badge-green'
                          : ''
                    }`}
                  >
                    {BOOKING_STATUS_LABEL[booking.status]}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[var(--text-1)]">
                  <span>
                    盲注 {formatChips(booking.smallBlind)}/{formatChips(booking.bigBlind)}
                  </span>
                  <span>初始 {formatChips(booking.startingChips)}</span>
                  <span>{booking.maxPlayers} 人</span>
                  <span>{Math.round((booking.endAt - booking.startAt) / 60000)} 分钟</span>
                  {booking.isPrivate && <span>私密</span>}
                </div>
                <div className="mt-2.5 flex items-center justify-end gap-2">
                  {booking.status === 'scheduled' && (
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      disabled={cancelingBookingId === booking.id}
                      onClick={() => void cancelBooking(booking.id)}
                    >
                      {cancelingBookingId === booking.id ? '取消中…' : '取消预约'}
                    </button>
                  )}
                  {booking.status === 'started' && booking.roomId && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => navigate(`/table/${booking.roomId}`)}
                    >
                      进入牌桌 #{booking.roomId}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {(
          [
            ['all', `全部牌桌 ${sortedRooms.length}`],
            ['holdem', `德州扑克 ${holdemCount}`],
            ['blackjack', `21点 ${blackjackCount}`],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setGameFilter(value)}
            className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              gameFilter === value
                ? 'border-[var(--gold)] bg-[var(--gold-soft)] text-[var(--gold)]'
                : 'border-white/10 text-[var(--text-1)] hover:border-white/25 hover:text-[var(--text-0)]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {!loaded ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="panel h-[196px] animate-pulse opacity-60" />
          ))}
        </div>
      ) : filteredRooms.length === 0 ? (
        <div className="panel flex flex-col items-center justify-center gap-4 px-6 py-16 text-center">
          <div className="flex gap-2">
            <span className="pcard pcard-md pcard-back" />
            <span className="pcard pcard-md pcard-back" />
          </div>
          <div>
            <div className="text-base font-semibold text-[var(--text-0)]">暂无公开牌桌</div>
            <p className="mt-1 text-sm text-[var(--text-1)]">
              创建第一张牌桌，邀请好友输入房号或链接即可入座。
            </p>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => setShowCreate(true)}>
            + 创建牌桌
          </button>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filteredRooms.map((room) => {
            const badge = phaseBadge(room.phase);
            const isHost = user?.id === room.hostId;
            const full = room.playerCount >= room.maxPlayers;
            const isBlackjack = room.gameType === 'blackjack';
            return (
              <div
                key={room.id}
                className="panel flex flex-col p-4 transition-all duration-200 hover:border-[rgba(212,168,83,0.45)] hover:shadow-[0_16px_40px_rgba(0,0,0,0.45)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className={`badge ${isBlackjack ? 'badge-purple' : 'badge-gold'}`}>
                        {isBlackjack ? '21点' : '德州'}
                      </span>
                      <div className="truncate text-base font-semibold text-[var(--text-0)]">
                        {room.name}
                      </div>
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-xs text-[var(--text-2)]">
                      <span className="font-mono tracking-wider text-[var(--gold)]">
                        房号 {room.id}
                      </span>
                      <span>· 房主 {room.hostName}</span>
                    </div>
                  </div>
                  <span className={badge.cls}>{badge.label}</span>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2">
                  <InfoCell
                    label={isBlackjack ? '下注限额' : '盲注'}
                    value={
                      isBlackjack
                        ? `${formatChips(room.minBet)} ~ ${formatChips(room.maxBet)}`
                        : `${formatChips(room.smallBlind)} / ${formatChips(room.bigBlind)}`
                    }
                  />
                  <InfoCell label="初始筹码" value={formatChips(room.startingChips)} />
                  <InfoCell
                    label="人数"
                    value={`${room.playerCount} / ${room.maxPlayers}`}
                    highlight={full}
                  />
                  <InfoCell label="行动倒计时" value={`${room.turnTimeoutSec} 秒`} />
                </div>

                <div className="mt-4">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                    <div
                      className="h-full rounded-full bg-[linear-gradient(90deg,#c2953f,#e6c47a)] transition-all"
                      style={{
                        width: `${Math.min(100, (room.playerCount / Math.max(1, room.maxPlayers)) * 100)}%`,
                      }}
                    />
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-2)]">
                    {room.allowRebuy && <span className="badge !py-0">可补码</span>}
                    {room.botCount > 0 && (
                      <span className="badge badge-purple !py-0">电脑 {room.botCount}</span>
                    )}
                    <span>{formatTime(room.createdAt)} 创建</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {isHost && (
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => setDeleteTarget(room)}
                      >
                        关闭
                      </button>
                    )}
                    {room.kind === 'cash' && !room.isPrivate && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => navigate(`/table/${room.id}?spectate=1`)}
                        title="观战模式隐藏所有玩家底牌"
                      >
                        观战
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => navigate(`/table/${room.id}`)}
                    >
                      {isHost ? '进入' : full ? '已满 · 查看' : '加入'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {showJoin && (
        <Modal title="输入房号加入" onClose={() => setShowJoin(false)} widthClass="max-w-sm">
          <form onSubmit={submitJoinCode} className="space-y-4">
            <div>
              <label className="label" htmlFor="join-code">
                房间号
              </label>
              <input
                id="join-code"
                className="input text-center font-mono text-lg uppercase tracking-[0.3em]"
                placeholder="例如 AB3K9Z"
                maxLength={12}
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                autoFocus
              />
              <p className="mt-2 text-xs text-[var(--text-2)]">
                私密房间需在牌桌页输入房间密码；也可以直接粘贴好友的邀请链接。
              </p>
              {joinError && <div className="field-error mt-2">{joinError}</div>}
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn" onClick={() => setShowJoin(false)}>
                取消
              </button>
              <button type="submit" className="btn btn-primary">
                进入牌桌
              </button>
            </div>
          </form>
        </Modal>
      )}

      <footer className="mt-10 border-t border-[var(--line)] pt-4 pb-2 text-center text-[11px] leading-6 text-[var(--text-2)]">
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
          <Link to="/legal/terms" className="hover:text-[var(--gold)]">用户协议</Link>
          <Link to="/legal/privacy" className="hover:text-[var(--gold)]">隐私政策</Link>
          <Link to="/legal/anti-addiction" className="hover:text-[var(--gold)]">防沉迷与理性娱乐</Link>
          <Link to="/legal/minors" className="hover:text-[var(--gold)]">未成年人保护</Link>
          <Link to="/legal/anti-addiction" className="hover:text-[var(--gold)]">理性游戏 · 请勿沉迷</Link>
        </div>
        <p className="mt-1.5">
          Poker Hall 仅提供虚拟筹码娱乐体验，不支持任何形式的真钱充值、提现、兑换或抽水，未成年人禁止使用。
        </p>
      </footer>

      {showCreate && <CreateRoomModal onClose={() => setShowCreate(false)} />}

      {showBooking && (
        <BookingModal
          onClose={() => setShowBooking(false)}
          onCreated={() => {
            setShowBooking(false);
            void loadBookings();
          }}
        />
      )}

      {deleteTarget && (
        <Modal
          title="关闭牌桌"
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
                onClick={confirmDelete}
              >
                {deleting ? '关闭中…' : '确认关闭'}
              </button>
            </>
          }
        >
          <p className="text-sm leading-6 text-[var(--text-1)]">
            确认关闭牌桌「{deleteTarget.name}」？
            {deleteTarget.phase !== 'waiting'
              ? '当前牌局进行中，需等待本手结束后才能由房主关闭。'
              : '关闭后房间将从大厅移除，所有已入座玩家会自动结算返还筹码。'}
          </p>
        </Modal>
      )}
    </main>
  );
}

function InfoCell({
  label,
  value,
  highlight = false,
}: {
  label: string;
  value: string;
  highlight?: boolean;
}) {
  return (
    <div className="rounded-lg border border-white/[0.05] bg-black/20 px-2.5 py-2">
      <div className="text-[11px] text-[var(--text-2)]">{label}</div>
      <div
        className={`mt-0.5 text-sm font-semibold tabular-nums ${
          highlight ? 'text-[var(--danger)]' : 'text-[var(--text-0)]'
        }`}
      >
        {value}
      </div>
    </div>
  );
}

function BookingModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: () => void;
}) {
  const [title, setTitle] = useState('');
  const [startAt, setStartAt] = useState(nextBookingSlot);
  const [durationMin, setDurationMin] = useState(60);
  const [smallBlind, setSmallBlind] = useState(10);
  const [startingChips, setStartingChips] = useState(2000);
  const [maxPlayers, setMaxPlayers] = useState(6);
  const [turnTimeoutSec, setTurnTimeoutSec] = useState(30);
  const [allowRebuy, setAllowRebuy] = useState(true);
  const [isPrivate, setIsPrivate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const bigBlind = smallBlind * 2;
  const minChips = bigBlind * 20;

  const onSmallBlindChange = (sb: number) => {
    setSmallBlind(sb);
    if (startingChips < sb * 2 * 20) setStartingChips(sb * 2 * 20);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = title.trim();
    if (!trimmed) {
      setError('请填写预约名称');
      return;
    }
    const startMs = new Date(startAt).getTime();
    if (!Number.isFinite(startMs)) {
      setError('请选择有效的开始时间');
      return;
    }
    if (startMs < Date.now() - 1000) {
      setError('预约开始时间需晚于当前时间');
      return;
    }
    if (startingChips < minChips) {
      setError(`初始筹码不能低于 20 倍大盲（${formatChips(minChips)}）`);
      return;
    }
    setBusy(true);
    try {
      await api('/bookings', {
        method: 'POST',
        body: {
          title: trimmed,
          smallBlind,
          startingChips,
          maxPlayers,
          turnTimeoutSec,
          allowRebuy,
          isPrivate,
          startAt: startMs,
          endAt: startMs + durationMin * 60_000,
        },
      });
      pushToast(`预约已创建：${trimmed}`, 'success');
      onCreated();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="订房预约" onClose={onClose} widthClass="max-w-xl">
      <form onSubmit={submit} className="space-y-5">
        <div>
          <label className="label" htmlFor="booking-title">
            预约名称
          </label>
          <input
            id="booking-title"
            className="input"
            maxLength={30}
            placeholder="例如：周末好友局"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-[1.4fr_1fr]">
          <div>
            <label className="label" htmlFor="booking-start">
              开始时间
            </label>
            <input
              id="booking-start"
              type="datetime-local"
              className="input"
              value={startAt}
              onChange={(e) => setStartAt(e.target.value)}
            />
            <div className="mt-1 text-[11px] text-[var(--text-2)]">最多提前 7 天预约</div>
          </div>
          <div>
            <label className="label" htmlFor="booking-duration">
              预约时长
            </label>
            <select
              id="booking-duration"
              className="select"
              value={durationMin}
              onChange={(e) => setDurationMin(Number(e.target.value))}
            >
              {BOOKING_DURATION_OPTIONS.map((m) => (
                <option key={m} value={m}>
                  {m} 分钟
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <div className="label">盲注档位（小盲 / 大盲）</div>
          <div className="grid grid-cols-4 gap-2">
            {BLIND_PRESETS.map((sb) => (
              <button
                key={sb}
                type="button"
                onClick={() => onSmallBlindChange(sb)}
                className={`rounded-lg border px-2 py-2 text-[13px] tabular-nums transition-colors ${
                  smallBlind === sb
                    ? 'border-[var(--gold)] bg-[var(--gold-soft)] text-[var(--gold)]'
                    : 'border-white/10 text-[var(--text-1)] hover:border-white/25 hover:text-[var(--text-0)]'
                }`}
              >
                {formatChips(sb)} / {formatChips(sb * 2)}
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="label" htmlFor="booking-chips">
              初始筹码
            </label>
            <input
              id="booking-chips"
              type="number"
              className="input tabular-nums"
              min={minChips}
              max={200000}
              step={100}
              value={startingChips}
              onChange={(e) => setStartingChips(Math.floor(Number(e.target.value) || 0))}
            />
            <div className="mt-1 text-[11px] text-[var(--text-2)]">
              范围 {formatChips(minChips)} ~ 200,000
            </div>
          </div>
          <div>
            <label className="label" htmlFor="booking-max">
              人数上限
            </label>
            <select
              id="booking-max"
              className="select"
              value={maxPlayers}
              onChange={(e) => setMaxPlayers(Number(e.target.value))}
            >
              {MAX_PLAYERS_OPTIONS.filter((n) => isPrivate || n >= 4).map((n) => (
                <option key={n} value={n}>
                  {n} 人
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="booking-timeout">
              行动倒计时
            </label>
            <select
              id="booking-timeout"
              className="select"
              value={turnTimeoutSec}
              onChange={(e) => setTurnTimeoutSec(Number(e.target.value))}
            >
              {TIMEOUT_OPTIONS.map((n) => (
                <option key={n} value={n}>
                  {n} 秒
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap gap-x-6 gap-y-3">
          <label className="flex cursor-pointer items-center gap-2 text-sm text-[var(--text-1)]">
            <input
              type="checkbox"
              className="h-4 w-4 accent-[#d4a853]"
              checked={allowRebuy}
              onChange={(e) => setAllowRebuy(e.target.checked)}
            />
            允许牌局间隙补码
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-[var(--text-1)]">
            <input
              type="checkbox"
              className="h-4 w-4 accent-[#d4a853]"
              checked={isPrivate}
              onChange={(e) => {
                const next = e.target.checked;
                setIsPrivate(next);
                if (!next && maxPlayers < 4) setMaxPlayers(4);
              }}
            />
            私密牌桌（不显示在大厅）
          </label>
        </div>

        <div className="rounded-lg border border-white/[0.06] bg-black/20 px-3 py-2 text-xs leading-5 text-[var(--text-2)]">
          {isPrivate
            ? '私密牌桌不安排电脑陪玩。'
            : '公开牌桌入座后自动安排至少 3 名电脑陪玩，至少需要 4 个座位。'}
          <br />
          到点后系统会自动以你的名义创建牌桌，并通过站内消息提醒你进入；预约开始前可随时取消。
        </div>

        {error && <div className="field-error">{error}</div>}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="submit" className="btn btn-gold-fill" disabled={busy}>
            {busy ? '预约中…' : '确认预约'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function CreateRoomModal({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [gameType, setGameType] = useState<GameType>('holdem');
  const [name, setName] = useState('');
  const [smallBlind, setSmallBlind] = useState(10);
  const [minBet, setMinBet] = useState(10);
  const [maxBet, setMaxBet] = useState(200);
  const [startingChips, setStartingChips] = useState(2000);
  const [maxPlayers, setMaxPlayers] = useState(6);
  const [turnTimeoutSec, setTurnTimeoutSec] = useState(30);
  const [allowRebuy, setAllowRebuy] = useState(true);
  const [isPrivate, setIsPrivate] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const isBlackjack = gameType === 'blackjack';
  const bigBlind = smallBlind * 2;
  const minChips = isBlackjack ? maxBet : bigBlind * 20;

  const onSmallBlindChange = (sb: number) => {
    setSmallBlind(sb);
    if (startingChips < sb * 2 * 20) setStartingChips(sb * 2 * 20);
  };

  const onLimitChange = (nextMin: number, nextMax: number) => {
    setMinBet(nextMin);
    setMaxBet(nextMax);
    if (startingChips < nextMax) setStartingChips(Math.max(2000, nextMax * 4));
    else if (startingChips < nextMax * 2) setStartingChips(Math.max(2000, nextMax * 4));
  };

  const switchGame = (next: GameType) => {
    setGameType(next);
    setError(null);
    if (next === 'blackjack') {
      if (!MAX_PLAYERS_OPTIONS.includes(maxPlayers) || maxPlayers > 7) setMaxPlayers(6);
      setStartingChips((v) => Math.max(2000, maxBet * 4, v));
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (isBlackjack) {
      if (!Number.isInteger(minBet) || minBet < 1 || !Number.isInteger(maxBet) || maxBet < minBet) {
        setError('请设置有效的最低与最高下注限额');
        return;
      }
      if (startingChips < maxBet) {
        setError(`初始筹码不能低于最高下注（${formatChips(maxBet)}）`);
        return;
      }
    } else if (startingChips < minChips) {
      setError(`初始筹码不能低于 20 倍大盲（${formatChips(minChips)}）`);
      return;
    }
    if (startingChips > 200000) {
      setError('初始筹码不能超过 200,000');
      return;
    }
    if (!isBlackjack && maxPlayers < 4 && !isPrivate) {
      setError('公开牌桌至少需要 4 个座位');
      return;
    }
    if (isBlackjack && maxPlayers > 7) {
      setError('21点牌桌最多 7 人');
      return;
    }
    if (isPrivate && password.trim() && (password.trim().length < 4 || password.trim().length > 32)) {
      setError('房间密码长度需为 4-32 位');
      return;
    }
    setBusy(true);
    try {
      const body = isBlackjack
        ? {
            name: name.trim() || undefined,
            gameType: 'blackjack',
            minBet,
            maxBet,
            startingChips,
            maxPlayers,
            turnTimeoutSec,
            allowRebuy,
            isPrivate,
            password: isPrivate && password.trim() ? password.trim() : undefined,
          }
        : {
            name: name.trim() || undefined,
            gameType: 'holdem',
            smallBlind,
            bigBlind,
            startingChips,
            maxPlayers,
            turnTimeoutSec,
            allowRebuy,
            isPrivate,
            password: isPrivate && password.trim() ? password.trim() : undefined,
          };
      const res = await api<{ room: RoomSummary }>('/rooms', { method: 'POST', body });
      pushToast(`牌桌已创建，房号 ${res.room.id}`, 'success');
      navigate(`/table/${res.room.id}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="创建牌桌" onClose={onClose} widthClass="max-w-xl">
      <form onSubmit={submit} className="space-y-5">
        <div>
          <div className="label">游戏类型</div>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                ['holdem', '德州扑克', '经典多人牌桌 · 盲注与公共牌'],
                ['blackjack', '21点', '美女荷官发牌 · 与庄家比点数'],
              ] as const
            ).map(([value, title, desc]) => (
              <button
                key={value}
                type="button"
                onClick={() => switchGame(value)}
                className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${
                  gameType === value
                    ? 'border-[var(--gold)] bg-[var(--gold-soft)]'
                    : 'border-white/10 hover:border-white/25'
                }`}
              >
                <div className={`text-sm font-semibold ${gameType === value ? 'text-[var(--gold)]' : 'text-[var(--text-0)]'}`}>
                  {title}
                </div>
                <div className="mt-0.5 text-[11px] leading-4 text-[var(--text-2)]">{desc}</div>
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="label" htmlFor="create-name">
            牌桌名称（可选）
          </label>
          <input
            id="create-name"
            className="input"
            maxLength={24}
            placeholder={isBlackjack ? '留空则使用「你的昵称的21点牌桌」' : '留空则使用「你的昵称的牌桌」'}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>

        {isBlackjack ? (
          <div>
            <div className="label">下注限额（最低 / 最高）</div>
            <div className="grid grid-cols-4 gap-2">
              {BLACKJACK_LIMIT_PRESETS.map((preset) => (
                <button
                  key={`${preset.minBet}-${preset.maxBet}`}
                  type="button"
                  onClick={() => onLimitChange(preset.minBet, preset.maxBet)}
                  className={`rounded-lg border px-2 py-2 text-[13px] tabular-nums transition-colors ${
                    minBet === preset.minBet && maxBet === preset.maxBet
                      ? 'border-[var(--gold)] bg-[var(--gold-soft)] text-[var(--gold)]'
                      : 'border-white/10 text-[var(--text-1)] hover:border-white/25 hover:text-[var(--text-0)]'
                  }`}
                >
                  {formatChips(preset.minBet)} ~ {formatChips(preset.maxBet)}
                </button>
              ))}
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <div>
                <label className="label" htmlFor="create-minbet">最低下注</label>
                <input
                  id="create-minbet"
                  type="number"
                  className="input tabular-nums"
                  min={1}
                  step={1}
                  value={minBet}
                  onChange={(e) => setMinBet(Math.max(1, Math.floor(Number(e.target.value) || 0)))}
                />
              </div>
              <div>
                <label className="label" htmlFor="create-maxbet">最高下注</label>
                <input
                  id="create-maxbet"
                  type="number"
                  className="input tabular-nums"
                  min={minBet}
                  step={1}
                  value={maxBet}
                  onChange={(e) => setMaxBet(Math.max(1, Math.floor(Number(e.target.value) || 0)))}
                />
              </div>
            </div>
          </div>
        ) : (
          <div>
            <div className="label">盲注档位（小盲 / 大盲）</div>
            <div className="grid grid-cols-4 gap-2">
              {BLIND_PRESETS.map((sb) => (
                <button
                  key={sb}
                  type="button"
                  onClick={() => onSmallBlindChange(sb)}
                  className={`rounded-lg border px-2 py-2 text-[13px] tabular-nums transition-colors ${
                    smallBlind === sb
                      ? 'border-[var(--gold)] bg-[var(--gold-soft)] text-[var(--gold)]'
                      : 'border-white/10 text-[var(--text-1)] hover:border-white/25 hover:text-[var(--text-0)]'
                  }`}
                >
                  {formatChips(sb)} / {formatChips(sb * 2)}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="label" htmlFor="create-chips">
              初始筹码
            </label>
            <input
              id="create-chips"
              type="number"
              className="input tabular-nums"
              min={minChips}
              max={200000}
              step={100}
              value={startingChips}
              onChange={(e) => setStartingChips(Math.floor(Number(e.target.value) || 0))}
            />
            <div className="mt-1 text-[11px] text-[var(--text-2)]">
              范围 {formatChips(minChips)} ~ 200,000
            </div>
          </div>
          <div>
            <label className="label" htmlFor="create-max">
              人数上限
            </label>
            <select
              id="create-max"
              className="select"
              value={maxPlayers}
              onChange={(e) => setMaxPlayers(Number(e.target.value))}
            >
              {MAX_PLAYERS_OPTIONS.filter((n) => (isBlackjack ? n <= 7 : true))
                .filter((n) => isPrivate || n >= 4)
                .map((n) => (
                  <option key={n} value={n}>
                    {n} 人{n === 7 && isBlackjack ? '（满座 7 人）' : ''}
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="create-timeout">
              行动倒计时
            </label>
            <select
              id="create-timeout"
              className="select"
              value={turnTimeoutSec}
              onChange={(e) => setTurnTimeoutSec(Number(e.target.value))}
            >
              {TIMEOUT_OPTIONS.map((n) => (
                <option key={n} value={n}>
                  {n} 秒
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap gap-x-6 gap-y-3">
          <label className="flex cursor-pointer items-center gap-2 text-sm text-[var(--text-1)]">
            <input
              type="checkbox"
              className="h-4 w-4 accent-[#d4a853]"
              checked={allowRebuy}
              onChange={(e) => setAllowRebuy(e.target.checked)}
            />
            允许牌局间隙补码至初始筹码
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-[var(--text-1)]">
            <input
              type="checkbox"
              className="h-4 w-4 accent-[#d4a853]"
              checked={isPrivate}
              onChange={(e) => {
                const next = e.target.checked;
                setIsPrivate(next);
                if (!next && maxPlayers < 4) setMaxPlayers(4);
              }}
            />
            私密房间（不显示在大厅）
          </label>
        </div>

        <div className="rounded-lg border border-white/[0.06] bg-black/20 px-3 py-2 text-xs leading-5 text-[var(--text-2)]">
          {isPrivate
            ? '私密房间不安排电脑陪玩，适合好友约局（21点支持 2-7 人围坐，各自与荷官比点数）。'
            : '公开牌桌入座后自动安排至少 3 名电脑陪玩，至少需要 4 个座位；电脑筹码不计入玩家资产、积分与排行。'}
        </div>

        {isPrivate && (
          <div className="fade-in">
            <label className="label" htmlFor="create-password">
              房间密码（可选，4-32 位）
            </label>
            <input
              id="create-password"
              type="text"
              className="input"
              maxLength={32}
              placeholder="留空表示知道房号即可进入"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
        )}

        {error && <div className="field-error">{error}</div>}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="submit" className="btn btn-gold-fill" disabled={busy}>
            {busy ? '创建中…' : '创建并进入牌桌'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
