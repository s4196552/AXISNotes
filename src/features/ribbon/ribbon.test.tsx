import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Star } from "lucide-react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryBackend, type MemoryBackend } from "../../ipc/memoryBackend";
import { DEFAULT_CONFIG, useConfig } from "../../app/config";
import { useAppStore } from "../../app/store";
import { useLayout } from "../../app/layout";
import { installZoom, useAreaZoom, useAreaZoomProps } from "../../app/zoom";
import { useSidebarChat } from "../ai/sidebarChatState";
import { LeftSidebar } from "../panels/Sidebars";
import { Settings } from "../settings/Settings";
import { arrange, moveInOrder, registerRibbonItem, ribbonItems } from "./registry";

const h = vi.hoisted(() => ({ b: null as unknown as MemoryBackend }));
vi.mock("../../ipc", async (orig) => {
  const mod = await orig<typeof import("../../ipc")>();
  const backend = new Proxy({}, { get: (_t, key) => h.b[key as keyof MemoryBackend] });
  return { ...mod, backend };
});

beforeEach(async () => {
  h.b = createMemoryBackend({});
  await h.b.openVault("/v");
  await useAppStore.getState().openVault("/v");
  useConfig.setState({ config: structuredClone(DEFAULT_CONFIG) });
});

const ribbonLabels = () =>
  within(screen.getByRole("toolbar", { name: "Ribbon buttons" }))
    .getAllByRole("button")
    .map((b) => b.getAttribute("aria-label"));
const savedRibbon = async () =>
  JSON.parse((await h.b.readFile(".axisnotes/config.json")).content).ribbon;

/**
 * A pointer drag from one button onto the top (or bottom) half of another (jsdom has no
 * layout: the target's box and the element under the pointer are given).
 */
async function drag(from: HTMLElement, to: HTMLElement, half: "top" | "middle" | "bottom" = "top") {
  const box = { left: 0, top: 0, width: 30, height: 30, right: 30, bottom: 30, x: 0, y: 0 };
  vi.spyOn(to, "getBoundingClientRect").mockReturnValue(box as DOMRect);
  document.elementFromPoint = () => to;
  const y = { top: 5, middle: 15, bottom: 25 }[half];
  fireEvent.pointerDown(from, { button: 0, clientX: 15, clientY: 300 });
  fireEvent.pointerMove(window, { clientX: 15, clientY: y });
  fireEvent.pointerUp(window, { clientX: 15, clientY: y });
  // The click that ends a drag is swallowed until the next task (usePointerDrag).
  await act(() => new Promise((r) => setTimeout(r, 0)));
}

describe("ribbon order", () => {
  it("keeps the saved order, adds new buttons at the end and skips unavailable ones", () => {
    const item = (id: string, available?: () => boolean) => ({
      id,
      label: id,
      Icon: Star,
      source: "test",
      run: () => {},
      available,
    });
    const all = [item("a"), item("b"), item("c", () => false), item("d")];
    expect(arrange(all, ["d", "a"], DEFAULT_CONFIG).map((i) => i.id)).toEqual(["d", "a", "b"]);
    // Moving keeps an unavailable button's saved place after the shown ones.
    expect(moveInOrder(["d", "a", "b"], ["c", "d", "a"], "b", "d")).toEqual(["b", "d", "a", "c"]);
    expect(moveInOrder(["a", "b"], [], "a", null)).toEqual(["b", "a"]);
  });
});

