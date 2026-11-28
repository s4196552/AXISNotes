import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";

// Colors come only from theme CSS variables, so light/dark and user themes just work.
const editorTheme = EditorView.theme({
  "&": {
    height: "100%",
    color: "var(--fg)",
    backgroundColor: "var(--bg)",
    fontSize: "var(--note-font-size)",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "var(--font-note)",
    lineHeight: "var(--note-line-height)",
    letterSpacing: "var(--note-letter-spacing, normal)",
  },
  // Text starts at the content's edge, under the note title (CodeMirror pads lines by 6px).
  ".cm-line": { paddingLeft: "0" },
  ".cm-content": {
    maxWidth: "var(--editor-width)",
    margin: "0 auto",
    padding: "8px 24px 40vh",
    caretColor: "var(--caret-color, var(--accent))",
  },
  // Settings → Appearance → Cursor sets these (and the shape/blink rules in editor.css).
  ".cm-cursor": {
    borderLeftColor: "var(--caret-color, var(--accent))",
    borderLeftWidth: "var(--caret-width, 1.2px)",
  },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
    backgroundColor: "var(--selection)",
  },
  ".cm-activeLine": { backgroundColor: "transparent" },
  ".cm-panels": { backgroundColor: "var(--bg-sidebar)", color: "var(--fg)" },
  ".cm-panels input, .cm-panels button": { fontSize: "13px" },
  ".cm-searchMatch": { backgroundColor: "var(--bg-active)" },
  // Menus (Ctrl+/, @@, ((, ::, {{, [[, emoji): themed, so they're readable in dark mode.
  // They use the theme's popover surface and shadow, so a user theme recolours them too.
  ".cm-tooltip": {
    color: "var(--fg)",
    backgroundColor: "var(--bg-elevated, var(--bg))",
    border: "1px solid var(--border)",
    borderRadius: "8px",
    boxShadow: "var(--shadow-pop, 0 6px 24px rgba(0, 0, 0, 0.18))",
    overflow: "hidden",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": {
    fontFamily: "var(--font-ui)",
    fontSize: "13px",
    maxHeight: "18em",
    minWidth: "240px",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": { padding: "3px 10px", lineHeight: "1.6" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": {
    color: "var(--fg)",
    backgroundColor: "var(--bg-active)",
  },
  ".cm-completionDetail": { color: "var(--fg-muted)", fontStyle: "normal", marginLeft: "1em" },
  ".cm-completionMatchedText": {
    textDecoration: "none",
    fontWeight: "600",
    color: "var(--accent)",
  },
  ".cm-completionIcon": { opacity: "0.55", width: "1.1em", paddingRight: "0.5em" },
  // Command menu, like Notion's: a compact row of icon, name and Markdown hint. The
  // description stays in the row (hidden) and shows in a popup on mouse hover
  // (commandHoverInfo.ts).
  ".cm-completionIcon-command": { display: "none" },
  ".cm-completionIcon-note-icon": { display: "none" },
  ".cm-note-icon-preview": {
    display: "inline-flex",
    width: "16px",
    height: "16px",
    verticalAlign: "middle",
    marginRight: "8px",
  },
  ".cm-inline-note-icon": {
    display: "inline-flex",
    width: "1em",
    height: "1em",
    alignItems: "center",
    justifyContent: "center",
    verticalAlign: "-0.125em",
    cursor: "text",
  },
  ".cm-note-icon-preview > img, .cm-inline-note-icon > img, .cm-inline-note-icon > svg": {
    width: "100%",
    height: "100%",
    objectFit: "contain",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul:has(> li > .cm-commandIcon)": {
    maxHeight: "min(22em, 45vh)",
    minWidth: "0",
    padding: "4px 0",
  },
  // Compact, like Notion's: the section jump bar scrolls instead of widening the menu.
  ".cm-tooltip.cm-tooltip-autocomplete:has(> ul > li > .cm-commandIcon)": {
    width: "290px",
    maxWidth: "calc(100vw - 16px)",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li:has(> .cm-commandIcon)": {
    position: "relative",
    display: "grid",
    gridTemplateColumns: "auto minmax(0, max-content) minmax(0, 1fr) auto",
    gridTemplateAreas: '"icon label detail hint"',
    columnGap: "8px",
    alignItems: "center",
    minHeight: "28px",
    margin: "0 4px",
    padding: "0 8px",
    borderRadius: "var(--radius-sm, 6px)",
    fontSize: "14px",
    lineHeight: "1.3",
  },
  "li:has(> .cm-commandIcon) > .cm-completionLabel": {
    gridArea: "label",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  "li:has(> .cm-commandIcon) > .cm-completionDetail": { gridArea: "detail", marginLeft: "0" },
  ".cm-commandIcon": {
    gridArea: "icon",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    minWidth: "20px",
    height: "20px",
    color: "var(--fg-muted)",
  },
  "li[aria-selected] > .cm-commandIcon": { color: "var(--fg)" },
  // Not drawn in the row: the hover popup shows it, and screen readers still read it.
  ".cm-commandDescription": {
    position: "absolute",
    width: "1px",
    height: "1px",
    overflow: "hidden",
    clipPath: "inset(50%)",
    whiteSpace: "nowrap",
  },
  // The hover preview beside the menu, like Notion's: a small sample of the block on the
  // note's background, and the description under it. Theme colours throughout.
  ".cm-commandHoverInfo": {
    position: "fixed",
    zIndex: "1000",
    width: "164px",
    padding: "7px",
    border: "1px solid var(--border)",
    borderRadius: "8px",
    backgroundColor: "var(--bg-elevated, var(--bg))",
    boxShadow: "var(--shadow-pop, 0 6px 24px rgba(0, 0, 0, 0.18))",
    fontFamily: "var(--font-ui)",
    pointerEvents: "none",
  },
  ".cm-commandPreview": {
    display: "flex",
    flexDirection: "column",
    justifyContent: "center",
    gap: "3px",
    height: "92px",
    padding: "10px 12px",
    overflow: "hidden",
    border: "1px solid var(--border)",
    borderRadius: "5px",
    backgroundColor: "var(--bg)",
    color: "var(--fg)",
    fontFamily: "var(--font-note, var(--font-ui))",
    fontSize: "12px",
    lineHeight: "1.35",
    whiteSpace: "nowrap",
  },
  ".cm-commandPreview.cm-previewIcon": {
    alignItems: "center",
    color: "var(--fg-muted)",
  },
  ".cm-commandPreview.cm-previewIcon svg": { width: "34px", height: "34px" },
  ".cm-commandPreview .cm-previewHeading": {
    fontWeight: "700",
    color: "var(--heading, var(--fg))",
    lineHeight: "1.15",
  },
  ".cm-commandPreview .cm-previewMuted": { color: "var(--fg-muted)" },
  ".cm-commandPreview .cm-previewQuote": {
    paddingLeft: "8px",
    borderLeft: "3px solid var(--border)",
  },
  ".cm-commandPreview .cm-previewBox": {
    padding: "6px 8px",
    borderRadius: "4px",
    backgroundColor: "var(--bg-hover)",
  },
  ".cm-commandPreview .cm-previewCode": {
    fontFamily: "var(--font-mono)",
    fontSize: "11px",
  },
  ".cm-commandPreview .cm-previewRule": {
    height: "1px",
    margin: "4px 0",
    backgroundColor: "var(--border)",
  },
  ".cm-commandPreviewCaption": {
    padding: "6px 2px 1px",
    color: "var(--fg-muted)",
    fontSize: "11.5px",
    lineHeight: "1.35",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > completion-section": {
    padding: "8px 10px 3px",
    borderBottom: "none",
    opacity: "1",
    color: "var(--fg-muted)",
    fontSize: "11.5px",
    fontWeight: "600",
  },
  // A section heading with its icon (see sectionHeader in quickCommands.ts).
  ".cm-tooltip.cm-tooltip-autocomplete > ul > completion-section.cm-commandSection": {
    display: "flex",
    alignItems: "center",
    gap: "6px",
  },
  ".cm-commandSection > svg": {
    flex: "none",
    opacity: "0.85",
  },
  // The jump bar above the command menu's list (commandMenuTabs.ts).
  // Icons only, sharing the width so every section fits without scrolling.
  ".cm-tooltip.cm-tooltip-autocomplete > .cm-commandTabs": {
    display: "flex",
    gap: "2px",
    padding: "4px",
    borderBottom: "1px solid var(--border)",
  },
  ".cm-commandTab": {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flex: "1 1 0",
    minWidth: "0",
    height: "26px",
    padding: "0",
    border: "none",
    borderRadius: "var(--radius-sm)",
    background: "transparent",
    color: "var(--fg-muted)",
    font: "inherit",
    fontSize: "11.5px",
    fontWeight: "600",
    whiteSpace: "nowrap",
    cursor: "pointer",
  },
  ".cm-commandTab:hover": {
    background: "var(--bg-hover)",
    color: "var(--fg)",
  },
  ".cm-commandTab[aria-current]": {
    background: "var(--bg-active)",
    color: "var(--accent)",
  },
  ".cm-commandMarkdown": {
    gridArea: "hint",
    paddingLeft: "1em",
    fontFamily: "var(--font-mono)",
    fontSize: "11.5px",
    color: "var(--fg-muted)",
    background: "none",
    border: "none",
  },
});

/** Token colours, shared by code blocks and language-tagged inline code. */
export const axisHighlight = HighlightStyle.define([
  { tag: t.heading, fontWeight: "700", color: "var(--heading)" },
  { tag: t.strong, fontWeight: "700" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: [t.link, t.url], color: "var(--link)" },
  { tag: [t.processingInstruction, t.meta, t.contentSeparator], color: "var(--fg-muted)" },
  { tag: t.monospace, fontFamily: "var(--font-mono)" },
  // Programming tokens get a class each, coloured in editor.css from the --syntax-*
  // variables (a class rule takes no inline style), so a vault theme can recolour them.
  // The most specific tag wins: a defined function beats a function, beats a variable.
  { tag: [t.keyword, t.operatorKeyword, t.modifier, t.controlKeyword], class: "cm-code-keyword" },
  { tag: [t.string, t.special(t.string), t.regexp, t.character], class: "cm-code-string" },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], class: "cm-code-comment" },
  { tag: [t.number, t.bool, t.null, t.atom], class: "cm-code-number" },
  { tag: [t.variableName, t.propertyName, t.special(t.variableName)], class: "cm-code-variable" },
  {
    tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName],
    class: "cm-code-function",
  },
  {
    tag: [t.function(t.definition(t.variableName)), t.definition(t.className)],
    class: "cm-code-definition",
  },
  { tag: [t.standard(t.variableName), t.self], class: "cm-code-builtin" },
  { tag: [t.typeName, t.className, t.namespace], class: "cm-code-type" },
  { tag: [t.operator, t.derefOperator, t.arithmeticOperator], class: "cm-code-operator" },
  { tag: [t.tagName, t.angleBracket], class: "cm-code-definition" },
  { tag: [t.attributeName, t.labelName], class: "cm-code-type" },
  { tag: t.meta, class: "cm-code-comment" },
]);

export const axisTheme = [editorTheme, syntaxHighlighting(axisHighlight)];
