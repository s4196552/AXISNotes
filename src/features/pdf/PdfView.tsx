import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileText, Highlighter, Minus, Plus } from "lucide-react";
import { backend, isBackendError } from "../../ipc";
import { useAppStore } from "../../app/store";
import { editNote } from "../files/editNote";
import {
  appendHighlight,
  highlightsNotePath,
  newHighlightsNote,
  parseHighlights,
  parsePdfSubpath,
  type PdfHighlight,
} from "./highlights";
import type { PdfDoc, PdfPage } from "./pdfjs";
import { boxesFor, selectionIn } from "./textLayer";
import "./pdf.css";

// The PDF reader (T-324): pages drawn by pdf.js with selectable text. "Highlight" adds the
// selected text to the PDF's highlights note (an ordinary Markdown note beside it, see
// highlights.ts) with a link back to the page, and the note's highlights are drawn on the
// pages. A link such as [[Paper.pdf#page=3]] opens the PDF at that page.

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
const GAP = 12;

const message = (e: unknown) =>
  isBackendError(e) ? e.message : e instanceof Error ? e.message : String(e);

/** pdf.js, loaded with the first PDF opened. */
const loadPdfjs = () => import("./pdfjs");

interface PageText {
  el: HTMLElement;
  divs: HTMLElement[];
}

