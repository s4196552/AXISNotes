import { useEffect } from "react";
import { backend, isBackendError } from "../../ipc";
import { useAppStore } from "../../app/store";
import { useConfig } from "../../app/config";
import { useUi } from "../commands/ui";

/**
 * Keeps the system-wide quick-capture shortcut registered as the vault's settings say
 * (main window only), and opens the capture box when it is pressed. With no shortcut set
 * nothing is registered.
 */
export function CaptureShortcut() {
  const loaded = useConfig((s) => s.loaded);
  const shortcut = useConfig((s) => s.config.capture.globalShortcut);
  const host = backend.quickCapture;

  useEffect(() => {
    if (!host || !loaded) return;
    host
      .setShortcut(shortcut)
      .catch((e: unknown) =>
        useAppStore.getState().setError(isBackendError(e) ? e.message : String(e)),
      );
    return () => void host.setShortcut("").catch(() => {});
  }, [host, loaded, shortcut]);

  useEffect(() => {
    if (!host) return;
    let off: (() => void) | undefined;
    let gone = false;
    void host
      .onRequested(() => {
        if (useAppStore.getState().vault && !useUi.getState().modal)
          useUi.getState().open({ kind: "capture" });
      })
      .then((u) => (gone ? u() : (off = u)));
    return () => {
      gone = true;
      off?.();
    };
  }, [host]);

  return null;
}
