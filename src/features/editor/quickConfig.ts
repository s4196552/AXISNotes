import { useConfig } from "../../app/config";
import { allCommands } from "../commands/registry";
import { useUi } from "../commands/ui";
import type { QuickCommandConfig } from "./quickCommands";

/** The command menu and typed triggers as set in Settings → Quick commands. */
export function quickConfig(): QuickCommandConfig {
  const config = useConfig.getState().config;
  return {
    ...config.quickCommands,
    dailyFormat: config.dailyNotes.format,
    dailyFolder: config.dailyNotes.folder,
    templatesFolder: config.templatesFolder,
    insertTemplate: () => useUi.getState().open({ kind: "templates", mode: "insert" }),
    runCommand: (id) =>
      allCommands()
        .find((c) => c.id === id)
        ?.run(),
  };
}
