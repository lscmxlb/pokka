type SoundCtx = AudioContext & { _pokerMaster?: GainNode };

let ctx: SoundCtx | null = null;
let muted = false;

const MUTE_KEY = 'poker_sound_muted';

function readMuted(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

muted = readMuted();

function getContext(): SoundCtx | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!ctx) {
    try {
      ctx = new Ctor() as SoundCtx;
    } catch {
      return null;
    }
  }
  return ctx;
}

/** Must be called from a user gesture before audio can play in most browsers. */
export function unlockSound(): void {
  const c = getContext();
  if (!c) return;
  if (c.state === 'suspended') {
    void c.resume().catch(() => undefined);
  }
}

export function isSoundMuted(): boolean {
  return muted;
}

export function setSoundMuted(value: boolean): void {
  muted = value;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(MUTE_KEY, value ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }
  if (!value) unlockSound();
}

function master(c: SoundCtx): GainNode {
  if (!c._pokerMaster) {
    const gain = c.createGain();
    gain.gain.value = 0.42;
    gain.connect(c.destination);
    c._pokerMaster = gain;
  }
  return c._pokerMaster;
}

function noiseBurst(
  c: SoundCtx,
  when: number,
  duration: number,
  frequency: number,
  q: number,
  volume: number,
): void {
  const sampleCount = Math.max(1, Math.floor(c.sampleRate * duration));
  const buffer = c.createBuffer(1, sampleCount, c.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < sampleCount; i += 1) {
    data[i] = (Math.random() * 2 - 1) * (1 - i / sampleCount);
  }
  const source = c.createBufferSource();
  source.buffer = buffer;
  const filter = c.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = frequency;
  filter.Q.value = q;
  const gain = c.createGain();
  gain.gain.setValueAtTime(volume, when);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);
  source.connect(filter);
  filter.connect(gain);
  gain.connect(master(c));
  source.start(when);
  source.stop(when + duration + 0.01);
}

function tone(
  c: SoundCtx,
  when: number,
  duration: number,
  frequency: number,
  volume: number,
  type: OscillatorType = 'sine',
): void {
  const osc = c.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(frequency, when);
  const gain = c.createGain();
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(volume, when + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);
  osc.connect(gain);
  gain.connect(master(c));
  osc.start(when);
  osc.stop(when + duration + 0.02);
}

/** Plays one card-slide swish per card, spaced slightly apart. */
export function playDealSound(count = 1, delayMs = 0): void {
  if (muted) return;
  const c = getContext();
  if (!c || c.state !== 'running') return;
  const start = c.currentTime + delayMs / 1000;
  const cards = Math.max(1, Math.min(4, count));
  for (let i = 0; i < cards; i += 1) {
    const at = start + i * 0.09;
    noiseBurst(c, at, 0.14, 2100 + Math.random() * 600, 0.9, 0.35);
    noiseBurst(c, at + 0.015, 0.07, 4200, 1.2, 0.12);
  }
}

/** Chip drop tick; `count` simulates several chips landing in quick succession. */
export function playChipDropSound(count = 1, delayMs = 0, volume = 1): void {
  if (muted) return;
  const c = getContext();
  if (!c || c.state !== 'running') return;
  const start = c.currentTime + delayMs / 1000;
  const chips = Math.max(1, Math.min(6, count));
  for (let i = 0; i < chips; i += 1) {
    const at = start + i * (0.045 + Math.random() * 0.02);
    const base = 1900 + Math.random() * 500;
    noiseBurst(c, at, 0.055, base, 1.4, 0.32 * volume);
    tone(c, at, 0.06, 2500 + Math.random() * 700, 0.07 * volume, 'triangle');
    tone(c, at + 0.012, 0.05, 1400 + Math.random() * 300, 0.045 * volume, 'sine');
  }
}

/** Pot collection: a longer cascade of chips sliding/settling. */
export function playCollectSound(delayMs = 0, volume = 1): void {
  if (muted) return;
  const c = getContext();
  if (!c || c.state !== 'running') return;
  const start = c.currentTime + delayMs / 1000;
  noiseBurst(c, start, 0.26, 1500, 0.7, 0.18 * volume);
  const ticks = 7;
  for (let i = 0; i < ticks; i += 1) {
    const at = start + 0.03 + i * 0.045;
    noiseBurst(c, at, 0.045, 2200 + i * 140, 1.5, 0.2 * volume);
    tone(c, at, 0.05, 1700 + i * 110, 0.05 * volume, 'triangle');
  }
  tone(c, start + 0.34, 0.16, 880, 0.045 * volume, 'sine');
  tone(c, start + 0.4, 0.2, 1320, 0.035 * volume, 'sine');
}

export type SoundName = 'deal' | 'chip' | 'collect';

export function playSound(name: SoundName, delayMs = 0): void {
  if (name === 'deal') playDealSound(1, delayMs);
  else if (name === 'chip') playChipDropSound(1, delayMs);
  else playCollectSound(delayMs);
}
