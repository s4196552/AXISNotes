import type { SoundId } from "../../app/config";
import { brownSamples, freq, pinkSamples, seamless, whiteSamples } from "./noise";

// AXISSounds' audio (T-309): every sound is made here with Web Audio, so nothing is
// downloaded or bundled. Music (lo-fi, classical, ambient) is generated as it plays from
// chord progressions and simple rules, so it never repeats exactly.
//
// One AudioContext is made when the first sound starts. It is suspended when nothing
// plays and closed by `dispose` (the plugin turned off), and every sound's scheduler
// timer stops with its sound.

/** A playing sound: `stop` ends its timers; its notes already scheduled fade with it. */
export interface Voice {
  stop(): void;
}

type Generator = (ctx: AudioContext, out: AudioNode) => Voice;

// ---- Shared pieces ----

function bufferOf(ctx: AudioContext, samples: Float32Array): AudioBuffer {
  const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
  buffer.getChannelData(0).set(samples);
  return buffer;
}

/** A looping noise source, started now. */
function loop(ctx: AudioContext, samples: Float32Array, out: AudioNode): AudioBufferSourceNode {
  const src = ctx.createBufferSource();
  src.buffer = bufferOf(ctx, seamless(samples, Math.floor(ctx.sampleRate * 0.5)));
  src.loop = true;
  src.connect(out);
  src.start();
  return src;
}

/** A gain stage into a node, or into a parameter (to modulate it). */
function gain(ctx: AudioContext, value: number, out: AudioNode | AudioParam): GainNode {
  const g = ctx.createGain();
  g.gain.value = value;
  if ("connect" in out) g.connect(out);
  else g.connect(out);
  return g;
}

function filter(
  ctx: AudioContext,
  type: BiquadFilterType,
  frequency: number,
  out: AudioNode,
  q = 0.7,
): BiquadFilterNode {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = frequency;
  f.Q.value = q;
  f.connect(out);
  return f;
}

/** A room for the music: a convolution reverb from decaying noise, mixed with the dry sound. */
function reverb(ctx: AudioContext, out: AudioNode, seconds: number, wet: number): AudioNode {
  const input = ctx.createGain();
  const n = Math.floor(ctx.sampleRate * seconds);
  const impulse = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const data = impulse.getChannelData(c);
    for (let i = 0; i < n; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 3;
  }
  const conv = ctx.createConvolver();
  conv.buffer = impulse;
  input.connect(gain(ctx, 1 - wet * 0.5, out));
  input.connect(conv);
  conv.connect(gain(ctx, wet, out));
  return input;
}

/** Stop a source at `at`, ignoring one that was already stopped. */
function stopAt(node: AudioScheduledSourceNode, at: number) {
  try {
    node.stop(at);
  } catch {
    // Already stopped.
  }
}

/**
 * Call `schedule(from, to)` every 50 ms for the audio time just ahead, so notes are placed
 * exactly on the audio clock (a timer alone would drift). Returns the stopper.
 */
function scheduler(ctx: AudioContext, schedule: (from: number, to: number) => void): () => void {
  let until = ctx.currentTime + 0.05;
  const run = () => {
    const to = ctx.currentTime + 0.25;
    if (to > until) {
      schedule(Math.max(until, ctx.currentTime), to);
      until = to;
    }
  };
  run();
  const timer = setInterval(run, 50);
  return () => clearInterval(timer);
}

const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;

// ---- Instruments (each plays one note at `t` into `out`) ----

/** A soft piano: a few decaying harmonics with a quick attack. */
function piano(ctx: AudioContext, out: AudioNode, note: number, t: number, velocity: number) {
  const f = freq(note);
  const length = 1.2 + Math.max(0, 72 - note) * 0.05;
  const env = ctx.createGain();
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(velocity, t + 0.006);
  env.gain.exponentialRampToValueAtTime(velocity * 0.35, t + 0.25);
  env.gain.exponentialRampToValueAtTime(0.0001, t + length);
  env.connect(out);
  [
    [1, 1],
    [2, 0.35],
    [3, 0.12],
    [4, 0.05],
  ].forEach(([h, a]) => {
    const osc = ctx.createOscillator();
    osc.frequency.value = f * h!;
    const g = ctx.createGain();
    g.gain.value = a!;
    osc.connect(g).connect(env);
    osc.start(t);
    stopAt(osc, t + length + 0.05);
  });
}

