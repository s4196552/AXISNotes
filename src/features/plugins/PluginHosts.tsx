import { Suspense } from "react";
import { lazyNamed } from "../../app/lazy";
import { useConfig } from "../../app/config";
import "./register";

// The optional plugins' background parts (T-309): the Pomodoro timer's clock and floating
// window, the focus sounds' audio, and AXISVoice's reading controls and keys (T-312).
// Each loads and mounts only while its plugin is on; turning a plugin off unmounts it,
// which stops its timer, audio, microphone or reading.

const PomodoroHost = lazyNamed(() => import("../pomodoro/PomodoroHost"), "PomodoroHost");
const SoundsHost = lazyNamed(() => import("../sounds/SoundsHost"), "SoundsHost");
const VoiceHost = lazyNamed(() => import("../voice/VoiceHost"), "VoiceHost");

export function PluginHosts() {
  const loaded = useConfig((s) => s.loaded);
  const pomodoro = useConfig((s) => s.config.plugins.pomodoro.enabled);
  const sounds = useConfig((s) => s.config.plugins.sounds.enabled);
  const voice = useConfig((s) => s.config.plugins.voice.enabled);
  if (!loaded) return null;
  return (
    <Suspense fallback={null}>
      {pomodoro && <PomodoroHost />}
      {sounds && <SoundsHost />}
      {voice && <VoiceHost />}
    </Suspense>
  );
}
