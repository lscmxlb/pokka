import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { ChatMessage, ClientTableState, PublicUser, RoomSummary } from '@poker/protocol';
import { api, errorMessage } from '../lib/api';
import { formatChips, formatSigned, formatTime, PHASE_LABEL, phaseBadge } from '../lib/format';
import { useAuthStore } from '../store/auth';
import { findItem, itemColor, useCatalogStore } from '../store/catalog';
import { useTableStore } from '../store/table';
import { pushToast } from '../store/toast';
import { Modal } from '../components/Modal';
import { ChipStack, FlyingChips, chipAccentColor } from '../components/ChipStack';
import { PlayingCard } from '../components/PlayingCard';
import { Seat } from '../components/Seat';
import {
  isSoundMuted,
  playChipCollectSound,
  playChipPushSound,
  playDealSound,
  setSoundMuted as persistSoundMuted,
  unlockSound,
} from '../lib/sound';
import {
  detectTable3DCapability,
  getSavedTableSkin,
  saveTableSkin,
  type TableSkin,
} from '../lib/table3d';
import { useMobileLandscape } from '../lib/useMobileLandscape';

const Table3D = lazy(() => import('../components/Table3D'));

function useNow(interval = 250): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), interval);
    return () => window.clearInterval(timer);
  }, [interval]);
  return now;
}

function seatPoint(
  seatIndex: number,
  maxPlayers: number,
  mobile = false,
  landscape = false,
  isSelf = false,
): { x: number; y: number } {
  if (landscape) {
    if (isSelf) return { x: 9, y: 88 };
    const theta = Math.PI / 2 + (2 * Math.PI * seatIndex) / Math.max(1, maxPlayers);
    return { x: 50 + 40 * Math.cos(theta), y: 50 + 29 * Math.sin(theta) };
  }
  const theta = Math.PI / 2 + (2 * Math.PI * seatIndex) / Math.max(1, maxPlayers);
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  let y = 50 + 36 * sin;
  if (mobile) {
    if (sin < -0.3) y = 16;
    else if (Math.abs(cos) > 0.85 && Math.abs(sin) < 0.2) y = 20;
  }
  return { x: 50 + 43 * cos, y };
}

function betPoint(
  pos: { x: number; y: number },
  landscape = false,
): { x: number; y: number } {
  const t = landscape ? 0.34 : 0.42;
  if (landscape) return { x: pos.x + (50 - pos.x) * t, y: pos.y + (44 - pos.y) * t };
  return { x: pos.x + (50 - pos.x) * t, y: pos.y + (50 - pos.y) * t };
}

const LANDSCAPE_OPPONENT_SLOTS: Record<number, Array<[number, number]>> = {
  1: [[88, 60]],
  2: [
    [90, 68],
    [13, 36],
  ],
  3: [
    [90, 72],
    [86, 24],
    [15, 38],
  ],
  4: [
    [90, 74],
    [86, 24],
    [15, 26],
    [13, 58],
  ],
  5: [
    [90, 76],
    [88, 38],
    [84, 14],
    [14, 24],
    [11, 56],
  ],
};

function landscapeSeatPoint(
  players: Array<{ id: string; seatIndex: number }>,
  playerId: string,
  viewerId: string | null,
): { x: number; y: number } {
  const selfSeated = !!viewerId && players.some((p) => p.id === viewerId);
  if (selfSeated) {
    if (playerId === viewerId) return { x: 9, y: 88 };
    const others = players
      .filter((p) => p.id !== viewerId)
      .sort((a, b) => a.seatIndex - b.seatIndex);
    const slots = LANDSCAPE_OPPONENT_SLOTS[Math.min(5, Math.max(1, others.length))] ?? LANDSCAPE_OPPONENT_SLOTS[5];
    const idx = Math.max(0, others.findIndex((p) => p.id === playerId));
    const slot = slots[idx % slots.length];
    return { x: slot[0], y: slot[1] };
  }
  const sorted = [...players].sort((a, b) => a.seatIndex - b.seatIndex);
  const count = Math.max(1, sorted.length);
  const idx = Math.max(0, sorted.findIndex((p) => p.id === playerId));
  const theta = Math.PI / 2 + (2 * Math.PI * idx) / count;
  return { x: 50 + 40 * Math.cos(theta), y: 50 + 30 * Math.sin(theta) };
}

function playerSeatPoint(
  players: Array<{ id: string; seatIndex: number }>,
  player: { id: string; seatIndex: number },
  viewerId: string | null,
  maxPlayers: number,
  isMobile: boolean,
  landscape: boolean,
): { x: number; y: number } {
  if (landscape) return landscapeSeatPoint(players, player.id, viewerId);
  return seatPoint(player.seatIndex, maxPlayers, isMobile, false, player.id === viewerId);
}

interface ChipFx {
  id: number;
  from: { x: number; y: number };
  to: { x: number; y: number };
  amount: number;
  delay: number;
  duration: number;
}

interface TableSnapshot {
  roomId: string;
  handNumber: number;
  phase: string;
  communityCount: number;
  bets: Record<string, number>;
}

