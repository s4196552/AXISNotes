import { type Box, planShift } from "./dragPlan";

// How every in-app drag looks (T-310). What is being moved is lifted off the page as a copy
// that follows the pointer; the items around the place it would land slide apart to make
// room for it, and a dashed slot marks that place. Dropping settles the copy into the slot
// and the list into its new order without a jump; cancelling flies it back.
//
// It works on the DOM alone (inline `translate`, which composes with any `transform` the
// app sets), so React-rendered lists, the file tree and plain DOM can all use it.

/** Where a dragged item would land: next to `el`, one of the items of a list. */
export interface DropSlot {
  el: Element;
  after: boolean;
}

export interface DragPreviewOptions {
  /** Selector for the items of the list the dragged one belongs to: they slide to make
   *  room. Without one nothing slides. */
  items?: string;
  /** Let the items slide (default true). Off when several things move at once. */
  shift?: boolean;
  /** How many things are being dragged (a badge on the copy when more than one). */
  count?: number;
  /** Elements to copy into the lifted copy, instead of the source (e.g. editor lines). */
  ghostOf?: HTMLElement[];
  /** Hide the source while dragging (default true; the editor fades its lines itself). */
  hideSource?: boolean;
  /** Largest size (px) the lifted copy shows at; a bigger item shrinks to fit. */
  maxWidth?: number;
  maxHeight?: number;
}

export interface DragPreview {
  /** The pointer moved. */
  move(x: number, y: number): void;
  /** Where the item would land now (null: nowhere, or into something). */
  slot(slot: DropSlot | null): void;
  /** The pointer is over the slot the item would land in (the space opened for it). */
  overLanding(x: number, y: number): boolean;
  /** The drag ended: dropped where `slot` last said (or onto `to`), or cancelled.
   *  `applied`: the page already shows the result, so settle without waiting for it. */
  end(dropped: boolean, to?: Box, applied?: boolean): void;
  /** Tear everything down at once. */
  dispose(): void;
}

const DURATION = 180;
const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";
/** Copy at most this many elements' styles into the lifted copy. */
const STYLED_MAX = 300;
/** Wait at most this long (ms) for the app to show the new order after a drop. */
const COMMIT_WAIT = 1000;

const reducedMotion = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The element's zoom on screen: viewport pixels per CSS pixel (CSS `zoom` on an area). */
function zoomOf(el: HTMLElement): number {
  const w = el.offsetWidth;
  const r = el.getBoundingClientRect().width;
  return w > 0 && r > 0 ? r / w : 1;
}

/** The `translate` an element has right now (mid-transition too), in viewport pixels. */
function currentTranslate(el: HTMLElement): { x: number; y: number } {
  const t = getComputedStyle(el).translate;
  if (!t || t === "none") return { x: 0, y: 0 };
  const [x = "0", y = "0"] = t.split(" ");
  const z = zoomOf(el);
  return { x: (parseFloat(x) || 0) * z, y: (parseFloat(y) || 0) * z };
}

