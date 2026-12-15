/**
 * Soft keyboard-style taps, modelled on a well-damped mechanical key: a tiny
 * burst of noise (the touch) that rings a few short, unrelated low tones (the
 * case). No melody and no audio files. Every sound is drawn once, up front.
 */

interface TapShape {
  /** Moves the whole body of the sound: below 1 is deeper, above 1 is lighter. */
  size: number;
  /** How long the body rings, in seconds. Real keys are very short. */
  ring: number;
  /** Amount of contact noise against the body. */
  touch: number;
}

// Frequency (Hz), relative ring time, level. Not in tune with each other on purpose.
const BODY = [
  [194, 1, 0.5],
  [341, 0.8, 0.8],
  [587, 0.6, 0.75],
  [1013, 0.42, 0.55],
  [1790, 0.28, 0.32],
] as const;

// Early echoes off the desk: delay in seconds, level.
const DESK = [
  [0.0043, 0.2],
  [0.0091, 0.13],
  [0.0157, 0.07],
] as const;

const LIGHT: TapShape = { size: 1.4, ring: 0.01, touch: 0.8 };
const DEEP: TapShape = { size: 1, ring: 0.017, touch: 0.7 };

/** Draws one tap as audio samples, with a peak of 1. */
export function renderTap({ size, ring, touch }: TapShape, sampleRate: number): Float32Array<ArrayBuffer> {
  const dry = new Float32Array(Math.ceil(sampleRate * 0.16));
  const vary = (amount: number) => 1 + (Math.random() * 2 - 1) * amount;
  const body = BODY.map(([frequency, time, level]) => ({
    step: (2 * Math.PI * frequency * size * vary(0.03)) / sampleRate,
    decay: ring * time * vary(0.1),
    level: level * vary(0.15),
  }));

  // Two gentle low-pass filters take the hiss out of the noise.
  const smoothing = 1 - Math.exp((-2 * Math.PI * 4200) / sampleRate);
  let low = 0;
  let lower = 0;

  for (let i = 0; i < dry.length; i++) {
    const t = i / sampleRate;
    low += (Math.random() * 2 - 1 - low) * smoothing;
    lower += (low - lower) * smoothing;
    let sample = lower * touch * 2.4 * Math.exp(-t / 0.0035);
    for (const tone of body) sample += Math.sin(tone.step * i) * tone.level * Math.exp(-t / tone.decay);
    dry[i] = sample * (1 - Math.exp(-t / 0.0006)); // soft start, so it never snaps
  }

  const out = new Float32Array(dry);
  for (const [delay, level] of DESK) {
    const offset = Math.round(delay * sampleRate);
    for (let i = offset; i < out.length; i++) out[i]! += dry[i - offset]! * level;
  }

  const peak = out.reduce((max, sample) => Math.max(max, Math.abs(sample)), 0);
  const fadeFrom = out.length * 0.75;
  for (let i = 0; i < out.length; i++) {
    const fade = i < fadeFrom ? 1 : (out.length - i) / (out.length - fadeFrom);
    out[i] = (out[i]! / peak) * fade;
  }
  return out;
}

const VARIATIONS = 6;

let context: AudioContext | null = null;
let taps: { light: AudioBuffer[]; deep: AudioBuffer[] } | null = null;
let last = -1;
let enabled = false;

export function setSound(on: boolean): void {
  enabled = on;
}

/** Browsers only allow audio after a tap or key press, so call this from one. */
export function unlockSound(): void {
  if (!enabled) return;
  if (!context) {
    const created = new AudioContext();
    const draw = (shape: TapShape) =>
      Array.from({ length: VARIATIONS }, () => {
        const samples = renderTap(shape, created.sampleRate);
        const buffer = created.createBuffer(1, samples.length, created.sampleRate);
        buffer.copyToChannel(samples, 0);
        return buffer;
      });
    taps = { light: draw(LIGHT), deep: draw(DEEP) };
    context = created;
  }
  if (context.state !== 'running') void context.resume();
}

function tap(kind: 'light' | 'deep', volume: number, delay = 0, pitch = 1): void {
  if (!enabled || !context || !taps || context.state === 'closed') return;

  // Like a real key, never exactly the same twice in a row.
  const step = 1 + Math.floor(Math.random() * (VARIATIONS - 1));
  last = (last + step + VARIATIONS) % VARIATIONS;

  const source = context.createBufferSource();
  const gain = context.createGain();
  source.buffer = taps[kind][last]!;
  source.playbackRate.value = pitch * (0.98 + Math.random() * 0.04);
  gain.gain.value = volume * (0.9 + Math.random() * 0.2);
  source.connect(gain).connect(context.destination);
  source.start(context.currentTime + delay);
}

/** A light key tap. */
export const playSlide = () => tap('light', 0.07);

/** A fuller tap as the tiles meet. Bigger tiles land a little deeper. */
export const playMerge = (value: number) => tap('deep', 0.13, 0.06, 1.12 - Math.min(Math.log2(value), 12) * 0.03);

/** A quick, soft roll across the keys. */
export const playWin = () => {
  for (let i = 0; i < 7; i++) tap(i % 3 === 2 ? 'deep' : 'light', 0.06 + i * 0.008, i * 0.065, 1.1 - i * 0.02);
};

/** One low, quiet set-down. */
export const playOver = () => tap('deep', 0.14, 0, 0.72);