export function TablePage() {
  const params = useParams();
  const roomId = (params.roomId ?? '').toUpperCase();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const wantSpectate = searchParams.get('spectate') === '1';
  const user = useAuthStore((s) => s.user);
  const table = useTableStore((s) => s.table);
  const connected = useTableStore((s) => s.connected);
  const chats = useTableStore((s) => s.chats);
  const activeTable = table && table.roomId === roomId ? table : null;
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches,
  );
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const onChange = () => setIsMobile(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  const [isTouchDevice] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches,
  );
  const [shortLandscape, setShortLandscape] = useState(
    () =>
      typeof window !== 'undefined' &&
      window.matchMedia('(orientation: landscape) and (max-height: 500px)').matches,
  );
  useEffect(() => {
    const mq = window.matchMedia('(orientation: landscape) and (max-height: 500px)');
    const onChange = () => setShortLandscape(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  const {
    active: landscapeMode,
    enter: enterLandscape,
    exit: exitLandscape,
  } = useMobileLandscape();
  const compactLandscape = landscapeMode || shortLandscape;
  const catalogItems = useCatalogStore((s) => s.items);
  const themeItem = findItem(catalogItems, user?.equippedTheme);
  const feltStyle = themeItem
    ? ({
        '--felt-0': itemColor(themeItem, 'felt', '#0f3b2d'),
        '--felt-1': itemColor(themeItem, 'feltDark', '#0a2a20'),
      } as CSSProperties)
    : undefined;

  const [roomInfo, setRoomInfo] = useState<RoomSummary | null>(null);
  const [roomLoading, setRoomLoading] = useState(true);
  const [roomMissing, setRoomMissing] = useState(false);

  const [skinCapability] = useState(() => detectTable3DCapability());
  const [skinPref, setSkinPref] = useState<TableSkin | null>(() => getSavedTableSkin());
  const [skinFallback, setSkinFallback] = useState<string | null>(null);
  const use3D = skinCapability.supported && skinPref !== '2d' && !skinFallback;
  const feltColors = {
    felt: themeItem ? itemColor(themeItem, 'felt', '#0f3b2d') : '#0f3b2d',
    feltDark: themeItem ? itemColor(themeItem, 'feltDark', '#0a2a20') : '#0a2a20',
  };
  const handle3DFallback = (reason: string) => {
    setSkinFallback(reason);
    setSkinPref('2d');
    saveTableSkin('2d');
    pushToast(reason, 'info', 6000);
  };
  const toggleSkin = () => {
    if (!skinCapability.supported) {
      pushToast(skinCapability.reason ?? '当前设备仅支持 2D 牌桌', 'info');
      return;
    }
    if (use3D) {
      setSkinFallback(null);
      setSkinPref('2d');
      saveTableSkin('2d');
    } else {
      setSkinFallback(null);
      setSkinPref('3d');
      saveTableSkin('3d');
    }
  };

  const [dismissedHand, setDismissedHand] = useState(0);
  const [chatOpen, setChatOpen] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [raiseTo, setRaiseTo] = useState(0);
  const [raiseActive, setRaiseActive] = useState(false);
  const [soundMuted, setSoundMuted] = useState(() => isSoundMuted());
  const [chipFx, setChipFx] = useState<ChipFx[]>([]);
  const fxSeqRef = useRef(0);
  const fxTimersRef = useRef<number[]>([]);
  const prevTableRef = useRef<TableSnapshot | null>(null);

  const toggleSound = () => {
    const next = !soundMuted;
    persistSoundMuted(next);
    setSoundMuted(next);
    if (!next) unlockSound();
  };

  useEffect(() => {
    const unlock = () => unlockSound();
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  useEffect(
    () => () => {
      fxTimersRef.current.forEach((timer) => window.clearTimeout(timer));
      fxTimersRef.current = [];
    },
    [],
  );

  const now = useNow(250);
  const skewRef = useRef(0);
  const serverNow = now + skewRef.current;
  const spectateAttemptedRef = useRef('');

  useEffect(() => {
    let cancelled = false;
    setRoomLoading(true);
    setRoomMissing(false);
    api<{ room: RoomSummary }>(`/rooms/${roomId}`)
      .then((res) => {
        if (cancelled) return;
        setRoomInfo(res.room);
        setRoomLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setRoomMissing(true);
        setRoomLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [roomId]);

  useEffect(() => {
    if (activeTable?.serverNow) {
      skewRef.current = activeTable.serverNow - Date.now();
    }
  }, [activeTable?.serverNow]);

  const viewer = activeTable?.viewer ?? null;
  const viewerId = viewer?.playerId ?? user?.id ?? null;
  const me = activeTable?.players.find((p) => p.id === viewerId) ?? null;
  useEffect(() => {
    if (!activeTable) {
      prevTableRef.current = null;
      setChipFx([]);
      return;
    }
    const snap: TableSnapshot = {
      roomId: activeTable.roomId,
      handNumber: activeTable.handNumber,
      phase: activeTable.phase,
      communityCount: activeTable.communityCards.length,
      bets: Object.fromEntries(activeTable.players.map((p) => [p.id, p.currentBet])),
    };
    const prev = prevTableRef.current;
    prevTableRef.current = snap;
    if (!prev || prev.roomId !== snap.roomId) {
      setChipFx([]);
      return;
    }

    const pushFx = (items: Array<Omit<ChipFx, 'id'>>) => {
      if (items.length === 0) return;
      const stamped = items.map((item) => ({ ...item, id: ++fxSeqRef.current }));
      setChipFx((current) => [...current.slice(-24), ...stamped]);
      const ids = new Set(stamped.map((item) => item.id));
      const timer = window.setTimeout(
        () => {
          setChipFx((current) => current.filter((item) => !ids.has(item.id)));
          fxTimersRef.current = fxTimersRef.current.filter((t) => t !== timer);
        },
        1800 + Math.max(...stamped.map((item) => item.delay)),
      );
      fxTimersRef.current.push(timer);
    };

    const activeNow = snap.phase !== 'waiting' && snap.phase !== 'showdown';
    const activePrev = prev.phase !== 'waiting' && prev.phase !== 'showdown';
    const maxPlayers = activeTable.maxPlayers;
    const center = { x: 50, y: 50 };

    if (snap.handNumber !== prev.handNumber) {
      setChipFx([]);
      if (snap.phase === 'preflop' && snap.handNumber > 0) {
        playDealSound(2, 0);
      }
      return;
    }

    const streetAdvanced = snap.communityCount > prev.communityCount;
    if (streetAdvanced) {
      const dealt = snap.communityCount - prev.communityCount;
      playDealSound(dealt >= 3 ? 3 : dealt, 0);
      const prevBets = Object.entries(prev.bets).filter(([, amount]) => amount > 0);
      if (prevBets.length > 0) {
        pushFx(
          prevBets.map(([playerId, amount], idx) => {
            const player = activeTable.players.find((p) => p.id === playerId);
            const from = player ? betPoint(playerSeatPoint(activeTable.players, player, viewerId, maxPlayers, isMobile, compactLandscape), compactLandscape) : center;
            return { from, to: center, amount, delay: 280 + idx * 50, duration: 560 };
          }),
        );
        playChipCollectSound(260, 0.55);
      }
    }

    if (snap.phase === 'showdown' && prev.phase !== 'showdown') {
      const winnerAmounts = new Map<string, number>();
      for (const pot of activeTable.result?.pots ?? []) {
        const winners = pot.winners ?? [];
        if (winners.length === 0) continue;
        const share = pot.amount / winners.length;
        for (const winnerId of winners) {
          winnerAmounts.set(winnerId, (winnerAmounts.get(winnerId) ?? 0) + share);
        }
      }
      const baseDelay = streetAdvanced ? 700 : 180;
      pushFx(
        Array.from(winnerAmounts.entries()).map(([winnerId, amount]) => {
          const winner = activeTable.players.find((p) => p.id === winnerId);
          const to = winner ? playerSeatPoint(activeTable.players, winner, viewerId, maxPlayers, isMobile, compactLandscape) : center;
          return { from: center, to, amount: Math.max(1, Math.round(amount)), delay: baseDelay, duration: 760 };
        }),
      );
      playChipCollectSound(streetAdvanced ? 680 : baseDelay - 40, 1);
      return;
    }

    if (activeNow && activePrev) {
      const arrivals: Array<Omit<ChipFx, 'id'>> = [];
      for (const player of activeTable.players) {
        const oldBet = prev.bets[player.id] ?? 0;
        if (player.currentBet > oldBet) {
          const from = playerSeatPoint(activeTable.players, player, viewerId, maxPlayers, isMobile, compactLandscape);
          arrivals.push({
            from,
            to: betPoint(from, compactLandscape),
            amount: player.currentBet,
            delay: 0,
            duration: 540,
          });
        }
      }
      if (arrivals.length > 0) {
        pushFx(arrivals);
        playChipPushSound(Math.min(4, arrivals.length + 1), 0, 0.95);
      }
    }
  }, [activeTable, isMobile, compactLandscape, viewerId]);

  const canSpectateRoom = !!roomInfo && roomInfo.kind === 'cash' && !roomInfo.isPrivate;

  useEffect(() => {
    if (!wantSpectate) {
      spectateAttemptedRef.current = '';
      return;
    }
    if (!connected || !roomInfo || roomMissing || !canSpectateRoom) return;
    if (activeTable?.roomId === roomId) return;
    const key = `${roomId}:${roomInfo.id}`;
    if (spectateAttemptedRef.current === key) return;
    spectateAttemptedRef.current = key;
    void useTableStore.getState().spectateRoom(roomId).then((res) => {
      if (!res.ok) {
        pushToast(res.error ?? '观战失败，请稍后重试', 'error');
        spectateAttemptedRef.current = '';
        navigate('/', { replace: true });
      }
    });
  }, [wantSpectate, connected, roomInfo, roomMissing, canSpectateRoom, activeTable?.roomId, roomId, navigate]);

  const turnKey = activeTable
    ? `${activeTable.handNumber}:${activeTable.phase}:${activeTable.currentTurnPlayerId ?? ''}:${activeTable.yourTurn}`
    : '';

  useEffect(() => {
    const t = useTableStore.getState().table;
    if (t?.yourTurn && t.availableActions) {
      setRaiseTo(t.availableActions.minRaiseTo);
      setRaiseActive(false);
    }
  }, [turnKey]);

  const spectating = activeTable?.spectating ?? false;
  const isHost = !!activeTable && !activeTable.spectating && user?.id === activeTable.hostId;
  const isTournament = activeTable?.kind === 'tournament';
  const isActivePhase = !!activeTable && activeTable.phase !== 'waiting' && activeTable.phase !== 'showdown';
  const eligibleCount = activeTable
    ? activeTable.players.filter((p) => p.stack > 0 && !p.pendingLeave).length
    : 0;
  const canStart =
    !!activeTable &&
    (activeTable.phase === 'waiting' || activeTable.phase === 'showdown') &&
    eligibleCount >= 2;
  const aa = activeTable?.availableActions ?? null;

  const clampedRaise = aa
    ? Math.min(aa.maxRaiseTo, Math.max(aa.minRaiseTo, Math.floor(raiseTo || aa.minRaiseTo)))
    : 0;

  const doFold = () => {
    void useTableStore.getState().sendAction({ type: 'fold' });
  };
  const doCallOrCheck = () => {
    const t = useTableStore.getState().table;
    const avail = t?.availableActions;
    if (!t?.yourTurn || !avail) return;
    if (avail.check) {
      void useTableStore.getState().sendAction({ type: 'check' });
    } else if (avail.call) {
      void useTableStore.getState().sendAction({ type: 'call' });
    }
  };
  const submitRaise = () => {
    const t = useTableStore.getState().table;
    const avail = t?.availableActions;
    if (!t?.yourTurn || !avail || !avail.raise) return;
    const to = Math.min(avail.maxRaiseTo, Math.max(avail.minRaiseTo, Math.floor(raiseTo || avail.minRaiseTo)));
    setRaiseActive(true);
    void useTableStore.getState().sendAction({ type: 'raise', to });
  };

  useEffect(() => {
    if (!activeTable || !activeTable.yourTurn || !aa) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (confirmLeave || confirmClose || chatOpen) return;
      const key = e.key.toLowerCase();
      if (key === 'f') {
        e.preventDefault();
        if (aa.fold) doFold();
      } else if (key === 'c' || e.code === 'Space') {
        e.preventDefault();
        if (aa.check || aa.call) doCallOrCheck();
      } else if (key === 'r') {
        e.preventDefault();
        if (aa.raise) {
          setRaiseTo(aa.minRaiseTo);
          setRaiseActive(true);
        }
      } else if (key === 'enter') {
        e.preventDefault();
        if (raiseActive && aa.raise) submitRaise();
        else if (aa.check || aa.call) doCallOrCheck();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const winnerIds = useMemo(() => {
    const set = new Set<string>();
    if (activeTable?.result) {
      for (const pot of activeTable.result.pots ?? []) {
        for (const w of pot.winners ?? []) set.add(w);
      }
    }
    return set;
  }, [activeTable?.result]);

  const wonByPlayer = useMemo(() => {
    const map = new Map<string, number>();
    if (activeTable?.result) {
      for (const e of activeTable.result.showdown ?? []) map.set(e.playerId, e.won);
    }
    return map;
  }, [activeTable?.result]);

  const doLeave = () => {
    if (activeTable?.spectating) {
      useTableStore.getState().leaveRoom();
      pushToast('已退出观战', 'success');
      navigate('/');
      return;
    }
    const wasActive = isActivePhase;
    useTableStore.getState().leaveRoom();
    pushToast(wasActive ? '已申请离桌，本手结束后自动结算' : '已离桌并结算筹码', 'success');
    navigate('/');
  };

  const requestLeave = () => {
    if (!activeTable) {
      navigate('/');
      return;
    }
    if (activeTable.spectating) {
      doLeave();
      return;
    }
    if (isActivePhase) setConfirmLeave(true);
    else doLeave();
  };

  const switchToSeat = () => {
    useTableStore.getState().leaveRoom();
    navigate(`/table/${roomId}`, { replace: true });
  };

  const handleStart = async () => {
    const res = await useTableStore.getState().startHand(roomId);
    if (!res.ok && res.error) pushToast(res.error, 'error');
  };

  const handleRebuy = async () => {
    const res = await useTableStore.getState().rebuy();
    if (!res.ok && res.error) pushToast(res.error, 'error');
  };

  const handleCloseRoom = async () => {
    setConfirmClose(false);
    try {
      await api(`/rooms/${roomId}`, { method: 'DELETE' });
      useTableStore.setState({ table: null, joinInfo: null, spectateInfo: null, chats: [], kickedNotice: null });
      pushToast('房间已关闭', 'success');
      navigate('/');
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    }
  };

  const copyInvite = async () => {
    const url = `${window.location.origin}/table/${roomId}`;
    try {
      await navigator.clipboard.writeText(url);
      pushToast('邀请链接已复制', 'success');
    } catch {
      pushToast(`邀请链接：${url}`, 'info', 6000);
    }
  };

  if (!activeTable) {
    if (wantSpectate && roomInfo && canSpectateRoom && !roomMissing) {
      return (
        <div className="flex min-h-screen items-center justify-center p-6">
          <div className="panel w-full max-w-sm p-6 text-center">
            <div className="text-3xl text-[var(--gold)]">♠</div>
            <h2 className="mt-3 text-lg font-semibold">正在进入观战…</h2>
            <p className="mt-2 text-sm leading-6 text-[var(--text-1)]">
              观战模式下所有玩家底牌均已隐藏，你将以旁观视角实时查看牌局进程。
            </p>
            <button
              type="button"
              className="btn mt-5"
              onClick={() => navigate(roomInfo.kind === 'tournament' ? '/tournaments' : '/')}
            >
              返回大厅
            </button>
          </div>
        </div>
      );
    }
    return (
      <JoinPanel
        roomId={roomId}
        room={roomInfo}
        loading={roomLoading}
        missing={roomMissing}
        onBack={() => navigate(roomInfo?.kind === 'tournament' ? '/tournaments' : '/')}
      />
    );
  }

  const turnPlayer = activeTable.currentTurnPlayerId
    ? activeTable.players.find((p) => p.id === activeTable.currentTurnPlayerId) ?? null
    : null;
  const occupiedSeats = new Set(activeTable.players.map((p) => p.seatIndex));
  const waitingNextHandSelf =
    isActivePhase &&
    !!me &&
    me.folded &&
    !me.lastActionLabel &&
    me.totalContributed === 0 &&
    me.currentBet === 0;

  const autoNextSec = activeTable.autoNextAt
    ? Math.max(0, Math.ceil((activeTable.autoNextAt - serverNow) / 1000))
    : 0;
  const nextBlindSec = activeTable.nextBlindUpAt
    ? Math.max(0, Math.ceil((activeTable.nextBlindUpAt - serverNow) / 1000))
    : 0;
  const resultVisible =
    activeTable.phase === 'showdown' &&
    !!activeTable.result &&
    dismissedHand !== activeTable.handNumber;

  const viewerCards = viewer?.holeCards ?? [];
  const canRebuy =
    !!me &&
    activeTable.allowRebuy &&
    me.stack < activeTable.startingChips &&
    (activeTable.phase === 'waiting' || activeTable.phase === 'showdown');

  const computeQuickRaise = (kind: 'min' | 'half' | 'pot' | 'max'): number => {
    if (!aa) return 0;
    if (kind === 'min') return aa.minRaiseTo;
    if (kind === 'max') return aa.maxRaiseTo;
    const callAmt = aa.callAmount ?? 0;
    const half = activeTable.currentBet + Math.round((activeTable.pot + callAmt) * 0.5);
    const pot = activeTable.currentBet + activeTable.pot + callAmt;
    const raw = kind === 'half' ? half : pot;
    return Math.min(aa.maxRaiseTo, Math.max(aa.minRaiseTo, Math.round(raw)));
  };

  const applyRaise = (value: number) => {
    if (!aa) return;
    const v = Math.min(aa.maxRaiseTo, Math.max(aa.minRaiseTo, Math.floor(value)));
    setRaiseTo(v);
    setRaiseActive(true);
  };

  const sliderPct =
    aa && aa.maxRaiseTo > aa.minRaiseTo
      ? Math.round(((clampedRaise - aa.minRaiseTo) / (aa.maxRaiseTo - aa.minRaiseTo)) * 100)
      : 100;

  const resultPots = activeTable.result?.pots ?? [];
  const nameOf = (id: string) =>
    activeTable.players.find((p) => p.id === id)?.name ??
    activeTable.result?.showdown.find((e) => e.playerId === id)?.name ??
    '未知玩家';

  return (
    <div className={`game-page table-page flex min-h-screen flex-col${compactLandscape ? ' game-landscape' : ''}`}>
      <header className="game-header sticky top-0 z-40 border-b border-[var(--line)] bg-[rgba(8,19,15,0.9)] backdrop-blur">
        <div className="game-header-inner mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 sm:min-h-[54px]">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              if (isTournament) navigate('/tournaments');
              else requestLeave();
            }}
          >
            {isTournament ? '← 返回赛事' : '← 返回大厅'}
          </button>
          <div className="game-title flex min-w-0 items-center gap-2">
            <span className="game-room-name max-w-[160px] truncate text-sm font-semibold text-[var(--text-0)] sm:max-w-[260px] sm:text-base">
              {activeTable.roomName}
            </span>
            <span className="badge badge-gold font-mono tracking-wider">#{activeTable.roomId}</span>
            {isTournament && <span className="badge badge-purple">锦标赛</span>}
            {spectating && (
              <span className="badge badge-gold" data-testid="spectator-badge">
                观战 · {activeTable.spectatorCount} 人
              </span>
            )}
          </div>
          <div className="hidden items-center gap-2 text-xs text-[var(--text-1)] lg:flex">
            <span>
              盲注 {formatChips(activeTable.smallBlind)}/{formatChips(activeTable.bigBlind)}
            </span>
            {isTournament && activeTable.tournamentLevel && (
              <span>· 第 {activeTable.tournamentLevel} 级</span>
            )}
            <span>· 倒计时 {activeTable.turnTimeoutSec}s</span>
            <span>· 初始 {formatChips(activeTable.startingChips)}</span>
            {activeTable.handNumber > 0 && <span>· 第 {activeTable.handNumber} 手</span>}
            {isTournament && activeTable.nextBlindUpAt && (
              <span>· 升级倒计时 {nextBlindSec}s</span>
            )}
          </div>
          <div className="game-header-actions ml-auto flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              className={`btn btn-sm ${use3D ? 'btn-gold-fill' : 'btn-ghost'}`}
              onClick={toggleSkin}
              title={skinCapability.supported ? '切换 2D / 3D 牌桌皮肤' : skinCapability.reason ?? ''}
              data-testid="skin-toggle"
            >
              {skinCapability.supported ? (use3D ? '3D 牌桌 · 切至 2D' : '2D 牌桌 · 切至 3D') : '2D 兼容模式'}
            </button>
            {(isMobile || isTouchDevice) && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  if (landscapeMode) void exitLandscape();
                  else void enterLandscape();
                }}
                title="切换横屏查看牌桌"
                aria-pressed={landscapeMode}
                data-testid="landscape-toggle"
              >
                {landscapeMode ? '退出横屏' : '横屏'}
              </button>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-sm landscape-hide"
              onClick={toggleSound}
              title="切换发牌、筹码与收池音效"
              aria-pressed={!soundMuted}
              data-testid="sound-toggle"
            >
              音效{soundMuted ? '关' : '开'}
            </button>
            {!isTournament && !spectating && (
              <button type="button" className="btn btn-ghost btn-sm landscape-hide" onClick={copyInvite}>
                复制邀请链接
              </button>
            )}
            {canRebuy && !isTournament && !spectating && (
              <button type="button" className="btn btn-sm" onClick={handleRebuy}>
                补码至 {formatChips(activeTable.startingChips)}
              </button>
            )}
            {me && !isTournament && !spectating && (
              <button type="button" className="btn btn-sm" onClick={requestLeave}>
                离桌
              </button>
            )}
            {spectating && (
              <button type="button" className="btn btn-sm" onClick={requestLeave}>
                退出观战
              </button>
            )}
            {isHost && !isTournament && (
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => setConfirmClose(true)}
              >
                关闭房间
              </button>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setChatOpen(true)}
            >
              闲聊
            </button>
          </div>
        </div>
      </header>

      <div className="game-body mx-auto flex w-full max-w-[1440px] flex-1 gap-3 px-2 py-3 sm:px-3">
        <div className="game-body-col flex min-w-0 flex-1 flex-col gap-3">
          {!connected && (
            <div className="flex items-center gap-2 rounded-xl border border-[rgba(212,168,83,0.45)] bg-[var(--gold-soft)] px-4 py-2 text-sm text-[#f0d9a6]">
              <span className="inline-block h-2 w-2 shrink-0 animate-pulse rounded-full bg-[var(--gold)]" />
              网络连接中断，正在重连… 重连成功后将自动恢复牌桌状态
            </div>
          )}

          {isTournament && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-[rgba(155,123,255,0.4)] bg-[rgba(155,123,255,0.08)] px-4 py-2 text-xs text-[var(--text-1)]" data-testid="tournament-banner">
              <span className="badge badge-purple">锦标赛进行中</span>
              <span>
                第 {activeTable.tournamentLevel ?? 1} 级盲注{' '}
                <span className="font-semibold text-[var(--gold)]">
                  {formatChips(activeTable.smallBlind)}/{formatChips(activeTable.bigBlind)}
                </span>
              </span>
              {activeTable.nextBlindUpAt && (
                <span>下一级倒计时 {nextBlindSec} 秒（下一手生效）</span>
              )}
              <span>不可补码 / 不可主动离桌，淘汰后按名次结算奖励</span>
            </div>
          )}

          <div className="table-stage game-stage relative mx-auto w-full max-w-[1320px] select-none">
            {use3D ? (
              <>
                <div className="absolute inset-0 overflow-hidden rounded-[28px]">
                  <Suspense
                    fallback={
                      <div className="flex h-full items-center justify-center text-xs text-[var(--text-2)]">
                        正在加载 3D 牌桌…
                      </div>
                    }
                  >
                    <Table3D
                      state={activeTable}
                      felt={feltColors.felt}
                      feltDark={feltColors.feltDark}
                      landscape={compactLandscape}
                      onFallback={handle3DFallback}
                    />
                  </Suspense>
                </div>
                {activeTable.phase === 'waiting' ? (
                  <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 px-6 text-center">
                    <span className="logo-mark !h-10 !w-10 !text-xl opacity-80">♠</span>
                    <div className="text-sm font-semibold tracking-[0.14em] text-[#cfe3d7]">
                      POKER HALL
                    </div>
                    <div className="text-xs text-[rgba(207,227,215,0.78)]">
                      {eligibleCount >= 2
                        ? '等待开始牌局'
                        : isTournament
                          ? '等待下一手牌局'
                          : `等待玩家入座（${activeTable.players.length}/${activeTable.maxPlayers}）`}
                    </div>
                  </div>
                ) : (
                  <div className="pointer-events-none absolute left-3 top-3 z-10 flex items-center gap-2 rounded-full border border-[rgba(212,168,83,0.38)] bg-[rgba(6,18,13,0.78)] px-3 py-1 text-[11px] text-[#f0d9a6] backdrop-blur">
                    <span className="badge badge-gold !px-2 !py-0">
                      {PHASE_LABEL[activeTable.phase] ?? activeTable.phase}
                    </span>
                    <span>第 {activeTable.handNumber} 手</span>
                    <span>
                      底池 <span className="font-semibold text-[var(--text-0)]">{formatChips(activeTable.pot)}</span>
                    </span>
                    {activeTable.currentBet > 0 && activeTable.phase !== 'showdown' && (
                      <span className="hidden sm:inline">
                        当前下注 {formatChips(activeTable.currentBet)}
                      </span>
                    )}
                  </div>
                )}
              </>
            ) : (
            <div className="felt-rail absolute inset-x-[4%] inset-y-[12%] sm:inset-x-[2%] sm:inset-y-[4%]">
              <div className="felt h-full w-full" style={feltStyle}>
                <div className="felt-center pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 px-2 text-center sm:px-6">
                  {activeTable.phase === 'waiting' ? (
                    <>
                      <span className="logo-mark !h-10 !w-10 !text-xl opacity-80">♠</span>
                      <div className="text-sm font-semibold tracking-[0.14em] text-[#cfe3d7]">
                        POKER HALL
                      </div>
                      <div className="text-xs text-[rgba(207,227,215,0.78)]">
                        {eligibleCount >= 2
                          ? '等待开始牌局'
                          : `等待玩家入座（${activeTable.players.length}/${activeTable.maxPlayers}）`}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="flex items-center gap-2">
                        <span className="badge badge-gold">
                          {PHASE_LABEL[activeTable.phase] ?? activeTable.phase}
                        </span>
                        <span className="text-[11px] text-[rgba(207,227,215,0.78)]">
                          第 {activeTable.handNumber} 手
                        </span>
                      </div>
                      <div className="mt-1.5 flex items-center gap-1.5 sm:gap-2">
                        {[0, 1, 2, 3, 4].map((i) =>
                          activeTable.communityCards[i] ? (
                            <PlayingCard
                              key={`${activeTable.handNumber}-${i}-${activeTable.communityCards[i]}`}
                              card={activeTable.communityCards[i]}
                              size={compactLandscape ? 'lg' : 'md'}
                              animate
                            />
                          ) : (
                            <span key={`slot-${i}`} className="community-empty hidden sm:inline-flex">
                              <PlayingCard card={null} size={compactLandscape ? 'lg' : 'md'} />
                            </span>
                          ),
                        )}
                      </div>
                      <div className="flex flex-col items-center gap-1">
                        {activeTable.pot > 0 && (
                          <div
                            key={`pot-chips-${activeTable.handNumber}-${activeTable.pot}`}
                            className="pot-chip-stack"
                          >
                            <ChipStack amount={activeTable.pot} size="sm" maxColumns={4} />
                          </div>
                        )}
                        <div className="flex items-center gap-2 rounded-full border border-[rgba(212,168,83,0.42)] bg-black/35 px-3.5 py-1 text-[13px] text-[#f0d9a6]">
                          <span
                            className="inline-block h-3 w-3 rounded-full border-[2.5px] border-[var(--gold)] bg-[#fffdf4]"
                            style={{ borderColor: chipAccentColor(activeTable.pot) }}
                          />
                          底池
                          <span className="text-sm font-bold tabular-nums text-[var(--text-0)]">
                            {formatChips(activeTable.pot)}
                          </span>
                        </div>
                      </div>
                      {activeTable.currentBet > 0 && activeTable.phase !== 'showdown' && (
                        <div className="felt-bet-line text-[11px] text-[rgba(207,227,215,0.85)]">
                          当前下注 {formatChips(activeTable.currentBet)} · 最小加注{' '}
                          {formatChips(activeTable.minRaise)}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
            )}

            {compactLandscape && (viewerCards[0] || viewerCards[1]) && (
              <div
                className={`stage-hero-hand table-stage-hero${me?.folded ? ' opacity-55' : ''}`}
                data-testid="table-stage-my-cards"
              >
                <div className="flex items-center gap-1.5">
                  {[0, 1].map((i) =>
                    viewerCards[i] ? (
                      <PlayingCard
                        key={`${activeTable.handNumber}-hero-${i}-${viewerCards[i]}`}
                        card={viewerCards[i]}
                        size="xl"
                        animate
                        className="stage-hero-card"
                      />
                    ) : null,
                  )}
                </div>
                {(viewer?.bestHandLabel || me?.handLabel) && (
                  <span className="badge badge-gold">
                    {viewer?.bestHandLabel || me?.handLabel}
                  </span>
                )}
              </div>
            )}

            {Array.from({ length: activeTable.maxPlayers }, (_, i) => i)
              .filter((i) => !occupiedSeats.has(i))
              .map((i) => {
                const pos = seatPoint(i, activeTable.maxPlayers, isMobile, compactLandscape);
                return (
                  <div
                    key={`empty-${i}`}
                    className="empty-seat absolute hidden h-9 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-dashed border-[rgba(212,168,83,0.2)] text-[10px] text-[rgba(210,230,220,0.4)] sm:flex"
                    style={{ left: `${pos.x}%`, top: `${pos.y}%` }}
                  >
                    空位
                  </div>
                );
              })}

            {activeTable.players.map((p) => {
              const pos = playerSeatPoint(activeTable.players, p, viewerId, activeTable.maxPlayers, isMobile, compactLandscape);
              const isTurn = activeTable.currentTurnPlayerId === p.id && isActivePhase;
              return (
                <Seat
                  key={p.id}
                  player={p}
                  x={pos.x}
                  y={pos.y}
                  phase={activeTable.phase}
                  isTurn={isTurn}
                  deadline={isTurn ? activeTable.turnDeadline : null}
                  turnTimeoutSec={activeTable.turnTimeoutSec}
                  serverNow={serverNow}
                  isSelf={p.id === viewerId}
                  isWinner={activeTable.phase === 'showdown' && winnerIds.has(p.id)}
                  wonAmount={activeTable.phase === 'showdown' ? wonByPlayer.get(p.id) ?? 0 : 0}
                />
              );
            })}

            {activeTable.phase !== 'waiting' &&
              activeTable.phase !== 'showdown' &&
              activeTable.players
                .filter((p) => p.currentBet > 0)
                .map((p) => {
                  const pos = betPoint(
                    playerSeatPoint(activeTable.players, p, viewerId, activeTable.maxPlayers, isMobile, compactLandscape),
                    compactLandscape,
                  );
                  return (
                    <div
                      key={`bet-${p.id}-${activeTable.handNumber}-${activeTable.phase}-${p.currentBet}`}
                      className="bet-spot bet-spot-anim absolute z-20 -translate-x-1/2 -translate-y-1/2"
                      style={{ left: `${pos.x}%`, top: `${pos.y}%` }}
                      data-testid="player-bet"
                    >
                      <ChipStack amount={p.currentBet} size="xs" maxColumns={3} />
                      <div className="bet-spot-pill">
                        <span
                          className="bet-spot-chip"
                          style={{ '--bet-color': chipAccentColor(p.currentBet) } as CSSProperties}
                        />
                        {formatChips(p.currentBet)}
                      </div>
                    </div>
                  );
                })}

            <div className="chips-fx-layer" aria-hidden="true">
              {chipFx.map((fx) => (
                <div
                  key={fx.id}
                  className="chip-fly"
                  style={
                    {
                      '--fx-from-x': `${fx.from.x}%`,
                      '--fx-from-y': `${fx.from.y}%`,
                      '--fx-to-x': `${fx.to.x}%`,
                      '--fx-to-y': `${fx.to.y}%`,
                      '--fx-delay': `${fx.delay}ms`,
                      '--fx-dur': `${fx.duration}ms`,
                    } as CSSProperties
                  }
                >
                  <FlyingChips amount={fx.amount} />
                </div>
              ))}
            </div>

            {resultVisible && activeTable.result && (
              <div className="absolute inset-0 z-30 flex items-center justify-center p-2 sm:p-4">
                <div className="scroll-thin panel fade-in max-h-full w-full max-w-[520px] overflow-y-auto border-[rgba(212,168,83,0.45)] bg-[rgba(9,22,17,0.95)] p-4 shadow-[0_20px_60px_rgba(0,0,0,0.65)]">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs tracking-wider text-[var(--gold)]">
                        第 {activeTable.handNumber} 手 · 结算
                      </div>
                      <div className="mt-1 text-sm font-semibold leading-6 text-[var(--text-0)]">
                        {activeTable.result.message}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm shrink-0"
                      onClick={() => setDismissedHand(activeTable.handNumber)}
                    >
                      查看桌面
                    </button>
                  </div>

                  <div className="mt-3 space-y-1.5">
                    {[...activeTable.result.showdown]
                      .sort((a, b) => b.won - a.won)
                      .map((entry) => (
                        <div
                          key={entry.playerId}
                          className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 ${
                            entry.won > 0
                              ? 'border-[rgba(95,191,143,0.35)] bg-[rgba(95,191,143,0.08)]'
                              : 'border-white/[0.05] bg-black/20'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-sm font-medium text-[var(--text-0)]">
                                {entry.name}
                              </span>
                              {entry.isBot && (
                                <span className="badge badge-purple !px-1.5 !py-0 !text-[10px]">电脑</span>
                              )}
                              {entry.playerId === viewerId && (
                                <span className="badge badge-gold !px-1.5 !py-0 !text-[10px]">我</span>
                              )}
                              {entry.folded && (
                                <span className="badge !px-1.5 !py-0 !text-[10px]">弃牌</span>
                              )}
                            </div>
                            <div className="mt-0.5 text-[11px] text-[var(--text-1)]">
                              {entry.handLabel || (entry.folded ? '已弃牌' : '—')}
                            </div>
                          </div>
                          <div className="flex items-center gap-1">
                            {entry.holeCards && entry.holeCards.length > 0 ? (
                              entry.holeCards.map((c, i) => (
                                <PlayingCard key={i} card={c} size="xs" />
                              ))
                            ) : entry.folded && entry.playerId !== viewerId ? (
                              <span className="text-[11px] text-[var(--text-2)]">未亮牌</span>
                            ) : null}
                          </div>
                          <div
                            className={`w-20 shrink-0 text-right text-sm font-semibold tabular-nums ${
                              entry.won > 0
                                ? 'text-[var(--success)]'
                                : entry.won < 0
                                  ? 'text-[var(--danger)]'
                                  : 'text-[var(--text-2)]'
                            }`}
                          >
                            {formatSigned(entry.won)}
                          </div>
                        </div>
                      ))}
                  </div>

                  {resultPots.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {resultPots.map((pot, i) => (
                        <span key={i} className="badge badge-gold">
                          {resultPots.length > 1 ? (i === 0 ? '主池' : `边池 ${i}`) : '底池'}{' '}
                          {formatChips(pot.amount)} → {pot.winners.map(nameOf).join('、')}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] pt-3">
                    <span className="text-xs text-[var(--text-1)]">
                      {activeTable.autoNextAt
                        ? `将在 ${autoNextSec} 秒后自动开始下一手`
                        : canStart
                          ? '等待开始下一手'
                          : '等待足够玩家入座 / 补码后继续'}
                    </span>
                    {me && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={!canStart}
                        onClick={handleStart}
                      >
                        提前开始下一手
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {spectating && (
            <div className="panel flex flex-wrap items-center justify-between gap-3 p-3 sm:p-4" data-testid="spectate-banner">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-semibold text-[var(--gold)]">
                  观战模式
                  <span className="badge badge-gold !py-0">底牌已隐藏</span>
                </div>
                <div className="mt-1 text-xs leading-5 text-[var(--text-1)]">
                  你正在以旁观视角观看本桌牌局，无法参与行动或发言。当前观战 {activeTable.spectatorCount} 人，空余座位可入座参与下一手。
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button type="button" className="btn btn-gold-fill btn-sm" onClick={switchToSeat}>
                  入座参与
                </button>
                <button type="button" className="btn btn-sm" onClick={requestLeave}>
                  退出观战
                </button>
              </div>
            </div>
          )}

          <div className={`table-control-panel panel p-3 sm:p-4 ${spectating ? 'hidden' : ''}`}>
            <div className="game-info-row flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2.5">
                <div className={`flex items-center gap-1.5 ${me?.folded ? 'opacity-50' : ''}`}>
                  {[0, 1].map((i) => (
                    <PlayingCard
                      key={`${activeTable.handNumber}-${i}-${viewerCards[i] ?? 'empty'}`}
                      card={viewerCards[i] ?? null}
                      size="lg"
                      animate={!!viewerCards[i]}
                    />
                  ))}
                </div>
                <div>
                  <div className="text-xs tracking-wider text-[var(--text-2)]">我的手牌</div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    {viewer?.bestHandLabel && (
                      <span className="badge badge-gold">{viewer.bestHandLabel}</span>
                    )}
                    {me?.handLabel && activeTable.phase === 'showdown' && (
                      <span className="badge badge-gold">{me.handLabel}</span>
                    )}
                    {!viewer?.bestHandLabel && !me?.handLabel && (
                      <span className="text-xs text-[var(--text-2)]">
                        {activeTable.phase === 'waiting' ? '等待开局' : '公共牌不足 3 张'}
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-[11px] text-[var(--text-2)]">
                    {me
                      ? `我的筹码 ◉ ${formatChips(me.stack)} · 本手已投入 ${formatChips(me.totalContributed)}`
                      : '未入座'}
                  </div>
                </div>
              </div>

              <div className="ml-auto max-w-[420px] text-right text-sm leading-6 text-[var(--text-1)]">
                {activeTable.phase === 'waiting' ? (
                  eligibleCount >= 2 ? (
                    '玩家已就绪，可以开始牌局'
                  ) : (
                    `等待玩家入座（${activeTable.players.length}/${activeTable.maxPlayers}），至少 2 人可开局`
                  )
                ) : activeTable.phase === 'showdown' ? (
                  activeTable.autoNextAt ? (
                    `下一手将在 ${autoNextSec} 秒后自动开始`
                  ) : canStart ? (
                    '等待开始下一手'
                  ) : (
                    '等待玩家入座或补码后继续'
                  )
                ) : activeTable.yourTurn && aa ? (
                  <>
                    <span className="font-semibold text-[var(--gold)]">轮到你行动</span>
                    <div className="hidden text-[11px] text-[var(--text-2)] sm:block">
                      F 弃牌 · C/空格 过牌或跟注 · R 加注 · Enter 确认
                    </div>
                  </>
                ) : !me ? (
                  '旁观视角'
                ) : waitingNextHandSelf ? (
                  '已入座，下一手牌局开始参与'
                ) : me.folded ? (
                  '你已弃牌，等待本手结束'
                ) : me.allIn ? (
                  '你已全下，等待发牌与结算'
                ) : turnPlayer ? (
                  <>
                    等待 <span className="text-[var(--text-0)]">{turnPlayer.name}</span> 行动…
                    {activeTable.turnDeadline && (
                      <span className="ml-1 tabular-nums text-[var(--gold)]">
                        {Math.max(0, Math.ceil((activeTable.turnDeadline - serverNow) / 1000))}s
                      </span>
                    )}
                  </>
                ) : (
                  '等待行动…'
                )}
              </div>
            </div>

            <div className="divider game-panel-divider my-3" />

            <div className="game-action-area table-action-area">
            {activeTable.phase === 'waiting' ? (
              <div className="table-action-row flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-[var(--text-2)]">
                  {me
                    ? '至少需要 2 名有筹码的玩家入座后开始牌局。'
                    : '入座后即可参与牌局。'}
                </div>
                {me && !isTournament && (
                  <button
                    type="button"
                    className="btn btn-gold-fill btn-lg min-w-[150px]"
                    disabled={!canStart}
                    onClick={handleStart}
                  >
                    开始牌局
                  </button>
                )}
              </div>
            ) : activeTable.phase === 'showdown' ? (
              <div className="table-action-row flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-[var(--text-2)]">
                  {activeTable.autoNextAt
                    ? `${autoNextSec} 秒后自动开始下一手，也可提前开始。`
                    : '当前没有自动开始倒计时。'}
                </div>
                {me && (
                  <button
                    type="button"
                    className="btn btn-primary min-w-[130px]"
                    disabled={!canStart}
                    onClick={handleStart}
                  >
                    下一手
                  </button>
                )}
              </div>
            ) : activeTable.yourTurn && aa ? (
              <div className="table-turn-row flex flex-col gap-3 xl:flex-row xl:items-center">
                <div className="table-main-buttons flex gap-2">
                  <button
                    type="button"
                    className="btn btn-danger btn-lg min-w-[100px] flex-1 xl:flex-none"
                    disabled={!aa.fold}
                    onClick={doFold}
                    aria-label="弃牌"
                  >
                    弃牌
                    <kbd className="ml-0.5 hidden rounded border border-white/15 px-1 text-[10px] opacity-70 sm:inline">
                      F
                    </kbd>
                  </button>
                  {aa.check ? (
                    <button
                      type="button"
                      className="btn btn-success btn-lg min-w-[100px] flex-1 xl:flex-none"
                      onClick={doCallOrCheck}
                      aria-label="过牌"
                    >
                      过牌
                      <kbd className="ml-0.5 hidden rounded border border-white/15 px-1 text-[10px] opacity-70 sm:inline">
                        C
                      </kbd>
                    </button>
                  ) : aa.call ? (
                    <button
                      type="button"
                      className="btn btn-success btn-lg min-w-[120px] flex-1 xl:flex-none"
                      onClick={doCallOrCheck}
                      aria-label={`跟注 ${aa.callAmount}`}
                    >
                      跟注 {formatChips(aa.callAmount)}
                      <kbd className="ml-0.5 hidden rounded border border-white/15 px-1 text-[10px] opacity-70 sm:inline">
                        C
                      </kbd>
                    </button>
                  ) : (
                    <button type="button" className="btn btn-lg min-w-[100px] flex-1 xl:flex-none" disabled>
                      无法跟注
                    </button>
                  )}
                </div>

                {aa.raise && (
                  <div className="table-raise-box min-w-0 flex-1 rounded-xl border border-white/[0.06] bg-black/20 p-3">
                    <div className="table-raise-top flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-[var(--text-1)]">
                        加注至（目标总下注额）
                      </span>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          className="input !min-h-[34px] !w-[104px] !py-1 text-right font-semibold tabular-nums"
                          min={aa.minRaiseTo}
                          max={aa.maxRaiseTo}
                          value={clampedRaise}
                          onChange={(e) => applyRaise(Number(e.target.value))}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              submitRaise();
                            }
                          }}
                          aria-label="加注金额"
                        />
                        <button
                          type="button"
                          className="btn btn-gold-fill btn-sm"
                          onClick={submitRaise}
                        >
                          {clampedRaise >= aa.maxRaiseTo
                            ? `全下至 ${formatChips(clampedRaise)}`
                            : `加注至 ${formatChips(clampedRaise)}`}
                        </button>
                      </div>
                    </div>
                    <div className="table-raise-bottom mt-2.5 flex flex-wrap items-center gap-2 sm:gap-3">
                      <input
                        type="range"
                        className="slider min-w-[120px] flex-1"
                        min={aa.minRaiseTo}
                        max={aa.maxRaiseTo}
                        step={Math.max(1, Math.min(activeTable.bigBlind, Math.max(1, aa.maxRaiseTo - aa.minRaiseTo)))}
                        value={clampedRaise}
                        style={{ '--fill': `${sliderPct}%` } as CSSProperties}
                        onChange={(e) => applyRaise(Number(e.target.value))}
                        aria-label="加注滑杆"
                      />
                      <div className="flex gap-1.5">
                        {(
                          [
                            ['min', '最小'],
                            ['half', '1/2 池'],
                            ['pot', '满池'],
                            ['max', '全下'],
                          ] as const
                        ).map(([kind, label]) => (
                          <button
                            key={kind}
                            type="button"
                            className="btn btn-sm !min-h-[30px] !px-2 text-xs"
                            onClick={() => applyRaise(computeQuickRaise(kind))}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="table-raise-hint mt-1.5 text-[11px] text-[var(--text-2)]">
                      范围 {formatChips(aa.minRaiseTo)} ~ {formatChips(aa.maxRaiseTo)}，不足最小加注仅可按全下处理。
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-6 text-xs text-[var(--text-2)]">
                <span>等待其他玩家行动…</span>
                {me && me.stack < activeTable.startingChips && !activeTable.allowRebuy && (
                  <span>本桌未开启补码</span>
                )}
              </div>
            )}
            </div>
          </div>
        </div>

      </div>

      {chatOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm">
          <div className="panel m-2 flex w-[88vw] max-w-[360px] flex-col overflow-hidden">
            <div className="flex items-center justify-end border-b border-[var(--line)] px-3 py-2">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setChatOpen(false)}
              >
                关闭 ✕
              </button>
            </div>
            <div className="flex min-h-0 flex-1 flex-col">
              <ChatPanel chats={chats} events={activeTable.events} readOnly={spectating} />
            </div>
          </div>
        </div>
      )}

      {confirmLeave && (
        <Modal
          title="确认离桌"
          onClose={() => setConfirmLeave(false)}
          widthClass="max-w-sm"
          footer={
            <>
              <button type="button" className="btn" onClick={() => setConfirmLeave(false)}>
                留在牌桌
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  setConfirmLeave(false);
                  doLeave();
                }}
              >
                确认离桌
              </button>
            </>
          }
        >
          <p className="text-sm leading-6 text-[var(--text-1)]">
            当前牌局正在进行中。现在离开将标记为「申请离桌」：本手将自动弃牌/过牌，本手结束后自动结算剩余筹码并返回大厅。
          </p>
        </Modal>
      )}

      {confirmClose && (
        <Modal
          title="关闭房间"
          onClose={() => setConfirmClose(false)}
          widthClass="max-w-sm"
          footer={
            <>
              <button type="button" className="btn" onClick={() => setConfirmClose(false)}>
                取消
              </button>
              <button type="button" className="btn btn-danger" onClick={handleCloseRoom}>
                确认关闭
              </button>
            </>
          }
        >
          <p className="text-sm leading-6 text-[var(--text-1)]">
            确认关闭牌桌「{activeTable.roomName}」？房间内所有玩家将被移出并自动结算返还剩余筹码，进行中的手牌不会写入历史。
          </p>
        </Modal>
      )}
    </div>
  );
}

function JoinPanel({
  roomId,
  room,
  loading,
  missing,
  onBack,
}: {
  roomId: string;
  room: RoomSummary | null;
  loading: boolean;
  missing: boolean;
  onBack: () => void;
}) {
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const connected = useTableStore((s) => s.connected);
  const navigate = useNavigate();
  const [buyIn, setBuyIn] = useState(0);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (room) setBuyIn(room.startingChips);
  }, [room?.id, room?.startingChips]);

  useEffect(() => {
    let cancelled = false;
    api<{ user: PublicUser }>('/me')
      .then((res) => {
        if (!cancelled) setUser(res.user);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [setUser]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <div className="panel px-6 py-5 text-sm text-[var(--text-1)]">正在加载牌桌信息…</div>
      </div>
    );
  }

  if (missing || !room) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <div className="panel w-full max-w-md p-6 text-center">
          <div className="text-3xl text-[var(--gold)]">♠</div>
          <h2 className="mt-3 text-lg font-semibold">房间不存在或已关闭</h2>
          <p className="mt-2 text-sm text-[var(--text-1)]">
            房间号 <span className="font-mono text-[var(--gold)]">{roomId}</span> 未找到对应牌桌，可能已被房主或管理员关闭。
          </p>
          <button type="button" className="btn btn-primary mt-5" onClick={onBack}>
            返回大厅
          </button>
        </div>
      </div>
    );
  }

  const isHost = user?.id === room.hostId;
  const isTournament = room.kind === 'tournament';
  const full = room.playerCount >= room.maxPlayers;
  const badge = phaseBadge(room.phase);
  const activePhase = room.phase !== 'waiting' && room.phase !== 'showdown';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!isTournament) {
      if (!Number.isInteger(buyIn) || buyIn < room.bigBlind || buyIn > room.startingChips) {
        setError(
          `带入筹码需为 ${formatChips(room.bigBlind)} ~ ${formatChips(room.startingChips)} 的整数`,
        );
        return;
      }
      if (room.isPrivate && !isHost && password.length > 0 && password.length < 4) {
        setError('房间密码错误');
        return;
      }
    }
    setBusy(true);
    const res = await useTableStore.getState().joinRoom(
      isTournament
        ? { roomId: room.id }
        : {
            roomId: room.id,
            buyIn,
            password: room.isPrivate && !isHost && password ? password : undefined,
          },
    );
    setBusy(false);
    if (!res.ok) setError(res.error ?? '入座失败，请稍后重试');
  };

  return (
    <div className="flex min-h-screen flex-col">
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between px-4 py-4">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onBack}>
          ← 返回大厅
        </button>
        <div className="flex items-center gap-2">
          <span className="logo-mark !h-8 !w-8 !text-base">♠</span>
          <span className="text-sm font-bold tracking-[0.16em] text-[var(--gold)]">POKER HALL</span>
        </div>
      </div>
      <div className="flex flex-1 items-center justify-center px-4 pb-10">
        <div className="grid w-full max-w-4xl gap-4 md:grid-cols-[1.1fr_1fr]">
          <div className="panel p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs tracking-wider text-[var(--text-2)]">
                  房号 <span className="font-mono text-[var(--gold)]">#{room.id}</span>
                </div>
                <h1 className="mt-1 text-2xl font-bold tracking-[0.03em] text-[var(--text-0)]">
                  {room.name}
                </h1>
                <div className="mt-1 text-sm text-[var(--text-1)]">房主：{room.hostName}</div>
              </div>
              <span className={badge.cls}>{badge.label}</span>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-2.5">
              <InfoTile label="盲注" value={`${formatChips(room.smallBlind)} / ${formatChips(room.bigBlind)}`} />
              <InfoTile label="初始筹码" value={formatChips(room.startingChips)} />
              <InfoTile label="已入座" value={`${room.playerCount} / ${room.maxPlayers}`} />
              <InfoTile label="行动倒计时" value={`${room.turnTimeoutSec} 秒`} />
              <InfoTile label="补码" value={isTournament ? '锦标赛不允许补码' : room.allowRebuy ? '允许（牌局间隙）' : '不允许'} />
              <InfoTile
                label="房间类型"
                value={`${isTournament ? '锦标赛牌桌' : room.isPrivate ? '私密房间' : '公开房间'}${
                  room.botCount > 0 ? ` · 电脑 ${room.botCount}` : ''
                }`}
              />
            </div>

            <div className="mt-5 rounded-xl border border-white/[0.06] bg-black/20 p-3.5 text-xs leading-6 text-[var(--text-2)]">
              {isTournament ? (
                <>
                  <div>· 报名费已在报名时扣除，开赛后参赛玩家自动入座，点击进入即可恢复牌局。</div>
                  <div>· 锦标赛不可补码、不可主动离桌，淘汰后按名次自动结算奖励。</div>
                  <div>· 本平台仅使用虚拟筹码，禁止任何形式的真钱交易。</div>
                </>
              ) : (
                <>
                  <div>· 买入筹码将从钱包余额中扣除，离桌时按桌上剩余筹码自动结算返还。</div>
                  <div>· 服务端权威规则，行动超时自动过牌或弃牌，连续 3 次超时自动离座。</div>
                  {!room.isPrivate && (
                    <div>· 公开牌桌入座后自动安排至少 3 名电脑玩家陪玩；电脑筹码不计入玩家资产、积分与排行。</div>
                  )}
                  <div>· 本平台仅使用虚拟筹码，禁止任何形式的真钱交易。</div>
                </>
              )}
            </div>
          </div>

          <div className="panel p-5 sm:p-6">
            <h2 className="text-lg font-semibold tracking-[0.04em]">入座牌桌</h2>
            <p className="mt-1 text-sm text-[var(--text-1)]">
              你好，{user?.displayName}。钱包余额{' '}
              <span className="font-semibold text-[var(--gold)]">◉ {formatChips(user?.balance ?? 0)}</span>
            </p>

            {!connected && (
              <div className="mt-3 rounded-lg border border-[rgba(212,168,83,0.35)] bg-[var(--gold-soft)] px-3 py-2 text-xs text-[#f0d9a6]">
                正在连接实时服务…
              </div>
            )}
            {activePhase && (
              <div className="mt-3 rounded-lg border border-white/[0.08] bg-black/20 px-3 py-2 text-xs leading-5 text-[var(--text-1)]">
                当前牌局正在进行中。现在入座后，将从下一手牌开始参与。
              </div>
            )}
            {full && !isTournament && (
              <div className="mt-3 rounded-lg border border-[rgba(224,108,95,0.4)] bg-[rgba(224,108,95,0.08)] px-3 py-2 text-xs text-[var(--danger)]">
                牌桌已满（{room.maxPlayers}/{room.maxPlayers}），暂时无法入座。
              </div>
            )}

            <form onSubmit={submit} className="mt-4 space-y-4">
              {!isTournament && (
              <>
              <div>
                <label className="label" htmlFor="join-buyin">
                  带入筹码（{formatChips(room.bigBlind)} ~ {formatChips(room.startingChips)}）
                </label>
                <div className="flex gap-2">
                  <input
                    id="join-buyin"
                    type="number"
                    className="input flex-1 tabular-nums"
                    min={room.bigBlind}
                    max={room.startingChips}
                    step={Math.max(1, room.smallBlind)}
                    value={buyIn}
                    onChange={(e) => setBuyIn(Math.floor(Number(e.target.value) || 0))}
                  />
                  <button
                    type="button"
                    className="btn shrink-0"
                    onClick={() => setBuyIn(room.startingChips)}
                  >
                    满额
                  </button>
                </div>
                <div className="mt-1.5 text-[11px] text-[var(--text-2)]">
                  满额带入 {formatChips(room.startingChips)} 筹码；也可少带一些降低单局风险。
                </div>
              </div>

              {room.isPrivate && !isHost && (
                <div>
                  <label className="label" htmlFor="join-password">
                    房间密码（如房间设置了密码）
                  </label>
                  <input
                    id="join-password"
                    type="password"
                    className="input"
                    maxLength={32}
                    placeholder="请输入房间密码"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
              )}
              {room.isPrivate && isHost && (
                <div className="rounded-lg border border-white/[0.06] bg-black/20 px-3 py-2 text-xs text-[var(--text-1)]">
                  你是房主，进入私密房间无需密码。
                </div>
              )}
              </>
              )}
              {isTournament && (
                <div className="rounded-lg border border-[rgba(155,123,255,0.35)] bg-[rgba(155,123,255,0.08)] px-3 py-2 text-xs leading-5 text-[var(--text-1)]">
                  赛事已开始，系统已为参赛玩家分配座位与初始筹码。非参赛玩家无法入座。
                </div>
              )}

              {error && <div className="field-error">{error}</div>}

              <button
                type="submit"
                className="btn btn-gold-fill btn-lg w-full"
                disabled={busy || (!isTournament && full)}
              >
                {busy
                  ? isTournament
                    ? '正在进入…'
                    : '正在入座…'
                  : isTournament
                    ? '进入赛事牌桌'
                    : full
                      ? '牌桌已满'
                      : `入座并带入 ${formatChips(buyIn)} 筹码`}
              </button>
            </form>
            {!isTournament && !room.isPrivate && (
              <button
                type="button"
                className="btn btn-ghost mt-3 w-full"
                onClick={() => navigate(`/table/${room.id}?spectate=1`)}
              >
                先观战（底牌隐藏 · 不占用座位）
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function InfoTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-white/[0.05] bg-black/20 px-3 py-2.5">
      <div className="text-[11px] text-[var(--text-2)]">{label}</div>
      <div className="mt-0.5 text-sm font-semibold text-[var(--text-0)]">{value}</div>
    </div>
  );
}

const QUICK_PHRASES = ['大家好', 'Nice hand!', 'Good luck', '谢谢', 'GG', '快点吧'];

export function ChatPanel({
  chats,
  events,
  readOnly = false,
}: {
  chats: ChatMessage[];
  events: ClientTableState['events'];
  readOnly?: boolean;
}) {
  const currentUserId = useAuthStore((s) => s.user?.id ?? null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chats.length]);

  const sendValue = async (value: string): Promise<boolean> => {
    if (!value || sending) return false;
    if (value.length > 120) {
      pushToast('消息不能超过 120 字', 'error');
      return false;
    }
    setSending(true);
    const res = await useTableStore.getState().sendChat(value);
    setSending(false);
    if (!res.ok) {
      pushToast(res.error ?? '发送失败，请稍后重试', 'error');
      return false;
    }
    return true;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const value = text.trim();
    if (!value) return;
    if (await sendValue(value)) setText('');
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
        <span className="text-sm font-semibold text-[var(--text-0)]">牌桌闲聊</span>
        <span className="text-[11px] text-[var(--text-2)]">{chats.length} 条</span>
      </div>
      <div ref={listRef} className="scroll-thin min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-3">
        {chats.length === 0 ? (
          <div className="rounded-lg border border-dashed border-white/10 px-3 py-5 text-center text-xs leading-5 text-[var(--text-2)]">
            文明交流，理性游戏。
            <br />
            发条消息打个招呼吧。
          </div>
        ) : (
          chats.map((m) => {
            const mine = m.userId === currentUserId;
            return (
              <div key={m.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                <div className="mb-0.5 flex items-center gap-1.5 text-[10px] text-[var(--text-2)]">
                  <span>{m.name}</span>
                  <span>{formatTime(m.at)}</span>
                </div>
                <div
                  className={`max-w-[88%] break-words rounded-xl border px-2.5 py-1.5 text-[13px] leading-5 ${
                    mine
                      ? 'border-[rgba(212,168,83,0.25)] bg-[var(--gold-soft)] text-[#f0d9a6]'
                      : 'border-white/[0.05] bg-black/25 text-[var(--text-0)]'
                  }`}
                >
                  {m.text}
                </div>
              </div>
            );
          })
        )}
      </div>
      {readOnly ? (
        <div className="border-t border-[var(--line)] px-3 py-2.5 text-xs text-[var(--text-2)]">
          观战模式下可查看牌桌动态，入座后才能发言。
        </div>
      ) : (
        <>
      <div className="flex flex-wrap gap-1.5 border-t border-[var(--line)] px-2.5 py-2">
        {QUICK_PHRASES.map((phrase) => (
          <button
            key={phrase}
            type="button"
            disabled={sending}
            onClick={() => void sendValue(phrase)}
            className="rounded-full border border-white/10 bg-black/20 px-2 py-1 text-[11px] text-[var(--text-1)] transition-colors hover:border-[var(--gold)] hover:text-[var(--gold)] disabled:opacity-50"
          >
            {phrase}
          </button>
        ))}
      </div>
      <form onSubmit={submit} className="flex items-center gap-2 border-t border-[var(--line)] p-2.5">
        <input
          className="input !min-h-[36px] flex-1"
          maxLength={120}
          placeholder="说点什么…（≤120 字）"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" className="btn btn-primary btn-sm" disabled={sending || !text.trim()}>
          发送
        </button>
      </form>
        </>
      )}
      <div className="border-t border-[var(--line)] px-3 py-2">
        <div className="mb-1 text-[10px] tracking-wider text-[var(--text-2)]">牌局动态</div>
        <div className="scroll-thin flex max-h-[110px] flex-col gap-1 overflow-y-auto">
          {events.length === 0 ? (
            <div className="text-[11px] text-[var(--text-2)]">暂无动态</div>
          ) : (
            events.slice(-14).map((ev, i) => (
              <div key={`${ev.at}-${i}`} className="flex gap-2 text-[11px] leading-4 text-[var(--text-1)]">
                <span className="shrink-0 text-[var(--text-2)]">{formatTime(ev.at)}</span>
                <span className="break-words">{ev.label}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
