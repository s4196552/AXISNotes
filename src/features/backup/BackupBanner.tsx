import { TriangleAlert, X } from "lucide-react";
import { useUi } from "../commands/ui";
import { useUpdates } from "../updates/updates";
import { useBackups } from "./backups";
import "../updates/updates.css";
import "./backups.css";

/** Says that backups keep failing (T-363). A drive that is away for a day or two doesn't
 *  bring it up; Settings → Backups always shows how the last one went. */
export function BackupBanner() {
  const { status, problem, dismissed } = useBackups();
  // The update offer is in the same corner; this waits for it.
  const covered = useUpdates((s) => s.available !== null && !s.dismissed);
  const why = problem ?? (status?.needsAttention ? status.lastError : null);
  if (!why || dismissed || covered) return null;
  return (
    <div className="update-banner" role="region" aria-label="Backups are failing">
      <TriangleAlert size={16} className="backup-warning-icon" />
      <div className="update-text">
        <strong>
          {status?.lastOkMs
            ? `Your vault was last backed up on ${new Date(status.lastOkMs).toLocaleDateString()}.`
            : "Your vault isn’t being backed up."}
        </strong>
        <span className="muted">{why}</span>
      </div>
      <button onClick={() => useUi.getState().open({ kind: "settings", section: "backups" })}>
        Backup settings
      </button>
      <button
        aria-label="Later"
        title="Later"
        onClick={() => useBackups.setState({ dismissed: true })}
      >
        <X size={14} />
      </button>
    </div>
  );
}