describe("the ribbon beside the left panel", () => {
  it("shows AXISNotes' buttons and runs them; the view buttons above the panel go", () => {
    render(<LeftSidebar />);
    expect(ribbonLabels()).toEqual([
      "Home",
      "New note",
      "Today's daily note",
      "Search",
      "AI chat",
      "Graph view",
      "Tasks",
      "Time report",
      "Quick switcher",
      "Command palette",
      "AXIS Hub",
    ]);
    expect(screen.queryByRole("toolbar", { name: "Open a view" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Tasks" }));
    expect(useAppStore.getState().mainView).toBe("tasks");
    fireEvent.click(screen.getByRole("button", { name: "AXIS Hub" }));
    expect(useAppStore.getState().leftPanel).toBe("hub");
  });

  it("opens AI chat in the right panel, and closes it when pressed again (T-255)", () => {
    useLayout.getState().setPanels({ right: false });
    render(<LeftSidebar />);
    fireEvent.click(screen.getByRole("button", { name: "AI chat" }));
    expect(useSidebarChat.getState().open).toBe(true);
    expect(useLayout.getState().right).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "AI chat" }));
    expect(useSidebarChat.getState().open).toBe(false);
  });

  it("shows a plugin's button only while the plugin is on, and lets plugins add their own", () => {
    useConfig.setState({ config: { ...DEFAULT_CONFIG, hubEnabled: false } });
    render(<LeftSidebar />);
    expect(ribbonLabels()).not.toContain("AXIS Hub");
    const run = vi.fn();
    let remove = () => {};
    act(() => {
      remove = registerRibbonItem({
        id: "test:star",
        label: "Star",
        Icon: Star,
        source: "Star plugin",
        run,
      });
    });
    fireEvent.click(screen.getByRole("button", { name: "Star" }));
    expect(run).toHaveBeenCalledOnce();
    act(() => remove());
    expect(ribbonLabels()).not.toContain("Star");
    expect(ribbonItems().some((i) => i.id === "test:star")).toBe(false);
  });

  it("reorders by drag and drop, and with Alt+arrow keys, saving the order", async () => {
    render(<LeftSidebar />);
    await drag(
      screen.getByRole("button", { name: "Tasks" }),
      screen.getByRole("button", { name: "Home" }),
    );
    expect(ribbonLabels().slice(0, 2)).toEqual(["Tasks", "Home"]);
    // Dropping on the lower half of a button puts it after that one.
    await drag(
      screen.getByRole("button", { name: "Tasks" }),
      screen.getByRole("button", { name: "Search" }),
      "bottom",
    );
    expect(ribbonLabels().slice(0, 4)).toEqual([
      "Home",
      "New note",
      "Today's daily note",
      "Search",
    ]);
    expect(ribbonLabels()[4]).toBe("Tasks");
    fireEvent.keyDown(screen.getByRole("button", { name: "Tasks" }), {
      key: "ArrowUp",
      altKey: true,
    });
    expect(ribbonLabels()[3]).toBe("Tasks");
    await waitFor(async () =>
      expect((await savedRibbon()).order.slice(0, 4)).toEqual([
        "core:home",
        "core:new-note",
        "core:daily",
        "core:tasks",
      ]),
    );
    // Plain arrows move focus between buttons (one tab stop for the whole ribbon).
    const home = screen.getByRole("button", { name: "Home" });
    expect(home).toHaveAttribute("tabindex", "0");
    home.focus();
    fireEvent.keyDown(home, { key: "ArrowDown" });
    expect(screen.getByRole("button", { name: "New note" })).toHaveFocus();
  });

  it("zooms on its own with Ctrl + mouse wheel, not the left panel around it", () => {
    act(() => useAreaZoom.getState().resetAll());
    // In the app the left panel's slot carries the "left" zoom area.
    function LeftSlot() {
      return (
        <div {...useAreaZoomProps("left", { content: true })}>
          <LeftSidebar />
        </div>
      );
    }
    render(<LeftSlot />);
    const stop = installZoom();
    const wheel = (el: Element, deltaY: number) => {
      const e = new WheelEvent("wheel", { deltaY, ctrlKey: true, bubbles: true, cancelable: true });
      act(() => void el.dispatchEvent(e));
      return e.defaultPrevented;
    };
    const ribbon = screen.getByRole("navigation", { name: "Ribbon" });
    expect(wheel(screen.getByRole("button", { name: "Home" }), -100)).toBe(true);
    expect(useAreaZoom.getState().areas).toEqual({ ribbon: 1.1 });
    expect(ribbon.style.getPropertyValue("--area-zoom")).toBe("1.1");
    expect(useAppStore.getState().notice).toBe("Ribbon 110% (Ctrl + 0 resets)");
    // The gap below the buttons is still the ribbon.
    wheel(ribbon, 100);
    wheel(ribbon, 100);
    expect(useAreaZoom.getState().areas).toEqual({ ribbon: 0.9 });
    act(() => useAreaZoom.getState().resetAll());
    expect(ribbon.style.getPropertyValue("--area-zoom")).toBe("");
    stop();
  });
});

