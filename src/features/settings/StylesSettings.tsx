import { useState } from "react";
import { Check, Copy, ImagePlus, Pencil, Plus, Trash2, Undo2, X } from "lucide-react";
import { fontStack } from "../../app/appearance";
import { backend } from "../../ipc";
import { useAppStore } from "../../app/store";
import {
  activeStyle,
  applyStyle,
  BUILTIN_STYLES,
  captureStyle,
  copyName,
  findStyle,
  freeStyleName,
  fullLook,
  renameInPageStyles,
  setPageStyle,
  type Style,
  styleColors,
} from "../../app/styles";
import { extractPalette, loadImagePixels, type Palette, styleFromPalette } from "../../app/palette";
import { errorMessage } from "../ai/runAi";
import { Field, type SectionProps } from "./parts";
import { StyleEditor, STYLE_IMAGES_FOLDER } from "./StyleEditor";

// Settings → Appearance → Styles: a whole look (theme, fonts, typography, heading and text
// colors, app colors and the page background) in one click (T-277), the user's own looks,
// and (T-326) editing them, making one from an image, and the notes and folders that have
// a Style of their own.

const darkNow = () => window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;

function preview(style: Style) {
  const look = fullLook(style);
  const c = styleColors(style, darkNow());
  return {
    bg: c.bg,
    fg: c.fg,
    headings: c.headings.slice(0, 3),
    font: fontStack(look.noteFont, "var(--font-ui)"),
    headingFont: fontStack(look.headingFont || look.noteFont, "var(--font-ui)"),
    chalk: look.pageBackground.texture === "chalk",
    image: look.pageBackground.image ? backend.fileUrl(look.pageBackground.image) : null,
  };
}

function StyleCard(p: { style: Style; note?: string; active: boolean; onApply(): void }) {
  const v = preview(p.style);
  return (
    <button
      type="button"
      className="style-card"
      aria-pressed={p.active}
      aria-label={`${p.style.name} style`}
      onClick={p.onApply}
    >
      <span
        className={v.chalk ? "style-card-preview page-chalk" : "style-card-preview"}
        aria-hidden="true"
        style={{
          background: v.image
            ? `linear-gradient(${v.bg}b3, ${v.bg}b3), url("${v.image.replace(/["\\\n\r]/g, "")}") center / cover`
            : v.bg,
          color: v.fg,
          fontFamily: v.font,
        }}
      >
        <span
          className="style-card-heading"
          style={{ color: v.headings[0], fontFamily: v.headingFont }}
        >
          Aa
        </span>
        <span className="style-card-dots">
          {v.headings.map((c, i) => (
            <span key={i} style={{ background: c }} />
          ))}
        </span>
        <span className="style-card-text">The quick brown fox</span>
      </span>
      <span className="style-card-name">
        {p.style.name}
        {p.active && <Check size={14} aria-hidden="true" />}
      </span>
      {p.note && <span className="style-card-note muted">{p.note}</span>}
    </button>
  );
}

type Editing = { initial: Style; editing?: string; palette?: Palette | null };