/** Where an element sits without the slide this preview gave it. */
function baseBox(el: HTMLElement): Box {
  const r = el.getBoundingClientRect();
  const t = currentTranslate(el);
  return { left: r.left - t.x, top: r.top - t.y, width: r.width, height: r.height };
}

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
  for (const el of to) {
    el.removeAttribute("id");
    el.removeAttribute("tabindex");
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

/** The lifted copy that follows the pointer. */
class Ghost {
  readonly el = document.createElement("div");
  private readonly body = document.createElement("div");
  private x: number;
  private y: number;
  private prevX: number;
  private readonly offX: number;
  private readonly offY: number;
  private readonly zoom: number;
  private readonly liftTo: number;
  private lift = 1;
  private tilt = 0;
  private frame = 0;
  private following = true;
  readonly origin: Box;

  constructor(sources: HTMLElement[], x: number, y: number, opts: DragPreviewOptions) {
    const rects = sources.map((s) => s.getBoundingClientRect());
    const left = Math.min(...rects.map((r) => r.left));
    const top = Math.min(...rects.map((r) => r.top));
    const right = Math.max(...rects.map((r) => r.right));
    const bottom = Math.max(...rects.map((r) => r.bottom));
    this.origin = { left, top, width: right - left, height: bottom - top };
    this.zoom = zoomOf(sources[0]!);
    this.x = this.prevX = x;
    this.y = y;
    this.offX = x - left;
    this.offY = y - top;
    const fit = Math.min(
      1,
      (opts.maxWidth ?? 420) / Math.max(1, this.origin.width),
      (opts.maxHeight ?? 260) / Math.max(1, this.origin.height),
    );
    this.liftTo = fit * 1.03;

    this.el.className = "drag-ghost";
    this.el.setAttribute("aria-hidden", "true");
    this.body.className = "drag-ghost-body";
    const z = this.zoom;
    this.body.style.width = `${this.origin.width / z}px`;
    this.body.style.height = `${this.origin.height / z}px`;
    if (sources.length === 1) {
      this.body.style.borderRadius = getComputedStyle(sources[0]!).borderRadius;
    }
    sources.forEach((s, i) => {
      const copy = styledClone(s);
      const r = rects[i]!;
      Object.assign(copy.style, {
        position: "absolute",
        left: `${(r.left - left) / z}px`,
        top: `${(r.top - top) / z}px`,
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
    document.body.append(this.el);
    this.apply();
    if (reducedMotion()) this.lift = this.liftTo;
    requestAnimationFrame(() => this.el.classList.add("lifted"));
    this.frame = requestAnimationFrame(this.tick);
  }

  private apply() {
    this.el.style.translate = `${this.x}px ${this.y}px`;
    // Grabbed where the pointer is: scale and tilt about that point.
    this.body.style.transform =
      `rotate(${this.tilt.toFixed(2)}deg) scale(${this.lift.toFixed(4)}) ` +
      `translate(${-this.offX}px, ${-this.offY}px) scale(${this.zoom})`;
  }

  private tick = () => {
    if (!this.following) return;
    if (!reducedMotion()) {
      // Lean a little into a sideways move, and ease back when it stops.
      const lean = clamp((this.x - this.prevX) * 0.35, -4, 4);
      this.tilt += (lean - this.tilt) * 0.15;
      this.lift += (this.liftTo - this.lift) * 0.22;
    }
    this.prevX = this.x;
    this.apply();
    this.frame = requestAnimationFrame(this.tick);
  };

  move(x: number, y: number) {
    this.x = x;
    this.y = y;
  }

  private stop() {
    this.following = false;
    cancelAnimationFrame(this.frame);
  }

  /** Glide onto `box` (where the item lands, or where it came from). */
  flyTo(box: Box) {
    this.stop();
    const d = reducedMotion() ? 0 : DURATION;
    this.el.style.transition = `translate ${d}ms ${EASE}`;
    this.body.style.transition = `transform ${d}ms ${EASE}`;
    this.x = box.left + this.offX;
    this.y = box.top + this.offY;
    this.lift = 1;
    this.tilt = 0;
    this.el.classList.remove("lifted");
    this.apply();
  }

  /** Drop into something: shrink and fade where it is. */
  vanish() {
    this.stop();
    this.el.classList.add("vanish");
    this.body.style.transition = `transform ${DURATION}ms ${EASE}`;
    this.lift *= 0.6;
    this.apply();
    setTimeout(() => this.remove(), DURATION);
  }

  fadeOut() {
    this.el.classList.add("vanish");
    setTimeout(() => this.remove(), 120);
  }

  remove() {
    this.stop();
    this.el.remove();
  }
}

interface Touched {
  translate: string;
  transition: string;
}

let active: Preview | null = null;

class Preview implements DragPreview {
  private readonly ghost: Ghost;
  private readonly touched = new Map<HTMLElement, Touched>();
  private landing: HTMLDivElement | null = null;
  private landingBox: Box | null = null;
  private current: DropSlot | null = null;
  private done = false;
  private cleanup: (() => void)[] = [];

  constructor(
    private readonly source: HTMLElement,
    x: number,
    y: number,
    private readonly opts: DragPreviewOptions,
  ) {
    this.ghost = new Ghost(opts.ghostOf?.length ? opts.ghostOf : [source], x, y, opts);
    if (opts.hideSource !== false) source.setAttribute("data-drag-source", "home");
    const onScroll = () => {
      if (this.current) this.place(this.current, false);
    };
    window.addEventListener("scroll", onScroll, true);
    this.cleanup.push(() => window.removeEventListener("scroll", onScroll, true));
  }

  move(x: number, y: number) {
    this.ghost.move(x, y);
  }

  private listOf(el: Element): HTMLElement[] {
    return this.itemsIn(el.parentElement);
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

  /** Slide `el` by dx, dy viewport pixels (0, 0: back to its place). */
  private slide(el: HTMLElement, dx: number, dy: number, animate = true) {
    if (!this.touched.has(el)) {
      if (!dx && !dy) return;
      this.touched.set(el, { translate: el.style.translate, transition: el.style.transition });
    }
    const z = zoomOf(el);
    const d = animate && !reducedMotion() ? DURATION : 0;
    el.style.transition = d ? `translate ${d}ms ${EASE}` : "none";
    el.style.translate = Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 ? "" : `${dx / z}px ${dy / z}px`;
  }

  slot(slot: DropSlot | null) {
    if (this.done) return;
    const same =
      slot && this.current && slot.el === this.current.el && slot.after === this.current.after;
    if (same || (!slot && !this.current)) return;
    this.current = slot;
    if (!slot) {
      this.settleBack();
      this.showLanding(null);
      return;
    }
    this.place(slot, true);
  }

  /** Slide the lists so the item has room at `slot`, and mark the place. */
  private place(slot: DropSlot, animate: boolean) {
    const shift = this.opts.shift !== false && !!this.opts.items;
    const fromList = shift ? this.listOf(this.source) : [];
    const fromIndex = fromList.indexOf(this.source);
    const intoList = shift ? this.listOf(slot.el) : [];
    const target = intoList.indexOf(slot.el as HTMLElement);
    if (!shift || fromIndex < 0 || target < 0) {
      // Not among sliding items: only the surface's own marker shows where it goes.
      this.settleBack();
      this.showLanding(null);
      return;
    }
    const sameList = intoList.includes(this.source);
    const others = sameList ? intoList.filter((el) => el !== this.source) : intoList;
    const insert = others.indexOf(slot.el as HTMLElement) + (slot.after ? 1 : 0);
    const plan = planShift(
      fromList.map(baseBox),
      fromIndex,
      sameList ? null : intoList.map(baseBox),
      insert,
    );
    const moved = new Set<HTMLElement>();
    fromList.forEach((el, i) => {
      if (el === this.source) return;
      this.slide(el, plan.from[i]!.dx, plan.from[i]!.dy, animate);
      moved.add(el);
    });
    intoList.forEach((el, i) => {
      if (sameList) return;
      this.slide(el, plan.into[i]!.dx, plan.into[i]!.dy, animate);
      moved.add(el);
    });
    for (const el of this.touched.keys()) if (!moved.has(el)) this.slide(el, 0, 0, animate);
    this.showLanding(plan.landing, animate);
  }

  private settleBack() {
    for (const el of this.touched.keys()) this.slide(el, 0, 0);
  }

  private showLanding(box: Box | null, animate = true) {
    this.landingBox = box;
    if (this.opts.hideSource !== false) {
      // Picked up from its place, or gone from it while the slot elsewhere shows.
      this.source.setAttribute("data-drag-source", box ? "away" : "home");
    }
    document.body.classList.toggle("drag-shifting", !!box);
    if (!box) {
      this.landing?.classList.remove("shown");
      return;
    }
    const first = !this.landing;
    if (!this.landing) {
      this.landing = document.createElement("div");
      this.landing.className = "drag-landing";
      this.landing.setAttribute("aria-hidden", "true");
      this.landing.style.borderRadius = getComputedStyle(this.source).borderRadius;
      document.body.append(this.landing);
    }
    const el = this.landing;
    const instant = first || !animate || !el.classList.contains("shown") || reducedMotion();
    el.style.transition = instant ? "opacity 120ms ease" : "";
    el.style.translate = `${box.left}px ${box.top}px`;
    el.style.width = `${box.width}px`;
    el.style.height = `${box.height}px`;
    if (instant) void el.offsetWidth;
    el.classList.add("shown");
    if (instant) requestAnimationFrame(() => (el.style.transition = ""));
  }

  overLanding(x: number, y: number) {
    const b = this.landingBox;
    return (
      !!b &&
      x >= b.left - 2 &&
      x <= b.left + b.width + 2 &&
      y >= b.top - 2 &&
      y <= b.top + b.height + 2
    );
  }

  end(dropped: boolean, to?: Box, applied = false) {
    if (this.done) return;
    this.done = true;
    this.cleanup.forEach((f) => f());
    this.cleanup = [];
    const landing = to ?? this.landingBox;
    if (dropped && landing) {
      this.settleInto(landing, applied);
    } else if (dropped) {
      this.settleBack();
      this.ghost.vanish();
      this.reveal();
      this.finishLater();
    } else {
      this.settleBack();
      this.landing?.classList.remove("shown");
      this.ghost.flyTo(this.opts.hideSource === false ? this.ghost.origin : baseBox(this.source));
      setTimeout(() => {
        this.reveal();
        this.ghost.remove();
        this.finish();
      }, DURATION);
    }
  }

  /** Dropped into the slot: glide the copy there, and once the app shows the new order,
   *  swap the slid items for their new places without a visible jump. */
  private settleInto(landing: Box, applied: boolean) {
    this.ghost.flyTo(landing);
    const lists = new Set<HTMLElement>();
    if (this.source.parentElement) lists.add(this.source.parentElement);
    if (this.current?.el.parentElement) lists.add(this.current.el.parentElement);
    const before = [...lists].map((p) => this.itemsIn(p));
    const changed = () =>
      !this.source.isConnected ||
      [...lists].some((p, i) => {
        const now = this.itemsIn(p);
        const was = before[i]!;
        return now.length !== was.length || now.some((el, j) => el !== was[j]);
      });
    const home = baseBox(this.source);
    const stays =
      this.opts.hideSource !== false &&
      Math.abs(home.left - landing.left) < 1 &&
      Math.abs(home.top - landing.top) < 1;
    let arrived = false;
    let committed = false;
    const finish = () => {
      if (!arrived || !committed) return;
      if (this.source.isConnected) {
        this.reveal();
        this.ghost.remove();
      } else {
        this.ghost.fadeOut();
      }
      this.landing?.classList.remove("shown");
      this.finishLater();
    };
    const commit = () => {
      if (committed) return;
      committed = true;
      observer.disconnect();
      clearTimeout(timer);
      this.flip();
      finish();
    };
    const observer = new MutationObserver(() => {
      if (changed()) commit();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    const timer = setTimeout(commit, applied ? 0 : stays ? DURATION : COMMIT_WAIT);
    this.cleanup.push(() => {
      observer.disconnect();
      clearTimeout(timer);
    });
    setTimeout(
      () => {
        arrived = true;
        finish();
      },
      reducedMotion() ? 0 : DURATION,
    );
  }

  /** The app has redrawn the list in its new order: drop the slides, and animate each
   *  item from where it showed to where it now is (usually nowhere, so nothing moves). */
  private flip() {
    const els = [...this.touched.keys()].filter((el) => el.isConnected);
    const first = els.map((el) => el.getBoundingClientRect());
    for (const el of els) {
      el.style.transition = "none";
      el.style.translate = this.touched.get(el)!.translate;
    }
    const last = els.map((el) => el.getBoundingClientRect());
    const moving: HTMLElement[] = [];
    els.forEach((el, i) => {
      const dx = first[i]!.left - last[i]!.left;
      const dy = first[i]!.top - last[i]!.top;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
      const z = zoomOf(el);
      el.style.translate = `${dx / z}px ${dy / z}px`;
      moving.push(el);
    });
    if (!moving.length || reducedMotion()) {
      for (const el of moving) el.style.translate = this.touched.get(el)!.translate;
      return;
    }
    void document.body.offsetWidth;
    for (const el of moving) {
      el.style.transition = `translate ${DURATION}ms ${EASE}`;
      el.style.translate = this.touched.get(el)!.translate;
    }
  }

  private reveal() {
    if (this.opts.hideSource === false) return;
    const s = this.source;
    const transition = s.style.transition;
    s.style.transition = "none";
    s.removeAttribute("data-drag-source");
    void s.offsetWidth;
    s.style.transition = transition;
  }

  private finishLater() {
    setTimeout(() => this.finish(), DURATION + 40);
  }

  /** Put back every inline style this preview changed. */
  private finish() {
    for (const [el, was] of this.touched) {
      el.style.translate = was.translate;
      el.style.transition = was.transition;
    }
    this.touched.clear();
    this.landing?.remove();
    this.landing = null;
    document.body.classList.remove("drag-shifting");
    if (active === this) active = null;
  }

  dispose() {
    this.done = true;
    this.cleanup.forEach((f) => f());
    this.cleanup = [];
    this.ghost.remove();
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
