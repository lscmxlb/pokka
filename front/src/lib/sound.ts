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
    gain.gain.value = 0.4;
    // Tame the top end so synthesized card/chip sounds stay warm instead of piercing.
    const softener = c.createBiquadFilter();
    softener.type = 'highshelf';
    softener.frequency.value = 3200;
    softener.gain.value = -7;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -20;
    comp.knee.value = 18;
    comp.ratio.value = 3;
    comp.attack.value = 0.004;
    comp.release.value = 0.2;
    gain.connect(softener);
    softener.connect(comp);
    comp.connect(c.destination);
    c._pokerMaster = gain;
  }
  return c._pokerMaster;
}

interface NoiseOpts {
  duration: number;
  from: number;
  to: number;
  q: number;
  volume: number;
  attack?: number;
  type?: BiquadFilterType;
}

/** Filtered noise with a soft attack, exponential tail and optional frequency sweep. */
function noiseSweep(c: SoundCtx, when: number, opts: NoiseOpts): void {
  const duration = Math.max(0.02, opts.duration);
  const attack = Math.min(duration * 0.8, Math.max(0.002, opts.attack ?? 0.015));
  const sampleCount = Math.max(1, Math.floor(c.sampleRate * duration));
  const buffer = c.createBuffer(1, sampleCount, c.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < sampleCount; i += 1) {
    data[i] = Math.random() * 2 - 1;
  }
  const source = c.createBufferSource();
  source.buffer = buffer;
  const filter = c.createBiquadFilter();
  filter.type = opts.type ?? 'bandpass';
  filter.frequency.setValueAtTime(Math.max(40, opts.from), when);
  filter.frequency.exponentialRampToValueAtTime(Math.max(40, opts.to), when + duration);
  filter.Q.value = opts.q;
  const gain = c.createGain();
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.linearRampToValueAtTime(opts.volume, when + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);
  source.connect(filter);
  filter.connect(gain);
  gain.connect(master(c));
  source.start(when);
  source.stop(when + duration + 0.02);
}

function tone(
  c: SoundCtx,
  when: number,
  duration: number,
  frequency: number,
  volume: number,
  type: OscillatorType = 'sine',
  attack = 0.008,
): void {
  const osc = c.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(frequency, when);
  const gain = c.createGain();
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.linearRampToValueAtTime(volume, when + Math.min(attack, duration * 0.7));
  gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);
  osc.connect(gain);
  gain.connect(master(c));
  osc.start(when);
  osc.stop(when + duration + 0.02);
}

/** Clay chip touching down: short resonant body + tiny contact tick (no piercing highs). */
function chipClack(c: SoundCtx, when: number, pitch: number, volume: number): void {
  const body = 0.052;
  const osc = c.createOscillator();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(pitch, when);
  osc.frequency.exponentialRampToValueAtTime(pitch * 0.94, when + body);
  const gain = c.createGain();
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.linearRampToValueAtTime(volume, when + 0.003);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + body);
  osc.connect(gain);
  gain.connect(master(c));
  osc.start(when);
  osc.stop(when + body + 0.02);

  tone(c, when, 0.05, pitch * 0.52, volume * 0.4, 'sine', 0.004);
  noiseSweep(c, when, {
    duration: 0.028,
    from: pitch * 1.35,
    to: pitch * 1.1,
    q: 1.1,
    volume: volume * 0.22,
    attack: 0.002,
  });
}

/** Soft paper swish per card: felt brush + light table tap + quiet flick. */
export function playDealSound(count = 1, delayMs = 0): void {
  if (muted) return;
  const c = getContext();
  if (!c || c.state !== 'running') return;
  const start = c.currentTime + delayMs / 1000;
  const cards = Math.max(1, Math.min(4, count));
  for (let i = 0; i < cards; i += 1) {
    const at = start + i * 0.085;
    const base = 880 + Math.random() * 180;
    noiseSweep(c, at, {
      duration: 0.14,
      from: base * 0.72,
      to: base * 1.38,
      q: 0.55,
      volume: 0.15,
      attack: 0.022,
    });
    noiseSweep(c, at + 0.01, {
      duration: 0.1,
      from: base * 1.8,
      to: base * 2.5,
      q: 0.7,
      volume: 0.05,
      attack: 0.025,
    });
    noiseSweep(c, at + 0.012, {
      duration: 0.03,
      from: 2500,
      to: 2000,
      q: 1.2,
      volume: 0.028,
      attack: 0.004,
    });
    tone(c, at + 0.082, 0.06, 185 + Math.random() * 25, 0.045, 'sine', 0.008);
  }
}

