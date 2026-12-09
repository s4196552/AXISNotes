import { useEffect, useRef, useState } from "react";
import {
  Copy,
  CornerDownLeft,
  FileText,
  MessageSquarePlus,
  Square,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { VoiceIcon } from "../icons/selectedIcons";
import type { AgentChatView, AgentVoiceView } from "../../ipc";

// The icon under the Agent and, once clicked, its Quick Chat panel. Used by the Agent's
// own window and by the in-page Agent in a browser; actions go through `on`.

export interface ChatActions {
  open(): void;
  close(): void;
  send(text: string): void;
  stop(): void;
  useNote(on: boolean): void;
  draft(): void;
  /** AXISVoice (T-312), used while `chat.voice` is set. */
  voice?: {
    start(): void;
    stop(): void;
    readAnswer(): void;
    stopReading(): void;
  };
}

export function AgentChatButton({ on, open }: { on: ChatActions; open: boolean }) {
  return (
    <button
      type="button"
      className="agent-chat-button"
      aria-label={open ? "Close Quick Chat" : "Ask the Agent"}
      title={open ? "Close Quick Chat" : "Ask the Agent"}
      aria-expanded={open}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onClick={() => (open ? on.close() : on.open())}
    >
      {open ? <X size={16} /> : <MessageSquarePlus size={16} />}
    </button>
  );
}

/**
 * AXISVoice's microphone button: hold it while talking, or press to start and again to
 * stop (Settings → Plugins → AXISVoice). From the keyboard it always starts and stops.
 */
function MicButton({
  voice,
  on,
}: {
  voice: AgentVoiceView;
  on: NonNullable<ChatActions["voice"]>;
}) {
  const held = useRef(false);
  const label = voice.listening
    ? voice.hold
      ? "Listening: release to send"
      : "Stop listening"
    : voice.hold
      ? "Hold to talk to the Agent"
      : "Talk to the Agent";
  const release = () => {
    if (!held.current) return;
    held.current = false;
    on.stop();
  };
  return (
    <button
      type="button"
      className="agent-chat-mic"
      aria-label={label}
      title={label}
      aria-pressed={voice.listening}
      data-finishing={voice.finishing || undefined}
      onPointerDown={(e) => {
        if (!voice.hold || e.button !== 0) return;
        held.current = true;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        on.start();
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onClick={(e) => {
        // A held press was handled by the pointer; a click from the keyboard toggles.
        if (voice.hold && e.detail > 0) return;
        if (voice.listening) on.stop();
        else on.start();
      }}
    >
      <VoiceIcon size={14} aria-hidden="true" />
    </button>
  );
}

export function AgentChatPanel({ chat, on }: { chat: AgentChatView; on: ChatActions }) {
  const [text, setText] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const voice = chat.voice ?? null;
  // Heard text to check before sending lands in the box (only text heard while open).
  const inserted = useRef(voice?.insert?.n);
  const insert = voice?.insert;
  useEffect(() => {
    if (!insert || insert.n === inserted.current) return;
    inserted.current = insert.n;
    setText((t) => (t.trim() ? `${t.trimEnd()} ${insert.text}` : insert.text));
    box.current?.focus();
  }, [insert]);
  const send = () => {
    if (!text.trim() || chat.running) return;
    on.send(text);
    setText("");
  };
  return (
    <div
      className="agent-chat"
      role="dialog"
      aria-label="Quick Chat"
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Escape") on.close();
      }}
    >
      <div className="agent-chat-input">
        <textarea
          ref={box}
          aria-label="Ask the Agent"
          placeholder={voice?.listening ? "Listening…" : "Ask the Agent…"}
          autoFocus
          rows={2}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        {voice && on.voice && <MicButton voice={voice} on={on.voice} />}
        {chat.running ? (
          <button type="button" aria-label="Stop" onClick={on.stop}>
            <Square size={13} />
          </button>
        ) : (
          <button type="button" aria-label="Send" disabled={!text.trim()} onClick={send}>
            <CornerDownLeft size={14} />
          </button>
        )}
      </div>
      {voice?.listening && (
        <p className="agent-chat-listening" role="status">
          <span className="agent-chat-listening-dot" aria-hidden="true" />
          {voice.finishing ? "Finishing… " : "Listening… "}
          {voice.heard && <span className="agent-chat-heard">{voice.heard}</span>}
        </p>
      )}
      {voice?.error && !voice.listening && (
        <p className="agent-chat-error agent-chat-voice-error" role="alert">
          {voice.error}
        </p>
      )}
      {chat.noteName && (
        <button
          type="button"
          className="agent-chat-scope"
          aria-pressed={chat.useNote}
          onClick={() => on.useNote(!chat.useNote)}
          title={
            chat.useNote
              ? "The Agent reads this note. Click to leave it out."
              : "Click to let the Agent read this note."
          }
        >
          {chat.useNote ? "Reads: " : "Not reading: "}
          {chat.noteName}
        </button>
      )}
      {(chat.question || chat.error) && (
        <div className="agent-chat-answer" aria-label="Answer" aria-busy={chat.running}>
          {chat.question && <p className="agent-chat-q">{chat.question}</p>}
          {chat.running && !chat.answer && <p className="agent-chat-muted">Thinking…</p>}
          {chat.answer && <p className="agent-chat-a">{chat.answer}</p>}
          {chat.error && (
            <p className="agent-chat-error" role="alert">
              {chat.error}
            </p>
          )}
        </div>
      )}
      {chat.answer && !chat.running && (
        <div className="agent-chat-actions">
          <button type="button" onClick={on.draft}>
            <FileText size={13} /> Open as draft
          </button>
          <button type="button" onClick={() => void navigator.clipboard?.writeText(chat.answer)}>
            <Copy size={13} /> Copy
          </button>
          {voice &&
            on.voice &&
            (voice.reading ? (
              <button type="button" onClick={on.voice.stopReading}>
                <VolumeX size={13} /> Stop reading
              </button>
            ) : (
              <button type="button" onClick={on.voice.readAnswer}>
                <Volume2 size={13} /> Read aloud
              </button>
            ))}
        </div>
      )}
    </div>
  );
}
