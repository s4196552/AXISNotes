import { type Box, type DropLine, lineBeside, staysPut } from "./dragPlan";

export type { DropLine } from "./dragPlan";

// How every in-app drag looks (T-310, restyled after Notion in T-314). The item stays in
// its place, faded, while a translucent copy of it follows the pointer; a thin blue line
// shows exactly where it will land (between rows of a list, or upright beside an item of a
// row such as the tabs or the ribbon). Nothing around it moves while dragging. A drop
// settles at once, with no animation; Escape cancels. Near the edge of a scrolling area the
// area scrolls.
//
// It works on the DOM alone, so React-rendered lists, the file tree and the editor can all
// use it. On pointermove it only stores the pointer: the copy moves once per frame, and the
// line is measured only when the place it marks changes (or something scrolls).

/** Where a dragged item would land: next to `el`, one of the items of a list. */
export interface DropSlot {
  el: Element;
  after: boolean;
}

export interface DragPreviewOptions {
  /** Selector for the items of the list the slot element belongs to: the line runs across
   *  their flow and sits in the space between two of them. Without one, the line follows
   *  the slot element's own shape. */
  items?: string;
  /** How many things are being dragged (a badge on the copy when more than one). */
  count?: number;
  /** Elements to copy into the dragged copy, instead of the source (e.g. editor lines). */
  ghostOf?: HTMLElement[];
  /** Fade the source in place while dragging (default true; the editor fades its lines). */
  hideSource?: boolean;
  /** Largest size (px) the copy shows at; a bigger item shrinks to fit. */
  maxWidth?: number;
  maxHeight?: number;
  /** Scroll the area under the pointer when it nears an edge (default true). */
  autoScroll?: boolean;
}

export interface DragPreview {
  /** The pointer moved. */
  move(x: number, y: number): void;
  /** Where the item would land now (null: nowhere, or into something the surface marks). */
  slot(slot: DropSlot | null): void;
  /** Show the drop line at a place of the caller's choosing (null: hide it). */
  line(line: DropLine | null): void;
  /** The drag ended: dropped where `slot` last said (or into something), or cancelled. */
  end(dropped: boolean): void;
  /** Tear everything down at once. */
  dispose(): void;
}

/** The copy grows to this much of its size when picked up. */
const LIFT = 1.02;
/** Copy at most this many elements' styles into the dragged copy. */
const STYLED_MAX = 300;
/** Wait at most this long (ms) for the app to show the new order before unfading. */
const COMMIT_WAIT = 600;
/** Auto-scroll: how near an edge (px) it starts, and its fastest speed (px per frame). */
const EDGE = 40;
const SCROLL_MAX = 16;

const reducedMotion = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The element's zoom on screen: viewport pixels per CSS pixel (CSS `zoom` on an area). */
function zoomOf(el: HTMLElement): number {
  const w = el.offsetWidth;
  const r = el.getBoundingClientRect().width;
  return w > 0 && r > 0 ? r / w : 1;
}

const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
};

/** A copy of `src` that looks the same outside its place in the page: every element's
 *  computed style is written onto the copy (up to STYLED_MAX of them). */
function styledClone(src: HTMLElement): HTMLElement {
  const copy = src.cloneNode(true) as HTMLElement;
  const from = [src, ...src.querySelectorAll<Element>("*")];
  const to = [copy, ...copy.querySelectorAll<Element>("*")];
  const n = Math.min(from.length, to.length, STYLED_MAX);
  for (let i = 0; i < n; i++) {
    const cs = getComputedStyle(from[i]!);
    let text = "";
    for (let j = 0; j < cs.length; j++) {
      const p = cs[j]!;
      text += `${p}:${cs.getPropertyValue(p)};`;
    }
    (to[i] as HTMLElement).style.cssText = `${text}animation:none;transition:none;`;
  }
  // The copy is only a picture: the pointer passes through it to what is under it (a copied
  // `pointer-events: auto` would catch it), and no lookup by role, id or data finds it.
  for (const el of to) {
    (el as HTMLElement).style.pointerEvents = "none";
    for (const { name } of [...el.attributes]) {
      if (/^(id|tabindex|role|aria-.*|data-.*)$/.test(name)) el.removeAttribute(name);
    }
  }
  // Canvases copy empty: draw what the original shows.
  const canvases = src.querySelectorAll("canvas");
  copy.querySelectorAll("canvas").forEach((c, i) => {
    try {
      c.getContext("2d")?.drawImage(canvases[i]!, 0, 0);
    } catch {
      // A tainted or WebGL canvas stays blank.
    }
  });
  return copy;
}

