import type { CSSProperties } from 'react';
import type { ItemDefinition } from '@poker/protocol';
import { AVATAR_ICON } from '../lib/format';
import { itemColor } from '../store/catalog';

const SIZE_CLASS: Record<string, string> = {
  xs: 'w-6 h-6 text-xs',
  sm: 'w-8 h-8 text-sm',
  md: 'w-10 h-10 text-lg',
  lg: 'w-14 h-14 text-2xl',
};

export function Avatar({
  avatar,
  size = 'md',
  active = false,
  frame = null,
  className = '',
}: {
  avatar: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  active?: boolean;
  frame?: ItemDefinition | null;
  className?: string;
}) {
  const style: CSSProperties = {};
  if (frame) {
    const color = itemColor(frame, 'color', '#d4a853');
    const glow = itemColor(frame, 'glow', color);
    style.boxShadow = `0 0 0 2px ${color}, 0 0 12px ${glow}`;
    style.borderColor = color;
  }
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-full border font-bold leading-none ${
        SIZE_CLASS[size] ?? SIZE_CLASS.md
      } ${
        active
          ? 'border-[var(--gold)] bg-[rgba(212,168,83,0.28)] text-[#f5deb0]'
          : 'border-[rgba(212,168,83,0.4)] bg-[linear-gradient(180deg,rgba(212,168,83,0.2),rgba(212,168,83,0.04))] text-[var(--gold)]'
      } ${className}`}
      style={Object.keys(style).length > 0 ? style : undefined}
      title={frame ? `${frame.name}（${frame.description}）` : undefined}
    >
      {AVATAR_ICON[avatar] ?? '♠'}
    </span>
  );
}
