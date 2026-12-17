import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type {
  BlackjackActionPayload,
  ClientBlackjackPlayer,
  ClientBlackjackState,
  PublicUser,
  RoomSummary,
} from '@poker/protocol';
import { api, errorMessage } from '../lib/api';
import {
  BLACKJACK_OUTCOME_LABEL,
  BLACKJACK_PHASE_LABEL,
  formatChips,
  formatSigned,
  phaseBadge,
} from '../lib/format';
import { useAuthStore } from '../store/auth';
import { findItem, itemColor, useCatalogStore } from '../store/catalog';
import { useTableStore } from '../store/table';
import { pushToast } from '../store/toast';
import { Modal } from '../components/Modal';
import { CartoonAvatar } from '../components/CartoonAvatar';
import { PlayingCard } from '../components/PlayingCard';
import { DealerFigure, type DealerAction } from '../components/DealerFigure';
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
import { ChatPanel } from './TablePage';

const BlackjackTable3D = lazy(() => import('../components/BlackjackTable3D'));

function useNow(interval = 250): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), interval);
    return () => window.clearInterval(timer);
  }, [interval]);
  return now;
}

function cardValue(card: string): number {
  const r = card[0];
  if (r === 'A') return 11;
  if (r === 'K' || r === 'Q' || r === 'J' || r === 'T') return 10;
  return Number(r);
}

function handValue(cards: string[]): { total: number; soft: boolean } {
  let total = 0;
  let aces = 0;
  for (const card of cards) {
    const v = cardValue(card);
    total += v;
    if (v === 11) aces += 1;
  }
  let soft = aces > 0;
  while (total > 21 && aces > 0) {
    total -= 10;
    aces -= 1;
  }
  if (aces === 0) soft = false;
  return { total, soft };
}

function bjSeatPoint(
  index: number,
  count: number,
  mobile: boolean,
  landscape = false,
): { x: number; y: number } {
  const total = Math.max(1, count);
  if (landscape) {
    if (total === 1) return { x: 50, y: 88 };
    const slots: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < total; i += 1) {
      if (i === 0) slots.push({ x: 10, y: 84 });
      else if (i === 1) slots.push({ x: 90, y: 84 });
      else if (i === 2) slots.push({ x: 8, y: 50 });
      else if (i === 3) slots.push({ x: 92, y: 50 });
      else if (i === 4) slots.push({ x: 27, y: 85 });
      else if (i === 5) slots.push({ x: 73, y: 85 });
      else slots.push({ x: 25, y: 30 });
    }
    return slots[Math.min(index, slots.length - 1)];
  }
  if (total === 1) return { x: 50, y: mobile ? 78 : 76 };
  const angle = 172 - (164 * index) / (total - 1);
  const rad = (angle * Math.PI) / 180;
  const rx = mobile ? 38 : 43;
  const ry = mobile ? 18 : 20;
  return {
    x: 50 + rx * Math.cos(rad),
    y: (mobile ? 74 : 73) + ry * Math.sin(rad),
  };
}

interface BjPlayerSeatProps {
  player: ClientBlackjackPlayer;
  x: number;
  y: number;
  phase: ClientBlackjackState['phase'];
  isTurn: boolean;
  isSelf: boolean;
  cardVersion: number;
}

