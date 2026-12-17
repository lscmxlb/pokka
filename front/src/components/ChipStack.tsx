import type { CSSProperties } from 'react';
import { formatChips } from '../lib/format';
import { breakdownChips, chipColorForAmount, type ChipGroup } from '../lib/chips';

export type ChipStackSize = 'xs' | 'sm' | 'md';

const CHIP_DIMS: Record<ChipStackSize, { d: number; step: number }> = {
  xs: { d: 26, step: 7 },
  sm: { d: 34, step: 9 },
  md: { d: 44, step: 11 },
};

function chipStyle(group: ChipGroup): CSSProperties {
  return {
    '--chip-color': group.color,
    '--chip-ring': group.ring,
    '--chip-ink': group.ink,
  } as CSSProperties;
}

function maxVisibleChips(size: ChipStackSize): number {
  if (size === 'xs') return 3;
  if (size === 'sm') return 4;
  return 5;
}

/** Renders a chip amount decomposed into denomination columns, each chip face showing its value. */
export function ChipStack({
  amount,
  size = 'sm',
  className = '',
  animate = false,
  maxColumns,
}: {
  amount: number;
  size?: ChipStackSize;
  className?: string;
  animate?: boolean;
  maxColumns?: number;
}) {
  const value = Math.max(0, Math.floor(amount || 0));
  if (value <= 0) return null;
  const columns = maxColumns ?? (size === 'xs' ? 3 : size === 'sm' ? 3 : 4);
  const groups = breakdownChips(value, columns);
  if (groups.length === 0) return null;
  const maxChips = maxVisibleChips(size);
  return (
    <div
      className={`chip-stack chip-stack-${size} ${animate ? 'chip-stack-land' : ''} ${className}`}
      aria-label={`筹码 ${formatChips(value)}`}
      data-amount={value}
      data-testid="chip-stack"
    >
      {groups.map((group) => {
        const visible = Math.min(group.count, maxChips);
        const dims = CHIP_DIMS[size];
        const stackHeight = dims.d + (visible - 1) * dims.step;
        return (
          <div
            key={group.value}
            className="chip-col"
            title={`${group.label} 面额 × ${group.count}`}
            data-denom={group.value}
          >
            <div
              className="chip-discs"
              style={{ '--chip-height': `${stackHeight}px` } as CSSProperties}
            >
              {Array.from({ length: visible }).map((_, i) => (
                <span
                  key={i}
                  className="chip-disc"
                  style={{ ...chipStyle(group), '--i': i, zIndex: i + 1 } as CSSProperties}
                >
                  <span className="chip-disc-inner">{group.label}</span>
                </span>
              ))}
            </div>
            {group.count > 1 && <span className="chip-col-count">×{group.count}</span>}
          </div>
        );
      })}
    </div>
  );
}

/** A compact cluster of flying chips used for bet/collect animations. */
export function FlyingChips({ amount }: { amount: number }) {
  const groups = breakdownChips(Math.max(1, Math.floor(amount || 1)), 3);
  const chips = groups.length > 0 ? groups : breakdownChips(1, 1);
  return (
    <span className="chip-fly-cluster">
      {chips.map((group, i) => (
        <span
          key={group.value}
          className="chip-disc chip-fly-disc"
          style={{ ...chipStyle(group), '--i': i } as CSSProperties}
        >
          <span className="chip-disc-inner">{group.label}</span>
        </span>
      ))}
    </span>
  );
}

export function chipAccentColor(amount: number): string {
  return chipColorForAmount(amount);
}