/** The translucent copy that follows the pointer. */
class Ghost {
  readonly el = document.createElement("div");
  private readonly body = document.createElement("div");
  private x: number;
  private y: number;
  private frame = 0;

  constructor(sources: HTMLElement[], x: number, y: number, opts: DragPreviewOptions) {
    const rects = sources.map((s) => s.getBoundingClientRect());
    const left = Math.min(...rects.map((r) => r.left));
    const top = Math.min(...rects.map((r) => r.top));
    const width = Math.max(...rects.map((r) => r.right)) - left;
    const height = Math.max(...rects.map((r) => r.bottom)) - top;
    const zoom = zoomOf(sources[0]!);
    this.x = x;
    this.y = y;
    const fit = Math.min(
      1,
      (opts.maxWidth ?? 420) / Math.max(1, width),
      (opts.maxHeight ?? 260) / Math.max(1, height),
    );

    this.el.className = "drag-ghost";
    this.el.setAttribute("aria-hidden", "true");
    this.body.className = "drag-ghost-body";
    this.body.style.width = `${width / zoom}px`;
    this.body.style.height = `${height / zoom}px`;
    if (sources.length === 1) {
      this.body.style.borderRadius = getComputedStyle(sources[0]!).borderRadius;
    }
    sources.forEach((s, i) => {
      const copy = styledClone(s);
      const r = rects[i]!;
      Object.assign(copy.style, {
        position: "absolute",
        left: `${(r.left - left) / zoom}px`,
        top: `${(r.top - top) / zoom}px`,
        width: `${s.offsetWidth}px`,
        height: `${s.offsetHeight}px`,
        boxSizing: "border-box",
        margin: "0",
        translate: "none",
        transform: "none",
        rotate: "none",
        scale: "none",
        opacity: "1",
        visibility: "visible",
        zoom: "1",
        pointerEvents: "none",
      });
      this.body.append(copy);
    });
    this.el.append(this.body);
    if ((opts.count ?? 1) > 1) {
      const badge = document.createElement("span");
      badge.className = "drag-ghost-count";
      badge.textContent = String(opts.count);
      this.el.append(badge);
    }
    // Held where it was grabbed: the copy sits under the pointer as the item sat under it,
    // and shrinks or grows about that point.
    const offX = x - left;
    const offY = y - top;
    this.body.style.transformOrigin = `${offX / zoom}px ${offY / zoom}px`;
    this.body.style.translate = `${-offX / zoom}px ${-offY / zoom}px`;
    this.body.style.setProperty("--rest", `scale(${zoom * fit})`);
    this.body.style.setProperty("--lift", `scale(${zoom * fit * LIFT})`);
    document.body.append(this.el);
    this.place();
    if (reducedMotion()) this.el.classList.add("lifted");
    else requestAnimationFrame(() => this.el.classList.add("lifted"));
  }

  private place = () => {
    this.frame = 0;
    this.el.style.translate = `${this.x}px ${this.y}px`;
  };

  /** Follow the pointer: one write per frame, however many moves come in. */
  move(x: number, y: number) {
    this.x = x;
    this.y = y;
    if (!this.frame) this.frame = requestAnimationFrame(this.place);
  }

  /** Cancelled: fade away where it is (gone at once with reduced motion). */
  fadeOut() {
    cancelAnimationFrame(this.frame);
    if (reducedMotion()) {
      this.remove();
      return;
    }
    this.el.classList.add("vanish");
    setTimeout(() => this.remove(), 120);
  }

  remove() {
    cancelAnimationFrame(this.frame);
    this.el.remove();
  }
}

/** Is `el` an area that scrolls along y (or x)? */
function scrolls(el: Element, axis: "x" | "y"): boolean {
  const cs = getComputedStyle(el);
  const overflow = axis === "y" ? cs.overflowY : cs.overflowX;
  if (!/auto|scroll|overlay/.test(overflow)) return false;
  return axis === "y" ? el.scrollHeight > el.clientHeight : el.scrollWidth > el.clientWidth;
}

/** Scrolls the area under the pointer while it is held near one of its edges. */
class AutoScroll {
  private x = 0;
  private y = 0;
  private hit: Element | null = null;
  private chain: { el: Element; x: boolean; y: boolean }[] = [];
  /** Which elements scroll, looked up once per drag. */
  private readonly known = new WeakMap<Element, { x: boolean; y: boolean }>();
  private frame = 0;
  private last = 0;

