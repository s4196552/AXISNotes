import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryBackend, type MemoryBackend } from "../../ipc/memoryBackend";
import { useAppStore } from "../../app/store";
import { docKind } from "../../lib/fileKinds";
import {
  appendHighlight,
  highlightBlock,
  highlightsNotePath,
  newHighlightsNote,
  parseHighlights,
  parsePdfSubpath,
  pdfSubpath,
} from "./highlights";
import { rangeFor, selectionIn } from "./textLayer";
import { PdfView } from "./PdfView";

const h = vi.hoisted(() => ({ b: null as unknown as MemoryBackend }));
vi.mock("../../ipc", async (orig) => {
  const mod = await orig<typeof import("../../ipc")>();
  const backend = new Proxy({}, { get: (_t, key) => h.b[key as keyof MemoryBackend] });
  return { ...mod, backend };
});

// pdf.js needs a real browser: a stand-in whose pages have two lines of text.
vi.mock("./pdfjs", () => ({
  openPdf: async () => ({
    pages: 2,
    destroy() {},
    page: async (n: number) => ({
      width: 600,
      height: 800,
      cancel() {},
      async render(_canvas: HTMLCanvasElement, layer: HTMLDivElement) {
        const divs = [`Page ${n} begins here.`, "Mitochondria make ATP."].map((t) => {
          const span = document.createElement("span");
          span.textContent = t;
          layer.append(span);
          return span;
        });
        return divs;
      },
    }),
  }),
}));

function spans(...texts: string[]): HTMLElement[] {
  const layer = document.createElement("div");
  return texts.map((t) => {
    const s = document.createElement("span");
    s.textContent = t;
    layer.append(s);
    return s;
  });
}

describe("PDF highlights in notes", () => {
  const pdf = "Papers/Bio.pdf";

  it("links to a page and selection the way PDF++ does", () => {
    const sel = { begin: [4, 0] as [number, number], end: [6, 12] as [number, number] };
    expect(pdfSubpath(3, sel)).toBe("page=3&selection=4,0,6,12");
    expect(parsePdfSubpath("page=3&selection=4,0,6,12")).toEqual({ page: 3, selection: sel });
    expect(parsePdfSubpath("page=3")).toEqual({ page: 3, selection: null });
    expect(parsePdfSubpath("Heading")).toBeNull();
    expect(highlightsNotePath(pdf)).toBe("Papers/Bio (highlights).md");
  });

  it("writes a highlight as a quote with a link back, and reads it again", () => {
    const hl = {
      page: 3,
      selection: { begin: [1, 2], end: [1, 9] },
      text: "Mitochondria\nmake ATP",
    } as const;
    expect(highlightBlock(pdf, { ...hl, selection: null }, "Key fact")).toBe(
      "> Mitochondria\n> make ATP\n> — [[Papers/Bio.pdf#page=3|Bio, p. 3]]\n\nKey fact\n",
    );
    const note = appendHighlight(newHighlightsNote(pdf), pdf, {
      ...hl,
      selection: { begin: [1, 2], end: [1, 9] },
    });
    expect(note.startsWith('---\nsource: "[[Papers/Bio.pdf]]"\n---\n# Highlights: Bio\n\n> ')).toBe(
      true,
    );
    const more = note + "\nSee also [[Bio.pdf#page=7]] and [[Other.pdf#page=2]].\n";
    expect(parseHighlights(more, pdf)).toEqual([
      { page: 3, selection: { begin: [1, 2], end: [1, 9] }, text: "Mitochondria\nmake ATP" },
      { page: 7, selection: null, text: "" },
    ]);
  });

  it("turns a selection in a page's text into positions and back", () => {
    const divs = spans("Hello ", "brave world");
    const range = document.createRange();
    range.setStart(divs[0]!.firstChild!, 2);
    range.setEnd(divs[1]!.firstChild!, 5);
    const sel = selectionIn(divs, range)!;
    expect(sel).toEqual({ begin: [0, 2], end: [1, 5] });
    expect(rangeFor(divs, sel)!.toString()).toBe("llo brave");
    // A range outside these items isn't in this page.
    const other = spans("x");
    const r2 = document.createRange();
    r2.selectNodeContents(other[0]!);
    expect(selectionIn(divs, r2)).toBeNull();
  });

  it("PDFs open in the PDF view", () => {
    expect(docKind("Papers/Bio.PDF")).toBe("pdf");
  });
});

describe("PDF view", () => {
  beforeEach(async () => {
    h.b = createMemoryBackend({ "Papers/Bio.pdf": "%PDF-1.7" });
    await h.b.openVault("/v");
    useAppStore.setState({ vault: { root: "/v", name: "v" }, notice: null, error: null });
  });

  it("shows the pages and saves a highlight of the selected text to a note", async () => {
    render(<PdfView path="Papers/Bio.pdf" />);
    expect(await screen.findByText("/ 2")).toBeInTheDocument();
    const page = await screen.findByLabelText("Page 1");
    await waitFor(() => expect(page.querySelectorAll(".textLayer span")).toHaveLength(2));

    fireEvent.click(screen.getByRole("button", { name: /Highlight/ }));
    expect(useAppStore.getState().notice).toMatch(/Select text in the PDF/);

    const span = page.querySelectorAll(".textLayer span")[1]!;
    const range = document.createRange();
    range.setStart(span.firstChild!, 0);
    range.setEnd(span.firstChild!, 12);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    fireEvent.click(screen.getByRole("button", { name: /Highlight/ }));

    expect(await screen.findByRole("button", { name: /1 highlight/ })).toBeInTheDocument();
    const note = (await h.b.readFile("Papers/Bio (highlights).md")).content;
    expect(note).toContain(
      "> Mitochondria\n> — [[Papers/Bio.pdf#page=1&selection=1,0,1,12|Bio, p. 1]]",
    );
    expect(page).toHaveAttribute("data-highlights", "1");
  });
});

describe("links to PDFs", () => {
  beforeEach(async () => {
    h.b = createMemoryBackend({ "Papers/Bio.pdf": "%PDF-1.7", "Note.md": "" });
    await h.b.openVault("/v");
    useAppStore.setState({ vault: { root: "/v", name: "v" }, error: null });
    await useAppStore.getState().refreshTree();
  });

  it("open the PDF at the page, and never create a note for a missing one", async () => {
    await useAppStore.getState().openLink("Bio.pdf#page=2|p. 2", "Note.md");
    expect(useAppStore.getState().activePath).toBe("Papers/Bio.pdf");
    expect(useAppStore.getState().pendingTarget).toMatchObject({ heading: "page=2" });

    await useAppStore.getState().openLink("Gone.pdf", "Note.md");
    expect(useAppStore.getState().error).toBe("Couldn't find Gone.pdf");
    await expect(h.b.readFile("Gone.pdf.md")).rejects.toBeTruthy();
  });
});
