import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { HardDrive, Square, X } from "lucide-react";
import { type AiPlan, backend } from "../../ipc";
import { useAppStore } from "../../app/store";
import { AiIcon } from "../ai/AiIcon";
import { AiRun, errorMessage } from "../ai/runAi";
import { canvasDrawRequest, canvasRule, drawOnCanvas, drawRefusal } from "../ai/canvasChat";
import { getCanvas } from "./activeCanvas";
import { describeApplied } from "./canvasOps";

// AI in the canvas's own tool bar (T-297): a button next to the eraser (key 0) in
// Excalidraw's tool bar, and the "-" key, open a prompt under the bar that draws on this canvas with the Diagrams
// model, through the same pipeline as the AI chat's Draw mode (T-295).

/** The key that opens it: "-" (and "_", the same key with Shift); Ctrl+- still zooms out. */
function isAiKey(e: KeyboardEvent): boolean {
  return (
    (e.code === "Minus" || e.code === "NumpadSubtract" || e.key === "-" || e.key === "_") &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey
  );
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return (
    el.tagName === "INPUT" ||
    el.tagName === "TEXTAREA" ||
    el.tagName === "SELECT" ||
    el.isContentEditable
  );
}

/**
 * A spot in Excalidraw's tool bar for our button, next to the eraser. Excalidraw has no
 * slot for extra tools, so a node of ours is kept there (put back whenever Excalidraw
 * re-renders or remounts the bar).
 */
function useToolbarSlot(host: HTMLElement | null): HTMLElement {
  const [slot] = useState(() => {
    const el = document.createElement("div");
    el.className = "canvas-ai-slot";
    return el;
  });
  useEffect(() => {
    if (!host) return;
    const place = () => {
      const row = host.querySelector(".App-toolbar .Stack_horizontal");
      if (!row) return;
      // Right after the eraser (key 0), before Excalidraw's divider and "More tools".
      const eraser = [...row.children].find((c) =>
        c.querySelector('[data-testid="toolbar-eraser"]'),
      );
      if (eraser) {
        if (eraser.nextElementSibling !== slot) eraser.after(slot);
      } else if (row.lastElementChild !== slot) {
        row.appendChild(slot); // no eraser (a smaller tool bar): at the end
      }
    };
    place();
    const observer = new MutationObserver(place);
    observer.observe(host, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      slot.remove();
    };
  }, [host, slot]);
  return slot;
}

type Status =
  | { kind: "idle" }
  | { kind: "running"; text: string }
  | { kind: "confirm"; plan: AiPlan }
  | { kind: "done"; text: string }
  | { kind: "error"; text: string };

export interface CanvasAiProps {
  path: string;
  /** The canvas's host element (the tool bar is found inside it). */
  host: HTMLElement | null;
  open: boolean;
  onOpenChange(open: boolean): void;
  /** Read-only canvases (unreadable files) can't be drawn on. */
  disabled: boolean;
}