export function StylesSettings({ config, set }: SectionProps) {
  const own = config.styles;
  const current = activeStyle(config, [...BUILTIN_STYLES, ...own]);
  // The look before the last Style was applied, for Undo (this visit to Settings only).
  const [before, setBefore] = useState<Style | null>(null);
  const [editor, setEditor] = useState<Editing | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  const apply = (style: Style) => {
    setBefore(captureStyle(config, "Before"));
    set((c) => applyStyle(c, style));
    setStatus(`Applied ${style.name} to the whole app.`);
  };
  const undo = () => {
    if (!before) return;
    set((c) => applyStyle(c, before));
    setBefore(null);
    setStatus("Went back to the look before.");
  };

  const save = (style: Style) => {
    const from = editor?.editing;
    set((c) => {
      const styles = from
        ? c.styles.map((s) => (s.name === from ? style : s))
        : [...c.styles, style];
      // Notes and folders that use it follow a new name.
      const pageStyles =
        from && from !== style.name
          ? renameInPageStyles(c.pageStyles, from, style.name)
          : c.pageStyles;
      // If it's the look of the whole app, the app gets the edited look too.
      const inUse = from && current?.name === from;
      const next = { ...c, styles, pageStyles };
      return inUse ? applyStyle(next, style) : next;
    });
    setEditor(null);
    setStatus(from ? `Saved ${style.name}.` : `Added ${style.name}.`);
  };
  const remove = (style: Style) => {
    const using = Object.values(config.pageStyles).filter(
      (n) => n.toLowerCase() === style.name.toLowerCase(),
    ).length;
    const also = using
      ? ` ${using} note${using === 1 ? "" : "s"} or folder${using === 1 ? "" : "s"} using it go back to the app's look.`
      : "";
    if (
      !window.confirm(`Delete your style “${style.name}”? Your current look doesn't change.${also}`)
    )
      return;
    set((c) => ({
      ...c,
      styles: c.styles.filter((s) => s.name !== style.name),
      pageStyles: renameInPageStyles(c.pageStyles, style.name, null),
    }));
    setStatus(`Deleted ${style.name}.`);
  };
  const duplicate = (style: Style) =>
    setEditor({
      initial: structuredClone({
        name: copyName(style.name, own),
        theme: style.theme,
        look: style.look,
      }),
    });

  const fromImage = async () => {
    setStatus("");
    setBusy(true);
    try {
      const source = await backend.pickImage();
      if (!source) return;
      const entry = await backend.importImage(source, STYLE_IMAGES_FOLDER);
      await useAppStore.getState().refreshTree();
      const url = backend.fileUrl(entry.path);
      if (!url) throw new Error("Couldn't open the image.");
      const palette = extractPalette(await loadImagePixels(url));
      const name = freeStyleName(entry.name.replace(/\.[^.]+$/, ""), own);
      setEditor({ initial: styleFromPalette(name, palette, undefined, entry.path), palette });
    } catch (e) {
      setStatus(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (editor)
    return (
      <StyleEditor
        key={editor.editing ?? editor.initial.name}
        initial={editor.initial}
        editing={editor.editing}
        palette={editor.palette}
        own={own}
        onSave={save}
        onCancel={() => setEditor(null)}
      />
    );

  const assigned = Object.entries(config.pageStyles).sort(([a], [b]) => a.localeCompare(b));
  return (
    <>
      <Field
        label="Styles"
        hint="A whole look in one click: the theme, fonts, text size and spacing, heading and text colors, app colors and what's behind the page. Click one to use it everywhere; to use one for a single note or folder, right-click it in the file tree → Style."
      >
        <div className="style-grid">
          {BUILTIN_STYLES.map((s) => (
            <div key={s.id} className="style-own-item">
              <StyleCard style={s} note={s.note} active={current === s} onApply={() => apply(s)} />
              <span className="style-own-actions">
                <button
                  type="button"
                  aria-label={`Duplicate ${s.name}`}
                  title="Duplicate and edit"
                  onClick={() => duplicate(s)}
                >
                  <Copy size={14} aria-hidden="true" />
                </button>
              </span>
            </div>
          ))}
        </div>
        {before && (
          <button type="button" className="style-undo" onClick={undo}>
            <Undo2 size={14} aria-hidden="true" /> Undo
          </button>
        )}
      </Field>
      <Field
        label="Your styles"
        hint="Make your own: start from how AXISNotes looks now, from a copy of a style, or from a picture (its colors are worked out on this computer). Styles are kept with this vault."
      >
        <div className="style-own">
          {own.length > 0 && (
            <div className="style-grid">
              {own.map((s) => (
                <div key={s.name} className="style-own-item">
                  <StyleCard style={s} active={current === s} onApply={() => apply(s)} />
                  <span className="style-own-actions">
                    <button
                      type="button"
                      aria-label={`Edit ${s.name}`}
                      title="Edit"
                      onClick={() => setEditor({ initial: structuredClone(s), editing: s.name })}
                    >
                      <Pencil size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Duplicate ${s.name}`}
                      title="Duplicate"
                      onClick={() => duplicate(s)}
                    >
                      <Copy size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${s.name}`}
                      title="Delete"
                      onClick={() => remove(s)}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </span>
                </div>
              ))}
            </div>
          )}
          <span className="style-own-buttons">
            <button
              type="button"
              onClick={() =>
                setEditor({ initial: captureStyle(config, freeStyleName("My style", own)) })
              }
            >
              <Plus size={14} aria-hidden="true" /> New style from the current look…
            </button>
            <button type="button" disabled={busy} onClick={() => void fromImage()}>
              <ImagePlus size={14} aria-hidden="true" />{" "}
              {busy ? "Reading…" : "New style from an image…"}
            </button>
          </span>
          {status && (
            <p className="settings-hint muted" role="status">
              {status}
            </p>
          )}
        </div>
      </Field>
      <Field
        label="Notes and folders with their own style"
        hint="A note's own style comes first, then its folder's (the nearest one), then the look of the whole app. Kept in this vault's settings; your Markdown files don't change."
      >
        {assigned.length === 0 ? (
          <p className="settings-hint muted">None yet.</p>
        ) : (
          <ul className="style-assigned">
            {assigned.map(([path, name]) => (
              <li key={path}>
                <span className="style-assigned-path">{path}</span>
                <span className={findStyle(name, own) ? "muted" : "style-missing"}>
                  {name}
                  {!findStyle(name, own) && " (missing)"}
                </span>
                <button
                  type="button"
                  aria-label={`Stop using ${name} for ${path}`}
                  title="Use the app's look"
                  onClick={() =>
                    set((c) => ({ ...c, pageStyles: setPageStyle(c.pageStyles, path, null) }))
                  }
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Field>
    </>
  );
}
