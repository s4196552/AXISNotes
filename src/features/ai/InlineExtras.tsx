import { createElement, useEffect, useLayoutEffect, useRef, useState } from "react";
import { backend } from "../../ipc";
import { loadKatex } from "../editor/math";
import { loadAllIcons, lucideFor } from "../icons/iconSet";

// Formulas and icons inside a line of text, for Markdown drawn without an editor.

/** A formula, set by KaTeX; its source shows until that has loaded. */
export function InlineMath({ tex }: { tex: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    let gone = false;
    const el = ref.current!;
    void loadKatex().then(
      (k) => {
        // Invalid TeX shows its source in KaTeX's error color.
        if (!gone) k.render(tex, el, { throwOnError: false, output: "htmlAndMathml" });
      },
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [tex]);
  // KaTeX owns what is inside: a new formula gets a new element.
  return <span key={tex} ref={ref} role="math" aria-label={tex} title={tex} />;
}

/** `![Rocket](<lucide:Rocket>)`: an icon as big as the text. */
export function InlineIcon({ target, label }: { target: string; label: string }) {
  const lucide = target.startsWith("lucide:");
  const [, loaded] = useState(false);
  const icon = lucide ? lucideFor(target) : null;
  const missing = lucide && !icon;
  useEffect(() => {
    if (!missing) return;
    let gone = false;
    void loadAllIcons().then(
      () => !gone && loaded(true),
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [missing]);
  const url = lucide ? null : backend.fileUrl(target);
  return (
    <span className="cm-inline-note-icon answer-icon" role="img" aria-label={label} title={label}>
      {icon ? (
        createElement(icon, { size: "1em", "aria-hidden": true })
      ) : url ? (
        <img src={url} alt="" draggable={false} />
      ) : (
        label
      )}
    </span>
  );
}
