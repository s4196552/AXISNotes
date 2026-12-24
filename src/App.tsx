import { type CSSProperties, useEffect } from "react";
import { AgentBridge } from "./features/agent/AgentBridge";
import { backend } from "./ipc";
import { useAppStore } from "./app/store";
import { CONFIG_PATH, useConfig } from "./app/config";
import { noteWindowPath, onOtherWindows } from "./app/windows";
import { openStartupPages } from "./app/startup";
import {
  applyAppearance,
  applyTranslucency,
  applyTypography,
  applyNightLight,
  applyCursor,
  applyTextColors,
  onTransparencyEffectsChange,
} from "./app/appearance";
import { applyAppColors } from "./app/appColors";
import { registerBundledFonts } from "./app/styles";
import { installZoom, useAreaZoomProps } from "./app/zoom";
import { installFileDrops } from "./features/editor/media";
import { Modals } from "./features/commands/Modals";
import { WelcomeScreen } from "./features/vault/WelcomeScreen";
import { setStatusSlot } from "./features/editor/statusSlot";
import { useClipNotices } from "./features/clipper/useClipNotices";
import { UpdateBanner } from "./features/updates/UpdateBanner";
import { BackupBanner } from "./features/backup/BackupBanner";
import { watchBackups } from "./features/backup/backups";
import { ConfigProblemBanner } from "./features/settings/ConfigProblemBanner";
import { checkOnLaunch, watchForUpdates } from "./features/updates/updates";
import { guardWindowClose } from "./features/files/closeGuard";
import { recentVaults, rememberVault, reopenLast, takeGettingStarted } from "./app/recentVaults";
import { useUi } from "./features/commands/ui";
import { closeOverlay, isPanelOpen, paneLayout, useLayout } from "./app/layout";
import { RunningTimer } from "./features/time/TimerControls";
import { useTimer } from "./features/time/timer";
import { LeftSidebar, RightSidebar } from "./features/panels/Sidebars";
import { PanelToggle } from "./features/panels/PanelToggle";
import { ZenToggle } from "./features/panels/ZenToggle";
import { useZenEdges } from "./app/zen";
import { usePresence } from "./features/panels/presence";
import { Workspace } from "./features/panes/Workspace";
import { PluginHosts } from "./features/plugins/PluginHosts";
import { CaptureShortcut } from "./features/capture/CaptureShortcut";
import { TaskReminders } from "./features/tasks/TaskReminders";
import { WindowControls } from "./features/window/WindowControls";
import { applyWindowLogo } from "./app/windowLogo";
import { applyVaultFonts } from "./app/vaultFonts";
import { type VaultFont, vaultFonts } from "./lib/fonts";

/** Set in a window opened on one note with "Open in new window" (T-287). */
const noteWindow = noteWindowPath();

