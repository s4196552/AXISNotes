import { type CSSProperties, useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, ImagePlus, Sparkles, Trash2 } from "lucide-react";
import { backend, type AiPlan } from "../../ipc";
import { useAppStore } from "../../app/store";
import { BUILTIN_THEMES, HEADING_SCALE, NOTE_FONT_SIZES, THEME_INFO } from "../../app/appearance";
import { MIN_CONTRAST, normalHex } from "../../app/appColors";
import type { PageBackground } from "../../app/config";
import {
  BUILTIN_STYLES,
  fullLook,
  PAGE_BLUR,
  PAGE_DIM,
  pageStyleVars,
  type Style,
  styleColors,
  styleContrast,
} from "../../app/styles";
import {
  ensureContrast,
  extractPalette,
  type FontSuggestion,
  imageBackdrop,
  imageJpegBase64,
  loadImagePixels,
  MIN_LARGE_CONTRAST,
  type Palette,
  styleFromPalette,
  suggestFonts,
} from "../../app/palette";
import { FontSelect } from "./parts";
import { AiRun, errorMessage, isCancelled } from "../ai/runAi";
import { askForStyle, proposalStyle, styleAgentRequest } from "./styleAgent";

// The Style editor (Settings → Appearance → Styles, T-326): name, base theme, page and text
// colours, body and heading fonts and sizes, heading colour, and an image or chalk texture
// behind the page, with a live preview and a readability (WCAG contrast) check. A reference
// image gives its colours and suggested fonts locally; the Agent can also propose a Style.

const ICON = 14;

/** Where images picked for Styles are copied, so the vault carries them along. */
export const STYLE_IMAGES_FOLDER = "Attachments/Styles";

const darkNow = () => window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;

/** A Style's look with `patch` merged in. */
function withLook(style: Style, patch: Style["look"]): Style {
  return { ...style, look: { ...style.look, ...patch } };
}

