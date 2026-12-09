import { dirname, isHidden, join } from "./paths";

// The vault as the app sees it. Paths are vault-relative (see paths.ts). Implementations:
// memoryFs (tests, web seed), platform/expoFs (phones), platform/webFs (web preview).

export interface Entry {
  path: string;
  name: string;
  dir: boolean;
  /** Milliseconds since the epoch; 0 when the platform can't tell. */
  mtime: number;
}

export interface VaultFs {
  /** Direct children of a folder, hidden entries included. */
  list(dir: string): Promise<Entry[]>;
  read(path: string): Promise<string>;
  /** Writes the file, making missing parent folders. */
  write(path: string, text: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  /** Moves a file or folder; fails if `to` exists. */
  move(from: string, to: string): Promise<void>;
  /** The entry, or null when nothing is there. */
  stat(path: string): Promise<Entry | null>;
}

/** Every file under `dir`, skipping hidden folders like `.axisnotes` and `.trash`. */
export async function walk(fs: VaultFs, dir = ""): Promise<Entry[]> {
  const out: Entry[] = [];
  const queue = [dir];
  while (queue.length) {
    const next = queue.shift()!;
    for (const e of await fs.list(next)) {
      if (isHidden(e.path)) continue;
      if (e.dir) queue.push(e.path);
      else out.push(e);
    }
  }
  return out;
}

/**
 * Move to `<vault>/.trash/` (Obsidian's vault trash), never a hard delete. The trashed copy
 * keeps its folder path; an existing trashed copy is not overwritten.
 */
export async function trash(fs: VaultFs, path: string): Promise<string> {
  let target = join(".trash", path);
  for (let n = 2; await fs.stat(target); n++) target = join(".trash", `${path} ${n}`);
  await fs.mkdir(dirname(target));
  await fs.move(path, target);
  return target;
}
