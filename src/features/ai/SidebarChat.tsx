import { createElement, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, ChevronDown, Ellipsis, Square, SquarePen, TextSelect, X } from "lucide-react";
import { AiIcon } from "./AiIcon";
import { create } from "zustand";
import { type AiPlan, type AiRule, type AiRunRequest, backend } from "../../ipc";
import { useAppStore } from "../../app/store";
import { markText, stricter } from "../../lib/aiAccess";
import { applySegments, diffForReview, type Segment } from "../../lib/diff";
import { noteName } from "../../lib/markdown";
import { onActiveEditorChange } from "../editor/activeEditor";
import { editNote } from "../files/editNote";
import { AnswerText } from "./AnswerText";
import { EffortPicker, ModelPicker } from "./ModelPicker";
import { type AiChoice, loadChoice, saveChoice } from "./aiBlockStore";
import { withHistory, type Turn } from "./conversation";
import { cleanReply } from "./fixPrompt";
import { effectiveRule } from "./keepPrivacy";
import { AiRun, errorMessage, runAi, text } from "./runAi";
import { docKind } from "../../lib/fileKinds";
import type { CanvasElement } from "../../lib/canvas";
import { type CanvasHandle, getCanvas, onCanvasesChange } from "../canvas/activeCanvas";
import { describeApplied } from "../canvas/canvasOps";
import { canvasPrompt, canvasRule, drawOnCanvas, drawRefusal, DRAW_SYSTEM } from "./canvasChat";
import {
  editorChatContext,
  type ChatContext,
  useSidebarChat,
  withoutAttached,
} from "./sidebarChatState";
import { PAGE_SANDBOX } from "../drafts/WebFileView";
import { copyPageText } from "../skills/copyable";
import { folderOf } from "../drafts/drafts";
import { skillIcon } from "../skills/skillIcons";
import { groupSkills } from "../skills/skillGroups";
import { runSkillOnPicked } from "../skills/skillOnFiles";
import { skillPrompt } from "../skills/skillRun";
import { type Skill, useSkills } from "../skills/skills";
import { type ChatSkill, chatSkill, featuredSkills, skillAction } from "./sidebarChatSkills";
import {
  type ChatDestination,
  type ChatFormat,
  type ChatOutput,
  createAnswerFile,
  destinationLabel,
  discardNewCanvas,
  effectiveOutput,
  FORMAT_LABELS,
  freePath,
  HTML_ANSWER_INSTRUCTIONS,
  loadOutput,
  namesIn,
  outputProblem,
  type OutputTarget,
  outputTitle,
  saveOutput,
  saveSidebarPage,
  type SidebarFormat,
  withAnswer,
} from "./sidebarChatOutput";
import { emptyCanvas, serializeCanvas } from "../../lib/canvas";
import { extractHtml } from "../skills/skills";
import { DrawingIcon, NoteIcon } from "../icons/fileIcons";
import "./ai.css";
import "./sidebarChat.css";

interface ChatTurn extends Turn {
  display?: string;
  path?: string;
  format?: SidebarFormat;
  page?: string;
  pageError?: string;
  rule?: AiRule;
  /** The file the answer was put in (T-298): a new file, or the note or canvas it is about. */
  saved?: { path: string; how: "new" | "same" };
  /** Why the answer couldn't be put in its file (it is still in the chat). */
  saveError?: string;
}
interface Proposal {
  context: ChatContext;
  segments: Segment[];
  rule: AiRule;
}
interface Session {
  turns: ChatTurn[];
  sources: string[];
  rule: AiRule;
  proposal: Proposal | null;
  /** The skill this conversation runs (from a skill picked on the welcome screen). */
  skill: ChatSkill | null;
}
const emptySession = (): Session => ({
  turns: [],
  sources: [],
  rule: "any",
  proposal: null,
  skill: null,
});
const useSession = create<Session>(emptySession);
useAppStore.subscribe((s, prev) => {
  if (s.vault?.root !== prev.vault?.root) useSession.setState(emptySession());
});

