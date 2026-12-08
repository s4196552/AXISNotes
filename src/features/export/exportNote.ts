import { backend, isBackendError } from "../../ipc";
import { useAppStore } from "../../app/store";
import { noteName } from "../../lib/markdown";
import { resolveMedia } from "../../lib/attachments";
import { getActiveEditor } from "../editor/activeEditor";
import { type ExportHost, htmlDocument, renderMarkdown, sanitizeHtml } from "./renderHtml";

// Export the open note (T-319): as a self-contained HTML file, or printed (where the system's
// print dialog also offers Save as PDF). Rendering loads on first use.

/** The note's current text: the editor's if it's open there, else the file's. */
async function noteText(path: string): Promise<string> {
  const active = getActiveEditor();
  if (active?.path === path) return active.view.state.doc.toString();
  return (await backend.readFile(path)).content;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("couldn't read the image"));
    reader.readAsDataURL(blob);
  });
}

/** The host that reads the vault for `renderMarkdown`. */
export function vaultExportHost(): ExportHost {
  return {
    async readNote(target, from) {
      const path = await backend.resolveLink(target, from).catch(() => null);
      if (!path) return null;
      return { path, text: await noteText(path) };
    },
    async image(target, from) {
      if (/^https?:/i.test(target)) return target;
      const path = resolveMedia(target, from, useAppStore.getState().tree);
      const url = path ? backend.fileUrl(path) : null;
      if (!url) return null;
      try {
        const res = await fetch(url);
        return res.ok ? await blobToDataUrl(await res.blob()) : null;
      } catch {
        return null;
      }
    },
    async mermaid(code) {
      try {
        const { renderMermaid } = await import("../diagrams/mermaid");
        // Always the light theme: exports are read on paper and white pages.
        return await renderMermaid(code, false);
      } catch {
        return null;
      }
    },
    math: () => null, // replaced once KaTeX has loaded (see `renderNote`)
  };
}

/** The open note as a complete HTML page. */
export async function renderNote(path: string, host = vaultExportHost()): Promise<string> {
  const { loadKatex } = await import("../editor/math");
  const katex = await loadKatex();
  const withMath: ExportHost = {
    ...host,
    math(tex, display) {
      try {
        // MathML: browsers draw it without KaTeX's stylesheet and fonts.
        return katex.renderToString(tex, {
          displayMode: display,
          output: "mathml",
          throwOnError: false,
        });
      } catch {
        return null;
      }
    },
  };
  const text = await noteText(path);
  const title = noteName(path);
  let body = await renderMarkdown(text, path, withMath);
  // The note's name as its title, unless it already starts with a top heading.
  if (!/^\s*<h1[\s>]/.test(body)) body = `<h1>${title.replace(/</g, "&lt;")}</h1>\n${body}`;
  return htmlDocument(title, sanitizeHtml(body));
}

function report(e: unknown) {
  useAppStore.getState().setError(isBackendError(e) ? e.message : String(e));
}

/** Save the note as an HTML file wherever the user picks. */
export async function exportNoteHtml(path = useAppStore.getState().activePath): Promise<void> {
  if (!path || !/\.md$/i.test(path)) {
    useAppStore.getState().notify("Open a note to export it.");
    return;
  }
  try {
    const html = await renderNote(path);
    const name = `${noteName(path)}.html`;
    if (backend.exportFile) {
      const saved = await backend.exportFile(name, html);
      if (saved) useAppStore.getState().notify(`Exported to ${saved}`);
      return;
    }
    // In a browser: download it.
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  } catch (e) {
    report(e);
  }
}

/**
 * Print the note, laid out for paper. The system's print dialog also saves it as a PDF.
 * The page is printed from a frame where nothing can run (no scripts in the export, and
 * the frame doesn't allow them).
 */
export async function printNote(path = useAppStore.getState().activePath): Promise<void> {
  if (!path || !/\.md$/i.test(path)) {
    useAppStore.getState().notify("Open a note to print it.");
    return;
  }
  try {
    const html = await renderNote(path);
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-same-origin allow-modals");
    frame.setAttribute("aria-hidden", "true");
    frame.className = "print-frame";
    frame.style.cssText =
      "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
    const done = () => setTimeout(() => frame.remove(), 1000);
    frame.onload = () => {
      const win = frame.contentWindow;
      if (!win) return done();
      win.addEventListener("afterprint", done, { once: true });
      win.focus();
      win.print();
      // Some systems don't send afterprint; never leave the frame behind for long.
      setTimeout(() => frame.isConnected && frame.remove(), 120_000);
    };
    frame.srcdoc = html;
    document.body.appendChild(frame);
  } catch (e) {
    report(e);
  }
}
