// Sample generators for the focus sounds (T-309): pure functions of a random source, so
// they can be tested without audio. The engine copies them into looping audio buffers.

export type Random = () => number;

/** White noise in -1…1. */
export function whiteSamples(n: number, random: Random = Math.random): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = random() * 2 - 1;
  return out;
}

/**
 * Brown (red) noise: white noise integrated with a slight leak, so it stays centred, then
 * scaled to peak at about 0.9. Deep and soft, like a distant waterfall.
 */
export function brownSamples(n: number, random: Random = Math.random): Float32Array {
  const out = new Float32Array(n);
  let last = 0;
  for (let i = 0; i < n; i++) {
    last = (last + 0.02 * (random() * 2 - 1)) / 1.02;
    out[i] = last;
  }
  return normalize(out, 0.9);
}

/** Pink noise (Paul Kellet's economy filter): between white and brown, like steady rain. */
export function pinkSamples(n: number, random: Random = Math.random): Float32Array {
  const out = new Float32Array(n);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < n; i++) {
    const w = random() * 2 - 1;
    b0 = 0.99765 * b0 + w * 0.099046;
    b1 = 0.963 * b1 + w * 0.2965164;
    b2 = 0.57 * b2 + w * 1.0526913;
    out[i] = b0 + b1 + b2 + w * 0.1848;
  }
  return normalize(out, 0.9);
}

/** Scale so the loudest sample is `peak` (silence stays silence). */
export function normalize(samples: Float32Array, peak: number): Float32Array {
  let max = 0;
  for (const s of samples) max = Math.max(max, Math.abs(s));
  if (max === 0) return samples;
  const k = peak / max;
  for (let i = 0; i < samples.length; i++) samples[i] = samples[i]! * k;
  return samples;
}

/**
 * Make a buffer loop without a click: the last `fade` samples are blended into the first
 * ones, and the result is `fade` samples shorter, so its end runs smoothly into its start.
 */
export function seamless(samples: Float32Array, fade: number): Float32Array {
  const f = Math.min(fade, Math.floor(samples.length / 2));
  const n = samples.length - f;
  const out = samples.slice(0, n);
  for (let i = 0; i < f; i++) {
    const t = i / f;
    // Equal-power blend: the tail fades out as the head fades in.
    out[i] =
      samples[n + i]! * Math.cos((t * Math.PI) / 2) + samples[i]! * Math.sin((t * Math.PI) / 2);
  }
  return out;
}

/** A note number (MIDI: 60 = middle C) as a frequency in Hz. */
export const freq = (note: number) => 440 * 2 ** ((note - 69) / 12);