export function PdfView({ path }: { path: string }) {
  const [doc, setDoc] = useState<PdfDoc | null>(null);
  const [first, setFirst] = useState<{ width: number; height: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(3);
  const [page, setPage] = useState(1);
  const [highlights, setHighlights] = useState<PdfHighlight[]>([]);
  const [busy, setBusy] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const texts = useRef(new Map<number, PageText>());
  const scale = ZOOMS[zoom]!;
  const notePath = highlightsNotePath(path);

  useEffect(() => {
    let alive = true;
    let opened: PdfDoc | null = null;
    (async () => {
      if (!backend.readFileBytes) throw new Error("PDFs open in the desktop app.");
      const [bytes, pdf] = await Promise.all([backend.readFileBytes(path), loadPdfjs()]);
      opened = await pdf.openPdf(bytes);
      const p1 = await opened.page(1);
      if (!alive) return;
      setFirst({ width: p1.width, height: p1.height });
      setDoc(opened);
    })().catch((e: unknown) => {
      if (alive) setError(`Couldn't open ${path}: ${message(e)}`);
    });
    return () => {
      alive = false;
      opened?.destroy();
    };
  }, [path]);

  // The highlights note, read again whenever notes change (it may have been edited) and
  // after adding a highlight.
  const structure = useAppStore((s) => s.structureVersion);
  const [added, setAdded] = useState(0);
  useEffect(() => {
    let alive = true;
    backend
      .readFile(notePath)
      .then(
        (f) => parseHighlights(f.content, path),
        () => [],
      )
      .then((h) => alive && setHighlights(h));
    return () => {
      alive = false;
    };
  }, [notePath, path, structure, added]);

  const byPage = useMemo(() => {
    const m = new Map<number, PdfHighlight[]>();
    for (const h of highlights) m.set(h.page, [...(m.get(h.page) ?? []), h]);
    return m;
  }, [highlights]);

  const scrollToPage = useCallback((n: number) => {
    const el = scroller.current?.querySelector<HTMLElement>(`[data-page="${n}"]`);
    if (el && scroller.current) scroller.current.scrollTop = el.offsetTop - GAP;
  }, []);

  // A link to a page (and selection) of this PDF: go there.
  const pending = useAppStore((s) => s.pendingTarget);
  useEffect(() => {
    if (!doc || pending?.path !== path) return;
    const sub = parsePdfSubpath(pending.heading);
    useAppStore.getState().clearPendingTarget();
    if (sub) requestAnimationFrame(() => scrollToPage(Math.min(sub.page, doc.pages)));
  }, [doc, pending, path, scrollToPage]);

  const onScroll = () => {
    const box = scroller.current;
    if (!box) return;
    const mid = box.scrollTop + box.clientHeight / 3;
    let current = 1;
    for (const el of box.querySelectorAll<HTMLElement>("[data-page]"))
      if (el.offsetTop <= mid) current = Number(el.dataset.page);
    setPage(current);
  };

  const onText = useCallback((n: number, text: PageText | null) => {
    if (text) texts.current.set(n, text);
    else texts.current.delete(n);
  }, []);

  async function highlight() {
    const notify = useAppStore.getState().notify;
    const sel = window.getSelection();
    const range = sel && sel.rangeCount > 0 && !sel.isCollapsed ? sel.getRangeAt(0) : null;
    let found: PdfHighlight | null = null;
    if (range) {
      for (const [n, t] of texts.current) {
        const s = selectionIn(t.divs, range);
        if (s) {
          found = { page: n, selection: s, text: sel!.toString().replace(/\s+/g, " ").trim() };
          break;
        }
      }
    }
    if (!found || !found.text) return notify("Select text in the PDF to highlight it.");
    setBusy(true);
    try {
      const exists = await backend.readFile(notePath).then(
        () => true,
        () => false,
      );
      if (exists) await editNote(notePath, (t) => appendHighlight(t, path, found));
      else {
        await backend.createFile(notePath, appendHighlight(newHighlightsNote(path), path, found));
        await useAppStore.getState().refreshTree();
      }
      sel?.removeAllRanges();
      setAdded((n) => n + 1);
      notify(`Highlight added to ${notePath.slice(notePath.lastIndexOf("/") + 1, -3)}`);
    } catch (e) {
      useAppStore.getState().setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  if (error)
    return (
      <div className="empty muted" role="alert">
        {error}
      </div>
    );
  if (!doc || !first) return <div className="empty muted">Opening PDF…</div>;

  return (
    <div className="pdf-view">
      <div className="pdf-toolbar" role="toolbar" aria-label="PDF">
        <label className="pdf-page-input">
          <input
            aria-label="Page"
            type="number"
            min={1}
            max={doc.pages}
            value={page}
            onChange={(e) => {
              const n = Math.min(doc.pages, Math.max(1, Number(e.target.value) || 1));
              setPage(n);
              scrollToPage(n);
            }}
          />
          <span className="muted">/ {doc.pages}</span>
        </label>
        <button
          className="icon-button"
          aria-label="Zoom out"
          disabled={zoom === 0}
          onClick={() => setZoom((z) => Math.max(0, z - 1))}
        >
          <Minus size={14} />
        </button>
        <span className="muted pdf-zoom">{Math.round(scale * 100)}%</span>
        <button
          className="icon-button"
          aria-label="Zoom in"
          disabled={zoom === ZOOMS.length - 1}
          onClick={() => setZoom((z) => Math.min(ZOOMS.length - 1, z + 1))}
        >
          <Plus size={14} />
        </button>
        <span className="pdf-spacer" />
        <button
          disabled={busy}
          title="Add the selected text to this PDF's highlights note"
          // Keep the selection: pressing a button would otherwise clear it first.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void highlight()}
        >
          <Highlighter size={14} /> Highlight
        </button>
        {highlights.length > 0 && (
          <button
            title={`Open ${notePath}`}
            onClick={() => useAppStore.getState().openFile(notePath)}
          >
            <FileText size={14} /> {highlights.length}{" "}
            {highlights.length === 1 ? "highlight" : "highlights"}
          </button>
        )}
      </div>
      <div className="pdf-pages" ref={scroller} onScroll={onScroll}>
        {Array.from({ length: doc.pages }, (_, i) => (
          <PdfPageView
            key={i + 1}
            doc={doc}
            n={i + 1}
            scale={scale}
            guess={first}
            highlights={byPage.get(i + 1)}
            onText={onText}
          />
        ))}
      </div>
    </div>
  );
}

const NONE: PdfHighlight[] = [];

function PdfPageView({
  doc,
  n,
  scale,
  guess,
  highlights = NONE,
  onText,
}: {
  doc: PdfDoc;
  n: number;
  scale: number;
  /** Page 1's size, until this page's own is known. */
  guess: { width: number; height: number };
  highlights?: PdfHighlight[];
  onText(n: number, text: PageText | null): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const marks = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(typeof IntersectionObserver === "undefined");
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [divs, setDivs] = useState<HTMLElement[] | null>(null);

  // Draw a page only once it's near the screen.
  useEffect(() => {
    const el = box.current;
    if (!el || near || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setNear(true);
      },
      { rootMargin: "800px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [near]);

  useEffect(() => {
    if (!near) return;
    let alive = true;
    let pdfPage: PdfPage | null = null;
    doc
      .page(n)
      .then(async (p) => {
        pdfPage = p;
        if (!alive || !canvas.current || !text.current) return;
        setSize({ width: p.width, height: p.height });
        const d = await p.render(canvas.current, text.current, scale);
        if (!alive || !box.current) return;
        setDivs(d);
        onText(n, { el: box.current, divs: d });
      })
      .catch(() => {
        // Cancelled by a newer render, or a page pdf.js can't draw: it stays blank.
      });
    return () => {
      alive = false;
      pdfPage?.cancel();
      onText(n, null);
    };
  }, [doc, n, scale, near, onText]);

  // Highlights drawn over the text they cover.
  useEffect(() => {
    const layer = marks.current;
    const page = box.current;
    if (!layer || !page) return;
    const out: HTMLElement[] = [];
    for (const h of highlights) {
      if (!divs || !h.selection) continue;
      for (const b of boxesFor(divs, h.selection, page)) {
        const el = document.createElement("div");
        el.className = "pdf-hl";
        Object.assign(el.style, {
          left: `${b.left}px`,
          top: `${b.top}px`,
          width: `${b.width}px`,
          height: `${b.height}px`,
        });
        out.push(el);
      }
    }
    layer.replaceChildren(...out);
  }, [divs, highlights]);

  const { width, height } = size ?? guess;
  const style = {
    width: `${Math.floor(width * scale)}px`,
    height: `${Math.floor(height * scale)}px`,
    "--scale-factor": scale,
    "--user-unit": 1,
    "--total-scale-factor": scale,
  } as React.CSSProperties;
  return (
    <div
      className="pdf-page"
      data-page={n}
      ref={box}
      style={style}
      aria-label={`Page ${n}`}
      data-highlights={highlights.length || undefined}
    >
      <canvas ref={canvas} />
      <div className="pdf-marks" ref={marks} aria-hidden />
      <div className="textLayer" ref={text} />
    </div>
  );
}
