import { forwardRef } from "react";
import { Circle, type LucideIcon, type LucideProps } from "lucide-react";
import { type CodeColor, codeColorClass } from "./codeColors";

// The text colours in the note's menus: their names and a dot of each.

export const COLOR_NAMES: Record<CodeColor, string> = {
  green: "Green",
  yellow: "Yellow",
  orange: "Orange",
  red: "Red",
  violet: "Violet",
  blue: "Blue",
};

/** A filled dot in a text colour, as a menu icon. */
const swatches = new Map<CodeColor, LucideIcon>();
export function swatch(color: CodeColor): LucideIcon {
  let icon = swatches.get(color);
  if (!icon) {
    icon = forwardRef<SVGSVGElement, LucideProps>(function Swatch(props, ref) {
      return (
        <Circle
          ref={ref}
          {...props}
          fill="currentColor"
          className={`${props.className ?? ""} ${codeColorClass(color)}`}
        />
      );
    }) as LucideIcon;
    swatches.set(color, icon);
  }
  return icon;
}
