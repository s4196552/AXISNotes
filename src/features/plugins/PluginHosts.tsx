import { Suspense } from "react";
import { lazyNamed } from "../../app/lazy";
import { useConfig } from "../../app/config";
import "./register";

// The optional plugins' background parts (T-309): the Pomodoro timer's clock and floating
// window, and the focus sounds' audio. Each loads and mounts only while its plugin is on;
// turning a plugin off unmounts it, which stops its timer or audio.

const PomodoroHost = lazyNamed(() => import("../pomodoro/PomodoroHost"), "PomodoroHost");
const SoundsHost = lazyNamed(() => import("../sounds/SoundsHost"), "SoundsHost");

export function PluginHosts() {
  const loaded = useConfig((s) => s.loaded);
  const pomodoro = useConfig((s) => s.config.plugins.pomodoro.enabled);
  const sounds = useConfig((s) => s.config.plugins.sounds.enabled);
  if (!loaded) return null;
  return (
    <Suspense fallback={null}>
      {pomodoro && <PomodoroHost />}
      {sounds && <SoundsHost />}
    </Suspense>
  );
}
