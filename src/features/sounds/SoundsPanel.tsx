import {
  CloudRain,
  Music2,
  Pause,
  Piano,
  Play,
  Square,
  Volume2,
  Waves,
  Wind,
  Radio,
  type LucideIcon,
} from "lucide-react";
import type { SoundId } from "../../app/config";
import { useConfig } from "../../app/config";
import {
  SOUNDS,
  setSoundLevel,
  setSoundVolume,
  stopAllSounds,
  toggleSound,
  useSounds,
} from "./sounds";
import "./sounds.css";

// AXISSounds' panel (right sidebar by default): play any mix of focus sounds, each with
// its own level, under one volume.

const SOUND_ICONS: Record<SoundId, LucideIcon> = {
  white: Radio,
  brown: Waves,
  lofi: Music2,
  classical: Piano,
  ambient: Wind,
  nature: CloudRain,
};

export function SoundsPanel() {
  const playing = useSounds((s) => s.playing);
  const { volume, levels } = useConfig((s) => s.config.plugins.sounds);
  return (
    <div className="sounds-panel">
      <ul className="sounds-list">
        {SOUNDS.map(({ id, label, description }) => {
          const on = playing.includes(id);
          const Icon = SOUND_ICONS[id];
          return (
            <li key={id} className={on ? "sound playing" : "sound"}>
              <button
                type="button"
                className="sound-toggle"
                aria-pressed={on}
                aria-label={`${on ? "Pause" : "Play"} ${label}`}
                title={description}
                onClick={() => toggleSound(id)}
              >
                <Icon size={15} aria-hidden="true" />
                <span className="sound-name">{label}</span>
                {on ? (
                  <Pause size={13} aria-hidden="true" />
                ) : (
                  <Play size={13} aria-hidden="true" />
                )}
              </button>
              {on && (
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={levels[id]}
                  aria-label={`${label} level`}
                  onChange={(e) => setSoundLevel(id, Number(e.target.value))}
                />
              )}
            </li>
          );
        })}
      </ul>
      <div className="sounds-master">
        <Volume2 size={14} aria-hidden="true" />
        <input
          type="range"
          min={0}
          max={100}
          value={volume}
          aria-label="Focus sounds volume"
          onChange={(e) => setSoundVolume(Number(e.target.value))}
        />
        <button
          type="button"
          aria-label="Stop all sounds"
          title="Stop all"
          disabled={playing.length === 0}
          onClick={stopAllSounds}
        >
          <Square size={12} />
        </button>
      </div>
    </div>
  );
}
