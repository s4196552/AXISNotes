import { useContext, useLayoutEffect, useRef } from "react";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useAppStore } from "../../app/store";
import { followLink } from "../commands/actions";
import { heatmapBlocks } from "../comprehension/heatmapBlock";
import { mermaidBlocks } from "../diagrams/mermaidBlocks";
import { showOnly } from "../editor/blockSelectionState";
import { embeds } from "../editor/embeds";
import { inlineCodeLanguage } from "../editor/inlineCodeLanguage";
import { links } from "../editor/links";
import { livePreview } from "../editor/livePreview";
import { math } from "../editor/math";
import { obsidianSyntax } from "../editor/obsidianSyntax";
import { queryBlocks } from "../editor/queryBlocks";
import { isKnownTarget } from "../editor/targets";
import { axisTheme } from "../editor/theme";
import { toggles } from "../editor/toggles";
import { studyBlocks } from "../studyBlocks/studyBlocks";
import { Scheme } from "./background";
import "../editor/editor.css";

const waiting: (() => void)[] = [];
const channel = new MessageChannel();
const TURN_MS = 8;

/** Do the work soon but not all at once, so a screen full of diagrams and cards fills in
 *  while the board still scrolls. Never from inside a React effect, which their widgets
 *  couldn't render in. */
function inTurn(work: () => void) {
  if (waiting.push(work) === 1) channel.port2.postMessage(null);
}
channel.port1.onmessage = () => {
  const start = performance.now();
  while (waiting.length && performance.now() - start < TURN_MS) {
    try {
      waiting[0]!();
    } catch (e) {
      reportError(e); // one cell that fails doesn't hold up the others
    }
    waiting.shift();
  }
  if (waiting.length) channel.port2.postMessage(null);
};

/** Cell text drawn as a note draws it: diagrams, study cards, embeds, callouts, code. It is
 *  only shown; a double-click on the cell edits the text. */
export function RichCell({ text, from }: { text: string; from: string }) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const shown = useRef(text);
  // Diagrams are drawn for a light or a dark background: again when that changes.
  const scheme = useContext(Scheme);

  useLayoutEffect(() => {
    let gone = false;
    // Its widgets render with React at once, which can't be done from inside an effect.
    inTurn(() => {
      if (gone) return;
      const store = useAppStore.getState;
      const view = new EditorView({
        parent: host.current!,
        state: EditorState.create({
          doc: shown.current,
          extensions: [
            EditorState.readOnly.of(true),
            EditorView.editable.of(false),
            showOnly.of(true),
            EditorView.lineWrapping,
            markdown({ base: markdownLanguage, codeLanguages: languages }),
            livePreview,
            inlineCodeLanguage,
            obsidianSyntax,
            toggles,
            math,
            mermaidBlocks,
            queryBlocks,
            heatmapBlocks,
            studyBlocks,
            embeds(from),
            links({
              openLink: (inner, newTab) => void followLink(inner, from, { newTab }),
              openTag: (tag) => store().search(`tag:${tag}`),
              isKnown: (target) => isKnownTarget(store().notes, target),
              notes: () => store().notes,
            }),
            axisTheme,
          ],
        }),
      });
      // React may have moved on while the widgets rendered.
      if (gone) view.destroy();
      else editor.current = view;
    });
    return () => {
      gone = true;
      editor.current?.destroy();
      editor.current = null;
    };
  }, [from, scheme]);

  useLayoutEffect(() => {
    shown.current = text;
    inTurn(() => {
      const view = editor.current;
      if (view && view.state.doc.toString() !== shown.current)
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: shown.current },
        });
    });
  }, [text]);

  return <div ref={host} className="board-rich" />;
}
