import { NO_SPEECH_OUTPUT, NO_VOICES, pickVoice } from "./voiceModel";

// AXISVoice's text to speech (T-312): the system's speech voices through the page's
// speechSynthesis, voices on this computer only. Text is spoken a piece at a time (see
// `speechChunks`); pausing stops the current piece and resuming starts it again, which
// works with every voice (the engine's own pause doesn't).

export interface ReadOptions {
  voice: string;
  rate: number;
  /** The piece about to be spoken. */
  onPiece(index: number): void;
  /** Reading finished, or stopped by an error (with a message). */
  onEnd(error?: string): void;
}

const synth = (): SpeechSynthesis | null =>
  typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null;

/** The voices, once the engine has listed them (they load late on first use). */
export async function speechVoices(): Promise<SpeechSynthesisVoice[]> {
  const s = synth();
  if (!s) return [];
  const now = s.getVoices();
  if (now.length) return now;
  return new Promise((resolve) => {
    const done = () => {
      s.removeEventListener("voiceschanged", done);
      clearTimeout(timer);
      resolve(s.getVoices());
    };
    const timer = setTimeout(done, 1500);
    s.addEventListener("voiceschanged", done);
  });
}

/** One reading: pieces spoken in turn. */
export class Reader {
  private index = 0;
  private generation = 0;
  private voice: SpeechSynthesisVoice | null = null;
  private stopped = false;

  constructor(
    private readonly pieces: readonly string[],
    private readonly opts: ReadOptions,
  ) {}

  get position() {
    return this.index;
  }

  async start() {
    const s = synth();
    if (!s) return this.finish(NO_SPEECH_OUTPUT);
    this.voice = pickVoice(await speechVoices(), this.opts.voice);
    if (this.stopped) return;
    if (!this.voice) return this.finish(NO_VOICES);
    s.cancel();
    this.speak();
  }

  pause() {
    this.generation++;
    synth()?.cancel();
  }

  resume() {
    if (!this.stopped) this.speak();
  }

  stop() {
    this.stopped = true;
    this.generation++;
    synth()?.cancel();
  }

  private finish(error?: string) {
    if (this.stopped) return;
    this.stopped = true;
    this.opts.onEnd(error);
  }

  private speak() {
    const s = synth();
    if (!s || this.stopped) return;
    if (this.index >= this.pieces.length) return this.finish();
    const gen = ++this.generation;
    const u = new SpeechSynthesisUtterance(this.pieces[this.index]);
    if (this.voice) {
      u.voice = this.voice;
      u.lang = this.voice.lang;
    }
    u.rate = this.opts.rate;
    u.onend = () => {
      if (gen !== this.generation) return; // paused or stopped meanwhile
      this.index++;
      this.speak();
    };
    u.onerror = (e) => {
      if (gen !== this.generation) return;
      // "interrupted"/"canceled" come from our own cancel.
      if (e.error === "interrupted" || e.error === "canceled") return;
      this.finish(`The voice couldn't read this (${e.error}).`);
    };
    this.opts.onPiece(this.index);
    s.speak(u);
  }
}
