export type CartoonHairStyle = 'short' | 'long' | 'beanie' | 'bob' | 'slick' | 'tails' | 'cap';

export interface CartoonAvatarStyle {
  label: string;
  bg: [string, string];
  accent: string;
  skin: string;
  skinDark: string;
  hair: string;
  hairDark: string;
  cloth: string;
  clothDark: string;
  shirt: string;
  lips: string;
  hairStyle: CartoonHairStyle;
  beard: 'none' | 'stubble' | 'goatee' | 'mustache';
  glasses: boolean;
  earring: boolean;
  freckles?: boolean;
}

export const CARTOON_AVATARS: Record<string, CartoonAvatarStyle> = {
  spade: {
    label: '黑桃绅士',
    bg: ['#1f6f5c', '#0b2f28'],
    accent: '#f0c675',
    skin: '#f0b98e',
    skinDark: '#d2946b',
    hair: '#3b2418',
    hairDark: '#24140d',
    cloth: '#1f5c4d',
    clothDark: '#103a30',
    shirt: '#f6ead2',
    lips: '#9c5545',
    hairStyle: 'short',
    beard: 'stubble',
    glasses: false,
    earring: false,
  },
  heart: {
    label: '红心甜心',
    bg: ['#a94a6f', '#4a1d34'],
    accent: '#ffd3e0',
    skin: '#fbd0b2',
    skinDark: '#e3a785',
    hair: '#6b3320',
    hairDark: '#421c10',
    cloth: '#e9748f',
    clothDark: '#a63f5d',
    shirt: '#fff3f5',
    lips: '#d94f6e',
    hairStyle: 'long',
    beard: 'none',
    glasses: false,
    earring: true,
    freckles: true,
  },
  club: {
    label: '梅花潮男',
    bg: ['#255c8f', '#0e2942'],
    accent: '#9fe0ff',
    skin: '#e2a679',
    skinDark: '#c08458',
    hair: '#1c1a1f',
    hairDark: '#0d0c10',
    cloth: '#2aa39a',
    clothDark: '#146e69',
    shirt: '#e8f6f4',
    lips: '#8c4a3c',
    hairStyle: 'beanie',
    beard: 'goatee',
    glasses: false,
    earring: false,
  },
  diamond: {
    label: '方块丽人',
    bg: ['#6441a8', '#281648'],
    accent: '#e3ceff',
    skin: '#f7c8a6',
    skinDark: '#dba17d',
    hair: '#d8a54a',
    hairDark: '#9b6a24',
    cloth: '#8c5bd6',
    clothDark: '#55328f',
    shirt: '#fbf2ff',
    lips: '#c0457c',
    hairStyle: 'bob',
    beard: 'none',
    glasses: true,
    earring: true,
  },
  crown: {
    label: '皇冠老板',
    bg: ['#8c3a32', '#3b1512'],
    accent: '#ffd88a',
    skin: '#edb48a',
    skinDark: '#cf9067',
    hair: '#cfd3d6',
    hairDark: '#8f989e',
    cloth: '#7d2b2f',
    clothDark: '#4a1619',
    shirt: '#fff0d6',
    lips: '#84463a',
    hairStyle: 'slick',
    beard: 'mustache',
    glasses: false,
    earring: false,
  },
  star: {
    label: '星星少女',
    bg: ['#b27a1d', '#4f3009'],
    accent: '#ffe79c',
    skin: '#fbd3b4',
    skinDark: '#e0a986',
    hair: '#243255',
    hairDark: '#131c36',
    cloth: '#f0b63c',
    clothDark: '#b57b1b',
    shirt: '#fff8e6',
    lips: '#d6605e',
    hairStyle: 'tails',
    beard: 'none',
    glasses: false,
    earring: true,
    freckles: true,
  },
  ace: {
    label: '王牌特工',
    bg: ['#2c3b4a', '#10171f'],
    accent: '#ff8d7a',
    skin: '#d9a37c',
    skinDark: '#b57e59',
    hair: '#22242b',
    hairDark: '#101116',
    cloth: '#2f3644',
    clothDark: '#181d27',
    shirt: '#d9483f',
    lips: '#7f4338',
    hairStyle: 'cap',
    beard: 'stubble',
    glasses: true,
    earring: false,
  },
};

const AVATAR_ALIASES: Record<string, string> = {
  0: 'spade',
  1: 'heart',
  2: 'club',
  3: 'diamond',
  4: 'crown',
  5: 'star',
  6: 'ace',
};

