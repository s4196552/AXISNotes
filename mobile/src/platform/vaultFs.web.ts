import type { VaultFs } from "../core/fs";
import { openWebFs } from "./webFs";

export async function openVaultFs(): Promise<VaultFs> {
  return openWebFs();
}
