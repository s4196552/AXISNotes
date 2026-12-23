// Styling a whole cell's Markdown from the toolbar or a shortcut (T-354).

/** The part of a line that says what it is (heading, list item, checkbox, quote), and the rest. */
const LINE = /^(\s*(?:#{1,6} |> |(?:[-*+]|\d+[.)]) (?:\[[ xX]\] )?)?)(.*)$/;
const TASK = /^(\s*)[-*+] \[[ xX]\] ?/;

const split = (line: string): [string, string] => {
  const m = LINE.exec(line)!;
  return [m[1]!, m[2]!];
};

function isMarked(body: string, mark: "**" | "*"): boolean {
  if (body.length <= mark.length * 2) return false;
  const stars = Math.min(/^\**/.exec(body)![0].length, /\**$/.exec(body)![0].length);
  return mark === "**" ? stars >= 2 : stars === 1 || stars >= 3;
}

/** Bold or italic on, or off when every line already has it. */
export function toggleMark(text: string, mark: "**" | "*"): string {
  const lines = text.split("\n").map(split);
  const filled = lines.filter(([, body]) => body.trim());
  if (!filled.length) return text;
  const off = filled.every(([, body]) => isMarked(body, mark));
  return lines
    .map(([head, body]) => {
      if (!body.trim() || (!off && isMarked(body, mark))) return head + body;
      return off ? head + body.slice(mark.length, -mark.length) : `${head}${mark}${body}${mark}`;
    })
    .join("\n");
}

/** Heading size of the first line: 0 for plain text. */
export const headingLevel = (text: string) => /^(#{1,6}) /.exec(text)?.[1]!.length ?? 0;

/** Plain text, then a big, a medium and a small heading, then plain text again. */
export function cycleHeading(text: string): string {
  const level = headingLevel(text);
  const next = level >= 3 ? 0 : level + 1;
  return (next ? `${"#".repeat(next)} ` : "") + text.replace(/^#{1,6} /, "");
}

/** A checkbox on every line, or none when they all have one. */
export function toggleTasks(text: string): string {
  const lines = text.split("\n");
  const off = lines.every((l) => !l.trim() || TASK.test(l));
  return lines
    .map((l) => {
      if (!l.trim()) return l;
      if (off) return l.replace(TASK, "$1");
      return TASK.test(l) ? l : l.replace(/^(\s*)(?:[-*+] )?/, "$1- [ ] ");
    })
    .join("\n");
}

/** Tick or untick the `n`th checkbox in a cell's text. */
export function checkTask(text: string, n: number): string {
  let i = 0;
  return text.replace(/^(\s*(?:[-*+]|\d+[.)]) \[)([ xX])(?=\])/gm, (all, head: string, mark) =>
    i++ === n ? head + (mark === " " ? "x" : " ") : all,
  );
}

const labels = new Map<string, string>();
/** The words of a cell without their Markdown marks, for painting them very small. */
export function plainLabel(text: string): string {
  let out = labels.get(text);
  if (out === undefined) {
    out = text
      .replace(/^\s*(?:#{1,6} |> |[-*+] (?:\[[ xX]\] )?)/gm, "")
      .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\*\*|==|~~|`/g, "")
      .replace(/\*(\S)/g, "$1")
      .replace(/(\S)\*/g, "$1");
    if (labels.size > 20_000) labels.clear();
    labels.set(text, out);
  }
  return out;
}