/** Chips pushed forward across felt: soft slide swish then a few light clacks settling. */
export function playChipPushSound(count = 3, delayMs = 0, volume = 1): void {
  if (muted) return;
  const c = getContext();
  if (!c || c.state !== 'running') return;
  const start = c.currentTime + delayMs / 1000;
  const chips = Math.max(1, Math.min(5, count));
  noiseSweep(c, start, {
    duration: 0.24,
    from: 420,
    to: 1250,
    q: 0.6,
    volume: 0.11 * volume,
    attack: 0.05,
  });
  noiseSweep(c, start + 0.02, {
    duration: 0.2,
    from: 900,
    to: 2100,
    q: 0.75,
    volume: 0.05 * volume,
    attack: 0.065,
  });
  for (let i = 0; i < chips; i += 1) {
    const at = start + 0.15 + i * 0.042 + Math.random() * 0.01;
    chipClack(c, at, 1750 + Math.random() * 420 - i * 55, (0.13 - i * 0.014) * volume);
  }
  noiseSweep(c, start + 0.19, {
    duration: 0.12,
    from: 520,
    to: 300,
    q: 0.7,
    volume: 0.045 * volume,
    attack: 0.035,
    type: 'lowpass',
  });
}

/** Single/multiple chips dropped onto the felt (kept for compatibility). */
export function playChipDropSound(count = 1, delayMs = 0, volume = 1): void {
  if (muted) return;
  const c = getContext();
  if (!c || c.state !== 'running') return;
  const start = c.currentTime + delayMs / 1000;
  const chips = Math.max(1, Math.min(6, count));
  for (let i = 0; i < chips; i += 1) {
    const at = start + i * (0.05 + Math.random() * 0.018);
    chipClack(c, at, 1700 + Math.random() * 520, (0.16 - i * 0.012) * volume);
    tone(c, at, 0.045, 250 + Math.random() * 40, 0.04 * volume, 'sine', 0.006);
  }
}

/** Chips gathered / paid out: quick accelerating clink cascade with rising pitch. */
export function playChipCollectSound(delayMs = 0, volume = 1): void {
  if (muted) return;
  const c = getContext();
  if (!c || c.state !== 'running') return;
  const start = c.currentTime + delayMs / 1000;
  noiseSweep(c, start, {
    duration: 0.2,
    from: 650,
    to: 1650,
    q: 0.65,
    volume: 0.075 * volume,
    attack: 0.035,
  });
  const ticks = 7;
  let at = start + 0.025;
  for (let i = 0; i < ticks; i += 1) {
    chipClack(c, at, 1480 + i * 95 + Math.random() * 110, (0.16 - i * 0.011) * volume);
    at += 0.043 - i * 0.0022;
  }
  tone(c, start + 0.34, 0.2, 620, 0.032 * volume, 'sine', 0.03);
  tone(c, start + 0.38, 0.26, 930, 0.026 * volume, 'sine', 0.035);
}

/** Pot collection: alias of the collect sound (kept for existing call sites). */
export function playCollectSound(delayMs = 0, volume = 1): void {
  playChipCollectSound(delayMs, volume);
}

export type SoundName = 'deal' | 'chip' | 'push' | 'collect';

export function playSound(name: SoundName, delayMs = 0): void {
  if (name === 'deal') playDealSound(1, delayMs);
  else if (name === 'chip') playChipDropSound(1, delayMs);
  else if (name === 'push') playChipPushSound(3, delayMs);
  else playChipCollectSound(delayMs);
}
