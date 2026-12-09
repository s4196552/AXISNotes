import { createContext, useContext, useSyncExternalStore } from "react";
import type { Vault } from "../core/vault";

export const VaultContext = createContext<Vault | null>(null);

/** The open vault; the calling component re-renders after every change to it. */
export function useVault(): Vault {
  const vault = useContext(VaultContext);
  if (!vault) throw new Error("useVault outside VaultProvider");
  useSyncExternalStore(vault.subscribe, vault.getVersion, vault.getVersion);
  return vault;
}
