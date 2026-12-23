import { useLayoutEffect, useRef } from "react";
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
import "../editor/editor.css";

/** Cell text drawn as a note draws it: diagrams, study cards, embeds, callouts, math. It is
 *  only shown; a double-click on the cell edits the text. `wrap` for text with a width of
 *  its own, rather than one line as long as it is. */
export function RichCell({ text, from, wrap }: { text: string; from: string; wrap: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const shown = useRef(text);

  useLayoutEffect(() => {
    let gone = false;
    // Its widgets render with React at once, which can't be done from inside an effect.
    queueMicrotask(() => {
      if (gone) return;
      const store = useAppStore.getState;
      editor.current = new EditorView({
        parent: host.current!,
        state: EditorState.create({
          doc: shown.current,
          extensions: [
            EditorState.readOnly.of(true),
            EditorView.editable.of(false),
            showOnly.of(true),
            wrap ? EditorView.lineWrapping : [],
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
    });
    return () => {
      gone = true;
      editor.current?.destroy();
      editor.current = null;
    };
  }, [from, wrap]);

  useLayoutEffect(() => {
    shown.current = text;
    queueMicrotask(() => {
      const view = editor.current;
      if (view && view.state.doc.toString() !== shown.current)
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: shown.current },
        });
    });
  }, [text]);

  return <div ref={host} className="board-rich" />;
}