  move(x: number, y: number) {
    this.x = x;
    this.y = y;
    const hit = document.elementFromPoint?.(x, y) ?? null;
    if (hit !== this.hit) {
      this.hit = hit;
      // The areas that can scroll, nearest first (looked up when the pointer enters a new
      // element only, never every frame).
      this.chain = [];
      for (let el = hit; el && el !== document.documentElement; el = el.parentElement) {
        let can = this.known.get(el);
        if (!can) {
          can = { x: scrolls(el, "x"), y: scrolls(el, "y") };
          this.known.set(el, can);
        }
        if (can.x || can.y) this.chain.push({ el, ...can });
      }
    }
    if (!this.frame && this.chain.length) this.frame = requestAnimationFrame(this.tick);
  }

  /** How fast (px per frame) to scroll along one axis: toward the edge the pointer is near. */
  private speed(pos: number, start: number, end: number): number {
    const edge = Math.min(EDGE, (end - start) / 4);
    if (pos < start + edge) return -SCROLL_MAX * Math.min(1, (start + edge - pos) / edge);
    if (pos > end - edge) return SCROLL_MAX * Math.min(1, (pos - (end - edge)) / edge);
    return 0;
  }

  private tick = (time: number) => {
    this.frame = 0;
    // Steady whatever the frame rate: speeds are per 60 fps frame.
    const step = this.last ? Math.min(2, (time - this.last) / 16.7) : 1;
    for (const { el, x, y } of this.chain) {
      const r = el.getBoundingClientRect();
      const dy = y ? this.speed(this.y, r.top, r.bottom) : 0;
      const dx = x ? this.speed(this.x, r.left, r.right) : 0;
      const canY =
        (dy < 0 && el.scrollTop > 0) ||
        (dy > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1);
      const canX =
        (dx < 0 && el.scrollLeft > 0) ||
        (dx > 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
      if (!canY && !canX) continue;
      el.scrollBy(canX ? dx * step : 0, canY ? dy * step : 0);
      this.last = time;
      this.frame = requestAnimationFrame(this.tick);
      return;
    }
    this.last = 0;
  };

  stop() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }
}

let active: Preview | null = null;

class Preview implements DragPreview {
  private readonly ghost: Ghost;
  private readonly scroller: AutoScroll | null;
  private marker: HTMLDivElement | null = null;
  private current: DropSlot | null = null;
  private redraw = 0;
  private done = false;
  private cleanup: (() => void)[] = [];

  constructor(
    private readonly source: HTMLElement,
    x: number,
    y: number,
    private readonly opts: DragPreviewOptions,
  ) {
    this.ghost = new Ghost(opts.ghostOf?.length ? opts.ghostOf : [source], x, y, opts);
    if (opts.hideSource !== false) source.setAttribute("data-drag-source", "");
    this.scroller = opts.autoScroll === false ? null : new AutoScroll();
    // A scroll moves what the line marks: measure it again (once per frame).
    const onScroll = () => {
      if (!this.current || this.redraw) return;
      this.redraw = requestAnimationFrame(() => {
        this.redraw = 0;
        if (this.current && !this.done) this.line(this.lineFor(this.current));
      });
    };
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    this.cleanup.push(() => {
      window.removeEventListener("scroll", onScroll, true);
      cancelAnimationFrame(this.redraw);
      this.scroller?.stop();
    });
  }

  move(x: number, y: number) {
    if (this.done) return;
    this.ghost.move(x, y);
    this.scroller?.move(x, y);
  }

  /** The visible items directly inside `parent`, in order. */
  private itemsIn(parent: Element | null): HTMLElement[] {
    const sel = this.opts.items;
    if (!sel || !parent) return [];
    return [...parent.children].filter(
      (c): c is HTMLElement =>
        c instanceof HTMLElement && c.matches(sel) && c.getClientRects().length > 0,
    );
  }

  /** The line for a drop beside `slot.el`, among its list's items. */
  private lineFor(slot: DropSlot): DropLine | null {
    if (!slot.el.isConnected) return null;
    const list = this.itemsIn(slot.el.parentElement);
    const index = list.indexOf(slot.el as HTMLElement);
    // Only the item and its neighbours matter for where the line goes: measure just those.
    const line =
      index < 0
        ? lineBeside([boxOf(slot.el)], 0, slot.after)
        : lineBeside(
            list.slice(Math.max(0, index - 1), index + 2).map(boxOf),
            index > 0 ? 1 : 0,
            slot.after,
          );
    // An item may start the line further in with `--drop-indent` (a nested file tree row:
    // the line starts where its name does).
    const indent = parseFloat(getComputedStyle(slot.el).getPropertyValue("--drop-indent"));
    if (!line.vertical && indent > 0 && slot.el instanceof HTMLElement) {
      const px = Math.min(indent * zoomOf(slot.el), line.length / 2);
      line.left += px;
      line.length -= px;
    }
    return line;
  }

