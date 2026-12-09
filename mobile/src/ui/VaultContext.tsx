import type { ReactNode } from "react";
import type { Vault } from "../core/vault";
import { VaultContext } from "./vaultStore";

export function VaultProvider({ vault, children }: { vault: Vault; children: ReactNode }) {
  return <VaultContext.Provider value={vault}>{children}</VaultContext.Provider>;
}
