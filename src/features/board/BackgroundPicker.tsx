import { type CSSProperties, useEffect, useRef } from "react";
import { autoText } from "../../app/appColors";
import { type Pattern, PATTERNS } from "../../lib/board";
import { backdrop, BACKGROUNDS, PAGES, PATTERN_NAMES } from "./background";
import "../icons/icons.css";

/** A small picture of a background; without a colour of its own it has the theme's. */
const preview = (color?: string, pattern?: Pattern): CSSProperties => ({
  ...(color && ({ "--fg": autoText(color), backgroundColor: color } as CSSProperties)),
  // Chalk's tile is big: smaller, so its patches show.
  ...backdrop(pattern, false, { x: 0, y: 0, zoom: pattern === "chalk" ? 0.09 : 0.4 }),
});

/** Pick the freeform's background: a ready-made page, or any colour with any pattern. */
export function BackgroundPicker(props: {
  value: string | undefined;
  pattern: Pattern | undefined;
  /** `live` while a color is being dragged through: one change to undo. */
  onChange(color: string | undefined, live?: boolean): void;
  onPattern(pattern: Pattern | undefined): void;
  onPage(color: string | undefined, pattern: Pattern | undefined): void;
  onClose(): void;
}) {
  const { value, pattern, onChange, onPattern, onPage, onClose } = props;
  const ref = useRef<HTMLDivElement>(null);
  const custom = value && !BACKGROUNDS.some((b) => b.color === value) ? value : null;
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("[aria-checked=true], input")?.focus();
  }, []);
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      const t = e.target as Element;
      if (!ref.current?.contains(t) && !t.closest("[data-opens-background]")) onClose();
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [onClose]);
  return (
    <div
      ref={ref}
      className="board-panel board-background"
      role="dialog"
      aria-label="Background"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onClose();
      }}
    >
      <div className="board-panel-head">
        <strong>Background</strong>
      </div>
      <div className="board-pages" role="radiogroup" aria-label="Ready-made backgrounds">
        {PAGES.map((p) => (
          <button
            key={p.label}
            type="button"
            role="radio"
            aria-checked={value === p.color && pattern === p.pattern}
            onClick={() => onPage(p.color, p.pattern)}
          >
            <span className="board-page-preview" style={preview(p.color, p.pattern)}>
              Aa
            </span>
            {p.label}
          </button>
        ))}
      </div>
      <div className="board-panel-label">Color</div>
      <div className="icon-colors" role="radiogroup" aria-label="Background color">
        <button
          type="button"
          role="radio"
          aria-checked={!value}
          aria-label="Theme color"
          title="Theme color"
          className="icon-swatch board-background-none"
          onClick={() => onChange(undefined)}
        />
        {BACKGROUNDS.map((b) => (
          <button
            key={b.color}
            type="button"
            role="radio"
            aria-checked={value === b.color}
            aria-label={b.label}
            title={b.label}
            className="icon-swatch"
            style={{ background: b.color }}
            onClick={() => onChange(b.color)}
          />
        ))}
        <label
          className={`icon-swatch icon-custom-color${custom ? " chosen" : ""}`}
          title="Any color"
          style={custom ? { background: custom } : undefined}
        >
          <input
            type="color"
            aria-label="Any background color"
            value={value ?? "#ffffff"}
            onChange={(e) => onChange(e.target.value, true)}
          />
        </label>
      </div>
      <div className="board-panel-label">Pattern</div>
      <div className="board-patterns" role="radiogroup" aria-label="Pattern">
        {([undefined, ...PATTERNS] as const).map((p) => (
          <button
            key={p ?? "none"}
            type="button"
            role="radio"
            aria-checked={pattern === p}
            onClick={() => onPattern(p)}
          >
            {p ? PATTERN_NAMES[p] : "None"}
          </button>
        ))}
      </div>
    </div>
  );
}
