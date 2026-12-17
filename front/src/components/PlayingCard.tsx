import { cardRank, cardSuit, isRedCard } from '../lib/format';
import { cardPips, FACE_RANK_NAME, isFaceRank } from '../lib/cards';

export type CardSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

function CardFace({ card }: { card: string }) {
  const rank = cardRank(card);
  const suit = cardSuit(card);
  if (rank === 'A') {
    return (
      <span className="pc-pip pc-pip-ace" style={{ left: '50%', top: '50%' }}>
        <span className="pc-ace-suit">{suit}</span>
        <span className="pc-ace-letter">A</span>
      </span>
    );
  }
  if (isFaceRank(rank)) {
    return (
      <span className="pc-face" aria-hidden="true">
        <span className="pc-face-suit">{suit}</span>
        <span className="pc-face-rank">{rank}</span>
        <span className="pc-face-name">{FACE_RANK_NAME[rank]}</span>
      </span>
    );
  }
  return (
    <>
      {cardPips(card).map((pip, i) => (
        <span
          key={i}
          className="pc-pip"
          style={{
            left: `${pip.x}%`,
            top: `${pip.y}%`,
            transform: pip.invert ? 'translate(-50%, -50%) rotate(180deg)' : 'translate(-50%, -50%)',
          }}
        >
          {suit}
        </span>
      ))}
    </>
  );
}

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
    return (
      <div className={`pcard pcard-back ${sizeCls} ${className}`} aria-label="暗牌">
        <span className="pc-back-emblem" aria-hidden="true">
          ♠
        </span>
      </div>
    );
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
      aria-label={`${suit}${rank}`}
      data-card={card}
      data-rank={rank}
    >
      <span className="pc-corner pc-corner-tl">
        <span className="pc-corner-rank">{rank}</span>
        <span className="pc-corner-suit">{suit}</span>
      </span>
      <span className="pc-pips">
        <CardFace card={card} />
      </span>
      <span className="pc-corner pc-corner-br" aria-hidden="true">
        <span className="pc-corner-rank">{rank}</span>
        <span className="pc-corner-suit">{suit}</span>
      </span>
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