describe("ribbon folders and dividers (T-330)", () => {
  const toolbar = () => screen.getByRole("toolbar", { name: "Ribbon buttons" });
  const rightClick = (el: Element) => fireEvent.contextMenu(el, { clientX: 20, clientY: 20 });
  const menuItem = (name: string) => screen.getByRole("menuitem", { name });

  it("drops a button onto another to make a folder, opens it, and drags a button out", async () => {
    render(<LeftSidebar />);
    await drag(
      screen.getByRole("button", { name: "Tasks" }),
      screen.getByRole("button", { name: "Graph view" }),
      "middle",
    );
    const head = screen.getByRole("button", { name: "Folder" });
    expect(head).toHaveAttribute("aria-expanded", "false");
    // Closed, the folder shows its buttons' icons but not the buttons themselves.
    expect(screen.queryByRole("button", { name: "Tasks" })).toBeNull();
    expect(screen.getByRole("group", { name: "Folder folder" })).toBeInTheDocument();
    // In the folder's place: where Graph view was.
    expect(ribbonLabels().slice(4, 7)).toEqual(["AI chat", "Folder", "Time report"]);
    fireEvent.click(head);
    expect(head).toHaveAttribute("aria-expanded", "true");
    const group = screen.getByRole("group", { name: "Folder folder" });
    expect(
      within(group)
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label")),
    ).toEqual(["Folder", "Graph view", "Tasks"]);
    fireEvent.click(screen.getByRole("button", { name: "Tasks" }));
    expect(useAppStore.getState().mainView).toBe("tasks");
    await waitFor(async () =>
      expect(Object.values((await savedRibbon()).folders)).toEqual([
        { name: "Folder", items: ["core:graph", "core:tasks"], color: "", open: true },
      ]),
    );
    // Dragging Tasks out, onto the top of Home: the folder is left with one button and goes.
    await drag(
      screen.getByRole("button", { name: "Tasks" }),
      screen.getByRole("button", { name: "Home" }),
    );
    expect(screen.queryByRole("group", { name: "Folder folder" })).toBeNull();
    expect(ribbonLabels().slice(0, 2)).toEqual(["Tasks", "Home"]);
    expect(ribbonLabels()).toContain("Graph view");
  });

  it("adds a button to a folder by dropping it on the folder, and Alt+arrows move it out", async () => {
    render(<LeftSidebar />);
    await drag(
      screen.getByRole("button", { name: "Tasks" }),
      screen.getByRole("button", { name: "Graph view" }),
      "middle",
    );
    await drag(
      screen.getByRole("button", { name: "Search" }),
      screen.getByRole("group", { name: "Folder folder" }),
      "middle",
    );
    fireEvent.click(screen.getByRole("button", { name: "Folder" }));
    const group = () => screen.getByRole("group", { name: "Folder folder" });
    expect(
      within(group())
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label")),
    ).toEqual(["Folder", "Graph view", "Tasks", "Search"]);
    fireEvent.keyDown(screen.getByRole("button", { name: "Search" }), {
      key: "ArrowUp",
      altKey: true,
    });
    expect(within(group()).getAllByRole("button")[2]).toHaveAccessibleName("Search");
    // Alt+↓ past the folder's last button takes it out, after the folder.
    fireEvent.keyDown(screen.getByRole("button", { name: "Tasks" }), {
      key: "ArrowDown",
      altKey: true,
    });
    expect(within(group()).queryByRole("button", { name: "Tasks" })).toBeNull();
    const labels = ribbonLabels();
    expect(labels[labels.indexOf("Search") + 1]).toBe("Tasks");
  });

  it("adds and removes dividers by right-click", async () => {
    render(<LeftSidebar />);
    rightClick(screen.getByRole("button", { name: "Search" }));
    fireEvent.click(menuItem("Add divider below"));
    const separators = () => within(toolbar()).queryAllByRole("separator");
    expect(separators()).toHaveLength(1);
    // The divider sits between Search and AI chat.
    const kids = [...toolbar().children].map(
      (c) => c.getAttribute("aria-label") ?? c.getAttribute("role"),
    );
    expect(kids.slice(3, 6)).toEqual(["Search", "separator", "AI chat"]);
    await waitFor(async () =>
      expect((await savedRibbon()).order.some((id: string) => id.startsWith("divider:"))).toBe(
        true,
      ),
    );
    // On the empty space: a divider at the end.
    rightClick(screen.getByRole("navigation", { name: "Ribbon" }));
    fireEvent.click(menuItem("Add divider"));
    expect(separators()).toHaveLength(2);
    expect(toolbar().lastElementChild).toHaveAttribute("role", "separator");
    rightClick(separators()[0]!);
    fireEvent.click(menuItem("Remove divider"));
    expect(separators()).toHaveLength(1);
  });

  it("makes, renames, colours and ungroups folders from the menu", async () => {
    render(<LeftSidebar />);
    rightClick(screen.getByRole("button", { name: "Tasks" }));
    fireEvent.click(menuItem("Add to folder"));
    fireEvent.click(menuItem("New folder with Time report"));
    const head = screen.getByRole("button", { name: "Folder" });
    rightClick(head);
    fireEvent.click(menuItem("Rename folder…"));
    const name = screen.getByRole("textbox", { name: "Folder name" });
    fireEvent.change(name, { target: { value: "Views" } });
    fireEvent.keyDown(name, { key: "Enter" });
    expect(screen.getByRole("button", { name: "Views" })).toBeInTheDocument();
    rightClick(screen.getByRole("button", { name: "Views" }));
    fireEvent.click(menuItem("Folder colour"));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Green" }));
    expect(
      screen.getByRole("group", { name: "Views folder" }).style.getPropertyValue("--folder-color"),
    ).toBe("#30a46c");
    await waitFor(async () =>
      expect(Object.values((await savedRibbon()).folders)).toEqual([
        { name: "Views", items: ["core:tasks", "core:time"], color: "#30a46c", open: false },
      ]),
    );
    rightClick(screen.getByRole("button", { name: "Views" }));
    fireEvent.click(menuItem("Ungroup folder"));
    expect(screen.queryByRole("group", { name: "Views folder" })).toBeNull();
    expect(ribbonLabels().slice(6, 8)).toEqual(["Tasks", "Time report"]);
  });

  it("hides a button from its menu", () => {
    render(<LeftSidebar />);
    rightClick(screen.getByRole("button", { name: "Search" }));
    fireEvent.click(menuItem("Hide button"));
    expect(ribbonLabels()).not.toContain("Search");
  });
});

