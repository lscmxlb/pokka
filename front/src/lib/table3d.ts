export type TableSkin = '2d' | '3d';

const SKIN_KEY = 'poker_table_skin';

export interface Table3DCapability {
  supported: boolean;
  reason: string | null;
}

export function getSavedTableSkin(): TableSkin | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(SKIN_KEY);
    if (raw === '2d' || raw === '3d') return raw;
    return null;
  } catch {
    return null;
  }
}

export function saveTableSkin(skin: TableSkin): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SKIN_KEY, skin);
  } catch {
    // ignore storage errors
  }
}

function hasWebGLContext(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2') ||
      canvas.getContext('webgl') ||
      canvas.getContext('experimental-webgl');
    if (!gl) return false;
    const lose = (gl as WebGLRenderingContext).getExtension('WEBGL_lose_context');
    lose?.loseContext();
    return true;
  } catch {
    return false;
  }
}

/** Detects whether the device can run the 3D table; low-end devices fall back to the 2D table. */
export function detectTable3DCapability(): Table3DCapability {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { supported: false, reason: '当前环境不支持 3D 渲染' };
  }
  if (typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number') {
    if (navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 2) {
      return { supported: false, reason: '当前设备 CPU 核心较少，已自动使用 2D 牌桌' };
    }
  }
  const deviceMemory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  if (typeof deviceMemory === 'number' && deviceMemory > 0 && deviceMemory <= 2) {
    return { supported: false, reason: '当前设备内存较低，已自动使用 2D 牌桌' };
  }
  try {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return { supported: false, reason: '系统已开启“减少动态效果”，已自动使用 2D 牌桌' };
    }
  } catch {
    // ignore matchMedia errors
  }
  if (!hasWebGLContext()) {
    return { supported: false, reason: '当前浏览器不支持 WebGL，已自动使用 2D 牌桌' };
  }
  return { supported: true, reason: null };
}
