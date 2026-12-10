import type { VaultFs } from "../core/fs";
import { openWebFs } from "./webFs";

// The web preview keeps one vault in the browser; there is no folder to pick.

export type VaultLocation =
  { kind: "app" } | { kind: "folder"; uri: string; name: string; bookmark?: string };

export const canPickFolder = false;

export class FolderUnavailable extends Error {}

export function loadLocation(): VaultLocation {
  return { kind: "app" };
}

export function saveLocation(_location: VaultLocation) {}

export async function openVaultFs(_location?: VaultLocation): Promise<VaultFs> {
  return openWebFs();
}

export async function pickVaultFolder(): Promise<VaultLocation | null> {
  return null;
}

export const VAULT_FOLDER_LABEL = "AXISNotes Vault (in this browser)";
