import { useEffect } from "react";
import { useConfig } from "../../app/config";
import { SoundMixer } from "./engine";
import { useSounds } from "./sounds";

// Mounted only while AXISSounds is on (see plugins/PluginHosts): plays what the store asks
// for. Turning the plugin off unmounts it, which stops every sound and closes the audio.

export function SoundsHost() {
  useEffect(() => {
    const mixer = new SoundMixer();
    const sync = () => {
      const { volume, levels } = useConfig.getState().config.plugins.sounds;
      mixer.sync({ playing: useSounds.getState().playing, levels, volume });
    };
    sync();
    const offSounds = useSounds.subscribe(sync);
    const offConfig = useConfig.subscribe((s, prev) => {
      if (s.config.plugins.sounds !== prev.config.plugins.sounds) sync();
    });
    return () => {
      offSounds();
      offConfig();
      mixer.dispose();
      useSounds.setState({ playing: [] });
    };
  }, []);
  return null;
}
