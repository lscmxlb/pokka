import dealerIdleUrl from '../assets/dealer-idle.webp';
import dealerDealUrl from '../assets/dealer-deal.webp';

export type DealerAction = 'idle' | 'deal' | 'reveal' | 'payout';

export function DealerFigure({
  action = 'idle',
  compact = false,
}: {
  action?: DealerAction;
  compact?: boolean;
}) {
  const animCls =
    action === 'deal'
      ? 'bj-dealer-deal'
      : action === 'reveal'
        ? 'bj-dealer-reveal'
        : action === 'payout'
          ? 'bj-dealer-payout'
          : 'bj-dealer-idle';
  return (
    <div className={`bj-dealer ${compact ? 'bj-dealer-compact' : ''} ${animCls}`} data-dealer-action={action}>
      <div className="bj-dealer-glow" aria-hidden="true" />
      <div className="bj-dealer-photo">
        <img
          className="bj-dealer-img bj-dealer-img-idle"
          src={dealerIdleUrl}
          alt="荷官 · 小雅"
          draggable={false}
        />
        <img
          className="bj-dealer-img bj-dealer-img-deal"
          src={dealerDealUrl}
          alt=""
          aria-hidden="true"
          draggable={false}
        />
      </div>
      <div className="bj-dealer-label">
        <span className="bj-dealer-dot" />
        荷官 · 小雅
      </div>
    </div>
  );
}