describe("Settings → Appearance → Ribbon", () => {
  it("lists folders and dividers, renames, ungroups and adds dividers", async () => {
    render(
      <>
        <LeftSidebar />
        <Settings section="ribbon" onClose={vi.fn()} />
      </>,
    );
    await drag(
      screen.getByRole("button", { name: "Tasks" }),
      screen.getByRole("button", { name: "Graph view" }),
      "middle",
    );
    const nested = screen.getByRole("list", { name: "Folder" });
    expect(
      within(nested)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["Graph view", "Tasks"]);
    fireEvent.change(screen.getByRole("textbox", { name: "Folder name" }), {
      target: { value: "Views" },
    });
    expect(screen.getByRole("button", { name: "Views" })).toBeInTheDocument();
    // In a folder, the arrows past its end take a button out.
    fireEvent.click(screen.getByRole("button", { name: "Move Graph view up" }));
    expect(screen.queryByRole("list", { name: "Views" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add divider" }));
    expect(
      within(screen.getByRole("toolbar", { name: "Ribbon buttons" })).queryAllByRole("separator"),
    ).toHaveLength(1);
    expect(screen.getByText("Divider")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reset buttons" }));
    expect(screen.queryByText("Divider")).toBeNull();
    await waitFor(async () =>
      expect(await savedRibbon()).toMatchObject({ order: [], hidden: [], folders: {} }),
    );
  });

  it("turns the ribbon off and on, hides buttons and moves them", async () => {
    render(
      <>
        <LeftSidebar />
        <Settings section="ribbon" onClose={vi.fn()} />
      </>,
    );
    const list = screen.getByRole("list", { name: "Buttons" });
    expect(within(list).getByText(/added by AXIS Hub/)).toBeInTheDocument();
    fireEvent.click(within(list).getByRole("checkbox", { name: "Show Time report" }));
    expect(ribbonLabels()).not.toContain("Time report");
    fireEvent.click(within(list).getByRole("button", { name: "Move Home down" }));
    expect(ribbonLabels().slice(0, 2)).toEqual(["New note", "Home"]);
    await waitFor(async () =>
      expect(await savedRibbon()).toMatchObject({ enabled: true, hidden: ["core:time"] }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Reset buttons" }));
    expect(ribbonLabels()[0]).toBe("Home");
    expect(ribbonLabels()).toContain("Time report");
    fireEvent.click(screen.getByRole("checkbox", { name: "Show the ribbon" }));
    expect(screen.queryByRole("navigation", { name: "Ribbon" })).toBeNull();
    expect(screen.getByRole("toolbar", { name: "Open a view" })).toBeInTheDocument();
  });
});