/** An electric piano (lo-fi chords): a sine with a bell-like tine that fades fast. */
function keys(
  ctx: AudioContext,
  out: AudioNode,
  note: number,
  t: number,
  length: number,
  v: number,
) {
  const f = freq(note);
  const env = ctx.createGain();
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(v, t + 0.01);
  env.gain.exponentialRampToValueAtTime(v * 0.4, t + 0.6);
  env.gain.exponentialRampToValueAtTime(0.0001, t + length);
  env.connect(out);
  const body = ctx.createOscillator();
  body.frequency.value = f;
  body.detune.value = (Math.random() - 0.5) * 8;
  body.connect(env);
  const tine = ctx.createOscillator();
  tine.frequency.value = f * 4;
  const tineGain = ctx.createGain();
  tineGain.gain.setValueAtTime(0.12, t);
  tineGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
  tine.connect(tineGain).connect(env);
  for (const o of [body, tine]) {
    o.start(t);
    stopAt(o, t + length + 0.05);
  }
}

/** A short burst of filtered noise (hats, snares, raindrops, vinyl crackle). */
function burst(
  ctx: AudioContext,
  out: AudioNode,
  noise: AudioBuffer,
  t: number,
  opts: { type: BiquadFilterType; frequency: number; length: number; level: number; q?: number },
) {
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const env = ctx.createGain();
  env.gain.setValueAtTime(opts.level, t);
  env.gain.exponentialRampToValueAtTime(0.0001, t + opts.length);
  src.connect(filter(ctx, opts.type, opts.frequency, env, opts.q));
  env.connect(out);
  src.start(t, Math.random() * 0.5);
  stopAt(src, t + opts.length + 0.02);
}

function kick(ctx: AudioContext, out: AudioNode, t: number, level: number) {
  const osc = ctx.createOscillator();
  osc.frequency.setValueAtTime(120, t);
  osc.frequency.exponentialRampToValueAtTime(45, t + 0.12);
  const env = ctx.createGain();
  env.gain.setValueAtTime(level, t);
  env.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
  osc.connect(env).connect(out);
  osc.start(t);
  stopAt(osc, t + 0.4);
}

function sine(
  ctx: AudioContext,
  out: AudioNode,
  note: number,
  t: number,
  length: number,
  v: number,
) {
  const osc = ctx.createOscillator();
  osc.frequency.value = freq(note);
  const env = ctx.createGain();
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(v, t + 0.02);
  env.gain.setTargetAtTime(0, t + length * 0.6, length * 0.2);
  osc.connect(env).connect(out);
  osc.start(t);
  stopAt(osc, t + length + 0.3);
}

// ---- The sounds ----

const white: Generator = (ctx, out) => {
  const src = loop(
    ctx,
    whiteSamples(ctx.sampleRate * 4),
    filter(ctx, "lowpass", 9000, gain(ctx, 0.28, out)),
  );
  return { stop: () => stopAt(src, ctx.currentTime + 0.5) };
};

const brown: Generator = (ctx, out) => {
  const src = loop(ctx, brownSamples(ctx.sampleRate * 8), gain(ctx, 0.9, out));
  return { stop: () => stopAt(src, ctx.currentTime + 0.5) };
};

/** Steady rain, a slow wind and now and then a bird. */
const nature: Generator = (ctx, out) => {
  const rain = loop(
    ctx,
    pinkSamples(ctx.sampleRate * 6),
    filter(ctx, "bandpass", 1400, gain(ctx, 0.8, out), 0.4),
  );
  const windLevel = gain(ctx, 0.25, out);
  const wind = loop(ctx, brownSamples(ctx.sampleRate * 8), filter(ctx, "lowpass", 500, windLevel));
  // The wind rises and falls over about 15 seconds.
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 0.07;
  const depth = gain(ctx, 0.15, windLevel.gain);
  lfo.connect(depth);
  lfo.start();
  const drops = bufferOf(ctx, whiteSamples(ctx.sampleRate));
  let nextBird = ctx.currentTime + 3 + Math.random() * 6;
  const stopScheduler = scheduler(ctx, (from, to) => {
    // Nearby drops: short high clicks at random.
    for (let t = from; t < to; t += 0.02) {
      if (Math.random() < 0.18)
        burst(ctx, out, drops, t + Math.random() * 0.02, {
          type: "highpass",
          frequency: 3000 + Math.random() * 3000,
          length: 0.015 + Math.random() * 0.03,
          level: 0.04 + Math.random() * 0.08,
        });
    }
    if (nextBird < to) {
      chirps(ctx, out, nextBird);
      nextBird += 5 + Math.random() * 12;
    }
  });
  return {
    stop: () => {
      stopScheduler();
      const at = ctx.currentTime + 0.5;
      for (const s of [rain, wind, lfo]) stopAt(s, at);
    },
  };
};

