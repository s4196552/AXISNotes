import { useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";
import { autocompletion, completionStatus, startCompletion } from "@codemirror/autocomplete";
import {
  defaultKeymap,
  history,
  historyKeymap,
  insertNewline,
  isolateHistory,
} from "@codemirror/commands";
import { insertNewlineContinueMarkup, markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { Compartment, EditorSelection, EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { useAppStore } from "../../app/store";
import { useConfig } from "../../app/config";
import { aiBlocks } from "../ai/aiBlock";
import { useUi } from "../commands/ui";
import { setCellEditor } from "../editor/activeEditor";
import { codeLanguageCompletions } from "../editor/code";
import { commandHoverInfo } from "../editor/commandHoverInfo";
import { commandMenuTabs } from "../editor/commandMenuTabs";
import { anchorCompletions, notePath } from "../editor/embeds";
import { inlineMarks } from "../editor/inlineMarks";
import { linkHost, wikilinkCompletions } from "../editor/links";
import { listAutoformat, verbatim } from "../editor/listAutoformat";
import { pastedMedia } from "../editor/media";
import { menusIn } from "../editor/menuHost";
import {
  commandMenuAnchor,
  commandMenuRender,
  emojiCompletions,
  openCommandMenu,
  quickCommandConfig,
  slashCompletions,
} from "../editor/quickCommands";
import { quickConfig } from "../editor/quickConfig";
import { symbolAutoformat } from "../editor/symbolAutoformat";
import { notInTableCells } from "../editor/tableCellMenu";
import { axisTheme } from "../editor/theme";
import {
  blockCompletions,
  mentionCompletions,
  propertyCompletions,
  templateCompletions,
} from "../editor/triggers";
import { ELEMENTS } from "./elements";
import { FREEFORM_COMMANDS, NOT_IN_CELLS } from "./richText";

// Typing in a freeform's cell (T-356): a small note editor, so the command menu (Ctrl+/),
// `[[`, `@@`, `:`, `((` and the rest, lists that continue and marks that close work as in a
// note. Enter still finishes the cell, like a spreadsheet; Shift+Enter starts a new line.

export interface CellEditorProps {
  label: string;
  className: string;
  path: string;
  /** Names the cell, for an AI block left open in it. */
  cellId: string;
  value: string;
  /** Counts the changes to `value` made outside this editor (the text bar, the toolbar). */
  rev: number;
  autoFocus: boolean;
  /** Start with the command menu open. */
  menu?: boolean;
  /** A table's cell: one line, so only the commands that fit in it. */
  inTable?: boolean;
  /** A sticky note: text that wraps, where Enter starts a new line. */
  wraps?: boolean;
  /** A command the freeform does itself (`FREEFORM_COMMANDS`, or one of its elements), with
   *  the text without it. */
  onCommand(id: string, text: string): void;
  /** `settled`: more than plain typing, so the arrow keys belong to the text now. */
  onChange(value: string, settled: boolean): void;
  /** A key the open menu doesn't want; true when the freeform took it. */
  onKey(e: KeyboardEvent, text: string): boolean;
  /** Focus went away: for good, or for a while (another window, a dialog a command opened). */
  onLeave(text: string, forGood: boolean): void;
  onPasteFiles(files: File[]): void;
}

const MENU_KEYS = /^(?:Enter|Tab|Escape|Arrow\w+|Page\w+)$/;

/** Things that belong to the cell while it is edited, though they aren't inside it. */
const HELPERS = '[role="dialog"], [role="menu"], [role="listbox"]';

/** A new line that goes on with the list or quote the cursor is in. */
const newLine = (view: EditorView) => insertNewlineContinueMarkup(view) || insertNewline(view);

export default function CellEditor(props: CellEditorProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const quick = useRef(new Compartment());

  const command = useEffectEvent((id: string) =>
    props.onCommand(id, editor.current?.state.doc.toString() ?? ""),
  );
  const configured = useEffectEvent(() => {
    const c = quickConfig();
    const leaveOut = props.inTable ? notInTableCells() : NOT_IN_CELLS;
    return quickCommandConfig.of({
      ...c,
      disabled: [...c.disabled, ...leaveOut],
      noSkills: true,
      replace: Object.fromEntries(FREEFORM_COMMANDS.map((id) => [id, () => command(id)])),
      extra: props.inTable ? [] : ELEMENTS.map((e) => ({ ...e, run: () => command(e.id) })),
    });
  });
  const onChange = useEffectEvent(props.onChange);
  const onKey = useEffectEvent(props.onKey);
  const onLeave = useEffectEvent(props.onLeave);
  const onPasteFiles = useEffectEvent(props.onPasteFiles);

  const start = useEffectEvent((host: HTMLElement, parent: HTMLElement) => {
    const { path, value } = props;
    const store = useAppStore.getState;
    const take = (e: KeyboardEvent, view: EditorView): boolean => {
      if (e.isComposing) return false;
      if (completionStatus(view.state) === "active" && MENU_KEYS.test(e.key)) return false;
      if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
        // In a code block Enter is a new line, as its text takes several.
        const { head } = view.state.selection.main;
        const more =
          e.shiftKey || e.altKey || props.wraps || (!props.inTable && inFence(view.state, head));
        if (more) {
          newLine(view);
          return true;
        }
      }
      if (!onKey(e, view.state.doc.toString())) return false;
      e.stopPropagation(); // the freeform would take it again, now without the editor
      return true;
    };
    return new EditorView({
      parent,
      state: EditorState.create({
        doc: value,
        selection: EditorSelection.cursor(value.length),
        extensions: [
          Prec.highest(
            EditorView.domEventHandlers({
              keydown: take,
              paste(e) {
                const files = pastedMedia(e.clipboardData);
                if (!files.length) return false;
                onPasteFiles(files);
                return true;
              },
            }),
          ),
          history(),
          menusIn(host),
          autocompletion({
            override: [
              codeLanguageCompletions,
              anchorCompletions,
              wikilinkCompletions,
              slashCompletions,
              emojiCompletions,
              mentionCompletions,
              blockCompletions,
              propertyCompletions,
              templateCompletions,
            ],
            addToOptions: commandMenuRender,
          }),
          commandMenuAnchor,
          commandMenuTabs,
          commandHoverInfo,
          quick.current.of(configured()),
          aiBlocks(path, `${path}#${props.cellId}`),
          notePath.of(path),
          linkHost.of({
            openLink: () => {},
            openTag: () => {},
            isKnown: () => true,
            notes: () => store().notes,
          }),
          symbolAutoformat,
          listAutoformat,
          inlineMarks,
          markdown({ base: markdownLanguage }),
          axisTheme,
          props.wraps ? EditorView.lineWrapping : [],
          keymap.of([
            // An Enter the menu was too new to take: nothing, rather than a new line.
            { key: "Enter", run: () => true },
            ...defaultKeymap.filter((k) => k.key !== "Mod-/" && k.key !== "Enter"),
            ...historyKeymap,
          ]),
          EditorView.contentAttributes.of({ "aria-label": props.label }),
          EditorView.updateListener.of((u) => {
            const settled = u.transactions.some(
              (t) => t.isUserEvent("input.complete") || t.isUserEvent("select.pointer"),
            );
            if (u.docChanged || settled) onChange(u.state.doc.toString(), settled);
          }),
        ],
      }),
    });
  });

  useLayoutEffect(() => {
    const parent = wrap.current!;
    const host = document.createElement("div");
    host.className = "board-edit-menus";
    document.body.append(host);
    const view = start(host, parent);
    editor.current = view;
    const end = setCellEditor(view, props.path);

    const mine = (el: Element | null) =>
      !!el && (parent.contains(el) || host.contains(el) || el.closest(HELPERS) !== null);
    let gone = false;
    const leave = (e: FocusEvent) => {
      const to = e.relatedTarget as Element | null;
      if (mine(to)) return;
      if (to) return onLeave(view.state.doc.toString(), true);
      // Focus went nowhere: a press on empty space, another window, or a dialog opening.
      setTimeout(() => {
        if (gone || mine(document.activeElement)) return;
        const back = !document.hasFocus() || useUi.getState().modal !== null;
        onLeave(view.state.doc.toString(), !back);
      });
    };
    parent.addEventListener("focusout", leave);
    // A dialog a command opened has closed: go on typing.
    const stop = useUi.subscribe((now, was) => {
      if (was.modal && !now.modal)
        setTimeout(() => {
          if (!gone && !useUi.getState().modal && !mine(document.activeElement)) view.focus();
        });
    });

    if (props.autoFocus) {
      view.focus();
      if (props.menu) openCommandMenu(view);
      else if (props.value && props.value === quickConfig().slashTrigger) startCompletion(view);
    }
    return () => {
      gone = true;
      stop();
      end();
      parent.removeEventListener("focusout", leave);
      view.destroy();
      host.remove();
      editor.current = null;
    };
    // One editor for as long as the cell is edited; later values come through `rev`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { rev } = props;
  const takeValue = useEffectEvent(() => {
    const view = editor.current;
    if (!view || view.state.doc.toString() === props.value) return;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: props.value },
      selection: { anchor: props.value.length },
      annotations: isolateHistory.of("full"),
    });
  });
  useLayoutEffect(() => {
    if (rev) takeValue();
  }, [rev]);

  // Follow changes to the quick-command settings (made in the settings window meanwhile).
  const settings = useConfig((s) => s.config.quickCommands);
  const reconfigure = useEffectEvent(() =>
    editor.current?.dispatch({ effects: quick.current.reconfigure(configured()) }),
  );
  useEffect(() => reconfigure(), [settings]);

  return <div ref={wrap} className={props.className} onPointerDown={(e) => e.stopPropagation()} />;
}

/** In a fenced code block, between its fences (or in one still without its end). */
function inFence(state: EditorState, pos: number): boolean {
  if (!verbatim(state, pos)) return false;
  const line = state.doc.lineAt(pos).number;
  let fences = 0;
  for (let n = 1; n <= state.doc.lines; n++) {
    if (!/^\s*(?:```|~~~)/.test(state.doc.line(n).text)) continue;
    if (n >= line) return n > line ? fences % 2 === 1 : fences % 2 === 0;
    fences++;
  }
  return fences % 2 === 1;
}