export default function App() {
  const vault = useAppStore((s) => s.vault);
  const activePath = useAppStore((s) => s.activePath);
  const error = useAppStore((s) => s.error);
  const notice = useAppStore((s) => s.notice);
  const indexing = useAppStore((s) => s.indexing);
  const refreshTree = useAppStore((s) => s.refreshTree);
  const compact = useLayout((s) => s.compact);
  const overlay = useLayout((s) => s.overlay);
  const showLeft = useLayout((s) => isPanelOpen(s, "left"));
  const showRight = useLayout((s) => isPanelOpen(s, "right"));
  const leftWidth = useLayout((s) => s.leftWidth);
  const rightWidth = useLayout((s) => s.rightWidth);
  const rightMounted = usePresence(showRight);
  useClipNotices();
  const zen = useLayout((s) => s.zen);
  const zenReveal = useLayout((s) => s.zenReveal);
  useZenEdges();

  // Compact: an open panel closes once something is opened from it, or on Escape.
  useEffect(
    () =>
      useAppStore.subscribe((s, prev) => {
        if (s.activePath !== prev.activePath || s.mainView !== prev.mainView) closeOverlay();
      }),
    [],
  );
  useEffect(() => {
    if (!overlay) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !useUi.getState().modal) closeOverlay();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [overlay]);

  // Restore a vault the backend already has open (e.g. after a webview reload), or, if
  // chosen on the welcome screen, reopen the last one used on this device.
  useEffect(() => {
    void backend.currentVault().then(async (v) => {
      if (v) {
        rememberVault(v);
        useAppStore.setState({ vault: v });
        return;
      }
      const last = recentVaults()[0];
      if (last && reopenLast()) {
        await useAppStore.getState().openVault(last.root);
        // A vault that moved or was deleted: just show the welcome screen.
        if (!useAppStore.getState().vault) useAppStore.setState({ error: null });
      }
    });
  }, []);

  // A vault created just now: show "Getting started" once.
  useEffect(() => {
    if (vault && !noteWindow && takeGettingStarted(vault.root))
      useUi.getState().open({ kind: "getting-started" });
  }, [vault]);

  // Load vault settings; optionally open today's daily note and Home. A window opened on
  // one note shows that note instead.
  useEffect(() => {
    if (!vault) return;
    let cancelled = false;
    useConfig
      .getState()
      .load()
      .then(async () => {
        if (cancelled) return;
        if (noteWindow !== null) return useAppStore.getState().openFile(noteWindow);
        void useTimer.getState().restore();
        await openStartupPages(() => cancelled);
      });
    return () => {
      cancelled = true;
    };
  }, [vault]);

  // The other app windows: settings saved there are read again here. Another vault opened
  // in one of them is served to every window, so the main window follows it and a window
  // opened on one note closes.
  useEffect(
    () =>
      onOtherWindows((m) => {
        if (m.kind === "changes") {
          if (m.changes.some((c) => c.paths.includes(CONFIG_PATH)))
            void useConfig.getState().reload();
        } else if (m.root !== useAppStore.getState().vault?.root) {
          if (noteWindow !== null) void backend.windowFrame?.requestClose();
          else
            void backend.currentVault().then((v) => {
              if (!v || v.root === useAppStore.getState().vault?.root) return;
              rememberVault(v);
              useAppStore.setState({ vault: v, activePath: null, error: null });
            });
        }
      }),
    [],
  );

  const theme = useConfig((s) => s.config.theme);
  const snippets = useConfig((s) => s.config.snippets);
  useEffect(() => {
    void applyAppearance({ theme, snippets });
  }, [theme, snippets]);

  const typography = useConfig((s) => s.config.appearance);
  const configLoaded = useConfig((s) => s.loaded);
  useEffect(() => {
    // Wait for the vault's settings: applying the defaults first would briefly undo a custom
    // logo that the app already put on the taskbar at startup.
    if (!configLoaded) return;
    return applyWindowLogo(typography.logo, (message) => useAppStore.getState().notify(message));
  }, [typography.logo, vault?.root, configLoaded]);
  useEffect(() => applyTypography(typography), [typography]);
  useEffect(() => applyCursor(typography.cursor), [typography.cursor]);
  useEffect(() => applyTextColors(typography.textColors), [typography.textColors]);
  const { nightLight, nightLightStrength } = typography;
  useEffect(
    () => applyNightLight(nightLight, nightLightStrength),
    [nightLight, nightLightStrength],
  );
  // Fonts imported into the vault, usable by name like installed ones.
  // (A string, so the effect reruns only when the font files change.)
  const fontFiles = useAppStore((s) => JSON.stringify(vaultFonts(s.tree)));
  useEffect(() => applyVaultFonts(JSON.parse(fontFiles) as VaultFont[]), [fontFiles, vault?.root]);
  // Fonts that come with AXISNotes (Virgil, for the Chalkboard style; T-326).
  useEffect(() => registerBundledFonts(), []);
  const { windowOpacity, windowEffect } = typography;
  useEffect(() => {
    const apply = () => void applyTranslucency(theme, { windowOpacity, windowEffect });
    apply();
    return onTransparencyEffectsChange(apply);
  }, [theme, windowOpacity, windowEffect]);
  const { appColors, headingColors, headingColor, boxy } = typography;
  useEffect(
    () => applyAppColors(theme, appColors, headingColors, headingColor),
    [theme, appColors, headingColors, headingColor],
  );
  // Boxy layout: on the root too, so panel width limits and dialogs can follow it.
  const pane = paneLayout(boxy);
  useEffect(() => {
    const root = document.documentElement;
    if (boxy) root.dataset.boxy = "";
    else delete root.dataset.boxy;
  }, [boxy]);

  // Zoom applies to the welcome screen too, so it doesn't wait for a vault.
  useEffect(() => installZoom(), []);

  // Files dropped from Explorer/Finder onto a note are copied in and embedded.
  useEffect(() => (vault ? installFileDrops() : undefined), [vault]);

  // A newer version in the updates folder is offered by a banner (never installed unasked).
  useEffect(() => {
    if (noteWindow !== null) return;
    void checkOnLaunch();
    return watchForUpdates();
  }, []);

  // Backups run in the background (src-tauri/src/backup_commands.rs); a banner says when
  // they keep failing.
  useEffect(() => {
    if (!vault || noteWindow !== null) return;
    return watchBackups();
  }, [vault]);

  // Closing the window saves every open document first, and stays open if one can't be.
  useEffect(() => guardWindowClose(), []);

  // Keep the tree in sync with edits made outside the app.
  useEffect(() => {
    if (!vault) return;
    void refreshTree();
    let unlisten: (() => void) | undefined;
    backend.onVaultChanged(() => void refreshTree()).then((u) => (unlisten = u));
    return () => unlisten?.();
  }, [vault, refreshTree]);

  // A big vault opens before its index is complete; show progress, then refresh.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let gone = false;
    void backend
      .onIndexProgress((p) => {
        if (p.finished) {
          useAppStore.setState({ indexing: null });
          useAppStore.getState().bumpIndex();
        } else useAppStore.setState({ indexing: { done: p.done, total: p.total } });
      })
      .then((u) => (gone ? u() : (unlisten = u)));
    return () => {
      gone = true;
      unlisten?.();
    };
  }, []);

  // Ctrl + mouse wheel zooms each of these on its own (see app/zoom.ts).
  // The side panels zoom their content, not their header and toolbars.
  const leftZoom = useAreaZoomProps("left", { content: true });
  const rightZoom = useAreaZoomProps("right", { content: true });

  if (!vault)
    return (
      <>
        <WelcomeScreen />
        <WindowControls dragStrip />
        <UpdateBanner />
      </>
    );

  return (
    <div
      // Zen mode lays the panels over the note, as a compact window does.
      className={`${zen ? "shell compact zen" : compact ? "shell compact" : "shell"}${boxy ? " boxy" : ""}`}
      data-zen-reveal={zen ? (zenReveal ?? undefined) : undefined}
      // A hidden panel's column is 0 px rather than removed, so it can slide (see .shell).
      style={
        {
          // Compact: the panels open over the note, so they take no column.
          gridTemplateColumns:
            compact || zen
              ? "0px minmax(0, 1fr) 0px"
              : `${showLeft ? leftWidth : 0}px minmax(0, 1fr) ${showRight ? rightWidth : 0}px`,
          "--left-width": `${leftWidth}px`,
          "--right-width": `${rightWidth}px`,
          "--pane-inset": `${pane.inset}px`,
          "--pane-gap": `${pane.gap}px`,
          "--pane-radius": `${pane.radius}px`,
        } as CSSProperties
      }
    >
      {/* Kept mounted while hidden, so the file tree and search keep their state. */}
      <div
        className="sidebar-slot left"
        {...leftZoom}
        data-closed={showLeft ? undefined : ""}
        aria-hidden={showLeft ? undefined : true}
        inert={!showLeft}
      >
        <LeftSidebar />
      </div>
      <main
        className={["content", !showLeft && "left-hidden", !showRight && "right-hidden"]
          .filter(Boolean)
          .join(" ")}
      >
        {/* The left panel's own header holds its hide button; once hidden, it shows here. */}
        {!showLeft && <PanelToggle side="left" className="side-panels-toggle left" />}
        <PanelToggle side="right" className="side-panels-toggle" />
        <ZenToggle />
        {/* Zen mode's grab strip, revealed with the tab row: moves and snaps the window. */}
        {zen && backend.windowFrame && (
          <div className="zen-drag-bar" data-tauri-drag-region title="Drag to move or snap" />
        )}
        {/* Split panes, each with its own tab row (see features/panes). */}
        <Workspace />
      </main>
      {/* The right side (with its live graph) only runs while showing or sliding away. */}
      {rightMounted && (
        <div
          className="sidebar-slot right"
          {...rightZoom}
          data-closed={showRight ? undefined : ""}
          aria-hidden={showRight ? undefined : true}
          inert={!showRight}
        >
          <RightSidebar />
        </div>
      )}
      {/* Compact: clicking beside the open panel closes it. */}
      {compact && !zen && overlay && <div className="overlay-scrim" onMouseDown={closeOverlay} />}
      <WindowControls />
      <Modals />
      <UpdateBanner />
      {noteWindow === null && <BackupBanner />}
      <ConfigProblemBanner />
      {noteWindow === null && <AgentBridge />}
      {noteWindow === null && <PluginHosts />}
      {noteWindow === null && <CaptureShortcut />}
      {noteWindow === null && <TaskReminders />}
      <footer className="statusbar">
        <span className="statusbar-path">{activePath ?? ""}</span>
        {indexing && (
          <span className="muted" role="status">
            Indexing notes… {indexing.done.toLocaleString()} of {indexing.total.toLocaleString()}
          </span>
        )}
        {notice && !error && (
          <span className="notice" title={notice}>
            {notice}
          </span>
        )}
        <RunningTimer />
        {error && (
          <span className="error" role="alert">
            {error}
          </span>
        )}
        {/* The open note puts its word count and save state here (see Editor). */}
        <span ref={setStatusSlot} className="statusbar-doc" />
      </footer>
    </div>
  );
}
