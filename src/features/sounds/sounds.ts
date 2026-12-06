import { create } from "zustand";
import { type SoundId, useConfig } from "../../app/config";

// Which focus sounds are playing (T-309). Only for this run of the app: sounds never
// start by themselves when the app opens. Levels and volume are vault settings.

export const SOUNDS: readonly { id: SoundId; label: string; description: string }[] = [
  { id: "white", label: "White Noise", description: "Even hiss that masks voices and chatter" },
  { id: "brown", label: "Brown Noise", description: "Deep, soft rumble, like a distant waterfall" },
  { id: "lofi", label: "Lo-fi", description: "Slow swung beat with mellow keys and vinyl crackle" },
  {
    id: "classical",
    label: "Classical",
    description: "Calm piano in a Classical style, written as it plays",
  },
  { id: "ambient", label: "Ambient", description: "Slow, drifting pads in a large room" },
  { id: "nature", label: "Nature", description: "Rain, a gentle wind and now and then a bird" },
];

export const useSounds = create<{ playing: SoundId[] }>(() => ({ playing: [] }));

export function toggleSound(id: SoundId) {
  useSounds.setState((s) => ({
    playing: s.playing.includes(id) ? s.playing.filter((x) => x !== id) : [...s.playing, id],
  }));
}

export function stopAllSounds() {
  if (useSounds.getState().playing.length) useSounds.setState({ playing: [] });
}

const MIN = 0;
const MAX = 100;
const clamp = (v: number) => Math.min(MAX, Math.max(MIN, Math.round(v)));

export function setSoundLevel(id: SoundId, level: number) {
  void useConfig.getState().update((c) => ({
    ...c,
    plugins: {
      ...c.plugins,
      sounds: { ...c.plugins.sounds, levels: { ...c.plugins.sounds.levels, [id]: clamp(level) } },
    },
  }));
}

export function setSoundVolume(volume: number) {
  void useConfig.getState().update((c) => ({
    ...c,
    plugins: { ...c.plugins, sounds: { ...c.plugins.sounds, volume: clamp(volume) } },
  }));
}