export function CanvasAi({ path, host, open, onOpenChange, disabled }: CanvasAiProps) {
  const slot = useToolbarSlot(host);
  const [prompt, setPrompt] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [plan, setPlan] = useState<AiPlan | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const run = useRef<AiRun | null>(null);
  const refusal = drawRefusal(path, canvasRule(path));
  const running = status.kind === "running";

  // "-" opens it while this canvas is the focused pane and nobody is typing.
  useEffect(() => {
    if (disabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (!isAiKey(e) || isTyping(e.target) || e.repeat) return;
      if (useAppStore.getState().activePath !== path || !host?.isConnected) return;
      const focus = document.activeElement;
      if (focus && focus !== document.body && !host.contains(focus)) return;
      e.preventDefault();
      e.stopImmediatePropagation(); // before Excalidraw, which zooms out on Shift+-
      onOpenChange(true);
      input.current?.focus();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [path, host, disabled, onOpenChange]);

  // Focus the prompt when it opens, and again when a run ends (it is disabled while drawing),
  // so the next request or Escape works straight away.
  useEffect(() => {
    if (open && !running) input.current?.focus();
  }, [open, running]);

  // Where the request would go, for the line under the prompt.
  useEffect(() => {
    if (!open || refusal) return;
    let live = true;
    const elements = getCanvas(path)?.elements() ?? [];
    backend.aiPlan(canvasDrawRequest(path, elements, prompt || "x")).then(
      (p) => live && setPlan(p),
      (e: unknown) => live && (setPlan(null), setStatus({ kind: "error", text: errorMessage(e) })),
    );
    return () => {
      live = false;
    };
    // Only the destination matters here, not the prompt's size.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, path, refusal]);

  // A run still going when the canvas closes is stopped (its preview is taken back).
  useEffect(() => () => run.current?.cancel(), []);

  async function send(approved = false) {
    const ask = prompt.trim();
    const canvas = getCanvas(path);
    if (!ask || running || refusal || !canvas) return;
    const elements = canvas.elements();
    if (!elements) return;
    const r = new AiRun();
    run.current = r;
    const vault = useAppStore.getState().vault?.root;
    const current = () => !r.cancelled && useAppStore.getState().vault?.root === vault;
    setStatus({ kind: "running", text: "Drawing on the canvas…" });
    try {
      const outcome = await drawOnCanvas({
        request: canvasDrawRequest(path, elements, ask),
        canvas,
        run: r,
        approved,
        current,
        onProgress: (reply, n) =>
          setStatus({
            kind: "running",
            text: `${reply || "Drawing on the canvas…"} · ${n} change${n === 1 ? "" : "s"} so far`,
          }),
        onRetry: () => setStatus({ kind: "running", text: "Fixing the drawing…" }),
      });
      if (!outcome) {
        if (r.cancelled) setStatus({ kind: "idle" });
        return;
      }
      if (outcome.kind === "confirm") {
        setStatus({ kind: "confirm", plan: outcome.plan });
        return;
      }
      const applied = outcome.applied ? describeApplied(outcome.applied) : "";
      const what = applied
        ? `${applied[0]!.toUpperCase()}${applied.slice(1)}. Ctrl+Z takes it back.`
        : "";
      setStatus({ kind: "done", text: [outcome.reply, what].filter(Boolean).join(" ") || "Done." });
      setPrompt("");
    } catch (e) {
      setStatus(r.cancelled ? { kind: "idle" } : { kind: "error", text: errorMessage(e) });
    } finally {
      if (run.current === r) run.current = null;
    }
  }

  function stop() {
    run.current?.cancel();
    setStatus({ kind: "idle" });
  }

  function close() {
    if (running) stop();
    onOpenChange(false);
  }

  const button = createPortal(
    <>
      <button
        type="button"
        className={
          "ToolIcon_type_button ToolIcon_size_medium ToolIcon_type_button--show ToolIcon canvas-ai-tool" +
          (open ? " canvas-ai-tool--open" : "")
        }
        title="AI: draw or change this canvas — -"
        aria-label="AI"
        aria-pressed={open}
        disabled={disabled}
        onClick={() => (open ? close() : onOpenChange(true))}
      >
        <div className="ToolIcon__icon" aria-hidden="true">
          <AiIcon size={18} />
          <span className="ToolIcon__keybinding">-</span>
        </div>
      </button>
    </>,
    slot,
  );

  return (
    <>
      {button}
      {open && (
        <div
          className="canvas-ai"
          role="dialog"
          aria-label="AI on this canvas"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              close();
            }
          }}
        >
          <div className="canvas-ai-row">
            <AiIcon size={15} className="canvas-ai-mark" />
            <textarea
              ref={input}
              className="canvas-ai-input"
              aria-label="Describe what to draw or change"
              placeholder={
                refusal ? "AI can't draw on this canvas" : "Describe what to draw or change…"
              }
              rows={1}
              value={prompt}
              disabled={running || Boolean(refusal) || disabled}
              onChange={(e) => {
                setPrompt(e.target.value);
                if (status.kind === "done" || status.kind === "error" || status.kind === "confirm")
                  setStatus({ kind: "idle" });
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            {running ? (
              <button type="button" className="canvas-ai-send" onClick={stop} title="Stop">
                <Square size={12} /> Stop
              </button>
            ) : (
              <button
                type="button"
                className="canvas-ai-send primary"
                disabled={!prompt.trim() || Boolean(refusal) || disabled}
                onClick={() => void send()}
                title="Draw (Enter)"
              >
                Draw
              </button>
            )}
            <button type="button" className="canvas-ai-close" aria-label="Close" onClick={close}>
              <X size={14} />
            </button>
          </div>
          <div className="canvas-ai-status" aria-live="polite">
            {refusal ? (
              <span className="ai-error" role="alert">
                {refusal}
              </span>
            ) : status.kind === "running" || status.kind === "done" ? (
              <span role="status">{status.text}</span>
            ) : status.kind === "error" ? (
              <span className="ai-error" role="alert">
                {status.text}
              </span>
            ) : status.kind === "confirm" ? (
              <span role="alert">
                Send about {status.plan.estimatedInputTokens.toLocaleString()} input tokens?{" "}
                <button type="button" onClick={() => void send(true)}>
                  Confirm send
                </button>
              </span>
            ) : plan ? (
              <span className="muted">
                {plan.local && <HardDrive size={11} aria-label="On this device" />} →{" "}
                {plan.providerName} · {plan.model}
              </span>
            ) : null}
          </div>
        </div>
      )}
    </>
  );
}