function BjPlayerSeat({ player, x, y, phase, isTurn, isSelf, cardVersion }: BjPlayerSeatProps) {
  const catalog = useCatalogStore((s) => s.items);
  const frameItem = findItem(catalog, player.frame);
  const titleItem = findItem(catalog, player.title);
  const titleColor = titleItem ? itemColor(titleItem, 'color', '#d4a853') : '#d4a853';
  const activeOutcome = player.outcome;
  const outcomeCls =
    activeOutcome === 'win' || activeOutcome === 'blackjack'
      ? 'bj-seat-outcome-win'
      : activeOutcome === 'lose' || activeOutcome === 'bust'
        ? 'bj-seat-outcome-lose'
        : '';
  const showCards = phase !== 'waiting' && phase !== 'betting';
  const handCount = player.hands.length;

  return (
    <div
      className="bj-seat"
      style={{ left: `clamp(54px, ${x}%, calc(100% - 54px))`, top: `${y}%` }}
      data-testid={`bj-seat-${player.id}`}
    >
      <div
        className={`bj-seat-card ${isSelf ? 'bj-seat-self' : ''} ${isTurn ? 'bj-seat-active' : ''} ${outcomeCls}`}
      >
        {showCards && handCount > 0 && (
          <div className="mb-1 flex w-full flex-col items-center">
            {player.hands.map((hand, hi) => {
              const hv = handValue(hand.cards);
              const isActiveHand =
                phase === 'player_turns' && isTurn && player.activeHandIndex === hi;
              const outLabel = hand.outcome ? BLACKJACK_OUTCOME_LABEL[hand.outcome] ?? hand.outcome : null;
              return (
                <div
                  key={`${hi}-${hand.fromSplit ? 's' : 'm'}`}
                  className={`bj-hand-row ${isActiveHand ? 'bj-hand-active' : ''}`}
                >
                  {hand.cards.map((c, ci) => (
                    <PlayingCard
                      key={`${cardVersion}-${c}-${ci}`}
                      card={c}
                      size="xs"
                      animate
                      className="bj-deal-card"
                    />
                  ))}
                  <span className="bj-total-pill !px-1.5 !text-[10px]">
                    {hand.busted ? '爆' : hv.total}
                    {hv.soft && !hand.busted ? '软' : ''}
                  </span>
                  {handCount > 1 && outLabel && (
                    <span
                      className={`badge !px-1.5 !py-0 !text-[9px] !leading-4 ${
                        hand.outcome === 'win' || hand.outcome === 'blackjack'
                          ? 'badge-green'
                          : hand.outcome === 'push'
                            ? 'badge-gold'
                            : 'badge-red'
                      }`}
                    >
                      {outLabel}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {showCards && player.bet > 0 && (
          <div className="bj-seat-bet mb-1 flex items-center gap-1 rounded-full border border-[rgba(212,168,83,0.32)] bg-black/40 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-[#f0d9a6]">
            <span className="inline-block h-2 w-2 rounded-full bg-[var(--gold)]" />
            下注 {formatChips(player.bet)}
            {player.hands.some((h) => h.doubled) && (
              <span className="badge badge-gold !px-1 !py-0 !text-[9px] !leading-4">加倍</span>
            )}
          </div>
        )}

        <div className="bj-seat-avatar relative">
          <CartoonAvatar
            avatar={player.avatar}
            size={50}
            active={isTurn}
            frame={frameItem}
            className={isTurn ? 'seat-avatar-active' : ''}
          />
        </div>

        {titleItem && (
          <div
            className="bj-seat-title mt-1 max-w-full truncate rounded-full border px-1.5 py-[1px] text-[9px] font-semibold leading-4"
            style={{ color: titleColor, borderColor: `${titleColor}66`, backgroundColor: `${titleColor}1f` }}
            title={titleItem.name}
          >
            {titleItem.name}
          </div>
        )}
        <div className="bj-seat-name mt-0.5 flex max-w-full items-center justify-center gap-1 text-[11px] font-medium text-[var(--text-0)] sm:text-xs">
          <span className="truncate">{player.name}</span>
          {player.isBot && (
            <span className="badge badge-purple !px-1.5 !py-0 !text-[9px] !leading-4">电脑</span>
          )}
          {isSelf ? <span className="shrink-0">（我）</span> : null}
        </div>
        <div className="bj-seat-stack text-[11px] font-semibold tabular-nums text-[#f0d9a6] sm:text-xs">
          ◉ {formatChips(player.stack)}
        </div>

        <div className="bj-seat-badges mt-1 flex min-h-[16px] flex-wrap items-center justify-center gap-0.5">
          {player.pendingLeave && (
            <span className="badge badge-gold !px-1.5 !py-0 !text-[9px] !leading-4">离桌中</span>
          )}
          {!player.connected && !player.pendingLeave && (
            <span className="badge !px-1.5 !py-0 !text-[9px] !leading-4">离线</span>
          )}
          {phase === 'settled' && player.outcome && (
            <span
              className={`badge !px-1.5 !py-0 !text-[9px] !leading-4 ${
                player.outcome === 'win' || player.outcome === 'blackjack'
                  ? 'badge-green'
                  : player.outcome === 'push'
                    ? 'badge-gold'
                    : 'badge-red'
              }`}
            >
              {BLACKJACK_OUTCOME_LABEL[player.outcome] ?? player.outcome}
            </span>
          )}
        </div>

        {player.lastActionLabel && phase !== 'settled' && (
          <div
            className="bj-seat-action mt-1 max-w-full truncate rounded-md border border-white/10 bg-black/45 px-1.5 py-0.5 text-[10px] text-[var(--text-1)]"
            title={player.lastActionLabel}
          >
            {player.lastActionLabel}
          </div>
        )}

        {phase === 'settled' && player.net !== 0 && (
          <div
            className={`bj-seat-net mt-1 rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${
              player.net > 0
                ? 'bg-[rgba(95,191,143,0.18)] text-[var(--success)]'
                : 'bg-[rgba(224,108,95,0.16)] text-[var(--danger)]'
            }`}
          >
            {formatSigned(player.net)}
          </div>
        )}
      </div>
    </div>
  );
}

interface BjSnapshot {
  roomId: string;
  roundNumber: number;
  phase: ClientBlackjackState['phase'];
  dealerLen: number;
  holeHidden: boolean;
  totalPlayerCards: number;
  bets: Record<string, number>;
}

export function BlackjackPage() {
  const params = useParams();
  const roomId = (params.roomId ?? '').toUpperCase();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const wantSpectate = searchParams.get('spectate') === '1';
  const user = useAuthStore((s) => s.user);
  const table = useTableStore((s) => s.blackjack);
  const connected = useTableStore((s) => s.connected);
  const chats = useTableStore((s) => s.chats);
  const active = table && table.roomId === roomId ? table : null;
  const wasActiveRef = useRef(false);
  useEffect(() => {
    if (active && !wasActiveRef.current) {
      window.scrollTo({ top: 0 });
    }
    wasActiveRef.current = !!active;
  }, [active]);
  const catalogItems = useCatalogStore((s) => s.items);
  const themeItem = findItem(catalogItems, user?.equippedTheme);
  const feltStyle = themeItem
    ? ({
        '--felt-0': itemColor(themeItem, 'felt', '#0f3b2d'),
        '--felt-1': itemColor(themeItem, 'feltDark', '#0a2a20'),
      } as CSSProperties)
    : undefined;

  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches,
  );
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const onChange = () => setIsMobile(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const [compact3d, setCompact3d] = useState(() =>
    typeof window !== 'undefined' &&
    window.matchMedia('(max-width: 767px), (max-height: 500px)').matches,
  );
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px), (max-height: 500px)');
    const onChange = () => setCompact3d(mq.matches);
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

  const [chatOpen, setChatOpen] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [soundMuted, setSoundMuted] = useState(() => isSoundMuted());
  const [betAmount, setBetAmount] = useState(0);
  const [dealerAction, setDealerAction] = useState<DealerAction>('idle');
  const [dismissedRound, setDismissedRound] = useState(0);
  const [cardVersion, setCardVersion] = useState(1);
  const dealerTimerRef = useRef<number | null>(null);
  const prevRef = useRef<BjSnapshot | null>(null);
  const now = useNow(250);
  const skewRef = useRef(0);
  const serverNow = now + skewRef.current;
  const spectateAttemptedRef = useRef('');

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
      if (dealerTimerRef.current) window.clearTimeout(dealerTimerRef.current);
    },
    [],
  );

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
    if (active?.serverNow) skewRef.current = active.serverNow - Date.now();
  }, [active?.serverNow]);

  const triggerDealerAction = (action: DealerAction, resetMs: number) => {
    setDealerAction(action);
    if (dealerTimerRef.current) window.clearTimeout(dealerTimerRef.current);
    dealerTimerRef.current = window.setTimeout(() => {
      setDealerAction('idle');
      dealerTimerRef.current = null;
    }, resetMs);
  };

  useEffect(() => {
    if (!active) {
      prevRef.current = null;
      return;
    }
    const totalPlayerCards = active.players.reduce(
      (sum, p) => sum + p.hands.reduce((s, h) => s + h.cards.length, 0),
      0,
    );
    const snap: BjSnapshot = {
      roomId: active.roomId,
      roundNumber: active.roundNumber,
      phase: active.phase,
      dealerLen: active.dealerCards.length,
      holeHidden: active.dealerHoleHidden,
      totalPlayerCards,
      bets: Object.fromEntries(active.players.map((p) => [p.id, p.bet])),
    };
    const prev = prevRef.current;
    prevRef.current = snap;
    if (!prev || prev.roomId !== snap.roomId) return;
    if (prev.roundNumber !== snap.roundNumber) {
      setDismissedRound(0);
      return;
    }
    const newDealerCards = Math.max(0, snap.dealerLen - prev.dealerLen);
    const newPlayerCards = Math.max(0, snap.totalPlayerCards - prev.totalPlayerCards);
    const newCards = newDealerCards + newPlayerCards;
    if (newCards > 0) {
      setCardVersion((v) => v + 1);
      playDealSound(Math.min(4, newCards), 0);
      triggerDealerAction('deal', 680);
    }
    if (prev.holeHidden && !snap.holeHidden && snap.dealerLen >= prev.dealerLen) {
      playDealSound(1, 80);
      triggerDealerAction('reveal', 900);
    }
    if (snap.phase === 'settled' && prev.phase !== 'settled') {
      playChipCollectSound(180, 0.9);
      triggerDealerAction('payout', 900);
    }
    let betIncreased = false;
    for (const p of active.players) {
      if ((snap.bets[p.id] ?? 0) > (prev.bets[p.id] ?? 0)) betIncreased = true;
    }
    if (betIncreased) playChipPushSound(3, 0, 0.85);
  }, [active]);

  useEffect(() => {
    if (active?.phase === 'betting' && active.availableActions?.canBet) {
      const min = active.availableActions.minBet;
      const max = active.availableActions.maxBet;
      setBetAmount((v) => (v >= min && v <= max ? v : min));
    }
  }, [active?.phase, active?.availableActions?.canBet, active?.availableActions?.minBet, active?.availableActions?.maxBet]);

  const canSpectateRoom = !!roomInfo && roomInfo.kind === 'cash' && !roomInfo.isPrivate;
  useEffect(() => {
    if (!wantSpectate) {
      spectateAttemptedRef.current = '';
      return;
    }
    if (!connected || !roomInfo || roomMissing || !canSpectateRoom) return;
    if (active?.roomId === roomId) return;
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
  }, [wantSpectate, connected, roomInfo, roomMissing, canSpectateRoom, active?.roomId, roomId, navigate]);

  const viewer = active?.viewer ?? null;
  const viewerId = viewer?.playerId ?? user?.id ?? null;
  const me = active?.players.find((p) => p.id === viewerId) ?? null;
  const spectating = active?.spectating ?? false;
  const isHost = !!active && !active.spectating && user?.id === active.hostId;
  const aa = active?.availableActions ?? null;
  const isActiveRound = !!active && active.phase !== 'waiting' && active.phase !== 'settled';
  const eligibleCount = active ? active.players.filter((p) => p.stack > 0 && !p.pendingLeave).length : 0;
  const canStart = !!active && (active.phase === 'waiting' || active.phase === 'settled') && eligibleCount >= 1;
  const activeTurnPlayer = active?.currentTurnPlayerId
    ? active.players.find((p) => p.id === active.currentTurnPlayerId) ?? null
    : null;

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
      useTableStore.setState({
        table: null,
        blackjack: null,
        joinInfo: null,
        spectateInfo: null,
        chats: [],
        kickedNotice: null,
      });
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
  const doLeave = () => {
    if (active?.spectating) {
      useTableStore.getState().leaveRoom();
      pushToast('已退出观战', 'success');
      navigate('/');
      return;
    }
    useTableStore.getState().leaveRoom();
    pushToast(isActiveRound ? '已申请离桌，本局结束后自动结算' : '已离桌并结算筹码', 'success');
    navigate('/');
  };
  const requestLeave = () => {
    if (!active) {
      navigate('/');
      return;
    }
    if (active.spectating) {
      doLeave();
      return;
    }
    if (isActiveRound) setConfirmLeave(true);
    else doLeave();
  };
  const switchToSeat = () => {
    useTableStore.getState().leaveRoom();
    navigate(`/table/${roomId}`, { replace: true });
  };

  const send = (action: BlackjackActionPayload) => {
    void useTableStore.getState().sendAction(action).then((res) => {
      if (!res.ok && res.error) pushToast(res.error, 'error');
    });
  };

  useEffect(() => {
    if (!active || !active.yourTurn || !aa) return;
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
      if (key === 'h' && aa.hit) {
        e.preventDefault();
        send({ type: 'hit' });
      } else if (key === 's' && aa.stand) {
        e.preventDefault();
        send({ type: 'stand' });
      } else if (key === 'd' && aa.double) {
        e.preventDefault();
        send({ type: 'double' });
      } else if (key === 'p' && aa.split) {
        e.preventDefault();
        send({ type: 'split' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const betPresets = useMemo(() => {
    if (!active || !aa?.canBet) return [];
    const min = aa.minBet;
    const max = aa.maxBet;
    const candidates = [min, min * 2, min * 5, Math.round((min + max) / 2), max];
    const unique: number[] = [];
    for (const v of candidates) {
      const clamped = Math.min(max, Math.max(min, Math.round(v)));
      if (!unique.includes(clamped)) unique.push(clamped);
    }
    return unique.sort((a, b) => a - b);
  }, [active, aa?.canBet, aa?.minBet, aa?.maxBet]);

  const clampedBet = aa?.canBet
    ? Math.min(aa.maxBet, Math.max(aa.minBet, Math.floor(betAmount || aa.minBet)))
    : 0;

  if (!active) {
    if (wantSpectate && roomInfo && canSpectateRoom && !roomMissing) {
      return (
        <div className="flex min-h-screen items-center justify-center p-6">
          <div className="panel w-full max-w-sm p-6 text-center">
            <div className="text-3xl text-[var(--gold)]">21</div>
            <h2 className="mt-3 text-lg font-semibold">正在进入 21 点观战…</h2>
            <p className="mt-2 text-sm leading-6 text-[var(--text-1)]">
              观战模式下所有玩家的手牌与庄家暗牌实时隐藏，你将以旁观视角观看本桌牌局。
            </p>
            <button type="button" className="btn mt-5" onClick={() => navigate('/')}>
              返回大厅
            </button>
          </div>
        </div>
      );
    }
    return (
      <BlackjackJoinPanel
        roomId={roomId}
        room={roomInfo}
        loading={roomLoading}
        missing={roomMissing}
        onBack={() => navigate('/')}
      />
    );
  }

  const autoNextSec = active.autoNextAt
    ? Math.max(0, Math.ceil((active.autoNextAt - serverNow) / 1000))
    : 0;
  const viewerCards = viewerId ? active.players.find((p) => p.id === viewerId) : null;
  const canRebuy =
    !!me &&
    active.allowRebuy &&
    me.stack < active.startingChips &&
    !isActiveRound &&
    !(active.phase === 'betting' && me.hands.length > 0);
  const dealerValue = active.dealerCards.length > 0 ? active.dealerValue : 0;
  const settledVisible =
    active.phase === 'settled' && !!active.message && dismissedRound !== active.roundNumber;
  const showDealerCards = active.phase !== 'waiting' && active.phase !== 'betting';
  const sortedPlayers = [...active.players].sort((a, b) => a.seatIndex - b.seatIndex);
  const seatCount = sortedPlayers.length;
  const points = sortedPlayers.map((p, i) => ({
    player: p,
    pos: bjSeatPoint(i, seatCount, isMobile, compactLandscape),
  }));

  return (
    <div className={`game-page bj-page flex min-h-screen flex-col${compactLandscape ? ' game-landscape' : ''}`}>
      <header className="game-header sticky top-0 z-40 border-b border-[var(--line)] bg-[rgba(8,19,15,0.9)] backdrop-blur">
        <div className="game-header-inner mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 sm:min-h-[54px]">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={requestLeave}
          >
            ← 返回大厅
          </button>
          <div className="game-title flex min-w-0 items-center gap-2">
            <span className="game-room-name max-w-[160px] truncate text-sm font-semibold text-[var(--text-0)] sm:max-w-[260px] sm:text-base">
              {active.roomName}
            </span>
            <span className="badge badge-gold font-mono tracking-wider">#{active.roomId}</span>
            <span className="badge badge-purple">21点</span>
            {spectating && (
              <span className="badge badge-gold" data-testid="spectator-badge">
                观战 · {active.spectatorCount} 人
              </span>
            )}
          </div>
          <div className="hidden items-center gap-2 text-xs text-[var(--text-1)] lg:flex">
            <span>
              限红 {formatChips(active.minBet)} ~ {formatChips(active.maxBet)}
            </span>
            <span>· {active.deckCount} 副牌</span>
            <span>· 倒计时 {active.turnTimeoutSec}s</span>
            <span>· 初始 {formatChips(active.startingChips)}</span>
            {active.roundNumber > 0 && <span>· 第 {active.roundNumber} 局</span>}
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
              title="切换发牌、筹码与结算音效"
              aria-pressed={!soundMuted}
              data-testid="sound-toggle"
            >
              音效{soundMuted ? '关' : '开'}
            </button>
            {!spectating && (
              <button type="button" className="btn btn-ghost btn-sm landscape-hide" onClick={copyInvite}>
                复制邀请链接
              </button>
            )}
            {canRebuy && !spectating && (
              <button type="button" className="btn btn-sm" onClick={handleRebuy}>
                补码至 {formatChips(active.startingChips)}
              </button>
            )}
            {me && !spectating && (
              <button type="button" className="btn btn-sm" onClick={requestLeave}>
                离桌
              </button>
            )}
            {spectating && (
              <button type="button" className="btn btn-sm" onClick={requestLeave}>
                退出观战
              </button>
            )}
            {isHost && (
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

      <div className="game-body mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-3 px-2 py-3 sm:px-3">
        {!connected && (
          <div className="flex items-center gap-2 rounded-xl border border-[rgba(212,168,83,0.45)] bg-[var(--gold-soft)] px-4 py-2 text-sm text-[#f0d9a6]">
            <span className="inline-block h-2 w-2 shrink-0 animate-pulse rounded-full bg-[var(--gold)]" />
            网络连接中断，正在重连… 重连成功后将自动恢复牌桌状态
          </div>
        )}

        <div className={`bj-stage game-stage table-stage relative mx-auto w-full max-w-[1320px] select-none${use3D ? ' bj-stage-3d' : ''}`}>
          {use3D ? (
            <>
              <div className="absolute inset-0 overflow-hidden rounded-[28px]">
                <Suspense
                  fallback={
                    <div className="flex h-full items-center justify-center text-xs text-[var(--text-2)]">
                      正在加载 3D 21点牌桌与荷官…
                    </div>
                  }
                >
                  <BlackjackTable3D
                    state={active}
                    felt={feltColors.felt}
                    feltDark={feltColors.feltDark}
                    dealerAction={dealerAction}
                    onFallback={handle3DFallback}
                    compact={compact3d}
                    landscape={compactLandscape}
                  />
                </Suspense>
              </div>
            </>
          ) : (
            <>
              <div className="bj-felt-wrap">
                <div className="bj-felt" style={feltStyle}>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 px-6 text-center">
                    {active.phase === 'waiting' ? (
                      <>
                        <span className="text-sm font-semibold tracking-[0.16em] text-[#cfe3d7]">
                          BLACKJACK · 21
                        </span>
                        <div className="text-xs text-[rgba(207,227,215,0.78)]">
                          等待玩家入座（{active.players.length}/{active.maxPlayers}）
                        </div>
                      </>
                    ) : (
                      <>
                        <span className="badge badge-gold">
                          {BLACKJACK_PHASE_LABEL[active.phase] ?? active.phase}
                        </span>
                        <div className="text-[11px] text-[rgba(207,227,215,0.8)]">
                          第 {active.roundNumber} 局 · {active.deckCount} 副牌
                        </div>
                        {active.phase === 'betting' && (
                          <div className="mt-1 text-xs text-[#f0d9a6]">请在下注阶段完成下注</div>
                        )}
                        {active.phase === 'dealing' && (
                          <div className="mt-1 text-xs text-[#f0d9a6]">荷官正在发牌…</div>
                        )}
                        {active.phase === 'dealer_turn' && (
                          <div className="mt-1 text-xs text-[#f0d9a6]">
                            荷官补牌中（17 点停牌）…
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>

              <DealerFigure action={dealerAction} />

              <div className="bj-dealer-cards">
                {showDealerCards ? (
                  <>
                    {active.dealerCards.map((c, i) => (
                      <PlayingCard
                        key={`${active.roundNumber}-d-${i}-${c}`}
                        card={c}
                        size={compactLandscape ? 'lg' : isMobile ? 'sm' : 'md'}
                        animate
                        className="bj-deal-card"
                      />
                    ))}
                    {active.dealerHoleHidden && (
                      <PlayingCard
                        key={`${active.roundNumber}-hole`}
                        faceDown
                        size={compactLandscape ? 'lg' : isMobile ? 'sm' : 'md'}
                        className="bj-deal-card"
                      />
                    )}
                    <span
                      className="bj-total-pill"
                      data-testid="dealer-value"
                      title={active.dealerSoft ? '软点数' : '点数'}
                    >
                      {dealerValue}
                      {active.dealerSoft ? ' 软' : ''}
                      {active.dealerHoleHidden ? ' + ?' : ''}
                    </span>
                  </>
                ) : (
                  <>
                    <PlayingCard card={null} size={compactLandscape ? 'lg' : isMobile ? 'sm' : 'md'} />
                    <PlayingCard card={null} size={compactLandscape ? 'lg' : isMobile ? 'sm' : 'md'} />
                  </>
                )}
              </div>
            </>
          )}

          {!use3D &&
            points.map(({ player, pos }) => (
              <BjPlayerSeat
                key={player.id}
                player={player}
                x={pos.x}
                y={pos.y}
                phase={active.phase}
                isTurn={active.phase === 'player_turns' && active.currentTurnPlayerId === player.id}
                isSelf={player.id === viewerId}
                cardVersion={cardVersion}
              />
            ))}

          {compactLandscape && viewerCards && viewerCards.hands.length > 0 && (
            <div className="stage-hero-hand bj-stage-hero" data-testid="bj-stage-my-cards">
              {viewerCards.hands.map((h, i) => {
                const hv = handValue(h.cards);
                return (
                  <div key={`hero-${i}`} className="stage-hero-group">
                    <div className="flex items-center gap-1">
                      {h.cards.map((c, ci) => (
                        <PlayingCard
                          key={`${active.roundNumber}-hero-${i}-${ci}-${c}`}
                          card={c}
                          size="xl"
                          animate
                          className="bj-deal-card stage-hero-card"
                        />
                      ))}
                    </div>
                    <span className="bj-total-pill">
                      {viewerCards.hands.length > 1 ? `第${i + 1}手 ` : ''}
                      {h.busted ? '爆' : hv.total}
                      {hv.soft && !h.busted ? ' 软' : ''}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {settledVisible && (
            <div className="absolute inset-0 z-30 flex items-center justify-center p-2 sm:p-4">
              <div className="scroll-thin panel fade-in max-h-full w-full max-w-[540px] overflow-y-auto border-[rgba(212,168,83,0.45)] bg-[rgba(9,22,17,0.95)] p-4 shadow-[0_20px_60px_rgba(0,0,0,0.65)]">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs tracking-wider text-[var(--gold)]">
                      第 {active.roundNumber} 局 · 荷官结算
                    </div>
                    <div className="mt-1 text-sm font-semibold leading-6 text-[var(--text-0)]">
                      {active.message}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-1)]">
                      <span>庄家点数</span>
                      <span className="bj-total-pill">{dealerValue}{active.dealerSoft ? ' 软' : ''}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm shrink-0"
                    onClick={() => setDismissedRound(active.roundNumber)}
                  >
                    查看桌面
                  </button>
                </div>

                <div className="mt-3 space-y-1.5">
                  {[...active.players]
                    .sort((a, b) => b.net - a.net)
                    .map((p) => (
                      <div
                        key={p.id}
                        className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 ${
                          p.net > 0
                            ? 'border-[rgba(95,191,143,0.35)] bg-[rgba(95,191,143,0.08)]'
                            : 'border-white/[0.05] bg-black/20'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-sm font-medium text-[var(--text-0)]">
                              {p.name}
                            </span>
                            {p.isBot && (
                              <span className="badge badge-purple !px-1.5 !py-0 !text-[10px]">电脑</span>
                            )}
                            {p.id === viewerId && (
                              <span className="badge badge-gold !px-1.5 !py-0 !text-[10px]">我</span>
                            )}
                            {p.outcome && (
                              <span
                                className={`badge !px-1.5 !py-0 !text-[10px] ${
                                  p.outcome === 'win' || p.outcome === 'blackjack'
                                    ? 'badge-green'
                                    : p.outcome === 'push'
                                      ? 'badge-gold'
                                      : 'badge-red'
                                }`}
                              >
                                {BLACKJACK_OUTCOME_LABEL[p.outcome] ?? p.outcome}
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap gap-x-2 gap-y-1">
                            {p.hands.map((h, hi) => {
                              const hv = handValue(h.cards);
                              return (
                                <div key={hi} className="flex items-center gap-1">
                                  {h.cards.map((c, ci) => (
                                    <PlayingCard key={ci} card={c} size="xs" />
                                  ))}
                                  <span className="text-[11px] text-[var(--text-2)]">
                                    {h.busted ? '爆牌' : hv.total} 点 · 下注 {formatChips(h.bet)}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                        <div
                          className={`w-20 shrink-0 text-right text-sm font-semibold tabular-nums ${
                            p.net > 0
                              ? 'text-[var(--success)]'
                              : p.net < 0
                                ? 'text-[var(--danger)]'
                                : 'text-[var(--text-2)]'
                          }`}
                        >
                          {formatSigned(p.net)}
                        </div>
                      </div>
                    ))}
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] pt-3">
                  <span className="text-xs text-[var(--text-1)]">
                    {active.autoNextAt
                      ? `将在 ${autoNextSec} 秒后自动进入下一局下注`
                      : '等待开始下一局'}
                  </span>
                  {me && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={!canStart}
                      onClick={handleStart}
                    >
                      提前开始下一局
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
                <span className="badge badge-gold !py-0">手牌与暗牌已隐藏</span>
              </div>
              <div className="mt-1 text-xs leading-5 text-[var(--text-1)]">
                你正在旁观本桌 21 点牌局，无法下注、行动或发言。当前观战 {active.spectatorCount} 人，空余座位可入座参与下一局。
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

        <div className={`bj-control-panel panel p-3 sm:p-4 ${spectating ? 'hidden' : ''}`}>
          <div className="game-info-row flex flex-wrap items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs tracking-wider text-[var(--text-2)]">我的手牌</span>
                {viewerCards?.hands.length ? (
                  viewerCards.hands.map((h, i) => {
                    const hv = handValue(h.cards);
                    return (
                      <span
                        key={i}
                        className={`badge ${
                          h.busted
                            ? 'badge-red'
                            : h.blackjack
                              ? 'badge-gold'
                              : h.outcome === 'win'
                                ? 'badge-green'
                                : 'badge'
                        }`}
                      >
                        第 {i + 1} 手 · {h.busted ? '爆牌' : `${hv.total}${hv.soft ? ' 软' : ''} 点`}
                        {h.outcome ? ` · ${BLACKJACK_OUTCOME_LABEL[h.outcome] ?? h.outcome}` : ''}
                      </span>
                    );
                  })
                ) : (
                  <span className="text-xs text-[var(--text-2)]">
                    {active.phase === 'waiting'
                      ? '等待开局'
                      : active.phase === 'betting'
                        ? '尚未下注'
                        : '等待发牌'}
                  </span>
                )}
              </div>
              {viewerCards && viewerCards.hands.length > 0 && (
                <div className="mt-2 flex flex-wrap items-start gap-x-4 gap-y-2" data-testid="bj-my-cards">
                  {viewerCards.hands.map((h, i) => (
                    <div key={i} className="flex items-end gap-1.5">
                      <div className="flex items-center gap-1">
                        {h.cards.map((c, ci) => (
                          <PlayingCard
                            key={`${active.roundNumber}-${i}-${ci}-${c}`}
                            card={c}
                            size="lg"
                            animate
                            className="bj-deal-card"
                          />
                        ))}
                      </div>
                      {viewerCards.hands.length > 1 && (
                        <span className="badge badge-gold !py-0">第 {i + 1} 手</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
              <div className="mt-1.5 text-[11px] text-[var(--text-2)]">
                {me
                  ? `我的筹码 ◉ ${formatChips(me.stack)} · 本局下注 ${formatChips(me.bet)} · 本局盈亏 ${formatSigned(me.net)}`
                  : '未入座'}
              </div>
            </div>

            <div className="max-w-[460px] text-right text-sm leading-6 text-[var(--text-1)]">
              {active.phase === 'waiting' ? (
                eligibleCount >= 1
                  ? '玩家已就绪，可以开始 21 点下注'
                  : `等待玩家入座（${active.players.length}/${active.maxPlayers}）`
              ) : active.phase === 'betting' ? (
                aa?.canBet ? (
                  <span className="font-semibold text-[var(--gold)]">轮到你下注</span>
                ) : me && me.hands.length > 0 ? (
                  '已下注，等待其他玩家完成下注…'
                ) : me ? (
                  '筹码不足或已申请离桌，等待本局结束'
                ) : (
                  '旁观视角'
                )
              ) : active.phase === 'settled' ? (
                active.autoNextAt ? (
                  `下一局将在 ${autoNextSec} 秒后自动开始`
                ) : (
                  '等待开始下一局'
                )
              ) : active.yourTurn && aa ? (
                <>
                  <span className="font-semibold text-[var(--gold)]">轮到你行动</span>
                  <div className="hidden text-[11px] text-[var(--text-2)] sm:block">
                    H 要牌 · S 停牌 · D 加倍 · P 分牌
                  </div>
                </>
              ) : active.phase === 'dealer_turn' ? (
                '荷官正在补牌…'
              ) : active.phase === 'dealing' ? (
                '荷官正在发牌…'
              ) : activeTurnPlayer ? (
                <>
                  等待 <span className="text-[var(--text-0)]">{activeTurnPlayer.name}</span> 行动…
                  {active.turnDeadline && (
                    <span className="ml-1 tabular-nums text-[var(--gold)]">
                      {Math.max(0, Math.ceil((active.turnDeadline - serverNow) / 1000))}s
                    </span>
                  )}
                </>
              ) : (
                '等待行动…'
              )}
            </div>
          </div>

          <div className="divider game-panel-divider my-3" />

          <div className="game-action-area bj-action-area">
          {active.phase === 'waiting' ? (
            <div className="bj-action-row flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-[var(--text-2)]">
                {me
                  ? '至少需要 1 名有筹码的玩家即可开始下注，公开牌桌电脑陪玩会自动参与。'
                  : '入座后即可参与 21 点牌局。'}
              </div>
              {me && (
                <button
                  type="button"
                  className="btn btn-gold-fill btn-lg min-w-[150px]"
                  disabled={!canStart}
                  onClick={handleStart}
                >
                  开始下注
                </button>
              )}
            </div>
          ) : active.phase === 'betting' ? (
            aa?.canBet ? (
              <div className="bj-bet-box flex flex-col gap-3">
                <div className="bj-bet-presets flex flex-wrap items-center gap-2">
                  <span className="text-xs text-[var(--text-1)]">选择下注金额：</span>
                  {betPresets.map((amount) => (
                    <button
                      key={amount}
                      type="button"
                      className={`bj-chip-btn ${clampedBet === amount ? 'selected' : ''}`}
                      onClick={() => setBetAmount(amount)}
                    >
                      <span className="inline-block h-2.5 w-2.5 rounded-full border border-white/40 bg-[var(--gold)]" />
                      {formatChips(amount)}
                    </button>
                  ))}
                </div>
                <div className="bj-bet-custom flex flex-wrap items-center gap-2">
                  <label className="text-xs text-[var(--text-1)]" htmlFor="bj-bet-input">
                    自定义
                  </label>
                  <input
                    id="bj-bet-input"
                    type="number"
                    className="input !min-h-[38px] !w-[130px] text-right font-semibold tabular-nums"
                    min={aa.minBet}
                    max={aa.maxBet}
                    step={Math.max(1, Math.min(10, aa.maxBet - aa.minBet))}
                    value={clampedBet}
                    onChange={(e) => setBetAmount(Math.floor(Number(e.target.value) || 0))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        send({ type: 'bet', amount: clampedBet });
                      }
                    }}
                    aria-label="自定义下注金额"
                  />
                  <span className="bj-bet-limit text-[11px] text-[var(--text-2)]">
                    限额 {formatChips(aa.minBet)} ~ {formatChips(aa.maxBet)}
                  </span>
                  <button
                    type="button"
                    className="btn btn-gold-fill btn-lg bj-bet-submit ml-auto min-w-[160px]"
                    onClick={() => send({ type: 'bet', amount: clampedBet })}
                  >
                    下注 {formatChips(clampedBet)}
                  </button>
                </div>
              </div>
            ) : (
              <div className="bj-action-row flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-[var(--text-2)]">
                  {me && me.pendingLeave
                    ? '你已申请离桌，等待本局结束自动结算。'
                    : me && me.hands.length > 0
                      ? `你已下注 ${formatChips(me.bet)}，等待荷官发牌…`
                      : me && me.stack < active.minBet
                        ? '筹码不足以最低下注，请在本局结束后补码。'
                        : '等待其他玩家完成下注…'}
                </div>
                {me && me.hands.length > 0 && (
                  <span className="badge badge-gold">已下注 {formatChips(me.bet)}</span>
                )}
              </div>
            )
          ) : active.phase === 'settled' ? (
            <div className="bj-action-row flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-[var(--text-2)]">
                {active.autoNextAt
                  ? `${autoNextSec} 秒后自动进入下一局下注，也可提前开始。`
                  : '当前没有自动开始倒计时。'}
              </div>
              {me && (
                <button
                  type="button"
                  className="btn btn-primary min-w-[130px]"
                  disabled={!canStart}
                  onClick={handleStart}
                >
                  下一局
                </button>
              )}
            </div>
          ) : active.yourTurn && aa ? (
            <div className="bj-action-buttons flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="btn btn-success btn-lg min-w-[110px] flex-1 sm:flex-none"
                disabled={!aa.hit}
                onClick={() => send({ type: 'hit' })}
                aria-label="要牌"
              >
                要牌
                <kbd className="ml-0.5 hidden rounded border border-white/15 px-1 text-[10px] opacity-70 sm:inline">H</kbd>
              </button>
              <button
                type="button"
                className="btn btn-danger btn-lg min-w-[110px] flex-1 sm:flex-none"
                disabled={!aa.stand}
                onClick={() => send({ type: 'stand' })}
                aria-label="停牌"
              >
                停牌
                <kbd className="ml-0.5 hidden rounded border border-white/15 px-1 text-[10px] opacity-70 sm:inline">S</kbd>
              </button>
              <button
                type="button"
                className="btn btn-gold-fill btn-lg min-w-[110px] flex-1 sm:flex-none"
                disabled={!aa.double}
                onClick={() => send({ type: 'double' })}
                aria-label="加倍"
                title="再下一倍注，只补一张牌"
              >
                加倍
                <kbd className="ml-0.5 hidden rounded border border-white/15 px-1 text-[10px] opacity-70 sm:inline">D</kbd>
              </button>
              <button
                type="button"
                className="btn btn-lg min-w-[110px] flex-1 sm:flex-none"
                disabled={!aa.split}
                onClick={() => send({ type: 'split' })}
                aria-label="分牌"
                title="两张同点数牌分成两手（最多 2 手，分 A 只补一张）"
              >
                分牌
                <kbd className="ml-0.5 hidden rounded border border-white/15 px-1 text-[10px] opacity-70 sm:inline">P</kbd>
              </button>
            </div>
          ) : (
            <div className="bj-action-row flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-2)]">
              <span>
                {active.phase === 'dealing'
                  ? '荷官正在逐张发牌…'
                  : active.phase === 'dealer_turn'
                    ? '荷官正在补牌，庄家 17 点停牌…'
                    : activeTurnPlayer
                      ? `等待 ${activeTurnPlayer.name} 行动…`
                      : '等待行动…'}
              </span>
              {me && me.stack < active.startingChips && !active.allowRebuy && (
                <span>本桌未开启补码</span>
              )}
            </div>
          )}
          </div>
        </div>
      </div>

      {chatOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm">
          <div className="panel m-2 flex w-[88vw] max-w-[360px] flex-col overflow-hidden">
            <div className="flex items-center justify-end border-b border-[var(--line)] px-3 py-2">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setChatOpen(false)}>
                关闭 ✕
              </button>
            </div>
            <div className="flex min-h-0 flex-1 flex-col">
              <ChatPanel chats={chats} events={active.events} readOnly={spectating} />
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
            {active.phase === 'betting'
              ? '当前处于下注阶段。现在离开将放弃本局下注并自动结算，已下注筹码按弃局处理。'
              : '当前牌局正在进行中。现在离开将标记为「申请离桌」：本局将自动停牌，本局结束后自动结算剩余筹码并返回大厅。'}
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
            确认关闭 21 点牌桌「{active.roomName}」？房间内所有玩家将被移出并自动结算返还剩余筹码（未结算下注一并返还），进行中的局不会写入历史。
          </p>
        </Modal>
      )}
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

function BlackjackJoinPanel({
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
        <div className="panel px-6 py-5 text-sm text-[var(--text-1)]">正在加载 21 点牌桌信息…</div>
      </div>
    );
  }

  if (missing || !room) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <div className="panel w-full max-w-md p-6 text-center">
          <div className="text-3xl text-[var(--gold)]">21</div>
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
  const full = room.playerCount >= room.maxPlayers;
  const badge = phaseBadge(room.phase);
  const activePhase = room.phase !== 'waiting' && room.phase !== 'showdown' && room.phase !== 'settled';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!Number.isInteger(buyIn) || buyIn < room.minBet || buyIn > room.startingChips) {
      setError(`带入筹码需为 ${formatChips(room.minBet)} ~ ${formatChips(room.startingChips)} 的整数`);
      return;
    }
    if (room.isPrivate && !isHost && password.length > 0 && password.length < 4) {
      setError('房间密码错误');
      return;
    }
    setBusy(true);
    const res = await useTableStore.getState().joinRoom({
      roomId: room.id,
      buyIn,
      password: room.isPrivate && !isHost && password ? password : undefined,
    });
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
          <span className="logo-mark !h-8 !w-8 !text-base">21</span>
          <span className="text-sm font-bold tracking-[0.16em] text-[var(--gold)]">BLACKJACK HALL</span>
        </div>
      </div>
      <div className="flex flex-1 items-center justify-center px-4 pb-10">
        <div className="grid w-full max-w-4xl gap-4 md:grid-cols-[1.1fr_1fr]">
          <div className="panel p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-xs tracking-wider text-[var(--text-2)]">
                  <span className="badge badge-purple">21点</span>
                  <span>
                    房号 <span className="font-mono text-[var(--gold)]">#{room.id}</span>
                  </span>
                </div>
                <h1 className="mt-1 text-2xl font-bold tracking-[0.03em] text-[var(--text-0)]">
                  {room.name}
                </h1>
                <div className="mt-1 text-sm text-[var(--text-1)]">房主：{room.hostName}</div>
              </div>
              <span className={badge.cls}>{badge.label}</span>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-2.5">
              <InfoTile
                label="下注限额"
                value={`${formatChips(room.minBet)} ~ ${formatChips(room.maxBet)}`}
              />
              <InfoTile label="初始筹码" value={formatChips(room.startingChips)} />
              <InfoTile label="已入座" value={`${room.playerCount} / ${room.maxPlayers}`} />
              <InfoTile label="牌靴" value="6 副牌 · 庄家 17 点停" />
              <InfoTile label="补码" value={room.allowRebuy ? '允许（局间）' : '不允许'} />
              <InfoTile
                label="房间类型"
                value={`${room.isPrivate ? '私密房间' : '公开房间'}${
                  room.botCount > 0 ? ` · 电脑 ${room.botCount}` : ''
                }`}
              />
            </div>

            <div className="mt-5 rounded-xl border border-white/[0.06] bg-black/20 p-3.5 text-xs leading-6 text-[var(--text-2)]">
              <div>· 每位玩家独立与荷官比点数，2-7 人同桌；K/Q/J/10 计 10 点，A 计 1 或 11 点。</div>
              <div>· 黑杰克（首两张 A+10 点）赔 1.5 倍，普通获胜 1 倍，平局返还下注。</div>
              <div>· 可要牌、停牌、加倍或分牌（最多 2 手，分 A 只补 1 张），庄家 17 点停牌。</div>
              <div>· 买入筹码从钱包扣除，离桌自动结算剩余筹码返还；本平台仅使用虚拟筹码。</div>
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
                当前牌局正在进行中。现在入座后，将从下一局开始参与。
              </div>
            )}
            {full && (
              <div className="mt-3 rounded-lg border border-[rgba(224,108,95,0.4)] bg-[rgba(224,108,95,0.08)] px-3 py-2 text-xs text-[var(--danger)]">
                牌桌已满（{room.maxPlayers}/{room.maxPlayers}），暂时无法入座。
              </div>
            )}

            <form onSubmit={submit} className="mt-4 space-y-4">
              <div>
                <label className="label" htmlFor="join-buyin">
                  带入筹码（{formatChips(room.minBet)} ~ {formatChips(room.startingChips)}）
                </label>
                <div className="flex gap-2">
                  <input
                    id="join-buyin"
                    type="number"
                    className="input flex-1 tabular-nums"
                    min={room.minBet}
                    max={room.startingChips}
                    step={Math.max(1, room.minBet)}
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
                  满额带入 {formatChips(room.startingChips)} 筹码；带入筹码需不少于最低下注。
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

              {error && <div className="field-error">{error}</div>}

              <button
                type="submit"
                className="btn btn-gold-fill btn-lg w-full"
                disabled={busy || full}
              >
                {busy
                  ? '正在入座…'
                  : full
                    ? '牌桌已满'
                    : `入座并带入 ${formatChips(buyIn)} 筹码`}
              </button>
            </form>
            {!room.isPrivate && (
              <button
                type="button"
                className="btn btn-ghost mt-3 w-full"
                onClick={() => navigate(`/table/${room.id}?spectate=1`)}
              >
                先观战（手牌隐藏 · 不占用座位）
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