export function StyleEditor(p: {
  /** The Style to start from (a copy of one, the current look, or one from an image). */
  initial: Style;
  /** The name it's saved under now, when editing one of the user's own. */
  editing?: string;
  own: readonly Style[];
  /** The reference image's palette, when the Style was just made from an image. */
  palette?: Palette | null;
  onSave(style: Style): void;
  onCancel(): void;
}) {
  const [draft, setDraft] = useState<Style>(p.initial);
  const [palette, setPalette] = useState<Palette | null>(p.palette ?? null);
  const [fonts, setFonts] = useState<string[]>([]);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [plan, setPlan] = useState<AiPlan | null>(null);
  const run = useRef<AiRun | null>(null);
  useEffect(() => {
    void backend.listFonts().then(setFonts, () => {});
    return () => run.current?.cancel();
  }, []);

  const look = fullLook(draft);
  const bgImage = look.pageBackground;
  const colors = styleColors(draft, darkNow());
  const backdrop =
    bgImage.image && palette ? imageBackdrop(palette.average, colors.bg, bgImage.dim) : colors.bg;
  const ratio = styleContrast(colors, backdrop);
  const bodyOk = ratio.body >= MIN_CONTRAST;
  const headingsOk = ratio.headings >= MIN_LARGE_CONTRAST;

  const setLook = (patch: Style["look"]) => setDraft((d) => withLook(d, patch));
  const setBackground = (patch: Partial<PageBackground>) =>
    setLook({ pageBackground: { ...look.pageBackground, ...patch } });
  const setColor = (key: "mainBg" | "mainFg", value: string) =>
    setDraft((d) => {
      const l = fullLook(d);
      // A text colour here replaces a main text colour from Typography, so it shows.
      const textColors =
        key === "mainFg"
          ? { ...l.textColors, main: { on: false, light: "", dark: "" } }
          : undefined;
      return withLook(d, {
        appColors: { ...l.appColors, [key]: value },
        ...(textColors ? { textColors } : {}),
      });
    });

  const name = draft.name.trim();
  const lower = name.toLowerCase();
  const nameProblem = !name
    ? "Give the style a name."
    : BUILTIN_STYLES.some((s) => s.name.toLowerCase() === lower)
      ? `${name} is a style that comes with AXISNotes; pick another name.`
      : p.own.some((s) => s.name.toLowerCase() === lower && s.name !== p.editing)
        ? `You already have a style called ${name}.`
        : "";

  const readPalette = async (path: string) => {
    const url = backend.fileUrl(path);
    if (!url) throw new Error("Couldn't open the image.");
    const found = extractPalette(await loadImagePixels(url));
    setPalette(found);
    return found;
  };

  const chooseImage = async () => {
    setMessage("");
    setBusy("image");
    try {
      const source = await backend.pickImage();
      if (!source) return;
      const entry = await backend.importImage(source, STYLE_IMAGES_FOLDER);
      await useAppStore.getState().refreshTree();
      setBackground({ image: entry.path });
      await readPalette(entry.path);
      setMessage(`Added ${entry.name}. Its colors are below.`);
    } catch (e) {
      setMessage(errorMessage(e));
    } finally {
      setBusy("");
    }
  };

  // An image chosen earlier: read its colours when the editor opens.
  const image = bgImage.image;
  const hasPalette = palette !== null;
  useEffect(() => {
    const url = image && !hasPalette ? backend.fileUrl(image) : null;
    if (!url) return;
    let live = true;
    loadImagePixels(url).then(
      (px) => live && setPalette(extractPalette(px)),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [image, hasPalette]);

  const applyColors = (fontsFor: FontSuggestion | undefined) => {
    if (!palette) return;
    const s = styleFromPalette(draft.name, palette, fontsFor, bgImage.image);
    setDraft({
      ...s,
      look: { ...s.look, pageBackground: { ...look.pageBackground } },
    });
    setMessage("Used the image's colors and fonts.");
  };

  const askAgent = async () => {
    if (!bgImage.image) return;
    setMessage("");
    setBusy("agent");
    try {
      const url = backend.fileUrl(bgImage.image);
      if (!url) throw new Error("Couldn't open the image.");
      const data = await imageJpegBase64(url);
      if (!plan) {
        // First where the image would go, so it isn't sent before the user agrees.
        setPlan(await backend.aiPlan(styleAgentRequest(data, bgImage.image)));
        return;
      }
      const r = new AiRun();
      run.current = r;
      const { proposal, result } = await askForStyle(data, bgImage.image, r);
      const fresh = proposalStyle(proposal, bgImage.image);
      setDraft({
        ...fresh,
        name: draft.name || proposal.name,
        look: { ...fresh.look, pageBackground: { ...look.pageBackground } },
      });
      setPlan(null);
      setMessage(`${result.providerName} (${result.model}): ${proposal.description}`);
    } catch (e) {
      setPlan(null);
      if (!isCancelled(e)) setMessage(errorMessage(e));
    } finally {
      setBusy("");
    }
  };

  const fixContrast = () => {
    setDraft((d) => {
      const c = styleColors(d, darkNow());
      const back = bgImage.image && palette ? backdrop : c.bg;
      const l = fullLook(d);
      const patch: Style["look"] = {};
      if (contrastOf(c.fg, back) < MIN_CONTRAST) {
        patch.appColors = { ...l.appColors, mainFg: ensureContrast(c.fg, back) };
        patch.textColors = { ...l.textColors, main: { on: false, light: "", dark: "" } };
      }
      if (styleContrast(c, back).headings < MIN_LARGE_CONTRAST)
        patch.headingColor = ensureContrast(c.headings[0]!, back, MIN_LARGE_CONTRAST);
      return withLook(d, patch);
    });
  };

  const previewVars = pageStyleVars(draft, darkNow());
  const imageUrl = bgImage.image ? backend.fileUrl(bgImage.image) : null;
  if (imageUrl) {
    previewVars["--page-image"] = `url("${imageUrl.replace(/["\\\n\r]/g, "")}")`;
    previewVars["--page-dim"] = `${Math.round(bgImage.dim * 100)}%`;
    previewVars["--page-blur"] = `${bgImage.blur}px`;
  }
  const previewClass = [
    "style-preview page-styled",
    imageUrl && "page-image",
    bgImage.texture === "chalk" && "page-chalk",
  ]
    .filter(Boolean)
    .join(" ");
  const suggestions = palette ? suggestFonts(palette) : [];

  return (
    <form
      className="style-editor"
      aria-label={p.editing ? `Edit ${p.editing}` : "New style"}
      onSubmit={(e) => {
        e.preventDefault();
        if (!nameProblem) p.onSave({ ...draft, name });
      }}
    >
      <div className="style-editor-fields">
        <label>
          Name
          <input
            aria-label="Style name"
            value={draft.name}
            autoFocus
            onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
          />
        </label>
        <label>
          Based on
          <select
            aria-label="Based on theme"
            value={draft.theme}
            onChange={(e) => setDraft((d) => ({ ...d, theme: e.target.value }))}
          >
            {BUILTIN_THEMES.filter((t) => t !== "axis:translucent").map((t) => (
              <option key={t} value={t}>
                {THEME_INFO[t].label}
              </option>
            ))}
            {!(BUILTIN_THEMES as readonly string[]).includes(draft.theme) && (
              <option value={draft.theme}>{draft.theme}</option>
            )}
          </select>
        </label>
        <fieldset>
          <legend>Page</legend>
          <label className="style-color">
            Background
            <input
              type="color"
              aria-label="Page color"
              value={colors.bg}
              onChange={(e) => setColor("mainBg", e.target.value)}
            />
          </label>
          <label className="style-color">
            Text
            <input
              type="color"
              aria-label="Text color"
              value={colors.fg}
              onChange={(e) => setColor("mainFg", e.target.value)}
            />
          </label>
        </fieldset>
        <fieldset>
          <legend>Body text</legend>
          <label>
            Font
            <FontSelect
              label="Body font"
              fonts={fonts}
              value={look.noteFont}
              defaultLabel="Default"
              onChange={(noteFont) => setLook({ noteFont })}
            />
          </label>
          <label>
            Size
            <span className="range-control">
              <input
                type="range"
                aria-label="Body size"
                min={NOTE_FONT_SIZES.min}
                max={NOTE_FONT_SIZES.max}
                value={look.noteFontSize}
                onChange={(e) => setLook({ noteFontSize: Number(e.target.value) })}
              />
              <span className="muted">{look.noteFontSize} px</span>
            </span>
          </label>
        </fieldset>
        <fieldset>
          <legend>Headings</legend>
          <label>
            Font
            <FontSelect
              label="Heading font"
              fonts={fonts}
              value={look.headingFont}
              defaultLabel="Same as body"
              onChange={(headingFont) => setLook({ headingFont })}
            />
          </label>
          <label>
            Size
            <span className="range-control">
              <input
                type="range"
                aria-label="Heading size"
                min={HEADING_SCALE.min}
                max={HEADING_SCALE.max}
                step={HEADING_SCALE.step}
                value={look.headingScale}
                onChange={(e) => setLook({ headingScale: Number(e.target.value) })}
              />
              <span className="muted">{Math.round(look.headingScale * 100)}%</span>
            </span>
          </label>
          <label className="style-color">
            Color
            <input
              type="color"
              aria-label="Heading color"
              value={normalHex(look.headingColor) || colors.headings[0]!}
              onChange={(e) => setLook({ headingColor: e.target.value })}
            />
            {look.headingColor && (
              <button type="button" onClick={() => setLook({ headingColor: "" })}>
                Theme's
              </button>
            )}
          </label>
        </fieldset>
        <fieldset>
          <legend>Behind the text</legend>
          <div className="style-image-row">
            <button type="button" disabled={busy !== ""} onClick={() => void chooseImage()}>
              <ImagePlus size={ICON} aria-hidden="true" />
              {bgImage.image ? "Change image…" : "Choose image…"}
            </button>
            {bgImage.image && (
              <button
                type="button"
                aria-label="Remove image"
                title="Remove image (the file stays in the vault)"
                onClick={() => {
                  setBackground({ image: "" });
                  setPalette(null);
                  setPlan(null);
                }}
              >
                <Trash2 size={ICON} aria-hidden="true" />
              </button>
            )}
            {bgImage.image && <span className="muted style-image-name">{bgImage.image}</span>}
          </div>
          {bgImage.image && (
            <>
              <label>
                Dim
                <span className="range-control">
                  <input
                    type="range"
                    aria-label="Dim image"
                    min={PAGE_DIM.min}
                    max={PAGE_DIM.max}
                    step={PAGE_DIM.step}
                    value={bgImage.dim}
                    onChange={(e) => setBackground({ dim: Number(e.target.value) })}
                  />
                  <span className="muted">{Math.round(bgImage.dim * 100)}%</span>
                </span>
              </label>
              <label>
                Blur
                <span className="range-control">
                  <input
                    type="range"
                    aria-label="Blur image"
                    min={PAGE_BLUR.min}
                    max={PAGE_BLUR.max}
                    step={PAGE_BLUR.step}
                    value={bgImage.blur}
                    onChange={(e) => setBackground({ blur: Number(e.target.value) })}
                  />
                  <span className="muted">{bgImage.blur} px</span>
                </span>
              </label>
            </>
          )}
          <label className="style-check">
            <input
              type="checkbox"
              aria-label="Chalk texture"
              checked={bgImage.texture === "chalk"}
              onChange={(e) => setBackground({ texture: e.target.checked ? "chalk" : "" })}
            />
            Chalk dust texture
          </label>
        </fieldset>
        {palette && (
          <fieldset className="style-palette">
            <legend>From the image</legend>
            <div className="style-swatches" aria-label="Image colors">
              {(
                [
                  ["Background", palette.background],
                  ["Text", palette.text],
                  ["Accent", palette.accent],
                ] as const
              ).map(([label, hex]) => (
                <span key={label} className="style-swatch" title={`${label} ${hex}`}>
                  <span style={{ background: hex }} aria-hidden="true" />
                  {label}
                </span>
              ))}
            </div>
            <div className="style-suggestions">
              {suggestions.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  style={{ fontFamily: `"${f.body}", var(--font-ui)` }}
                  onClick={() => applyColors(f)}
                >
                  Use colors + {f.label}
                </button>
              ))}
            </div>
            <div className="style-agent">
              {plan ? (
                <>
                  <span className="muted" role="status">
                    Sends the image to {plan.providerName} · {plan.model}
                    {plan.local ? " (on this computer)" : ""}.
                  </span>
                  <button type="button" disabled={busy !== ""} onClick={() => void askAgent()}>
                    {busy === "agent" ? "Asking…" : "Send"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      run.current?.cancel();
                      setPlan(null);
                    }}
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <button type="button" disabled={busy !== ""} onClick={() => void askAgent()}>
                  <Sparkles size={ICON} aria-hidden="true" />
                  {busy === "agent" ? "Checking…" : "Ask the Agent to suggest a style…"}
                </button>
              )}
            </div>
          </fieldset>
        )}
      </div>
      <div className="style-editor-side">
        <div
          className={previewClass}
          style={previewVars as CSSProperties}
          aria-label="Preview"
          role="img"
        >
          <div className="style-preview-page">
            <div className="style-preview-h1">Ideal gases</div>
            <p>
              Pressure times volume is <strong>nRT</strong>, the <em>ideal gas law</em>.
            </p>
            <div className="style-preview-h2">Kinetic theory</div>
            <p>Molecules move fast and collide elastically with the walls.</p>
          </div>
        </div>
        <p
          className={bodyOk && headingsOk ? "style-contrast ok" : "style-contrast warn"}
          role="status"
        >
          {bodyOk && headingsOk ? (
            <Check size={ICON} aria-hidden="true" />
          ) : (
            <AlertTriangle size={ICON} aria-hidden="true" />
          )}
          Text {ratio.body.toFixed(1)}:1, headings {ratio.headings.toFixed(1)}:1.{" "}
          {bodyOk && headingsOk
            ? "Easy to read (WCAG AA)."
            : `Below WCAG AA (${bodyOk ? "" : `text needs ${MIN_CONTRAST}:1`}${
                !bodyOk && !headingsOk ? ", " : ""
              }${headingsOk ? "" : `headings ${MIN_LARGE_CONTRAST}:1`}).`}
          {!(bodyOk && headingsOk) && (
            <button type="button" onClick={fixContrast}>
              Fix
            </button>
          )}
        </p>
        {message && (
          <p className="settings-hint muted" role="status">
            {message}
          </p>
        )}
        {nameProblem && name && <p className="settings-hint style-name-problem">{nameProblem}</p>}
        <div className="style-editor-actions">
          <button type="submit" className="primary" disabled={nameProblem !== ""}>
            Save style
          </button>
          <button type="button" onClick={p.onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </form>
  );
}

function contrastOf(a: string, b: string) {
  return styleContrast({ bg: b, fg: a, headings: [a] }, b).body;
}