  slot(slot: DropSlot | null) {
    if (this.done) return;
    const same =
      slot && this.current && slot.el === this.current.el && slot.after === this.current.after;
    if (same || (!slot && !this.current)) return;
    this.current = slot;
    this.line(slot ? this.lineFor(slot) : null);
  }

  line(line: DropLine | null) {
    if (this.done && line) return;
    document.body.classList.toggle("drag-lined", !!line);
    if (!line) {
      this.marker?.classList.remove("shown");
      return;
    }
    if (!this.marker) {
      this.marker = document.createElement("div");
      this.marker.className = "drag-line";
      this.marker.setAttribute("aria-hidden", "true");
      document.body.append(this.marker);
    }
    const el = this.marker;
    el.classList.toggle("vertical", line.vertical);
    el.style.translate = `${Math.round(line.left)}px ${Math.round(line.top)}px`;
    el.style.width = line.vertical ? "" : `${Math.round(line.length)}px`;
    el.style.height = line.vertical ? `${Math.round(line.length)}px` : "";
    el.classList.add("shown");
  }

  /** Dropping at the slot would leave the list as it is. */
  private staysPut(): boolean {
    const slot = this.current;
    if (!slot) return false;
    if (slot.el === this.source) return true;
    if (slot.el.parentElement !== this.source.parentElement) return false;
    const list = this.itemsIn(this.source.parentElement);
    return staysPut(list.indexOf(this.source), list.indexOf(slot.el as HTMLElement), slot.after);
  }

  end(dropped: boolean) {
    if (this.done) return;
    this.done = true;
    const unchanged = !dropped || this.staysPut();
    this.cleanup.forEach((f) => f());
    this.cleanup = [];
    this.line(null);
    this.marker?.remove();
    this.marker = null;
    if (!dropped) {
      this.ghost.fadeOut();
      this.reveal();
      this.finish();
      return;
    }
    // Dropped: the copy is gone at once. The item stays faded until the app shows it in
    // its new place, so it never flashes back at full strength where it was.
    this.ghost.remove();
    if (unchanged || this.opts.hideSource === false) {
      this.reveal();
      this.finish();
      return;
    }
    const parent = this.source.parentElement;
    const before = this.itemsIn(parent);
    const settled = () => {
      if (!this.source.isConnected || this.source.parentElement !== parent) return true;
      // The order of the items that were there changed (an item only coming or going, such
      // as a drop zone shown while dragging, doesn't count).
      const now = this.itemsIn(parent).filter((el) => before.includes(el));
      const was = before.filter((el) => now.includes(el));
      return now.some((el, i) => el !== was[i]);
    };
    const commit = () => {
      observer.disconnect();
      clearTimeout(timer);
      this.reveal();
      this.finish();
    };
    const observer = new MutationObserver(() => {
      if (settled()) commit();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    const timer = setTimeout(commit, COMMIT_WAIT);
    this.cleanup.push(() => {
      observer.disconnect();
      clearTimeout(timer);
    });
  }

  /** Unfade the source at once (no fade back in: it is already where it lands). */
  private reveal() {
    if (this.opts.hideSource === false) return;
    const s = this.source;
    if (!s.hasAttribute("data-drag-source")) return;
    const transition = s.style.transition;
    s.style.transition = "none";
    s.removeAttribute("data-drag-source");
    void s.offsetWidth;
    s.style.transition = transition;
  }

  private finish() {
    document.body.classList.remove("drag-lined");
    if (active === this) active = null;
  }

  dispose() {
    this.done = true;
    this.cleanup.forEach((f) => f());
    this.cleanup = [];
    this.ghost.remove();
    this.marker?.remove();
    this.marker = null;
    this.reveal();
    this.finish();
  }
}

/**
 * Start showing a drag of `source`, picked up with the pointer at x, y. A drag still
 * settling from before finishes at once.
 */
export function startDragPreview(
  source: HTMLElement,
  x: number,
  y: number,
  opts: DragPreviewOptions = {},
): DragPreview {
  active?.dispose();
  const preview = new Preview(source, x, y, opts);
  active = preview;
  return preview;
}
