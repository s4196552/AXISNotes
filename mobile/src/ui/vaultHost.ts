import { createContext, useContext } from "react";
import type { VaultLocation } from "../platform/vaultFs";

/** Where the open vault lives, and switching it (Settings). */
export interface VaultHost {
  location: VaultLocation;
  /** Reopen the app at `location`; it's remembered once it opens. */
  openAt: (location: VaultLocation) => void;
}

export const VaultHostContext = createContext<VaultHost | null>(null);

export function useVaultHost(): VaultHost {
  const host = useContext(VaultHostContext);
  if (!host) throw new Error("useVaultHost outside the root layout");
  return host;
}
