import * as THREE from 'three';
import { drawCartoonAvatar } from './cartoonAvatars';

/** Render an original cartoon bust to a CanvasTexture for 3D seat billboards. */
export function cartoonAvatarTexture(avatar: string, active = false, circle = false): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    drawCartoonAvatar(ctx, avatar, size, { active, circle });
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
