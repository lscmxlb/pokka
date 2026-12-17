import type { HandDetail } from '@poker/protocol';
import { formatChips, formatDateTime, formatSigned, formatTime, STREET_LABEL } from '../lib/format';
import { CardsRow, PlayingCard } from './PlayingCard';

export function HandDetailView({
  hand,
  viewerId,
}: {
  hand: HandDetail;
  viewerId?: string | null;
}) {
  const winners = new Set<string>();
  for (const pot of hand.pots ?? []) {
    for (const w of pot.winners ?? []) winners.add(w);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-sm font-semibold text-[var(--text-0)]">
            {hand.roomName}
            <span className="ml-2 font-mono text-xs text-[var(--gold)]">#{hand.roomId}</span>
          </div>
          <div className="mt-0.5 text-xs text-[var(--text-2)]">
            第 {hand.handNumber} 手 · {formatDateTime(hand.playedAt)}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-[var(--text-1)]">公共牌</span>
          <CardsRow cards={hand.communityCards} size="sm" max={5} placeholders />
        </div>
      </div>

      {hand.message && (
        <div className="rounded-xl border border-[var(--line)] bg-[var(--gold-soft)] px-4 py-2.5 text-sm text-[#f0d9a6]">
          {hand.message}
        </div>
      )}

      <div className="panel-soft overflow-hidden">
        <div className="grid grid-cols-[minmax(90px,1.4fr)_minmax(120px,1.6fr)_minmax(70px,1fr)_minmax(70px,0.9fr)] gap-2 border-b border-white/5 px-3 py-2 text-[11px] tracking-wider text-[var(--text-2)] sm:grid-cols-[minmax(110px,1.4fr)_minmax(150px,1.6fr)_minmax(90px,1fr)_minmax(90px,0.9fr)]">
          <span>玩家</span>
          <span>底牌 / 牌型</span>
          <span className="text-right">起始 → 结束</span>
          <span className="text-right">净变动</span>
        </div>
        {hand.players.map((p) => {
          const isMe = viewerId && p.userId === viewerId;
          const hasCards = p.holeCards && p.holeCards.length > 0;
          return (
            <div
              key={p.userId}
              className={`grid grid-cols-[minmax(90px,1.4fr)_minmax(120px,1.6fr)_minmax(70px,1fr)_minmax(70px,0.9fr)] items-center gap-2 border-b border-white/5 px-3 py-2.5 text-sm last:border-b-0 sm:grid-cols-[minmax(110px,1.4fr)_minmax(150px,1.6fr)_minmax(90px,1fr)_minmax(90px,0.9fr)] ${
                winners.has(p.userId) ? 'bg-[rgba(212,168,83,0.06)]' : ''
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="truncate font-medium text-[var(--text-0)]">{p.name}</span>
                  {p.isBot && (
                    <span className="badge badge-purple !px-1.5 !py-0 !text-[10px]">电脑</span>
                  )}
                  {isMe && <span className="badge badge-gold !px-1.5 !py-0 !text-[10px]">我</span>}
                  {p.folded && <span className="badge !px-1.5 !py-0 !text-[10px]">弃牌</span>}
                  {winners.has(p.userId) && (
                    <span className="badge badge-gold !px-1.5 !py-0 !text-[10px]">赢</span>
                  )}
                </div>
                {p.handLabel && (
                  <div className="mt-0.5 truncate text-[11px] text-[var(--text-1)]">{p.handLabel}</div>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {hasCards ? (
                  p.holeCards.map((c, i) => (
                    <PlayingCard key={i} card={c} size="xs" />
                  ))
                ) : p.folded ? (
                  <>
                    <PlayingCard faceDown size="xs" />
                    <PlayingCard faceDown size="xs" />
                  </>
                ) : (
                  <span className="text-xs text-[var(--text-2)]">—</span>
                )}
              </div>
              <div className="text-right text-xs tabular-nums text-[var(--text-1)]">
                {formatChips(p.startStack)} → {formatChips(p.endStack)}
              </div>
              <div
                className={`text-right text-sm font-semibold tabular-nums ${
                  p.delta > 0
                    ? 'text-[var(--success)]'
                    : p.delta < 0
                      ? 'text-[var(--danger)]'
                      : 'text-[var(--text-2)]'
                }`}
              >
                {formatSigned(p.delta)}
              </div>
            </div>
          );
        })}
      </div>

      {hand.pots && hand.pots.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {hand.pots.map((pot, i) => (
            <span key={i} className="badge badge-gold">
              {hand.pots.length > 1 ? (i === 0 ? '主池' : `边池 ${i}`) : '底池'} {formatChips(pot.amount)}
            </span>
          ))}
        </div>
      )}

      <div>
        <div className="mb-2 text-xs tracking-wider text-[var(--text-2)]">动作时间线</div>
        <div className="scroll-thin max-h-[280px] space-y-1.5 overflow-y-auto pr-1">
          {(hand.events ?? []).map((ev, i) => {
            const isStreet = ev.type === 'street' || ev.type === 'blinds';
            return (
              <div
                key={i}
                className={`flex items-start gap-2 rounded-lg px-2.5 py-1.5 text-[13px] ${
                  isStreet
                    ? 'border border-[var(--line)] bg-[var(--gold-soft)] text-[#f0d9a6]'
                    : 'bg-black/15 text-[var(--text-1)]'
                }`}
              >
                {isStreet && ev.street && (
                  <span className="badge badge-gold !py-0 shrink-0">
                    {STREET_LABEL[ev.street] ?? ev.street}
                  </span>
                )}
                <span className="flex-1 break-words">{ev.label}</span>
                <span className="shrink-0 text-[11px] tabular-nums text-[var(--text-2)]">
                  {formatTime(ev.at)}
                </span>
                {ev.cards && ev.cards.length > 0 && (
                  <span className="flex shrink-0 gap-1">
                    {ev.cards.map((c, j) => (
                      <PlayingCard key={j} card={c} size="xs" />
                    ))}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