/** A short phrase of bird chirps: quick rising sweeps. */
function chirps(ctx: AudioContext, out: AudioNode, t: number) {
  const count = 2 + Math.floor(Math.random() * 4);
  const base = 2200 + Math.random() * 1600;
  for (let i = 0; i < count; i++) {
    const at = t + i * (0.12 + Math.random() * 0.08);
    const osc = ctx.createOscillator();
    osc.frequency.setValueAtTime(base, at);
    osc.frequency.exponentialRampToValueAtTime(base * (1.3 + Math.random() * 0.4), at + 0.07);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(0.05, at + 0.01);
    env.gain.exponentialRampToValueAtTime(0.0001, at + 0.09);
    osc.connect(env).connect(out);
    osc.start(at);
    stopAt(osc, at + 0.1);
  }
}

/** Slow, overlapping pad chords in a large room, over a low drone. */
const ambient: Generator = (ctx, out) => {
  const room = reverb(ctx, out, 5, 0.7);
  const tone = filter(ctx, "lowpass", 900, gain(ctx, 1.1, room));
  const sweep = ctx.createOscillator();
  sweep.frequency.value = 0.05;
  const sweepDepth = gain(ctx, 400, tone.frequency);
  sweep.connect(sweepDepth);
  sweep.start();
  const drone = ctx.createOscillator();
  drone.frequency.value = freq(36);
  drone.connect(gain(ctx, 0.12, tone));
  drone.start();
  // Cmaj9, Am9, Fmaj7(#11), G6/sus voicings: open and unresolved.
  const chords = [
    [48, 55, 62, 64, 71],
    [45, 52, 59, 60, 67],
    [41, 48, 55, 57, 66],
    [43, 50, 57, 59, 64],
  ];
  const chordLength = 12;
  let next = ctx.currentTime + 0.05;
  let index = 0;
  const stopScheduler = scheduler(ctx, (_from, to) => {
    while (next < to) {
      const chord = chords[index % chords.length]!;
      for (const note of chord) pad(ctx, tone, note, next, chordLength + 5);
      index += Math.random() < 0.8 ? 1 : 2;
      next += chordLength;
    }
  });
  return {
    stop: () => {
      stopScheduler();
      const at = ctx.currentTime + 0.5;
      stopAt(sweep, at);
      stopAt(drone, at);
    },
  };
};

function pad(ctx: AudioContext, out: AudioNode, note: number, t: number, length: number) {
  const env = ctx.createGain();
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(0.06, t + 4);
  env.gain.setValueAtTime(0.06, t + length - 5);
  env.gain.linearRampToValueAtTime(0, t + length);
  env.connect(out);
  for (const detune of [-7, 7]) {
    const osc = ctx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.value = freq(note);
    osc.detune.value = detune;
    osc.connect(env);
    osc.start(t);
    stopAt(osc, t + length + 0.1);
  }
}

/**
 * Lo-fi: a slow, swung beat with jazzy electric piano chords (ii–V–I–vi), a round bass,
 * a sparse pentatonic melody and vinyl crackle, all through a warm low-pass filter.
 */
