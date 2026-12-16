import { cardRank, cardSuit, isRedCard } from '../lib/format';

export type CardSize = 'xs' | 'sm' | 'md' | 'lg';

export function PlayingCard({
  card,
  faceDown = false,
  size = 'md',
  animate = false,
  className = '',
}: {
  card?: string | null;
  faceDown?: boolean;
  size?: CardSize;
  animate?: boolean;
  className?: string;
}) {
  const sizeCls = `pcard-${size}`;
  if (faceDown) {
    return <div className={`pcard pcard-back ${sizeCls} ${className}`} aria-label="暗牌" />;
  }
  if (!card) {
    return <div className={`pcard pcard-empty ${sizeCls} ${className}`} aria-hidden="true" />;
  }
  const red = isRedCard(card);
  const rank = cardRank(card);
  const suit = cardSuit(card);
  return (
    <div
      className={`pcard ${sizeCls} ${red ? 'pcard-red' : 'pcard-black'} ${
        animate ? 'pcard-anim' : ''
      } ${className}`}
      aria-label={`${rank}${suit}`}
    >
      <span className="pc-corner">
        <span>{rank}</span>
        <span>{suit}</span>
      </span>
      <span className="pc-center">{suit}</span>
    </div>
  );
}

export function CardsRow({
  cards,
  size = 'sm',
  max = 5,
  placeholders = false,
  animate = false,
  className = '',
}: {
  cards: string[];
  size?: CardSize;
  max?: number;
  placeholders?: boolean;
  animate?: boolean;
  className?: string;
}) {
  const slots: Array<string | null> = [...cards];
  if (placeholders) {
    while (slots.length < max) slots.push(null);
  }
  return (
    <div className={`flex items-center gap-1.5 ${className}`}>
      {slots.slice(0, max).map((c, i) =>
        c ? (
          <PlayingCard key={`${c}-${i}`} card={c} size={size} animate={animate} />
        ) : (
          <PlayingCard key={`empty-${i}`} card={null} size={size} />
        ),
      )}
    </div>
  );
}