export function cartoonStyleFor(avatar: string): CartoonAvatarStyle {
  return (
    CARTOON_AVATARS[avatar] ??
    CARTOON_AVATARS[AVATAR_ALIASES[avatar] ?? 'spade'] ??
    CARTOON_AVATARS.spade
  );
}

function roundedPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function leftEye(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.ellipse(x, y, 9.5, 10.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#3a2a24';
  ctx.beginPath();
  ctx.ellipse(x - 1, y + 1, 6, 7, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#181312';
  ctx.beginPath();
  ctx.ellipse(x - 1, y + 1, 3, 3.6, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.beginPath();
  ctx.arc(x - 3, y - 2, 2, 0, Math.PI * 2);
  ctx.fill();
}

export interface DrawAvatarOptions {
  /** Rounded-square mask is always applied; this draws a gold highlight ring. */
  active?: boolean;
  /** Sample the avatar with a small circular crop (for tiny badges). */
  circle?: boolean;
}

/**
 * Original flat-cartoon bust avatars shared by 2D seats (canvas element) and
 * 3D seat billboards (CanvasTexture). Deterministic per avatar key.
 */
export function drawCartoonAvatar(
  ctx: CanvasRenderingContext2D,
  avatar: string,
  size: number,
  options: DrawAvatarOptions = {},
) {
  const st = cartoonStyleFor(avatar);
  const s = size / 256;
  ctx.save();
  ctx.scale(s, s);

  ctx.save();
  if (options.circle) {
    ctx.beginPath();
    ctx.arc(128, 128, 124, 0, Math.PI * 2);
  } else {
    roundedPath(ctx, 4, 4, 248, 248, 46);
  }
  ctx.clip();

  const bg = ctx.createLinearGradient(0, 0, 256, 256);
  bg.addColorStop(0, st.bg[0]);
  bg.addColorStop(1, st.bg[1]);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 256, 256);

  const glow = ctx.createRadialGradient(128, 92, 12, 128, 110, 126);
  glow.addColorStop(0, 'rgba(255,255,255,0.28)');
  glow.addColorStop(0.55, 'rgba(255,255,255,0.06)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = 'rgba(255,255,255,0.10)';
  ctx.lineWidth = 1.4;
  for (let i = -2; i <= 6; i += 1) {
    ctx.beginPath();
    ctx.moveTo(i * 48, 0);
    ctx.lineTo(i * 48 + 140, 256);
    ctx.stroke();
  }

  // Hair behind the head for long styles.
  if (st.hairStyle === 'long') {
    ctx.fillStyle = st.hairDark;
    ctx.beginPath();
    ctx.moveTo(78, 84);
    ctx.bezierCurveTo(54, 120, 54, 176, 68, 214);
    ctx.bezierCurveTo(86, 226, 104, 208, 96, 184);
    ctx.bezierCurveTo(86, 150, 88, 122, 96, 102);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(178, 84);
    ctx.bezierCurveTo(202, 120, 202, 176, 188, 214);
    ctx.bezierCurveTo(170, 226, 152, 208, 160, 184);
    ctx.bezierCurveTo(170, 150, 168, 122, 160, 102);
    ctx.closePath();
    ctx.fill();
  } else if (st.hairStyle === 'bob') {
    ctx.fillStyle = st.hairDark;
    ctx.beginPath();
    ctx.ellipse(128, 112, 68, 74, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (st.hairStyle === 'tails') {
    ctx.fillStyle = st.hairDark;
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(128 + side * 62, 112);
      ctx.rotate(side * 0.22);
      ctx.beginPath();
      ctx.ellipse(0, 26, 20, 46, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // Shoulders / clothing.
  ctx.fillStyle = st.clothDark;
  ctx.beginPath();
  ctx.moveTo(22, 256);
  ctx.bezierCurveTo(24, 208, 58, 184, 100, 174);
  ctx.lineTo(156, 174);
  ctx.bezierCurveTo(198, 184, 232, 208, 234, 256);
  ctx.closePath();
  ctx.fill();
  const clothGrad = ctx.createLinearGradient(40, 176, 216, 256);
  clothGrad.addColorStop(0, st.cloth);
  clothGrad.addColorStop(1, st.clothDark);
  ctx.fillStyle = clothGrad;
  ctx.beginPath();
  ctx.moveTo(30, 256);
  ctx.bezierCurveTo(32, 214, 62, 192, 102, 182);
  ctx.lineTo(154, 182);
  ctx.bezierCurveTo(194, 192, 224, 214, 226, 256);
  ctx.closePath();
  ctx.fill();

  // Shirt / neckline.
  ctx.fillStyle = st.shirt;
  ctx.beginPath();
  ctx.moveTo(104, 180);
  ctx.lineTo(128, 232);
  ctx.lineTo(152, 180);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.18)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(104, 182);
  ctx.lineTo(124, 250);
  ctx.moveTo(152, 182);
  ctx.lineTo(132, 250);
  ctx.stroke();

  // Accent scarf / tie / chain per style.
  if (avatar === 'ace' || avatar === 'heart' || avatar === 'star') {
    ctx.fillStyle = st.shirt;
    ctx.beginPath();
    ctx.moveTo(98, 178);
    ctx.quadraticCurveTo(128, 204, 158, 178);
    ctx.lineTo(152, 166);
    ctx.quadraticCurveTo(128, 184, 104, 166);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.fillStyle = st.accent;
    ctx.beginPath();
    ctx.moveTo(120, 184);
    ctx.lineTo(136, 184);
    ctx.lineTo(134, 224);
    ctx.lineTo(128, 236);
    ctx.lineTo(122, 224);
    ctx.closePath();
    ctx.fill();
  }
  if (avatar === 'spade' || avatar === 'club') {
    ctx.fillStyle = st.accent;
    ctx.beginPath();
    ctx.arc(128, 214, 5.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(240,198,117,0.7)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(128, 190, 26, 0.2, Math.PI - 0.2);
    ctx.stroke();
  }

  // Neck.
  ctx.fillStyle = st.skinDark;
  roundedPath(ctx, 108, 130, 40, 54, 16);
  ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  ctx.beginPath();
  ctx.ellipse(128, 148, 21, 9, 0, 0, Math.PI * 2);
  ctx.fill();

  // Ears.
  ctx.fillStyle = st.skin;
  ctx.beginPath();
  ctx.ellipse(78, 108, 10, 14, 0, 0, Math.PI * 2);
  ctx.ellipse(178, 108, 10, 14, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = st.skinDark;
  ctx.beginPath();
  ctx.ellipse(79, 109, 4, 7, 0, 0, Math.PI * 2);
  ctx.ellipse(177, 109, 4, 7, 0, 0, Math.PI * 2);
  ctx.fill();

  // Head.
  const skinGrad = ctx.createRadialGradient(112, 78, 8, 128, 104, 76);
  skinGrad.addColorStop(0, st.skin);
  skinGrad.addColorStop(0.78, st.skin);
  skinGrad.addColorStop(1, st.skinDark);
  ctx.fillStyle = skinGrad;
  ctx.beginPath();
  ctx.ellipse(128, 106, 49, 56, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(60,30,20,0.25)';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Cheeks.
  ctx.fillStyle = 'rgba(232,110,110,0.24)';
  ctx.beginPath();
  ctx.ellipse(99, 124, 11, 7, 0, 0, Math.PI * 2);
  ctx.ellipse(157, 124, 11, 7, 0, 0, Math.PI * 2);
  ctx.fill();
  if (st.freckles) {
    ctx.fillStyle = 'rgba(150,85,55,0.45)';
    for (const [fx, fy] of [
      [95, 125],
      [103, 129],
      [153, 125],
      [161, 129],
    ]) {
      ctx.beginPath();
      ctx.arc(fx, fy, 1.3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Eyebrows.
  ctx.strokeStyle = st.hairDark;
  ctx.lineWidth = 5.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(96, 93);
  ctx.quadraticCurveTo(108, 85, 119, 92);
  ctx.moveTo(160, 93);
  ctx.quadraticCurveTo(148, 85, 137, 92);
  ctx.stroke();

  // Eyes.
  leftEye(ctx, 107, 108);
  leftEye(ctx, 149, 108);
  ctx.strokeStyle = 'rgba(40,24,18,0.55)';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(96, 108);
  ctx.quadraticCurveTo(106, 96, 118, 106);
  ctx.moveTo(138, 106);
  ctx.quadraticCurveTo(150, 96, 160, 108);
  ctx.stroke();

  // Nose.
  ctx.strokeStyle = 'rgba(120,64,40,0.55)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(128, 112);
  ctx.quadraticCurveTo(123, 124, 128, 127);
  ctx.quadraticCurveTo(133, 126, 134, 123);
  ctx.stroke();

  // Mouth.
  if (avatar === 'heart' || avatar === 'diamond' || avatar === 'star') {
    ctx.fillStyle = st.lips;
    ctx.beginPath();
    ctx.moveTo(114, 137);
    ctx.quadraticCurveTo(128, 142, 142, 137);
    ctx.quadraticCurveTo(137, 152, 128, 152);
    ctx.quadraticCurveTo(119, 152, 114, 137);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.beginPath();
    ctx.ellipse(128, 144, 7, 2, 0, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.strokeStyle = st.lips;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(114, 138);
    ctx.quadraticCurveTo(128, 148, 142, 138);
    ctx.stroke();
  }

  // Beard / mustache.
  if (st.beard === 'stubble') {
    ctx.fillStyle = 'rgba(30,20,16,0.18)';
    ctx.beginPath();
    ctx.ellipse(128, 142, 36, 24, 0, 0, Math.PI);
    ctx.fill();
  } else if (st.beard === 'goatee') {
    ctx.fillStyle = st.hairDark;
    ctx.beginPath();
    ctx.ellipse(128, 152, 15, 12, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = st.skin;
    ctx.beginPath();
    ctx.ellipse(128, 143, 11, 6, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (st.beard === 'mustache') {
    ctx.strokeStyle = st.hairDark;
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(110, 136);
    ctx.quadraticCurveTo(120, 130, 128, 136);
    ctx.quadraticCurveTo(136, 130, 146, 136);
    ctx.stroke();
    ctx.fillStyle = st.hairDark;
    ctx.beginPath();
    ctx.ellipse(128, 154, 10, 9, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Glasses.
  if (st.glasses) {
    ctx.strokeStyle = 'rgba(26,20,20,0.9)';
    ctx.lineWidth = 3.4;
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    for (const gx of [107, 149]) {
      ctx.beginPath();
      ctx.ellipse(gx, 108, 15, 13, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(122, 106);
    ctx.lineTo(134, 106);
    ctx.moveTo(92, 104);
    ctx.lineTo(78, 100);
    ctx.moveTo(164, 104);
    ctx.lineTo(178, 100);
    ctx.stroke();
  }

  // Hair / headwear in front.
  if (st.hairStyle === 'short') {
    ctx.fillStyle = st.hair;
    ctx.beginPath();
    ctx.moveTo(80, 104);
    ctx.bezierCurveTo(76, 64, 102, 44, 132, 46);
    ctx.bezierCurveTo(164, 44, 184, 68, 178, 104);
    ctx.bezierCurveTo(170, 80, 156, 72, 142, 74);
    ctx.bezierCurveTo(124, 78, 104, 78, 92, 86);
    ctx.bezierCurveTo(88, 92, 86, 98, 80, 104);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = st.hairDark;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(104, 64);
    ctx.quadraticCurveTo(128, 54, 154, 66);
    ctx.stroke();
  } else if (st.hairStyle === 'long') {
    ctx.fillStyle = st.hair;
    ctx.beginPath();
    ctx.moveTo(78, 108);
    ctx.bezierCurveTo(72, 66, 98, 42, 128, 42);
    ctx.bezierCurveTo(162, 42, 184, 66, 178, 108);
    ctx.bezierCurveTo(170, 82, 158, 70, 144, 68);
    ctx.bezierCurveTo(128, 84, 96, 82, 78, 108);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = st.hairDark;
    ctx.beginPath();
    ctx.ellipse(90, 148, 9, 36, 0.08, 0, Math.PI * 2);
    ctx.ellipse(166, 148, 9, 36, -0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = st.accent;
    ctx.beginPath();
    ctx.ellipse(170, 126, 4, 7, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (st.hairStyle === 'beanie') {
    ctx.fillStyle = st.hairDark;
    ctx.beginPath();
    ctx.ellipse(128, 76, 56, 26, 0, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = st.cloth;
    ctx.beginPath();
    ctx.moveTo(72, 82);
    ctx.bezierCurveTo(74, 34, 182, 34, 184, 82);
    ctx.closePath();
    ctx.fill();
    const hatGrad = ctx.createLinearGradient(0, 40, 0, 90);
    hatGrad.addColorStop(0, 'rgba(255,255,255,0.18)');
    hatGrad.addColorStop(1, 'rgba(0,0,0,0.16)');
    ctx.fillStyle = hatGrad;
    ctx.beginPath();
    ctx.moveTo(72, 82);
    ctx.bezierCurveTo(74, 34, 182, 34, 184, 82);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = st.clothDark;
    roundedPath(ctx, 68, 74, 120, 18, 9);
    ctx.fill();
    ctx.fillStyle = st.accent;
    ctx.beginPath();
    ctx.arc(128, 44, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = st.hair;
    ctx.beginPath();
    ctx.ellipse(86, 100, 7, 16, 0.1, 0, Math.PI * 2);
    ctx.ellipse(170, 100, 7, 16, -0.1, 0, Math.PI * 2);
    ctx.fill();
  } else if (st.hairStyle === 'bob') {
    ctx.fillStyle = st.hair;
    ctx.beginPath();
    ctx.moveTo(74, 134);
    ctx.bezierCurveTo(64, 66, 96, 40, 128, 40);
    ctx.bezierCurveTo(164, 40, 192, 66, 182, 134);
    ctx.bezierCurveTo(176, 110, 168, 92, 156, 74);
    ctx.bezierCurveTo(138, 90, 104, 88, 88, 76);
    ctx.bezierCurveTo(82, 92, 80, 112, 74, 134);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = st.hairDark;
    ctx.beginPath();
    ctx.ellipse(82, 132, 9, 24, 0.06, 0, Math.PI * 2);
    ctx.ellipse(174, 132, 9, 24, -0.06, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = st.accent;
    ctx.beginPath();
    ctx.arc(172, 136, 4.4, 0, Math.PI * 2);
    ctx.fill();
  } else if (st.hairStyle === 'slick') {
    ctx.fillStyle = st.hair;
    ctx.beginPath();
    ctx.moveTo(80, 104);
    ctx.bezierCurveTo(74, 60, 100, 38, 132, 40);
    ctx.bezierCurveTo(170, 42, 186, 68, 178, 104);
    ctx.bezierCurveTo(168, 82, 152, 72, 132, 74);
    ctx.bezierCurveTo(112, 74, 94, 84, 80, 104);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = st.hairDark;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(102, 62);
    ctx.quadraticCurveTo(132, 46, 162, 68);
    ctx.stroke();
    ctx.strokeStyle = st.hair;
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(86, 110);
    ctx.quadraticCurveTo(90, 128, 96, 138);
    ctx.quadraticCurveTo(120, 150, 128, 132);
    ctx.moveTo(170, 110);
    ctx.quadraticCurveTo(166, 128, 160, 138);
    ctx.quadraticCurveTo(136, 150, 128, 132);
    ctx.stroke();
  } else if (st.hairStyle === 'tails') {
    ctx.fillStyle = st.hair;
    ctx.beginPath();
    ctx.moveTo(78, 106);
    ctx.bezierCurveTo(74, 64, 100, 42, 128, 42);
    ctx.bezierCurveTo(160, 42, 184, 64, 178, 106);
    ctx.bezierCurveTo(168, 84, 152, 74, 138, 74);
    ctx.bezierCurveTo(120, 86, 96, 86, 78, 106);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = st.accent;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(128 + side * 58, 94, 6.5, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (st.hairStyle === 'cap') {
    ctx.fillStyle = st.hairDark;
    ctx.beginPath();
    ctx.ellipse(86, 100, 7, 15, 0.08, 0, Math.PI * 2);
    ctx.ellipse(170, 100, 7, 15, -0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = st.cloth;
    ctx.beginPath();
    ctx.moveTo(74, 82);
    ctx.bezierCurveTo(76, 38, 180, 38, 182, 82);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = st.clothDark;
    ctx.beginPath();
    ctx.moveTo(72, 78);
    ctx.quadraticCurveTo(128, 94, 184, 78);
    ctx.quadraticCurveTo(190, 92, 164, 96);
    ctx.quadraticCurveTo(92, 96, 68, 92);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = st.accent;
    ctx.beginPath();
    ctx.moveTo(128, 56);
    ctx.lineTo(133, 66);
    ctx.lineTo(144, 68);
    ctx.lineTo(136, 76);
    ctx.lineTo(138, 86);
    ctx.lineTo(128, 80);
    ctx.lineTo(118, 86);
    ctx.lineTo(120, 76);
    ctx.lineTo(112, 68);
    ctx.lineTo(123, 66);
    ctx.closePath();
    ctx.fill();
  }

  if (st.earring) {
    ctx.fillStyle = st.accent;
    ctx.beginPath();
    ctx.arc(80, 128, 4.2, 0, Math.PI * 2);
    ctx.arc(176, 128, 4.2, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();

  // Frame.
  ctx.save();
  if (options.circle) {
    ctx.beginPath();
    ctx.arc(128, 128, 122, 0, Math.PI * 2);
  } else {
    roundedPath(ctx, 5, 5, 246, 246, 45);
  }
  ctx.strokeStyle = options.active ? '#ffd978' : 'rgba(240,217,166,0.55)';
  ctx.lineWidth = options.active ? 8 : 4;
  ctx.stroke();
  ctx.restore();

  ctx.restore();
}
