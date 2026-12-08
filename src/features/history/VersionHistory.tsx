import { useEffect, useMemo, useState } from "react";
import { History, RotateCcw, X } from "lucide-react";
import { backend, isBackendError, type NoteVersion } from "../../ipc";
import { useAppStore } from "../../app/store";
import { formatDate } from "../../lib/dates";
import { diffLines } from "../../lib/diff";
import { getActiveEditor } from "../editor/activeEditor";
import { editNote } from "../files/editNote";
import "./history.css";

// Version history (T-320): the versions kept of the open note, the changes between each one
// and the note now, and restoring one (through the editor when the note is open, so Ctrl+Z
// takes it back; the text before the restore is kept as a version too).

const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** "14:05" today, else "Mon 7 Dec 2026, 14:05". */
export function versionTime(ms: number, now = new Date()): string {
  const d = new Date(ms);
  const sameDay = d.toDateString() === now.toDateString();
  return formatDate(d, sameDay ? "[Today], HH:mm" : "ddd D MMM YYYY, HH:mm");
}

async function currentText(path: string): Promise<string> {
  const active = getActiveEditor();
  if (active?.path === path) return active.view.state.doc.toString();
  return (await backend.readFile(path)).content;
}

const errorText = (e: unknown) => (isBackendError(e) ? e.message : String(e));

export function VersionHistory({ path, onClose }: { path: string; onClose(): void }) {
  const history = backend.versionHistory;
  const [versions, setVersions] = useState<NoteVersion[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [mode, setMode] = useState<"changes" | "version">("changes");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!history) return;
    let cancelled = false;
    Promise.all([history.list(path), currentText(path)]).then(
      ([list, now]) => {
        if (cancelled) return;
        setVersions(list);
        setCurrent(now);
        setSelected(list[0]?.id ?? null);
      },
      (e: unknown) => !cancelled && setError(errorText(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [history, path]);

  useEffect(() => {
    if (!history || !selected) return;
    let cancelled = false;
    history.read(path, selected).then(
      (t) => !cancelled && setText(t),
      (e: unknown) => !cancelled && setError(errorText(e)),
    );
    return () => {
      cancelled = true;
      setText(null);
    };
  }, [history, path, selected]);

  const segments = useMemo(
    () => (text !== null && current !== null ? diffLines(text, current) : null),
    [text, current],
  );
  const changed = segments?.some((s) => s.kind === "change") ?? false;
  const chosen = versions?.find((v) => v.id === selected) ?? null;

  async function restore() {
    if (!history || text === null || !chosen) return;
    setBusy(true);
    try {
      await history.snapshot(path);
      await editNote(path, () => text);
      useAppStore.getState().notify(`Restored the version from ${versionTime(chosen.savedMs)}`);
      onClose();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="modal version-history"
        role="dialog"
        aria-label={`Version history: ${fileName(path)}`}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === "Escape" && onClose()}
      >
        <header className="vh-header">
          <History size={16} aria-hidden />
          <h2>Version history</h2>
          <span className="muted vh-file">{fileName(path)}</span>
          <button className="icon-button" aria-label="Close" onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        {!history ? (
          <p className="muted vh-empty">Version history needs the desktop app.</p>
        ) : error ? (
          <p className="error vh-empty" role="alert">
            {error}
          </p>
        ) : versions === null ? (
          <p className="muted vh-empty">Loading…</p>
        ) : versions.length === 0 ? (
          <p className="muted vh-empty">
            No earlier versions yet. Before saving, AXISNotes keeps the version on disk, at most one
            every 5 minutes, in the vault&apos;s <code>.axisnotes/history</code> folder.
          </p>
        ) : (
          <div className="vh-body">
            <ul className="vh-list" aria-label="Versions">
              {versions.map((v) => (
                <li key={v.id}>
                  <button
                    aria-pressed={v.id === selected}
                    onClick={() => {
                      setSelected(v.id);
                      setError(null);
                    }}
                  >
                    {versionTime(v.savedMs)}
                  </button>
                </li>
              ))}
            </ul>
            <section className="vh-view" aria-label="Selected version">
              <div className="vh-toolbar">
                <div className="vh-modes" role="group" aria-label="Show">
                  <button aria-pressed={mode === "changes"} onClick={() => setMode("changes")}>
                    Changes since
                  </button>
                  <button aria-pressed={mode === "version"} onClick={() => setMode("version")}>
                    This version
                  </button>
                </div>
                <button
                  className="primary"
                  disabled={busy || text === null || !changed}
                  onClick={() => void restore()}
                >
                  <RotateCcw size={14} aria-hidden /> Restore this version
                </button>
              </div>
              {text === null || segments === null ? (
                <p className="muted">Loading…</p>
              ) : mode === "version" ? (
                <pre className="vh-text">{text}</pre>
              ) : !changed ? (
                <p className="muted">The note is the same as this version.</p>
              ) : (
                <pre className="vh-text vh-diff" aria-label="Changes since this version">
                  {segments.map((s, i) =>
                    s.kind === "same" ? (
                      <span key={i}>{s.text}</span>
                    ) : (
                      <span key={i}>
                        {s.before && <del>{s.before}</del>}
                        {s.after && <ins>{s.after}</ins>}
                      </span>
                    ),
                  )}
                </pre>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