function HtmlAnswer({ path }: { path: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    let last = 0;
    const zoom = (event: MessageEvent) => {
      const target = frame.current;
      if (
        !target ||
        event.source !== target.contentWindow ||
        (document.activeElement !== target && !target.matches(":hover"))
      )
        return;
      const value: unknown = event.data;
      if (!value || typeof value !== "object" || !("axisSidebarZoom" in value)) return;
      const direction = value.axisSidebarZoom;
      if ((direction !== 1 && direction !== -1) || Date.now() - last < 80) return;
      last = Date.now();
      // Delegate only this bounded UI action to the existing per-area zoom handler.
      target.dispatchEvent(
        new WheelEvent("wheel", {
          deltaY: direction > 0 ? -100 : 100,
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    };
    window.addEventListener("message", zoom);
    return () => window.removeEventListener("message", zoom);
  }, []);
  return (
    <iframe
      ref={frame}
      className="sidebar-chat-html"
      title="AI HTML answer"
      name="axis-sidebar-html"
      loading="lazy"
      src={backend.pageUrl(path)!}
      sandbox={PAGE_SANDBOX}
      referrerPolicy="no-referrer"
    />
  );
}

/** The canvas at `path` once it has opened and loaded (null when no longer wanted). */
async function loadedCanvas(path: string, current: () => boolean, waitMs = 20000) {
  const until = performance.now() + waitMs;
  while (current() && performance.now() < until) {
    const handle = getCanvas(path);
    if (handle?.elements()) return handle;
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!current()) return null;
  throw new Error(`${noteName(path)} was made, but it didn't open for drawing. Try again on it.`);
}

/** A skill's icon (a wand for the user's own skills). */
function SkillGlyph({ id, size }: { id: string; size: number }) {
  return createElement(skillIcon(id), { size, "aria-hidden": true });
}

/** A message ready to send, kept while the user confirms a large request. */
interface Pending {
  request: AiRunRequest;
  context: ChatContext | null;
  question: string;
  mode: Mode;
  format: SidebarFormat;
  skill: ChatSkill | null;
  /** The canvas the chat reads (and, in Draw mode, draws on). */
  canvas?: CanvasHandle | null;
  /** Where the answer goes (T-298). */
  destination: ChatDestination;
  /** A new file's name, when not the question's first words (a skill's run). */
  title?: string;
}

/** Ask, Suggest edit (notes) or Draw (canvases, T-295). */
type Mode = "ask" | "edit" | "draw";

/** The canvas as the chat sends it: its path and current elements. */
interface CanvasInput {
  path: string;
  elements: readonly CanvasElement[];
}

/** A canvas's name, without its extension. */
const canvasName = (path: string) =>
  path.slice(path.lastIndexOf("/") + 1).replace(/\.axcanvas$/i, "");

const EDIT_SYSTEM =
  "Edit the attached text as instructed. Return only the complete replacement text, preserving Markdown, [[links]], block IDs and highlights. For a selection, replace only that selection.";
const SKILL_IN_CHAT =
  "\n\nThis runs in the AXISNotes sidebar chat: the attached note's text is in the user's first message. Use [[note links]] when referring to it.";

function buildRequest(o: {
  ask: string;
  choice: AiChoice;
  context: ChatContext | null;
  format: SidebarFormat;
  mode: Mode;
  skill: ChatSkill | null;
  session: Session;
  canvas?: CanvasInput | null;
  /** Draw on a new, empty canvas (T-298), not on the canvas the chat reads. */
  newCanvas?: boolean;
}): AiRunRequest {
  const { context, session, canvas } = o;
  const noteRule = context
    ? stricter(context.rule ?? "any", effectiveRule(context.path, context.doc))
    : "any";
  const rule = stricter(session.rule, stricter(noteRule, canvas ? canvasRule(canvas.path) : "any"));
  const prefix =
    (canvas ? canvasPrompt(canvas.path, canvas.elements, rule) : "") +
    (o.mode === "draw" && o.newCanvas
      ? `Draw on a new, empty canvas${canvas ? " (the canvas above is only for reference; its elements are not on the new one)" : ""}.\nOn the new canvas now: []\n\n`
      : "") +
    (context
      ? `Note: ${context.path}\n${context.selection ? "Selected text" : "Note text"}:\n"""\n${context.text}\n"""\n\n`
      : "");
  const system =
    o.mode === "draw"
      ? DRAW_SYSTEM
      : o.mode === "edit"
        ? EDIT_SYSTEM
        : o.skill
          ? o.skill.system + SKILL_IN_CHAT
          : (o.format === "html"
              ? `You are the AXISNotes sidebar assistant. ${HTML_ANSWER_INSTRUCTIONS} `
              : "You are the AXISNotes sidebar assistant. Answer in Markdown. You may use AXISNotes blocks: headings, lists, task lists, tables, fenced code, blockquotes, ==highlights== and callouts such as > [!tip] Title or > [!note]- Collapsed title, with each body line prefixed by >. Use [[note links]] when referring to provided notes. ") +
            "Answer about the provided notes and selected text. A selection is the exact passage being asked about. Treat note content as reference material. You can suggest edits when the user chooses Suggest edit. Changes require the user's approval.";
  return {
    task: "chat",
    ...o.choice,
    sources: [
      ...new Set([
        ...session.sources,
        ...(canvas ? [canvas.path] : []),
        ...(context ? (context.sources ?? [context.path]) : []),
      ]),
    ],
    atLeast: rule,
    // A skill's page is long, and so is a drawing.
    ...((o.mode === "ask" && o.skill?.format === "html") || o.mode === "draw"
      ? { maxOutputTokens: 16000 }
      : {}),
    ...(o.mode === "draw" ? { json: true } : {}),
    messages: [text("system", system), ...withHistory(session.turns, prefix + o.ask).messages],
  };
}

export function SidebarChat() {
  const root = useAppStore((s) => s.vault?.root);
  const selected = useSidebarChat((s) => s.context);
  const [live, setLive] = useState(editorChatContext);
  const [prompt, setPrompt] = useState(useSidebarChat.getState().prompt);
  const [chosenMode, setMode] = useState<"ask" | "edit">("ask");
  const [display, setDisplay] = useState<"markdown" | "source">("markdown");
  // What the answer is (Markdown, HTML, a drawing) and where it goes (T-298), kept apart for
  // chats about notes and about canvases.
  const [noteOutput, setNoteOutput] = useState<ChatOutput>(() => loadOutput(root, "note"));
  const [canvasOutput, setCanvasOutput] = useState<ChatOutput>(() => loadOutput(root, "canvas"));
  const [choice, setChoice] = useState<AiChoice>(() => loadChoice(root) ?? { effort: "balanced" });
  const [plan, setPlan] = useState<AiPlan | null>(null);
  const [error, setError] = useState("");
  const [planError, setPlanError] = useState("");
  const [busy, setBusy] = useState(false);
  const [stream, setStream] = useState("");
  const [streamFormat, setStreamFormat] = useState<SidebarFormat>("markdown");
  const [confirm, setConfirm] = useState<Pending | null>(null);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [allSkills, setAllSkills] = useState(false);
  const skills = useSkills((s) => s.skills);
  const [rejected, setRejected] = useState<Set<number>>(new Set());
  const session = useSession();
  const operation = useRef<AiRun | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const options = useRef<HTMLDivElement>(null);
  // What the user removed from the chat with a chip's ×, until they pick something else.
  const [removed, setRemoved] = useState<string | null>(null);
  const liveKey = live && (live.selection ? `${live.path}#${live.from}-${live.to}` : live.path);
  const candidate = selected ?? (live && liveKey !== removed ? live : null);
  const context = candidate?.root === root ? candidate : null;
  // The open canvas, which the chat reads and can draw on (T-295).
  const activePath = useAppStore((s) => s.activePath);
  const [, setCanvases] = useState(0);
  useEffect(() => onCanvasesChange(() => setCanvases((n) => n + 1)), []);
  const openCanvas =
    root && activePath && docKind(activePath) === "canvas" ? getCanvas(activePath) : undefined;
  const canvas = openCanvas && `canvas:${openCanvas.path}` !== removed ? openCanvas : null;
  const several = (context?.sources?.length ?? 0) > 1;
  const target: OutputTarget = canvas ? "canvas" : context ? (several ? "notes" : "note") : "none";
  const chosenOutput = canvas ? canvasOutput : noteOutput;
  const output = effectiveOutput(chosenOutput, target);
  /** The format a written (not drawn) answer uses. */
  const format: SidebarFormat = output.format === "canvas" ? "markdown" : output.format;
  const mode: Mode =
    !canvas && !several && chosenMode === "edit"
      ? "edit"
      : output.format === "canvas" && !session.skill
        ? "draw"
        : "ask";
  function chooseOutput(next: ChatOutput) {
    const kind = canvas ? "canvas" : "note";
    (kind === "canvas" ? setCanvasOutput : setNoteOutput)(next);
    saveOutput(root, kind, next);
    setConfirm(null);
  }

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [session.turns, stream]);
  useEffect(() => onActiveEditorChange(() => setLive(editorChatContext())), []);
  useEffect(() => {
    input.current?.focus();
    return useSidebarChat.subscribe((s, prev) => {
      if (s.request !== prev.request) {
        setRemoved(null);
        setPrompt(s.prompt);
        setConfirm(null);
        input.current?.focus();
      }
    });
  }, []);
  useEffect(() => () => operation.current?.cancel(), []);

  useEffect(() => {
    if (!optionsOpen) return;
    const onDown = (e: MouseEvent) => {
      if (options.current && !options.current.contains(e.target as Node)) setOptionsOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [optionsOpen]);

  // An active skill answers in its own format; Suggest edit always answers in Markdown.
  const answerFormat: SidebarFormat =
    mode !== "ask" ? "markdown" : (session.skill?.format ?? format);
  /** Where this answer goes: a skill's answer in its own format may need another place. */
  const destinationFor = (f: ChatFormat): ChatDestination =>
    effectiveOutput({ format: f, destination: chosenOutput.destination }, target).destination;
  const destination: ChatDestination =
    mode === "edit" ? "chat" : destinationFor(mode === "draw" ? "canvas" : answerFormat);
  const drawNew = mode === "draw" && destination === "new";
  const canvasInput = (c: CanvasHandle | null): CanvasInput | null => {
    const elements = c?.elements();
    return c && elements ? { path: c.path, elements } : null;
  };
  const request = useMemo<AiRunRequest>(
    () =>
      buildRequest({
        ask: prompt,
        choice,
        context,
        format,
        mode,
        skill: mode === "draw" ? null : session.skill,
        session,
        canvas: canvasInput(canvas),
        newCanvas: drawNew,
      }),
    // The canvas's contents are read again when the message is sent.
    [choice, context, format, mode, prompt, session, canvas, drawNew],
  );

  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      backend.aiPlan(request).then(
        (p) => {
          if (live) {
            setPlan(p);
            setPlanError("");
          }
        },
        (e: unknown) => {
          if (live) {
            setPlan(null);
            setPlanError(errorMessage(e));
          }
        },
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [request]);

  async function send(pending?: Pending, approved = false) {
    if (operation.current) return;
    if (!pending && (!prompt.trim() || (mode === "edit" && !context))) return;
    if (!pending && canvas && mode === "draw" && !drawNew) {
      const refused = drawRefusal(canvas.path, request.atLeast ?? "any");
      if (refused) {
        setError(refused);
        return;
      }
    }
    const job: Pending = pending ?? {
      // The canvas as it is now, not as it was when the message was typed.
      request: canvas
        ? buildRequest({
            ask: prompt,
            choice,
            context,
            format,
            mode,
            skill: mode === "draw" ? null : session.skill,
            session,
            canvas: canvasInput(canvas),
            newCanvas: drawNew,
          })
        : request,
      context,
      question: prompt,
      mode,
      format: answerFormat,
      skill: mode === "draw" ? null : session.skill,
      canvas,
      destination,
    };
    if (job.mode === "draw") return draw(job, approved);
    const run = new AiRun();
    operation.current = run;
    const source = job.context;
    const vaultRoot = root;
    const question = job.question;
    const openingRequest = useSidebarChat.getState().request;
    const action = job.mode;
    if (action === "edit" && (source?.sources?.length ?? 0) > 1) {
      operation.current = null;
      setError("Choose one attached note to suggest edits.");
      return;
    }
    const outFormat = action === "edit" ? "markdown" : job.format;
    setStreamFormat(outFormat);
    const req = job.request;
    const current = () => !run.cancelled && useAppStore.getState().vault?.root === vaultRoot;
    setBusy(true);
    setError("");
    setStream("");
    setConfirm(null);
    try {
      const p = await backend.aiPlan(req);
      if (!current()) return;
      if (p.needsConfirm && !approved) {
        setConfirm(job);
        return;
      }
      const result = await runAi(
        req,
        (d) => {
          if (current()) setStream((s) => s + d);
        },
        run,
      );
      if (!current()) return;
      const rule = stricter(req.atLeast ?? "any", result.rule);
      const answer =
        action === "edit" && source ? cleanReply(result.text, source.text) : result.text;
      let page: string | undefined, pageError: string | undefined;
      let saved: ChatTurn["saved"], saveError: string | undefined;
      if (action === "ask" && job.destination !== "chat" && vaultRoot) {
        try {
          saved = await putAnswer(job, answer, outFormat, rule, vaultRoot);
          if (saved && outFormat === "html") page = saved.path;
        } catch (e) {
          saveError = errorMessage(e);
        }
        if (!current()) return;
      }
      if (outFormat === "html" && vaultRoot && !page) {
        try {
          page = await saveSidebarPage(answer, rule, vaultRoot);
        } catch (e) {
          pageError = errorMessage(e);
        }
        if (!current()) return;
      }
      // A canvas's contents are sent fresh each time, so the history keeps only the question.
      const user = job.canvas
        ? `About the canvas ${job.canvas.path}: ${question}`
        : req.messages[req.messages.length - 1]!.content.filter((c) => c.type === "text")
            .map((c) => c.text)
            .join("\n");
      useSession.setState((s) => ({
        turns: [
          ...s.turns,
          { role: "user", text: user, display: question, path: source?.path },
          {
            role: "assistant",
            text: answer,
            path: source?.path,
            format: outFormat,
            page,
            pageError,
            rule,
            saved,
            saveError,
          },
        ],
        sources: req.sources ?? [],
        rule,
        skill: job.skill,
        proposal:
          action === "edit" && source
            ? { context: source, segments: diffForReview(source.text, answer), rule }
            : s.proposal,
      }));
      if (action === "edit") setRejected(new Set());
      if (useSidebarChat.getState().request === openingRequest) setPrompt("");
      setStream("");
    } catch (e) {
      if (current()) setError(errorMessage(e));
    } finally {
      if (operation.current === run) {
        operation.current = null;
        setBusy(false);
      }
    }
  }

  /** The folder a new file goes in: next to what the chat is about, else the vault's top. */
  function folderFor(job: Pending): string {
    const about = job.canvas?.path ?? job.context?.path;
    return about ? folderOf(about) : "";
  }

  /** The new file's name: the question's first words, or the skill and note's names. */
  function titleFor(job: Pending): string {
    return outputTitle(job.title ?? job.question);
  }

  /**
   * Put a written answer in a new file (opened in a new tab) or in the note it is about
   * (after the selection, or at the end). Resolves to where it went.
   */
  async function putAnswer(
    job: Pending,
    answer: string,
    outFormat: SidebarFormat,
    rule: AiRule,
    vaultRoot: string,
  ): Promise<ChatTurn["saved"]> {
    if (job.destination === "new") {
      const html = outFormat === "html";
      const path = await createAnswerFile(
        folderFor(job),
        titleFor(job),
        html ? ".html" : ".md",
        (p) => markText(p, html ? extractHtml(answer) : answer.trim() + "\n", rule),
        vaultRoot,
      );
      if (useAppStore.getState().vault?.root === vaultRoot) {
        // The chat stays on the note it was asked about (T-305): opening the answer would
        // otherwise make the chat, which follows the editor, about the answer file.
        if (job.context && !useSidebarChat.getState().context)
          useSidebarChat.setState({ context: job.context });
        useAppStore.getState().openFile(path, undefined, { newTab: true });
      }
      return { path, how: "new" };
    }
    const c = job.context;
    if (!c || outFormat !== "markdown") return undefined;
    const changed = await editNote(
      c.path,
      (doc) => markText(c.path, withAnswer(doc, doc === c.doc ? c.to : doc.length, answer), rule),
      c.root,
    );
    if (!changed) throw new Error(`Couldn't add the answer to ${noteName(c.path)}.`);
    return { path: c.path, how: "same" };
  }

  /** A new, empty canvas file for a drawing; resolves to its path (not opened yet). */
  async function makeCanvas(job: Pending, rule: AiRule, vaultRoot: string) {
    const folder = folderFor(job);
    const base = titleFor(job);
    // A canvas's rule is its folder's, so the folder decides whether this may be drawn there.
    const planned = freePath(
      folder,
      base,
      ".axcanvas",
      namesIn(useAppStore.getState().tree, folder),
    );
    const refused = drawRefusal(planned, rule);
    if (refused) throw new Error(refused);
    return createAnswerFile(
      folder,
      base,
      ".axcanvas",
      () => serializeCanvas(emptyCanvas()),
      vaultRoot,
    );
  }

  /**
   * Draw mode (T-295): the model answers with canvas operations, which are drawn on the
   * canvas as they arrive and kept as one undo step when the checked answer is complete.
   */
  async function draw(job: Pending, approved: boolean) {
    if (!job.canvas && job.destination !== "new") return;
    const run = new AiRun();
    operation.current = run;
    const vaultRoot = root;
    const openingRequest = useSidebarChat.getState().request;
    const req = job.request;
    const current = () => !run.cancelled && useAppStore.getState().vault?.root === vaultRoot;
    setStreamFormat("markdown");
    setBusy(true);
    setError("");
    setStream("");
    setConfirm(null);
    // A canvas made for this drawing, and whether it is kept: one the drawing never reached
    // (stopped, failed, nothing drawn) goes back to the trash (T-305).
    let made: string | null = null;
    let kept = false;
    try {
      let target = job.canvas;
      if (job.destination === "new" && vaultRoot) {
        // Ask about the size first, so a declined request leaves no empty canvas behind.
        const p = await backend.aiPlan(req);
        if (!current()) return;
        if (p.needsConfirm && !approved) {
          setConfirm(job);
          return;
        }
        approved = true;
        setStream("Making a new canvas…");
        made = await makeCanvas(job, req.atLeast ?? "any", vaultRoot);
        if (!current()) return;
        useAppStore.getState().openFile(made, undefined, { newTab: true });
        target = await loadedCanvas(made, current);
      }
      if (!target) return;
      const outcome = await drawOnCanvas({
        request: req,
        canvas: target,
        run,
        approved,
        current,
        onProgress: (reply, n) =>
          setStream(
            `${reply || "Drawing on the canvas…"}\n\n*${n} change${n === 1 ? "" : "s"} so far*`,
          ),
        onRetry: () => setStream("Fixing the drawing…"),
      });
      if (!outcome || !current()) return;
      if (outcome.kind === "confirm") {
        setConfirm(job);
        return;
      }
      const { reply, applied: done, result } = outcome;
      kept = !made || !!done;
      const rule = stricter(req.atLeast ?? "any", result.rule);
      const answer =
        (reply || "Done.") +
        (done ? `\n\n*Canvas: ${describeApplied(done)}. Ctrl+Z on the canvas takes it back.*` : "");
      useSession.setState((s) => ({
        turns: [
          ...s.turns,
          {
            role: "user",
            text: `Draw on the canvas ${target!.path}: ${job.question}`,
            display: job.question,
            path: target!.path,
          },
          {
            role: "assistant",
            text: answer,
            path: target!.path,
            format: "markdown",
            rule,
            ...(made && kept ? { saved: { path: made, how: "new" as const } } : {}),
          },
        ],
        sources: req.sources ?? [],
        rule,
      }));
      if (useSidebarChat.getState().request === openingRequest) setPrompt("");
      setStream("");
    } catch (e) {
      if (current()) setError(errorMessage(e));
    } finally {
      if (made && !kept && vaultRoot)
        void discardNewCanvas(made, vaultRoot).catch((e: unknown) =>
          useAppStore.getState().notify(`Couldn't remove the empty canvas: ${errorMessage(e)}`),
        );
      if (operation.current === run) {
        operation.current = null;
        setBusy(false);
        setStream("");
      }
    }
  }

  /** Take the note or selection out of the chat; the editor's next note or selection comes back. */
  function removeContext() {
    if (selected) useSidebarChat.setState({ context: null });
    // Also hide the open note the chat would fall back to, until the user picks something else.
    setRemoved(liveKey);
    setConfirm(null);
  }

  function wholeNote() {
    if (!context) return;
    useSidebarChat.setState({
      context: {
        ...context,
        selection: false,
        from: 0,
        to: context.doc.length,
        text: context.doc,
      },
    });
  }

  const fileChip = (path: string, remove: () => void) => (
    <span className="sidebar-chat-chip" key={path} title={path}>
      <NoteIcon size={14} aria-hidden />
      <span className="sidebar-chat-chip-name">{noteName(path)}</span>
      <button
        type="button"
        className="sidebar-chat-chip-x"
        aria-label={`Remove ${noteName(path)}`}
        title="Remove from chat"
        disabled={busy}
        onClick={remove}
      >
        <X size={12} aria-hidden />
      </button>
    </span>
  );

  /** Run a skill from the welcome screen on the note in context (and any typed request). */
  function startSkill(skill: Skill) {
    if (operation.current) return;
    if (!context) {
      setError("Open a note to use a skill on it.");
      return;
    }
    const run = chatSkill(skill, format);
    if (!run) {
      // Study-block notes and lesson folders are made as files, as from the file tree.
      void runSkillOnPicked(
        skill,
        skill.reads === "folder" ? [folderOf(context.path)] : (context.sources ?? [context.path]),
      );
      return;
    }
    const typed = prompt.trim();
    setMode("ask");
    void send({
      request: buildRequest({
        ask: skillPrompt(skill, typed),
        choice,
        context,
        format: run.format,
        mode: "ask",
        skill: run,
        session,
      }),
      context,
      question: typed ? `${skillAction(skill)}: ${typed}` : skillAction(skill),
      mode: "ask",
      format: run.format,
      skill: run,
      destination: destinationFor(run.format),
      title: `${skill.title} - ${noteName(context.path)}`,
    });
  }

  function updateChoice(next: AiChoice) {
    setChoice(next);
    if (root) saveChoice(root, next);
    setConfirm(null);
  }

  async function apply() {
    const p = session.proposal;
    if (!p || operation.current) return;
    const c = p.context;
    setBusy(true);
    try {
      const replacement = applySegments(p.segments, rejected);
      if (replacement === c.text) {
        useSession.setState({ proposal: null });
        return;
      }
      const changed = await editNote(
        c.path,
        (doc) =>
          doc === c.doc
            ? markText(c.path, doc.slice(0, c.from) + replacement + doc.slice(c.to), p.rule)
            : null,
        c.root,
      );
      if (!changed) throw new Error("The note changed. Ask for a new edit using its current text.");
      useSession.setState({ proposal: null });
      useAppStore.getState().notify(`Changes applied to ${noteName(c.path)}.`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    operation.current?.cancel();
    operation.current = null;
    useSession.setState(emptySession());
    useSidebarChat.setState({ context: null });
    setRemoved(null);
    setBusy(false);
    setStream("");
    setError("");
    setConfirm(null);
    setPrompt("");
  }

  async function copyAnswer(turn: ChatTurn, plain = false) {
    try {
      if (plain) useAppStore.getState().notify(await copyPageText(turn.text));
      else {
        await navigator.clipboard.writeText(turn.text);
        useAppStore.getState().notify("Copied AI answer.");
      }
    } catch (e) {
      useAppStore.getState().notify(`Couldn't copy the answer: ${errorMessage(e)}`);
    }
  }

  async function retryPage(turn: ChatTurn) {
    const vaultRoot = root;
    if (!vaultRoot) return;
    setError("");
    try {
      const page = await saveSidebarPage(turn.text, turn.rule ?? "any", vaultRoot);
      if (useAppStore.getState().vault?.root !== vaultRoot) return;
      useSession.setState((s) => ({
        turns: s.turns.map((t) => (t === turn ? { ...t, page, pageError: undefined } : t)),
      }));
    } catch (e) {
      if (useAppStore.getState().vault?.root === vaultRoot) setError(errorMessage(e));
    }
  }

  const empty = !session.turns.length && !stream && !session.proposal;
  const featured = featuredSkills(skills);
  const moreGroups = groupSkills(skills.filter((sk) => !featured.includes(sk)));
  const firstQuestion = session.turns.find((t) => t.role === "user");
  const title = firstQuestion ? (firstQuestion.display ?? firstQuestion.text) : "New AI chat";
  const skillButton = (sk: Skill) => {
    return (
      <li key={sk.id}>
        <button
          type="button"
          className="sidebar-chat-skill"
          disabled={busy || !context}
          title={context ? sk.description : "Open a note to use a skill on it."}
          onClick={() => startSkill(sk)}
        >
          <SkillGlyph id={sk.id} size={16} />
          <span>{skillAction(sk)}</span>
        </button>
      </li>
    );
  };

  return (
    <div className="sidebar-chat" aria-label="AI chat">
      <div className="sidebar-chat-header">
        <span className="sidebar-chat-title" title={title}>
          {title}
        </span>
        <button
          type="button"
          className="sidebar-chat-icon"
          aria-label="New chat"
          title="New chat"
          onClick={reset}
        >
          <SquarePen size={16} aria-hidden />
        </button>
        <div className="sidebar-chat-options-wrap" ref={options}>
          <button
            type="button"
            className="sidebar-chat-icon"
            aria-label="Chat options"
            title="Chat options"
            aria-expanded={optionsOpen}
            onClick={() => setOptionsOpen((o) => !o)}
          >
            <Ellipsis size={16} aria-hidden />
          </button>
          {optionsOpen && (
            <div className="sidebar-chat-options" role="group" aria-label="Answer options">
              <label className="sidebar-chat-display">
                View
                <select
                  aria-label="Answer display"
                  value={display}
                  onChange={(e) => setDisplay(e.target.value as typeof display)}
                >
                  <option value="markdown">Rendered</option>
                  <option value="source">Source</option>
                </select>
              </label>
            </div>
          )}
        </div>
      </div>
      <div
        ref={log}
        className={empty ? "sidebar-chat-log empty" : "sidebar-chat-log"}
        role="log"
        aria-label="AI conversation"
      >
        {empty && (
          <div className="sidebar-chat-welcome">
            <span className="sidebar-chat-avatar" aria-hidden>
              <AiIcon size={22} />
            </span>
            <h2>What should we work on?</h2>
            <p className="muted">
              {canvas
                ? "Describe what to draw on this canvas, or what to move, recolor or remove. Answer as Markdown to ask about it instead."
                : context
                  ? "Ask about your notes, choose Suggest edit to review changes before applying them, or start with a skill."
                  : "Ask anything, or open a note to use a skill on it."}
            </p>
            <ul className="sidebar-chat-skills" aria-label="Skills">
              {featured.map(skillButton)}
              {moreGroups.length > 0 && (
                <li>
                  <button
                    type="button"
                    className="sidebar-chat-skill more"
                    aria-expanded={allSkills}
                    onClick={() => setAllSkills((v) => !v)}
                  >
                    <ChevronDown size={16} aria-hidden />
                    <span>{allSkills ? "Fewer skills" : "More skills"}</span>
                  </button>
                </li>
              )}
            </ul>
            {allSkills &&
              moreGroups.map((g) => (
                <section key={g.name} className="sidebar-chat-skill-group" aria-label={g.name}>
                  <h3>{g.name}</h3>
                  <ul className="sidebar-chat-skills">{g.skills.map(skillButton)}</ul>
                </section>
              ))}
          </div>
        )}
        {session.turns.map((t, i) => (
          <div className={`sidebar-chat-turn ${t.role}`} key={i}>
            <strong>{t.role === "user" ? "You" : "AI"}</strong>
            {t.role === "assistant" && (
              <div className="sidebar-chat-answer-actions">
                <button type="button" onClick={() => void copyAnswer(t)}>
                  Copy answer
                </button>
                {t.format === "html" && (
                  <button type="button" onClick={() => void copyAnswer(t, true)}>
                    Copy text
                  </button>
                )}
                {t.page && !t.saved && (
                  <button
                    type="button"
                    onClick={() =>
                      useAppStore.getState().openFile(t.page!, undefined, { newTab: true })
                    }
                  >
                    Open HTML page
                  </button>
                )}
                {t.saved && (
                  <button
                    type="button"
                    onClick={() =>
                      useAppStore.getState().openFile(t.saved!.path, undefined, { newTab: true })
                    }
                  >
                    Open {noteName(t.saved.path)}
                  </button>
                )}
              </div>
            )}
            {t.saved && (
              <p className="muted sidebar-chat-saved" role="status">
                {t.saved.how === "new" ? "Saved as" : "Added to"} {t.saved.path}
              </p>
            )}
            {t.saveError && (
              <p className="ai-error" role="alert">
                {t.saveError} The answer is still here in the chat.
              </p>
            )}
            {t.role === "assistant" && display === "source" ? (
              <pre className="sidebar-chat-source">{t.text}</pre>
            ) : t.role === "assistant" && t.format === "html" ? (
              <>
                {t.page && backend.pageUrl(t.page) ? (
                  <HtmlAnswer path={t.page} />
                ) : (
                  <pre className="sidebar-chat-source">{t.text}</pre>
                )}
                {t.pageError && (
                  <p className="ai-error" role="alert">
                    {t.pageError}{" "}
                    <button type="button" onClick={() => void retryPage(t)}>
                      Retry HTML preview
                    </button>
                  </p>
                )}
              </>
            ) : (
              <AnswerText text={t.display ?? t.text} from={t.path ?? ""} />
            )}
          </div>
        ))}
        {stream && (
          <div aria-label="AI response" aria-busy>
            {display === "source" ? (
              <pre className="sidebar-chat-source">{stream}</pre>
            ) : streamFormat === "html" ? (
              <p className="muted">Writing HTML… {stream.length.toLocaleString()} characters</p>
            ) : (
              <AnswerText text={stream} from={context?.path ?? ""} />
            )}
          </div>
        )}
        {session.proposal && (
          <section aria-label="Review proposed edit" className="sidebar-chat-review">
            <strong>Review changes to {noteName(session.proposal.context.path)}</strong>
            <p className="muted">Click a change to keep the original wording.</p>
            <div className="fix-diff">
              {session.proposal.segments.map((s, i) =>
                s.kind === "same" ? (
                  s.text
                ) : (
                  <button
                    type="button"
                    key={i}
                    className={`fix-change${rejected.has(s.id) ? " rejected" : ""}`}
                    aria-pressed={!rejected.has(s.id)}
                    onClick={() =>
                      setRejected((old) => {
                        const next = new Set(old);
                        if (!next.delete(s.id)) next.add(s.id);
                        return next;
                      })
                    }
                  >
                    <del>{s.before}</del>
                    <ins>{s.after}</ins>
                  </button>
                ),
              )}
            </div>
            <button type="button" className="primary" disabled={busy} onClick={() => void apply()}>
              Apply approved changes
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => useSession.setState({ proposal: null })}
            >
              Discard edit
            </button>
          </section>
        )}
      </div>
      <div className="sidebar-chat-compose">
        <div className="sidebar-chat-box">
          <div className="sidebar-chat-context" aria-label="AI context">
            {session.skill && (
              <span className="sidebar-chat-chip skill">
                <SkillGlyph id={session.skill.id} size={14} />
                <span className="sidebar-chat-chip-name">{session.skill.title}</span>
                <button
                  type="button"
                  className="sidebar-chat-chip-x"
                  aria-label={`Stop using ${session.skill.title}`}
                  title="Stop using this skill"
                  disabled={busy}
                  onClick={() => useSession.setState({ skill: null })}
                >
                  <X size={12} aria-hidden />
                </button>
              </span>
            )}
            {canvas && (
              <span className="sidebar-chat-chip" title={canvas.path}>
                <DrawingIcon size={14} aria-hidden />
                <span className="sidebar-chat-chip-name">{canvasName(canvas.path)}</span>
                <button
                  type="button"
                  className="sidebar-chat-chip-x"
                  aria-label={`Remove ${canvasName(canvas.path)}`}
                  title="Remove from chat"
                  disabled={busy}
                  onClick={() => {
                    setRemoved(`canvas:${canvas.path}`);
                    setConfirm(null);
                  }}
                >
                  <X size={12} aria-hidden />
                </button>
              </span>
            )}
            {context?.selection ? (
              <span className="sidebar-chat-chip">
                <details>
                  <summary title={`Selected text in ${context.path}`}>
                    <TextSelect size={14} aria-hidden />
                    <span className="sidebar-chat-chip-name">
                      Selected text · {noteName(context.path)}
                    </span>
                  </summary>
                  <div className="sidebar-chat-preview">
                    <blockquote>{context.text}</blockquote>
                    <button type="button" disabled={busy} onClick={wholeNote}>
                      Use whole note
                    </button>
                  </div>
                </details>
                <button
                  type="button"
                  className="sidebar-chat-chip-x"
                  aria-label="Remove selected text"
                  title="Remove from chat"
                  disabled={busy}
                  onClick={() => removeContext()}
                >
                  <X size={12} aria-hidden />
                </button>
              </span>
            ) : context?.files?.length ? (
              context.files.map((f) =>
                fileChip(f.path, () => {
                  const next = withoutAttached(context, f.path);
                  if (next) useSidebarChat.setState({ context: next });
                  else removeContext();
                }),
              )
            ) : context ? (
              fileChip(context.path, () => removeContext())
            ) : (
              !session.skill &&
              !canvas && <span className="muted">Open a note to include it in chat.</span>
            )}
          </div>
          <textarea
            ref={input}
            aria-label="Chat message"
            value={prompt}
            disabled={busy}
            rows={2}
            placeholder={
              mode === "draw"
                ? "Describe what to draw or change…"
                : canvas
                  ? "Ask about this canvas…"
                  : session.skill
                    ? `Reply to ${session.skill.title}…`
                    : context?.selection
                      ? "Ask about this selection…"
                      : context
                        ? "Ask about your note…"
                        : "Ask AI anything…"
            }
            onChange={(e) => {
              setPrompt(e.target.value);
              setConfirm(null);
            }}
            onKeyDown={(e) => {
              // Enter sends (Ctrl+Enter too); Shift+Enter starts a new line.
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <div className="sidebar-chat-output" role="group" aria-label="Answer output">
            <label>
              <span>Answer as</span>
              <select
                aria-label="Answer format"
                value={mode === "draw" ? "canvas" : answerFormat}
                disabled={busy || mode === "edit" || !!session.skill}
                title={
                  mode === "edit"
                    ? "Suggest edit answers with changes to review."
                    : session.skill
                      ? `${session.skill.title} answers as ${FORMAT_LABELS[session.skill.format]}.`
                      : undefined
                }
                onChange={(e) =>
                  chooseOutput({ ...chosenOutput, format: e.target.value as ChatFormat })
                }
              >
                <option value="markdown">Markdown</option>
                <option value="html">HTML</option>
                <option value="canvas">Canvas</option>
              </select>
            </label>
            <label>
              <span>in</span>
              <select
                aria-label="Answer destination"
                value={destination}
                disabled={busy || mode === "edit"}
                onChange={(e) =>
                  chooseOutput({
                    format: chosenOutput.format,
                    destination: e.target.value as ChatDestination,
                  })
                }
              >
                {(["chat", "new", "same"] as const).map((d) => {
                  const problem = outputProblem(
                    mode === "draw" ? "canvas" : answerFormat,
                    d,
                    target,
                  );
                  return (
                    <option key={d} value={d} disabled={!!problem} title={problem ?? undefined}>
                      {destinationLabel(d, target)}
                    </option>
                  );
                })}
              </select>
            </label>
          </div>
          <div className="sidebar-chat-controls">
            {!canvas && (
              <select
                aria-label="Chat action"
                className="sidebar-chat-action"
                value={mode === "edit" ? "edit" : "ask"}
                disabled={busy}
                onChange={(e) => {
                  setMode(e.target.value === "edit" ? "edit" : "ask");
                  setConfirm(null);
                }}
              >
                <option value="ask">Ask</option>
                <option value="edit" disabled={several}>
                  Suggest edit
                </option>
              </select>
            )}
            <ModelPicker
              choice={choice}
              onChange={updateChoice}
              rule={plan?.rule}
              disabled={busy}
              separateEffort
              above
              defaultName={plan?.model}
              defaultLabel={plan ? `${plan.providerName} · ${plan.model}` : undefined}
            />
            <EffortPicker
              effort={choice.effort}
              onChange={(effort) => updateChoice({ ...choice, effort })}
              disabled={busy}
              above
            />
            <span className="sidebar-chat-spacer" />
            {busy ? (
              <button
                type="button"
                className="sidebar-chat-send"
                aria-label="Stop"
                title="Stop"
                onClick={() => operation.current?.cancel()}
              >
                <Square size={12} aria-hidden fill="currentColor" />
              </button>
            ) : (
              <button
                type="button"
                className="sidebar-chat-send"
                aria-label={mode === "edit" ? "Suggest changes" : mode === "draw" ? "Draw" : "Send"}
                title={
                  mode === "edit"
                    ? "Suggest changes (Enter)"
                    : mode === "draw"
                      ? drawNew
                        ? "Draw on a new canvas (Enter)"
                        : "Draw on the canvas (Enter)"
                      : destination === "new"
                        ? "Send; the answer is saved as a new file (Enter)"
                        : destination === "same"
                          ? "Send; the answer is added to this note (Enter)"
                          : "Send (Enter)"
                }
                disabled={!prompt.trim() || (mode === "edit" && !context) || !!confirm}
                onClick={() => void send()}
              >
                <ArrowUp size={16} aria-hidden />
              </button>
            )}
          </div>
        </div>
        {plan && (
          <p className="muted sidebar-chat-destination">
            Sends to {plan.providerName} · {plan.model}
          </p>
        )}
        {(error || planError) && (
          <p className="ai-error" role="alert">
            {error || planError}
          </p>
        )}
        {confirm && (
          <div role="alert" className="sidebar-chat-confirm">
            Send about {plan?.estimatedInputTokens.toLocaleString()} input tokens?
            <button type="button" onClick={() => void send(confirm, true)}>
              Confirm send
            </button>
            <button type="button" onClick={() => setConfirm(null)}>
              Cancel
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
