import { getDocument, GlobalWorkerOptions, TextLayer } from "pdfjs-dist";
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

// The one place that talks to pdf.js (`pdfjs-dist`, Apache-2.0), loaded only with the PDF
// view. Parsing runs in pdf.js's worker; the view draws each page on a canvas with a
// transparent text layer over it, so text can be selected and highlighted.

GlobalWorkerOptions.workerSrc = workerUrl;

export interface PdfPage {
  /** Size at 100%, in CSS pixels. */
  width: number;
  height: number;
  /**
   * Draw the page at `scale` on `canvas` and its text into `textLayer`. Resolves to the
   * text layer's elements, one per text item (what highlight positions count).
   */
  render(
    canvas: HTMLCanvasElement,
    textLayer: HTMLDivElement,
    scale: number,
  ): Promise<HTMLElement[]>;
  cancel(): void;
}

export interface PdfDoc {
  pages: number;
  page(n: number): Promise<PdfPage>;
  destroy(): void;
}

function wrapPage(page: PDFPageProxy): PdfPage {
  const base = page.getViewport({ scale: 1 });
  let task: RenderTask | null = null;
  let text: TextLayer | null = null;
  return {
    width: base.width,
    height: base.height,
    async render(canvas, textLayer, scale) {
      task?.cancel();
      text?.cancel();
      const viewport = page.getViewport({ scale });
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;
      task = page.render({
        canvas,
        viewport,
        transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0],
      });
      textLayer.replaceChildren();
      text = new TextLayer({
        textContentSource: page.streamTextContent(),
        container: textLayer,
        viewport,
      });
      await Promise.all([task.promise, text.render()]);
      return text.textDivs;
    },
    cancel() {
      task?.cancel();
      text?.cancel();
    },
  };
}

export async function openPdf(data: Uint8Array): Promise<PdfDoc> {
  const task = getDocument({ data });
  const doc: PDFDocumentProxy = await task.promise;
  return {
    pages: doc.numPages,
    page: async (n) => wrapPage(await doc.getPage(n)),
    destroy: () => void task.destroy(),
  };
}
