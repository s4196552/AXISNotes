import { afterEach, describe, expect, it, vi } from "vitest";
import { SOUND_IDS } from "../../app/config";
import { GENERATORS, levelGain, SoundMixer } from "./engine";
import { brownSamples, freq, pinkSamples, seamless, whiteSamples } from "./noise";

/** A seeded random source, so the samples are the same each run. */
function seeded(seed = 1) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

describe("noise", () => {
  it("stays in range and centred", () => {
    for (const make of [whiteSamples, brownSamples, pinkSamples]) {
      const x = make(48_000, seeded());
      const max = Math.max(...x.map(Math.abs));
      const mean = x.reduce((a, b) => a + b, 0) / x.length;
      expect(max).toBeLessThanOrEqual(1);
      expect(Math.abs(mean)).toBeLessThan(0.3);
    }
  });

  it("makes brown noise smoother than white", () => {
    const step = (x: Float32Array) => {
      let sum = 0;
      for (let i = 1; i < x.length; i++) sum += Math.abs(x[i]! - x[i - 1]!);
      return sum / x.length;
    };
    expect(step(brownSamples(10_000, seeded()))).toBeLessThan(
      step(whiteSamples(10_000, seeded())) / 10,
    );
  });

  it("loops without a jump: the end runs into the start", () => {
    const x = brownSamples(20_000, seeded(7));
    const out = seamless(x, 2000);
    expect(out.length).toBe(18_000);
    // The last sample continues straight into the original sample after the fade.
    expect(Math.abs(out[out.length - 1]! - x[out.length - 1]!)).toBe(0);
    expect(Math.abs(out[0]! - x[18_000]!)).toBeLessThan(1e-6);
  });

  it("tunes notes", () => {
    expect(freq(69)).toBe(440);
    expect(freq(57)).toBeCloseTo(220);
  });
});

// ---- A small stand-in for Web Audio, enough to run every sound's code ----

class FakeParam {
  value = 0;
  setValueAtTime = vi.fn();
  linearRampToValueAtTime = vi.fn();
  exponentialRampToValueAtTime = vi.fn();
  setTargetAtTime = vi.fn();
  cancelScheduledValues = vi.fn();
}
class FakeNode {
  connect = vi.fn((x: unknown) => x);
  disconnect = vi.fn();
}
class FakeSource extends FakeNode {
  frequency = new FakeParam();
  detune = new FakeParam();
  type = "sine";
  buffer: unknown = null;
  loop = false;
  started = 0;
  stopped = 0;
  start = vi.fn(() => void this.started++);
  stop = vi.fn(() => void this.stopped++);
}
class FakeContext {
  state: "running" | "suspended" | "closed" = "running";
  currentTime = 0;
  sampleRate = 8000;
  destination = new FakeNode();
  sources: FakeSource[] = [];
  createGain = () => Object.assign(new FakeNode(), { gain: new FakeParam() });
  createBiquadFilter = () =>
    Object.assign(new FakeNode(), {
      type: "lowpass",
      frequency: new FakeParam(),
      Q: new FakeParam(),
    });
  createConvolver = () => Object.assign(new FakeNode(), { buffer: null });
  createBuffer = (channels: number, length: number) => {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { getChannelData: (c: number) => data[c]! };
  };
  private source() {
    const s = new FakeSource();
    this.sources.push(s);
    return s;
  }
  createOscillator = () => this.source();
  createBufferSource = () => this.source();
  resume = vi.fn(async () => void (this.state = "running"));
  suspend = vi.fn(async () => void (this.state = "suspended"));
  close = vi.fn(async () => void (this.state = "closed"));
}

afterEach(() => {
  vi.useRealTimers();
});

describe("focus sound mixer", () => {
  it("runs every sound and stops its timers", () => {
    vi.useFakeTimers();
    for (const id of SOUND_IDS) {
      const ctx = new FakeContext();
      const voice = GENERATORS[id](ctx as unknown as AudioContext, ctx.destination as never);
      // A few seconds of scheduling.
      for (let i = 0; i < 60; i++) {
        ctx.currentTime += 0.05;
        vi.advanceTimersByTime(50);
      }
      expect(ctx.sources.length, id).toBeGreaterThan(0);
      voice.stop();
      expect(vi.getTimerCount(), id).toBe(0);
    }
  });

  it("starts, mixes and stops sounds, then lets the audio rest and closes it", () => {
    vi.useFakeTimers();
    const contexts: FakeContext[] = [];
    const mixer = new SoundMixer(() => {
      const c = new FakeContext();
      contexts.push(c);
      return c as unknown as AudioContext;
    });
    const levels = { white: 50, brown: 50, lofi: 60, classical: 60, ambient: 60, nature: 60 };
    // Nothing asked for: no audio at all.
    mixer.sync({ playing: [], levels, volume: 70 });
    expect(contexts).toHaveLength(0);

    mixer.sync({ playing: ["brown", "nature"], levels, volume: 70 });
    expect(contexts).toHaveLength(1);
    expect(mixer.playing().sort()).toEqual(["brown", "nature"]);

    mixer.sync({ playing: ["brown"], levels, volume: 70 });
    expect(mixer.playing()).toEqual(["brown"]);

    mixer.sync({ playing: [], levels, volume: 70 });
    vi.advanceTimersByTime(2000);
    expect(contexts[0]!.state).toBe("suspended");

    mixer.sync({ playing: ["white"], levels, volume: 70 });
    expect(contexts[0]!.resume).toHaveBeenCalled();
    expect(contexts).toHaveLength(1);

    mixer.dispose();
    expect(contexts[0]!.state).toBe("closed");
    expect(mixer.playing()).toEqual([]);
    vi.advanceTimersByTime(5000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("maps levels to gain on a curve", () => {
    expect(levelGain(0)).toBe(0);
    expect(levelGain(50)).toBe(0.25);
    expect(levelGain(100)).toBe(1);
    expect(levelGain(250)).toBe(1);
  });
});