const lofi: Generator = (ctx, out) => {
  const warm = filter(ctx, "lowpass", 3200, out);
  const room = reverb(ctx, warm, 1.6, 0.25);
  const noise = bufferOf(ctx, whiteSamples(ctx.sampleRate));
  const hiss = loop(
    ctx,
    pinkSamples(ctx.sampleRate * 4),
    filter(ctx, "highpass", 2000, gain(ctx, 0.015, out)),
  );
  const bpm = 76;
  const sixteenth = 60 / bpm / 4;
  // Gm9, C13, Fmaj9, Dm9 (as notes from the bass up).
  const chords = [
    { root: 43, notes: [58, 62, 65, 69] },
    { root: 48, notes: [58, 62, 64, 69] },
    { root: 41, notes: [57, 60, 64, 67] },
    { root: 38, notes: [57, 60, 64, 65] },
  ];
  const scale = [65, 67, 69, 72, 74, 77, 79]; // F major pentatonic, above the chords
  let step = 0;
  let next = ctx.currentTime + 0.1;
  let melody = 3;
  const stopScheduler = scheduler(ctx, (_from, to) => {
    while (next < to) {
      const inBar = step % 16;
      const chord = chords[Math.floor(step / 16) % chords.length]!;
      // Swing: every second sixteenth comes a little late.
      const t = next + (step % 2 === 1 ? sixteenth * 0.28 : 0);
      if (inBar === 0 || inBar === 10) kick(ctx, warm, t, 0.55);
      if (inBar === 7 && Math.random() < 0.3) kick(ctx, warm, t, 0.3);
      if (inBar === 4 || inBar === 12) {
        burst(ctx, room, noise, t, {
          type: "bandpass",
          frequency: 1800,
          length: 0.18,
          level: 0.25,
          q: 0.8,
        });
      }
      if (inBar % 2 === 0)
        burst(ctx, warm, noise, t, {
          type: "highpass",
          frequency: 7000,
          length: 0.04,
          level: inBar % 4 === 0 ? 0.08 : 0.05,
        });
      if (inBar === 0) {
        for (const n of chord.notes) keys(ctx, room, n, t + Math.random() * 0.02, 3.2, 0.07);
        sine(ctx, warm, chord.root - 12, t, sixteenth * 7, 0.3);
      }
      if (inBar === 6 && Math.random() < 0.6) {
        for (const n of chord.notes.slice(1)) keys(ctx, room, n, t, 1.2, 0.045);
      }
      if (inBar === 8) sine(ctx, warm, chord.root - 12, t, sixteenth * 6, 0.25);
      if (inBar % 4 === 2 && Math.random() < 0.35) {
        melody = Math.max(0, Math.min(scale.length - 1, melody + pick([-2, -1, 1, 2])));
        keys(ctx, room, scale[melody]!, t, 1.4, 0.05);
      }
      // Vinyl crackle.
      if (Math.random() < 0.5)
        burst(ctx, out, noise, t + Math.random() * sixteenth, {
          type: "highpass",
          frequency: 2500,
          length: 0.004,
          level: 0.05 + Math.random() * 0.1,
        });
      step++;
      next += sixteenth;
    }
  });
  return {
    stop: () => {
      stopScheduler();
      stopAt(hiss, ctx.currentTime + 0.5);
    },
  };
};

/**
 * Classical: a calm piano piece written as it plays, in the manner of a Classical-era
 * sonatina: broken-chord (Alberti) accompaniment in the left hand under a stepwise melody
 * that lands on chord tones on the strong beats.
 */
const classical: Generator = (ctx, out) => {
  const hall = reverb(ctx, filter(ctx, "lowpass", 5000, gain(ctx, 1.9, out)), 2.8, 0.45);
  const bpm = 66;
  const eighth = 60 / bpm / 2;
  // I – vi – IV – V, I – IV – ii – V, vi – iii – IV – V, I – V – I in C major, as triads.
  const progression: number[][] = [
    [48, 52, 55],
    [45, 48, 52],
    [41, 45, 48],
    [43, 47, 50],
    [48, 52, 55],
    [41, 45, 48],
    [38, 41, 45],
    [43, 47, 50],
    [45, 48, 52],
    [40, 43, 47],
    [41, 45, 48],
    [43, 47, 50],
    [48, 52, 55],
    [43, 47, 50],
    [48, 52, 55],
    [48, 52, 55],
  ];
  const scale = [60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79];
  const isChordTone = (note: number, chord: number[]) => chord.some((c) => (note - c) % 12 === 0);
  let step = 0;
  let next = ctx.currentTime + 0.1;
  let at = 4; // the melody's place in `scale`
  const stopScheduler = scheduler(ctx, (_from, to) => {
    while (next < to) {
      const bar = Math.floor(step / 8);
      const inBar = step % 8;
      const chord = progression[bar % progression.length]!;
      const [low, mid, high] = chord as [number, number, number];
      // Alberti bass: low – high – mid – high.
      const bass = [low, high, mid, high][inBar % 4]!;
      piano(ctx, hall, bass, next, inBar % 4 === 0 ? 0.16 : 0.1);
      // The melody moves on quarter notes (sometimes held), by step, toward chord tones.
      if (inBar % 2 === 0 && !(inBar === 6 && Math.random() < 0.4)) {
        const strong = inBar === 0 || inBar === 4;
        let moved = Math.max(0, Math.min(scale.length - 1, at + pick([-2, -1, -1, 1, 1, 2])));
        if (strong && !isChordTone(scale[moved]!, chord)) {
          const near = [moved - 1, moved + 1].filter(
            (i) => i >= 0 && i < scale.length && isChordTone(scale[i]!, chord),
          );
          if (near.length) moved = pick(near);
        }
        at = moved;
        piano(ctx, hall, scale[at]!, next, strong ? 0.22 : 0.17);
      }
      step++;
      next += eighth;
    }
  });
  return { stop: stopScheduler };
};

