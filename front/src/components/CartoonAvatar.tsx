import { useEffect, useRef, type CSSProperties } from 'react';
import type { ItemDefinition } from '@poker/protocol';
import { drawCartoonAvatar } from '../lib/cartoonAvatars';
import { itemColor } from '../store/catalog';

export function CartoonAvatar({
  avatar,
  size = 56,
  active = false,
  frame = null,
  circle = false,
  className = '',
}: {
  avatar: string;
  size?: number;
  active?: boolean;
  frame?: ItemDefinition | null;
  circle?: boolean;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pixel = Math.round(size * dpr);
    if (canvas.width !== pixel || canvas.height !== pixel) {
      canvas.width = pixel;
      canvas.height = pixel;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pixel, pixel);
    ctx.scale(dpr, dpr);
    drawCartoonAvatar(ctx, avatar, size, { active, circle });
  }, [avatar, size, active, circle]);

  const style: CSSProperties = { width: size, height: size };
  if (frame) {
    const color = itemColor(frame, 'color', '#d4a853');
    const glow = itemColor(frame, 'glow', color);
    style.boxShadow = `0 0 0 2px ${color}, 0 0 14px ${glow}`;
  }
  return (
    <span
      className={`cartoon-avatar relative inline-flex shrink-0 overflow-hidden ${
        circle ? 'rounded-full' : 'rounded-[22%]'
      } ${className}`}
      style={style}
      title={frame ? `${frame.name}（${frame.description}）` : undefined}
    >
      <canvas
        ref={canvasRef}
        className="block h-full w-full"
        role="img"
        aria-label="卡通形象"
        data-avatar={avatar}
      />
    </span>
  );
}
