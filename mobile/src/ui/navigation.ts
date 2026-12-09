import { router } from "expo-router";
import type { Vault } from "../core/vault";
import { dirname, join, safeName } from "../core/paths";

// Moving between screens, in one place so every screen opens notes the same way.

export function openNote(path: string, edit = false) {
  router.push({ pathname: "/note", params: { path, ...(edit ? { edit: "1" } : {}) } });
}

export function openFolder(dir: string) {
  router.push({ pathname: "/folder", params: { dir } });
}

export function openTag(tag: string) {
  router.push({ pathname: "/tag", params: { tag } });
}

/**
 * Follow a `[[target]]` written in `from`: open the note it resolves to, or create it (in the
 * folder the target names, else the vault root, like Obsidian's default) and open it to edit.
 */
export async function followLink(vault: Vault, target: string, from: string) {
  const name = target.split("#")[0]!.trim();
  if (!name) return; // `[[#Heading]]`: a heading in this note
  const found = vault.index.resolve(name, from);
  if (found) {
    openNote(found);
    return;
  }
  const clean = name.replace(/\.md$/i, "");
  const dir = clean.includes("/") ? dirname(clean) : "";
  const leaf = safeName(clean.slice(clean.lastIndexOf("/") + 1));
  if (!leaf) return;
  const path = await vault.createNote(dir, leaf);
  openNote(join(path), true);
}
