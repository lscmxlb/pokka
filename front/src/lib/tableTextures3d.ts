import * as THREE from 'three';
import { cardRank, cardSuit, isRedCard } from './format';
import { cardPips, FACE_RANK_NAME, isFaceRank } from './cards';
import { CHIP_DENOMS } from './chips';

export function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export function cardTexture(card: string | null, faceDown = false): THREE.CanvasTexture {
  const W = 512;
  const H = 720;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, W, H);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const cardX = 16;
    const cardY = 14;
    const cardW = W - 32;
    const cardH = H - 28;
    const cardR = 46;
    if (!card && !faceDown) {
      roundedRect(ctx, cardX, cardY, cardW, cardH, cardR);
      ctx.fillStyle = 'rgba(6, 18, 13, 0.34)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(212, 168, 83, 0.45)';
      ctx.lineWidth = 6;
      ctx.setLineDash([18, 14]);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (faceDown) {
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 6;
      roundedRect(ctx, cardX, cardY, cardW, cardH, cardR);
      const grad = ctx.createLinearGradient(0, 0, W, H);
      grad.addColorStop(0, '#16433a');
      grad.addColorStop(1, '#0b2620');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();
      roundedRect(ctx, cardX, cardY, cardW, cardH, cardR);
      ctx.strokeStyle = 'rgba(212, 168, 83, 0.65)';
      ctx.lineWidth = 14;
      ctx.stroke();
      const emblemW = W * 0.58;
      const emblemH = H * 0.72;
      roundedRect(ctx, (W - emblemW) / 2, (H - emblemH) / 2, emblemW, emblemH, 34);
      ctx.fillStyle = 'rgba(6, 20, 15, 0.5)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(212, 168, 83, 0.5)';
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.fillStyle = 'rgba(240, 217, 166, 0.86)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '900 140px Georgia, "Times New Roman", serif';
      ctx.fillText('♠', W / 2, H / 2 + 2);
    } else {
      const red = isRedCard(card!);
      const ink = red ? '#c62828' : '#14181c';
      const rank = cardRank(card!);
      const suit = cardSuit(card!);
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 6;
      roundedRect(ctx, cardX, cardY, cardW, cardH, cardR);
      ctx.fillStyle = '#fffdf7';
      ctx.fill();
      ctx.restore();
      roundedRect(ctx, cardX, cardY, cardW, cardH, cardR);
      ctx.strokeStyle = 'rgba(15, 24, 20, 0.5)';
      ctx.lineWidth = 7;
      ctx.stroke();
      ctx.fillStyle = ink;

      const scale = W / 58;
      const serif = 'Georgia, "Times New Roman", serif';
      const drawCorner = (mirror: boolean) => {
        const left = W * 0.05;
        const top = H * 0.04;
        const rankFont = 18 * scale;
        const suitFont = 14.76 * scale;
        const rankLh = rankFont * 0.86;
        const suitLh = suitFont * 0.86;
        const suitGap = suitFont * 0.05;
        ctx.save();
        ctx.font = `900 ${rankFont}px ${serif}`;
        const rankW = ctx.measureText(rank).width;
        ctx.font = `900 ${suitFont}px ${serif}`;
        const suitW = ctx.measureText(suit).width;
        const blockW = Math.max(rankW, suitW);
        if (mirror) {
          ctx.translate(W - left, H - top);
          ctx.rotate(Math.PI);
        } else {
          ctx.translate(left, top);
        }
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `900 ${rankFont}px ${serif}`;
        ctx.fillText(rank, blockW / 2, rankLh / 2);
        ctx.font = `900 ${suitFont}px ${serif}`;
        ctx.fillText(suit, blockW / 2, rankLh + suitGap + suitLh / 2);
        ctx.restore();
      };
      drawCorner(false);
      drawCorner(true);

      if (rank === 'A') {
        ctx.font = `900 ${Math.round(38 * scale)}px ${serif}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(suit, W / 2, H / 2);
      } else if (isFaceRank(rank)) {
        roundedRect(ctx, W * 0.1, H * 0.07, W * 0.8, H * 0.86, 6 * scale);
        ctx.fillStyle = 'rgba(212, 168, 83, 0.08)';
        ctx.fill();
        ctx.strokeStyle = ink;
        ctx.lineWidth = 9;
        ctx.stroke();
        ctx.fillStyle = ink;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const suitFont = 14 * scale;
        const rankFont = 35 * scale;
        const nameFont = 7.5 * scale;
        const gap = 0.64 * scale;
        const total = suitFont + rankFont + nameFont + gap * 2;
        let y = H / 2 - total / 2;
        ctx.font = `900 ${suitFont}px ${serif}`;
        ctx.fillText(suit, W / 2, y + suitFont / 2);
        y += suitFont + gap;
        ctx.font = `900 ${rankFont}px ${serif}`;
        ctx.fillText(rank, W / 2, y + rankFont / 2);
        y += rankFont + gap;
        ctx.save();
        ctx.globalAlpha = 0.85;
        ctx.font = `800 ${nameFont}px ${serif}`;
        ctx.fillText(FACE_RANK_NAME[rank], W / 2, y + nameFont / 2);
        ctx.restore();
      } else {
        const insetX = W * 0.17;
        const insetY = H * 0.11;
        const areaW = W - insetX * 2;
        const areaH = H - insetY * 2;
        const pipFont =
          rank === '10' ? 96 : rank === '9' ? 104 : rank === '8' || rank === '7' ? 112 : 124;
        ctx.font = `800 ${pipFont}px ${serif}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const pip of cardPips(card!)) {
          ctx.save();
          ctx.translate(insetX + (pip.x / 100) * areaW, insetY + (pip.y / 100) * areaH);
          if (pip.invert) ctx.rotate(Math.PI);
          ctx.fillStyle = ink;
          ctx.fillText(suit, 0, 0);
          ctx.restore();
        }
      }
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

export function chipSpotColor(value: number): string {
  if (value === 1000) return '#2b2115';
  if (value === 1) return '#554f42';
  return '#f5eddb';
}

export function chipFaceTexture(denomValue: number): THREE.CanvasTexture {
  const denom = CHIP_DENOMS.find((d) => d.value === denomValue) ?? CHIP_DENOMS[CHIP_DENOMS.length - 1];
  const S = 512;
  const c = S / 2;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, S, S);
    const spot = chipSpotColor(denom.value);
    ctx.save();
    ctx.beginPath();
    ctx.arc(c, c, 250, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = denom.color;
    ctx.fillRect(0, 0, S, S);
    const depth = ctx.createRadialGradient(c - 70, c - 90, 30, c, c, 256);
    depth.addColorStop(0, 'rgba(255, 255, 255, 0.14)');
    depth.addColorStop(0.55, 'rgba(255, 255, 255, 0)');
    depth.addColorStop(1, 'rgba(0, 0, 0, 0.24)');
    ctx.fillStyle = depth;
    ctx.fillRect(0, 0, S, S);

    ctx.save();
    ctx.translate(c, c);
    for (let k = 0; k < 6; k += 1) {
      ctx.save();
      ctx.rotate((k * Math.PI) / 3);
      roundedRect(ctx, 196, -19, 58, 38, 9);
      ctx.fillStyle = spot;
      ctx.fill();
      const sg = ctx.createLinearGradient(0, -19, 0, 19);
      sg.addColorStop(0, 'rgba(255, 255, 255, 0.35)');
      sg.addColorStop(0.35, 'rgba(255, 255, 255, 0)');
      sg.addColorStop(1, 'rgba(0, 0, 0, 0.2)');
      ctx.fillStyle = sg;
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.22)';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();

    ctx.beginPath();
    ctx.arc(c, c, 246, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.32)';
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(c, c, 238, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 5;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(c, c, 170, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.24)';
    ctx.lineWidth = 16;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(c, c, 170, 0, Math.PI * 2);
    ctx.strokeStyle = '#c9a45c';
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(c, c, 165, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 244, 214, 0.55)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(c, c, 146, 0, Math.PI * 2);
    const labelGrad = ctx.createRadialGradient(c - 40, c - 48, 10, c, c, 150);
    labelGrad.addColorStop(0, '#fffdf7');
    labelGrad.addColorStop(0.75, '#f6f0e2');
    labelGrad.addColorStop(1, '#e9dfcb');
    ctx.fillStyle = labelGrad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.28)';
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(c, c, 135, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(176, 138, 74, 0.5)';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    let seed = denom.value * 9301 + 49297;
    for (let i = 0; i < 260; i += 1) {
      seed = (seed * 9301 + 49297) % 233280;
      const a = (seed / 233280) * Math.PI * 2;
      seed = (seed * 9301 + 49297) % 233280;
      const r = Math.sqrt(seed / 233280) * 126;
      seed = (seed * 9301 + 49297) % 233280;
      const alpha = 0.025 + (seed / 233280) * 0.035;
      ctx.fillStyle = `rgba(80, 64, 40, ${alpha.toFixed(3)})`;
      ctx.fillRect(c + Math.cos(a) * r, c + Math.sin(a) * r, 2, 2);
    }

    const label = denom.label;
    const fontSize = label.length >= 3 ? 146 : label.length === 2 ? 208 : 228;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 ${fontSize}px Georgia, "Times New Roman", serif`;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
    ctx.fillText(label, c, c + 8);
    ctx.fillStyle = denom.ink;
    ctx.fillText(label, c, c + 3);
    ctx.restore();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

export function chipSideTexture(denomValue: number): THREE.CanvasTexture {
  const denom = CHIP_DENOMS.find((d) => d.value === denomValue) ?? CHIP_DENOMS[CHIP_DENOMS.length - 1];
  const W = 1024;
  const H = 128;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = denom.color;
    ctx.fillRect(0, 0, W, H);
    const shade = ctx.createLinearGradient(0, 0, 0, H);
    shade.addColorStop(0, 'rgba(255, 255, 255, 0.26)');
    shade.addColorStop(0.16, 'rgba(255, 255, 255, 0.04)');
    shade.addColorStop(0.55, 'rgba(0, 0, 0, 0)');
    shade.addColorStop(0.82, 'rgba(0, 0, 0, 0.18)');
    shade.addColorStop(1, 'rgba(0, 0, 0, 0.48)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, W, H);

    const spot = chipSpotColor(denom.value);
    const count = 6;
    const slot = W / count;
    const sw = 52;
    for (let k = 0; k < count; k += 1) {
      const x = (k + 0.5) * slot - sw / 2;
      ctx.fillStyle = spot;
      ctx.fillRect(x, 0, sw, H);
      const sg = ctx.createLinearGradient(0, 0, 0, H);
      sg.addColorStop(0, 'rgba(255, 255, 255, 0.28)');
      sg.addColorStop(0.3, 'rgba(255, 255, 255, 0)');
      sg.addColorStop(0.8, 'rgba(0, 0, 0, 0.16)');
      sg.addColorStop(1, 'rgba(0, 0, 0, 0.36)');
      ctx.fillStyle = sg;
      ctx.fillRect(x, 0, sw, H);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
      ctx.fillRect(x, 0, 3, H);
      ctx.fillRect(x + sw - 3, 0, 3, H);
    }

    let seed = denom.value * 7919 + 17;
    for (let i = 0; i < 420; i += 1) {
      seed = (seed * 9301 + 49297) % 233280;
      const x = (seed / 233280) * W;
      seed = (seed * 9301 + 49297) % 233280;
      const y = (seed / 233280) * H;
      seed = (seed * 9301 + 49297) % 233280;
      const light = seed / 233280 > 0.5;
      ctx.fillStyle = light ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.07)';
      ctx.fillRect(x, y, 2, 2);
    }

    ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.fillRect(0, 0, W, 6);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
    ctx.fillRect(0, H - 8, W, 8);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.wrapS = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

export function radialShadowTexture(): THREE.CanvasTexture {
  const S = 128;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(S / 2, S / 2, 4, S / 2, S / 2, S / 2 - 2);
    g.addColorStop(0, 'rgba(0, 0, 0, 0.62)');
    g.addColorStop(0.55, 'rgba(0, 0, 0, 0.34)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

export function feltTexture(): THREE.CanvasTexture {
  const S = 256;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(S, S);
    let seed = 1337;
    for (let i = 0; i < S * S; i += 1) {
      seed = (seed * 9301 + 49297) % 233280;
      const v = 236 + Math.floor((seed / 233280) * 19);
      img.data[i * 4] = v;
      img.data[i * 4 + 1] = v;
      img.data[i * 4 + 2] = v;
      img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(8, 4);
  texture.needsUpdate = true;
  return texture;
}

