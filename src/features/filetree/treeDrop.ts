import { PATH_MIME, PATHS_MIME } from "../../lib/fileKinds";

// Dropping files from the tree onto something outside it: a note, a board, a canvas, a
// heatmap (T-349). The tree drags with pointer events (the desktop webview swallows HTML
// drag and drop on Windows), which none of those listen to, so files dragged there did
// nothing. This tells the element under the pointer with the drag events it knows.

export class TreeDrop {
  private target: Element | null = null;
  private accepted = false;
  private readonly data: DataTransfer | null;

  constructor(
    paths: readonly string[],
    /** The tree itself: drops in it move files. */
    private readonly tree: () => Element | null,
  ) {
    this.data = typeof DataTransfer === "undefined" ? null : new DataTransfer();
    this.data?.setData(PATH_MIME, paths[0] ?? "");
    this.data?.setData(PATHS_MIME, JSON.stringify(paths));
  }

  private send(type: "dragover" | "dragleave" | "drop", el: Element, x: number, y: number) {
    return !el.dispatchEvent(
      new DragEvent(type, {
        bubbles: true,
        cancelable: type !== "dragleave",
        composed: true,
        clientX: x,
        clientY: y,
        dataTransfer: this.data,
      }),
    );
  }

  /** The pointer is at (x, y): whether what is there takes the files. */
  over(x: number, y: number): boolean {
    if (!this.data) return false;
    const el = document.elementFromPoint(x, y);
    const target = el && !this.tree()?.contains(el) ? el : null;
    if (this.target && target !== this.target && this.accepted)
      this.send("dragleave", this.target, x, y);
    this.target = target;
    this.accepted = !!target && this.send("dragover", target, x, y);
    return this.accepted;
  }

  /** Released at (x, y): hand the files over, if they are wanted there. */
  drop(x: number, y: number): boolean {
    if (!this.over(x, y) || !this.target) return false;
    const target = this.target;
    this.target = null;
    this.send("drop", target, x, y);
    return true;
  }

  cancel() {
    if (this.target && this.accepted) this.send("dragleave", this.target, 0, 0);
    this.target = null;
  }
}

/** The files a tree drop carries (all of them, when several rows were dragged). */
export function droppedPaths(data: DataTransfer | null): string[] {
  const first = data?.getData(PATH_MIME);
  if (!data || !first) return [];
  try {
    const all = JSON.parse(data.getData(PATHS_MIME) || "[]") as unknown;
    if (Array.isArray(all) && all.length && all.every((p) => typeof p === "string")) return all;
  } catch {
    // Only the one path.
  }
  return [first];
}
