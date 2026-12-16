import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  detectTable3DCapability,
  getSavedTableSkin,
  saveTableSkin,
} from './table3d';

function stubBrowser(options: {
  hardwareConcurrency?: number;
  deviceMemory?: number;
  reducedMotion?: boolean;
  webgl?: boolean;
}) {
  const storage = new Map<string, string>();
  const webgl = options.webgl ?? true;
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
    matchMedia: () => ({ matches: !!options.reducedMotion }),
  });
  vi.stubGlobal('document', {
    createElement: () => ({
      getContext: (type: string) => {
        if (!webgl) return null;
        if (type !== 'webgl2' && type !== 'webgl') return null;
        return {
          getExtension: () => ({ loseContext: () => {} }),
        };
      },
    }),
  });
  vi.stubGlobal('navigator', {
    hardwareConcurrency: options.hardwareConcurrency ?? 8,
    deviceMemory: options.deviceMemory ?? 8,
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('3D table capability detection', () => {
  it('falls back when browser globals are unavailable', () => {
    expect(detectTable3DCapability()).toEqual({
      supported: false,
      reason: '当前环境不支持 3D 渲染',
    });
  });

  it('supports capable devices and persists skin preference', () => {
    stubBrowser({});
    expect(getSavedTableSkin()).toBeNull();
    saveTableSkin('3d');
    expect(getSavedTableSkin()).toBe('3d');
    saveTableSkin('2d');
    expect(getSavedTableSkin()).toBe('2d');
    expect(detectTable3DCapability()).toEqual({ supported: true, reason: null });
  });

  it('downgrades low-end CPU and memory devices', () => {
    stubBrowser({ hardwareConcurrency: 2 });
    expect(detectTable3DCapability()).toMatchObject({ supported: false });
    expect(detectTable3DCapability().reason).toContain('CPU');

    stubBrowser({ deviceMemory: 2 });
    expect(detectTable3DCapability()).toMatchObject({ supported: false });
    expect(detectTable3DCapability().reason).toContain('内存');
  });

  it('downgrades reduced-motion and missing WebGL environments', () => {
    stubBrowser({ reducedMotion: true });
    expect(detectTable3DCapability()).toMatchObject({ supported: false });
    expect(detectTable3DCapability().reason).toContain('减少动态效果');

    stubBrowser({ webgl: false });
    expect(detectTable3DCapability()).toMatchObject({ supported: false });
    expect(detectTable3DCapability().reason).toContain('WebGL');
  });
});
