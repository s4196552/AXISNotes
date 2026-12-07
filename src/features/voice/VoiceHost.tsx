import { useEffect } from "react";
import { Pause, Play, Square, Volume2 } from "lucide-react";
import { useConfig } from "../../app/config";
import { useAgentChat } from "../agent/agentChat";
import {
  readAloud,
  stopReading,
  cancelTalking,
  stopVoice,
  talkKeyUp,
  toggleReadingPause,
  useVoice,
} from "./voice";
import "./voice.css";

// Mounted only while AXISVoice is on (see plugins/PluginHosts): reads the Agent's replies
// aloud when asked to, ends hold-to-talk when the shortcut is let go, and shows the reading
// controls. Turning the plugin off unmounts it, which closes the microphone and stops
// any reading.

export function VoiceHost() {
  useEffect(() => {
    const offChat = useAgentChat.subscribe((s, prev) => {
      // The Agent's reply, read aloud once it's complete.
      const finished =
        prev.running && !s.running && !s.error && !s.stopped && s.answer.trim() !== "";
      if (finished && useConfig.getState().config.plugins.voice.readReplies)
        readAloud(s.answer, "The Agent's reply");
      // Closing Quick Chat ends listening and drops text waiting to go in its box.
      if (prev.open && !s.open) {
        cancelTalking();
        useVoice.setState({ insert: null, error: null });
      }
    });
    const onKeyUp = (e: KeyboardEvent) => talkKeyUp(e.key);
    const onBlur = () => talkKeyUp(null);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onBlur);
    return () => {
      offChat();
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
      stopVoice();
    };
  }, []);
  return <ReadingBar />;
}

/** Play/pause and stop for the reading in progress, floating at the bottom of the window. */
function ReadingBar() {
  const reading = useVoice((s) => s.reading);
  if (!reading) return null;
  return (
    <div className="voice-reading" role="region" aria-label="Reading aloud">
      <Volume2 size={14} aria-hidden="true" />
      <span className="voice-reading-label" title={reading.label}>
        {reading.paused ? "Paused · " : "Reading · "}
        {reading.label}
      </span>
      <span className="voice-reading-progress muted">
        {Math.min(reading.index + 1, reading.total)}/{reading.total}
      </span>
      <button
        type="button"
        aria-label={reading.paused ? "Resume reading" : "Pause reading"}
        title={reading.paused ? "Resume" : "Pause"}
        onClick={toggleReadingPause}
      >
        {reading.paused ? <Play size={14} /> : <Pause size={14} />}
      </button>
      <button type="button" aria-label="Stop reading" title="Stop" onClick={stopReading}>
        <Square size={13} />
      </button>
    </div>
  );
}