export const GENERATORS: Record<SoundId, Generator> = {
  white,
  brown,
  lofi,
  classical,
  ambient,
  nature,
};

// ---- The mixer ----

export interface MixState {
  playing: readonly SoundId[];
  /** 0–100 each. */
  levels: Record<SoundId, number>;
  /** 0–100. */
  volume: number;
}

/** A level (0–100) as a gain: squared, so the slider feels even to the ear. */
export const levelGain = (level: number) => (Math.min(100, Math.max(0, level)) / 100) ** 2;

type ContextFactory = () => AudioContext | null;

const defaultContext: ContextFactory = () => {
  const Ctx =
    typeof window === "undefined"
      ? undefined
      : (window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
  return Ctx ? new Ctx() : null;
};

const FADE = 0.35;

/** Plays the sounds asked for, each at its level, under one master volume. */
export class SoundMixer {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private voices = new Map<SoundId, { level: GainNode; voice: Voice }>();
  private suspendTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly makeContext: ContextFactory = defaultContext) {}

  /** The ids playing now. */
  playing(): SoundId[] {
    return [...this.voices.keys()];
  }

  /** Start, stop and adjust sounds to match `state`. */
  sync(state: MixState) {
    const want = new Set(state.playing);
    for (const [id, v] of this.voices) if (!want.has(id)) this.stopVoice(id, v);
    if (want.size === 0) {
      this.scheduleSuspend();
      return;
    }
    const ctx = this.context();
    if (!ctx || !this.master) return;
    if (this.suspendTimer) {
      clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
    }
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    this.master.gain.setTargetAtTime(levelGain(state.volume), ctx.currentTime, 0.05);
    for (const id of want) {
      const target = levelGain(state.levels[id] ?? 60);
      const existing = this.voices.get(id);
      if (existing) {
        existing.level.gain.setTargetAtTime(target, ctx.currentTime, 0.05);
        continue;
      }
      const level = ctx.createGain();
      level.gain.setValueAtTime(0, ctx.currentTime);
      level.gain.linearRampToValueAtTime(target, ctx.currentTime + FADE);
      level.connect(this.master);
      try {
        this.voices.set(id, { level, voice: GENERATORS[id](ctx, level) });
      } catch (e) {
        level.disconnect();
        console.warn(`focus sound ${id} failed`, e);
      }
    }
  }

  /** Stop everything and release the audio device. */
  dispose() {
    for (const [id, v] of this.voices) {
      v.voice.stop();
      v.level.disconnect();
      this.voices.delete(id);
    }
    if (this.suspendTimer) clearTimeout(this.suspendTimer);
    this.suspendTimer = null;
    const ctx = this.ctx;
    this.ctx = null;
    this.master = null;
    if (ctx) void ctx.close().catch(() => {});
  }

  private context(): AudioContext | null {
    if (!this.ctx) {
      this.ctx = this.makeContext();
      if (!this.ctx) return null;
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  private stopVoice(id: SoundId, v: { level: GainNode; voice: Voice }) {
    this.voices.delete(id);
    v.voice.stop();
    const ctx = this.ctx;
    if (!ctx) return;
    v.level.gain.cancelScheduledValues(ctx.currentTime);
    v.level.gain.setTargetAtTime(0, ctx.currentTime, FADE / 3);
    setTimeout(() => v.level.disconnect(), FADE * 1000 + 200);
  }

  /** Nothing plays: let the audio device rest once the fade-out is over. */
  private scheduleSuspend() {
    if (!this.ctx || this.suspendTimer || this.ctx.state !== "running") return;
    this.suspendTimer = setTimeout(() => {
      this.suspendTimer = null;
      if (this.voices.size === 0 && this.ctx?.state === "running")
        void this.ctx.suspend().catch(() => {});
    }, 1500);
  }
}
