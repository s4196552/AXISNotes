import { useEffect, useRef } from "react";
import { BACKGROUNDS } from "./background";
import "../icons/icons.css";

/** Pick the freeform's background: the theme's, one of the presets, or any colour. */
export function BackgroundPicker(props: {
  value: string | undefined;
  /** `live` while a color is being dragged through: one change to undo. */
  onChange(color: string | undefined, live?: boolean): void;
  onClose(): void;
}) {
  const { value, onChange, onClose } = props;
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
      aria-label="Background color"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onClose();
      }}
    >
      <div className="board-panel-head">
        <strong>Background color</strong>
      </div>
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
    </div>
  );
}
