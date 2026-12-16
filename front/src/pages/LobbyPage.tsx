import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import type { PublicUser, RoomSummary } from '@poker/protocol';
import { api, errorMessage } from '../lib/api';
import { formatChips, formatTime, phaseBadge } from '../lib/format';
import { useAuthStore } from '../store/auth';
import { useTableStore } from '../store/table';
import { pushToast } from '../store/toast';
import { Modal } from '../components/Modal';

const BLIND_PRESETS = [1, 2, 5, 10, 25, 50, 100, 200];
const MAX_PLAYERS_OPTIONS = [2, 3, 4, 5, 6, 7, 8, 9, 10];
const TIMEOUT_OPTIONS = [15, 20, 30, 45, 60, 90, 120];

export function LobbyPage() {
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const rooms = useTableStore((s) => s.rooms);
  const navigate = useNavigate();

  const [announcement, setAnnouncement] = useState<{ text: string; enabled: boolean } | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [showJoin, setShowJoin] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RoomSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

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
    api<{ announcement: { text: string; enabled: boolean } }>('/settings')
      .then((res) => {
        if (!cancelled) setAnnouncement(res.announcement);
      })
      .catch(() => {});
    api<{ user: PublicUser }>('/me')
      .then((res) => {
        if (!cancelled) setUser(res.user);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [setUser]);

  const sortedRooms = useMemo(() => {
    return [...rooms].sort((a, b) => {
      const aw = a.phase === 'waiting' ? 0 : 1;
      const bw = b.phase === 'waiting' ? 0 : 1;
      if (aw !== bw) return aw - bw;
      return b.createdAt - a.createdAt;
    });
  }, [rooms]);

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

      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-[0.04em] text-[var(--text-0)]">
            牌桌大厅 <span className="mx-1 text-[var(--gold)]">·</span>{' '}
            <span className="text-[var(--gold)]">{sortedRooms.length}</span> 桌在线
          </h1>
          <p className="mt-1 text-sm text-[var(--text-1)]">
            选择公开牌桌加入，或用好友分享的房号进入私密牌局。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className="btn" onClick={() => setShowJoin(true)}>
            输入房号加入
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setShowCreate(true)}>
            + 创建牌桌
          </button>
        </div>
      </div>

      {!loaded ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="panel h-[196px] animate-pulse opacity-60" />
          ))}
        </div>
      ) : sortedRooms.length === 0 ? (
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
          {sortedRooms.map((room) => {
            const badge = phaseBadge(room.phase);
            const isHost = user?.id === room.hostId;
            const full = room.playerCount >= room.maxPlayers;
            return (
              <div
                key={room.id}
                className="panel flex flex-col p-4 transition-all duration-200 hover:border-[rgba(212,168,83,0.45)] hover:shadow-[0_16px_40px_rgba(0,0,0,0.45)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-base font-semibold text-[var(--text-0)]">
                      {room.name}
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
                  <InfoCell label="盲注" value={`${formatChips(room.smallBlind)} / ${formatChips(room.bigBlind)}`} />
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
                    <span>{formatTime(room.createdAt)} 创建</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {isHost && (
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => setDeleteTarget(room)}
                      >
                        关闭
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => navigate(`/table/${room.id}`)}
                    >
                      {isHost ? '进入' : full ? '观战 / 入座' : '加入'}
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

      {showCreate && <CreateRoomModal onClose={() => setShowCreate(false)} />}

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

function CreateRoomModal({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [smallBlind, setSmallBlind] = useState(10);
  const [startingChips, setStartingChips] = useState(2000);
  const [maxPlayers, setMaxPlayers] = useState(6);
  const [turnTimeoutSec, setTurnTimeoutSec] = useState(30);
  const [allowRebuy, setAllowRebuy] = useState(true);
  const [isPrivate, setIsPrivate] = useState(false);
  const [password, setPassword] = useState('');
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
    if (startingChips < minChips) {
      setError(`初始筹码不能低于 20 倍大盲（${formatChips(minChips)}）`);
      return;
    }
    if (startingChips > 200000) {
      setError('初始筹码不能超过 200,000');
      return;
    }
    if (isPrivate && password.trim() && (password.trim().length < 4 || password.trim().length > 32)) {
      setError('房间密码长度需为 4-32 位');
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ room: RoomSummary }>('/rooms', {
        method: 'POST',
        body: {
          name: name.trim() || undefined,
          smallBlind,
          bigBlind,
          startingChips,
          maxPlayers,
          turnTimeoutSec,
          allowRebuy,
          isPrivate,
          password: isPrivate && password.trim() ? password.trim() : undefined,
        },
      });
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
          <label className="label" htmlFor="create-name">
            牌桌名称（可选）
          </label>
          <input
            id="create-name"
            className="input"
            maxLength={24}
            placeholder="留空则使用「你的昵称的牌桌」"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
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
              {MAX_PLAYERS_OPTIONS.map((n) => (
                <option key={n} value={n}>
                  {n} 人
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
              onChange={(e) => setIsPrivate(e.target.checked)}
            />
            私密房间（不显示在大厅）
          </label>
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
