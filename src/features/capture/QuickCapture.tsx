import { useState } from "react";
import { isBackendError } from "../../ipc";
import { useAppStore } from "../../app/store";
import { useConfig } from "../../app/config";
import { noteName } from "../../lib/markdown";
import { saveCapture } from "./capture";
import "./capture.css";

/** The quick-capture box: Enter saves, Shift+Enter adds a line, Escape closes. */
export function QuickCapture({ onClose }: { onClose(): void }) {
  const cfg = useConfig((s) => s.config.capture);
  const [text, setText] = useState("");
  const [asTask, setAsTask] = useState(cfg.asTask);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const where = cfg.destination === "daily" ? "today's daily note" : cfg.note || "Inbox.md";

  async function save() {
    if (saving) return;
    if (!text.trim()) return onClose();
    setSaving(true);
    setError(null);
    try {
      const path = await saveCapture(text, asTask);
      if (asTask !== cfg.asTask)
        void useConfig.getState().update((c) => ({ ...c, capture: { ...c.capture, asTask } }));
      if (path) useAppStore.getState().notify(`Captured to ${noteName(path)}`);
      onClose();
    } catch (e) {
      setError(isBackendError(e) ? e.message : String(e));
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <form
        className="modal prompt quick-capture"
        role="dialog"
        aria-label="Quick capture"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        onKeyDown={(e) => e.key === "Escape" && onClose()}
      >
        <h2>Quick capture</h2>
        <textarea
          autoFocus
          rows={3}
          aria-label="Capture text"
          placeholder="A thought, a task, a link…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void save();
            }
          }}
        />
        <div className="quick-capture-row">
          <label>
            <input type="checkbox" checked={asTask} onChange={(e) => setAsTask(e.target.checked)} />
            As a task
          </label>
          <span className="muted">
            Goes to {where}
            {cfg.heading.trim() ? `, under ${cfg.heading.trim()}` : ""}
          </span>
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="prompt-actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={saving}>
            Capture
          </button>
        </div>
      </form>
    </div>
  );
}
