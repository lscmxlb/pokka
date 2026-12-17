import type { ClientPlayer } from '@poker/protocol';
import { formatChips } from '../lib/format';
import { findItem, itemColor, useCatalogStore } from '../store/catalog';
import { CartoonAvatar } from './CartoonAvatar';
import { PlayingCard } from './PlayingCard';

function CountdownRing({ remainingMs, totalMs }: { remainingMs: number; totalMs: number }) {
  const r = 12;
  const c = 2 * Math.PI * r;
  const frac = totalMs > 0 ? Math.max(0, Math.min(1, remainingMs / totalMs)) : 0;
  const seconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const danger = remainingMs <= 5000;
  return (
    <span
      className={`absolute -right-3.5 -top-3.5 flex h-[34px] w-[34px] items-center justify-center rounded-full bg-[rgba(8,19,15,0.92)] ${
        danger ? 'pulse-fast' : ''
      }`}
      aria-label={`剩余 ${seconds} 秒`}
    >
      <svg viewBox="0 0 34 34" className="absolute inset-0 h-full w-full -rotate-90">
        <circle cx="17" cy="17" r={r} fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth="3" />
        <circle
          cx="17"
          cy="17"
          r={r}
          fill="none"
          stroke={danger ? '#e06c5f' : '#d4a853'}
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - frac)}
          style={{ transition: 'stroke-dashoffset 0.25s linear' }}
        />
      </svg>
      <span
        className={`relative text-[11px] font-bold tabular-nums ${
          danger ? 'text-[var(--danger)]' : 'text-[#f0d9a6]'
        }`}
      >
        {seconds}
      </span>
    </span>
  );
}

export interface SeatProps {
  player: ClientPlayer;
  x: number;
  y: number;
  phase: string;
  isTurn: boolean;
  deadline: number | null;
  turnTimeoutSec: number;
  serverNow: number;
  isSelf: boolean;
  isWinner: boolean;
  wonAmount: number;
}

export function Seat({
  player,
  x,
  y,
  phase,
  isTurn,
  deadline,
  turnTimeoutSec,
  serverNow,
  isSelf,
  isWinner,
  wonAmount,
}: SeatProps) {
  const isActivePhase = phase !== 'waiting' && phase !== 'showdown';
  const folded = player.folded && phase !== 'waiting';
  const waitingNextHand =
    isActivePhase &&
    folded &&
    !player.lastActionLabel &&
    player.totalContributed === 0 &&
    player.currentBet === 0;
  const cardsVisible = !!player.holeCards && player.holeCards.length > 0;
  const showFaceDown = isActivePhase && !waitingNextHand && !folded && !cardsVisible;

  const remainingMs = deadline ? Math.max(0, deadline - serverNow) : 0;
  const catalog = useCatalogStore((s) => s.items);
  const frameItem = findItem(catalog, player.frame);
  const titleItem = findItem(catalog, player.title);
  const titleColor = titleItem ? itemColor(titleItem, 'color', '#d4a853') : '#d4a853';

  return (
    <div
      className={`seat-root ${isSelf ? 'seat-self' : ''} absolute z-10 w-[96px] -translate-x-1/2 -translate-y-1/2 sm:w-[122px]`}
      style={{ left: `clamp(48px, ${x}%, calc(100% - 48px))`, top: `${y}%` }}
    >
      <div
        className={`seat-card relative flex flex-col items-center rounded-xl px-1.5 py-1.5 transition-all duration-200 ${
          isSelf ? 'bg-black/35 ring-1 ring-[rgba(212,168,83,0.3)]' : 'bg-black/20'
        } ${isTurn ? 'seat-active' : ''} ${isWinner ? 'winner-glow' : ''} ${
          folded || waitingNextHand ? 'opacity-65' : ''
        } ${folded && !waitingNextHand ? 'grayscale' : ''}`}
      >
        <div className="seat-cards mb-1 flex h-[38px] items-center justify-center gap-1 sm:h-[40px]">
          {cardsVisible ? (
            player.holeCards!.map((c, i) => <PlayingCard key={i} card={c} size="xs" />)
          ) : showFaceDown ? (
            <>
              <PlayingCard faceDown size="xs" />
              <PlayingCard faceDown size="xs" />
            </>
          ) : null}
        </div>

        <div className="seat-avatar relative">
          <CartoonAvatar
            avatar={player.avatar}
            size={52}
            active={isTurn}
            frame={frameItem}
            className={isTurn ? 'seat-avatar-active' : ''}
          />
          {isTurn && deadline && (
            <CountdownRing remainingMs={remainingMs} totalMs={turnTimeoutSec * 1000} />
          )}
          {player.isDealer && (
            <span
              className="absolute -bottom-1 -left-1 flex h-5 w-5 items-center justify-center rounded-full border border-[#14241c] bg-[var(--gold)] text-[10px] font-extrabold text-[#14241c]"
              title="庄位（Dealer）"
            >
              D
            </span>
          )}
        </div>

        {titleItem && (
          <div
            className="seat-title mt-1 max-w-full truncate rounded-full border px-1.5 py-[1px] text-[9px] font-semibold leading-4"
            style={{ color: titleColor, borderColor: `${titleColor}66`, backgroundColor: `${titleColor}1f` }}
            title={titleItem.name}
          >
            {titleItem.name}
          </div>
        )}
        <div className="seat-name mt-1 flex max-w-full items-center justify-center gap-1 text-[11px] font-medium text-[var(--text-0)] sm:text-xs">
          <span className="truncate">{player.name}</span>
          {player.isBot && (
            <span className="badge badge-purple !px-1.5 !py-0 !text-[9px] !leading-4">电脑</span>
          )}
          {isSelf ? <span className="shrink-0">（我）</span> : null}
        </div>
        <div className="seat-stack text-[11px] font-semibold tabular-nums text-[#f0d9a6] sm:text-xs">
          ◉ {formatChips(player.stack)}
        </div>

        <div className="seat-badges mt-1 flex min-h-[16px] flex-wrap items-center justify-center gap-0.5">
          {player.isSmallBlind && (
            <span className="badge badge-gold !px-1.5 !py-0 !text-[9px] !leading-4">小盲</span>
          )}
          {player.isBigBlind && (
            <span className="badge badge-gold !px-1.5 !py-0 !text-[9px] !leading-4">大盲</span>
          )}
          {player.allIn && (
            <span className="badge badge-red !px-1.5 !py-0 !text-[9px] !leading-4">全下</span>
          )}
          {folded && !waitingNextHand && (
            <span className="badge !px-1.5 !py-0 !text-[9px] !leading-4">弃牌</span>
          )}
          {waitingNextHand && (
            <span className="badge !px-1.5 !py-0 !text-[9px] !leading-4">下局加入</span>
          )}
          {!player.connected && !player.pendingLeave && (
            <span className="badge !px-1.5 !py-0 !text-[9px] !leading-4">离线</span>
          )}
          {player.pendingLeave && (
            <span className="badge badge-gold !px-1.5 !py-0 !text-[9px] !leading-4">离桌中</span>
          )}
        </div>

        {player.lastActionLabel && phase !== 'showdown' && (
          <div
            className="seat-action mt-1 max-w-full truncate rounded-md border border-white/10 bg-black/45 px-1.5 py-0.5 text-[10px] text-[var(--text-1)]"
            title={player.lastActionLabel}
          >
            {player.lastActionLabel}
          </div>
        )}

        {isWinner && wonAmount > 0 && (
          <div className="seat-winner badge badge-green mt-1 font-semibold">+{formatChips(wonAmount)}</div>
        )}
      </div>
    </div>
  );
}
