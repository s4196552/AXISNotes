import { MemoryFs } from "../core/memoryFs";
import { WELCOME_NOTES } from "../core/welcome";

// The web preview's vault: in memory, saved to the browser's localStorage after each change.
// Good for trying the app in a browser; a phone keeps its vault as real files (expoFs.ts).

const KEY = "axisnotes.mobile.vault.v1";

interface Saved {
  files: Record<string, string>;
  dirs: string[];
}

export function openWebFs(): MemoryFs {
  let saved: Saved | null = null;
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (raw) saved = JSON.parse(raw) as Saved;
  } catch {
    saved = null;
  }
  const persist = (fs: MemoryFs) => {
    const data: Saved = {
      files: Object.fromEntries([...fs.files].map(([p, f]) => [p, f.text])),
      dirs: [...fs.dirs],
    };
    try {
      globalThis.localStorage?.setItem(KEY, JSON.stringify(data));
    } catch {
      // Storage full or blocked: the session keeps working in memory.
    }
  };
  const fs = new MemoryFs(saved?.files ?? WELCOME_NOTES, { onChange: persist });
  for (const d of saved?.dirs ?? []) fs.dirs.add(d);
  if (!saved) persist(fs);
  return fs;
}
