import {
  CalendarDays,
  Clock,
  Command,
  FileSearch,
  House,
  ListChecks,
  Search,
  Waypoints,
} from "lucide-react";
import { AiIcon } from "../ai/AiIcon";
import { NewNoteIcon } from "../icons/fileIcons";
import { allCommands } from "../commands/registry";
import { useAppStore } from "../../app/store";
import { showLeftPanel, useLayout } from "../../app/layout";
import { openSidebarChat, useSidebarChat } from "../ai/sidebarChatState";
import { registerRibbonItem } from "./registry";

/** Run an app command by id (the same action as its shortcut and the palette). */
const command = (id: string) => () =>
  allCommands()
    .find((c) => c.id === id)
    ?.run();

// AXISNotes' own ribbon buttons, in their default order.
for (const item of [
  {
    id: "core:home",
    label: "Home",
    Icon: House,
    run: () => useAppStore.getState().openDashboard(""),
  },
  {
    id: "core:new-note",
    label: "New note",
    Icon: NewNoteIcon,
    run: command("new-note"),
  },
  {
    id: "core:daily",
    label: "Today's daily note",
    Icon: CalendarDays,
    run: command("daily"),
  },
  {
    id: "core:search",
    label: "Search",
    Icon: Search,
    run: () => {
      showLeftPanel();
      useAppStore.getState().setLeftPanel("search");
    },
  },
  {
    id: "core:ai",
    label: "AI chat",
    Icon: AiIcon,
    // Opens AI chat about the open note; pressed again while it's showing, closes it.
    run: () => {
      const right = useLayout.getState();
      const showing = useSidebarChat.getState().open && (right.right || right.overlay === "right");
      if (showing) useSidebarChat.setState({ open: false });
      else openSidebarChat();
    },
  },
  {
    id: "core:graph",
    label: "Graph view",
    Icon: Waypoints,
    run: () => useAppStore.getState().setMainView("graph"),
  },
  {
    id: "core:tasks",
    label: "Tasks",
    Icon: ListChecks,
    run: () => useAppStore.getState().setMainView("tasks"),
  },
  {
    id: "core:time",
    label: "Time report",
    Icon: Clock,
    run: () => useAppStore.getState().setMainView("time"),
  },
  {
    id: "core:switcher",
    label: "Quick switcher",
    Icon: FileSearch,
    run: command("switcher"),
  },
  {
    id: "core:palette",
    label: "Command palette",
    Icon: Command,
    run: command("palette"),
  },
])
  registerRibbonItem({ ...item, source: "AXISNotes" });
