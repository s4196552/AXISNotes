import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryBackend, type MemoryBackend } from "../../ipc/memoryBackend";
import { useAppStore } from "../../app/store";
import { DEFAULT_CONFIG, useConfig } from "../../app/config";
import { allCommands } from "../commands/registry";
import { ribbonItems } from "../ribbon/registry";
import { PluginsSettings } from "../settings/PluginsSettings";
import "../plugins/register";
import { LibraryView } from "./LibraryView";
import { useLibraryRequests } from "./libraryActions";

const h = vi.hoisted(() => ({ b: null as unknown as MemoryBackend }));
vi.mock("../../ipc", async (orig) => {
  const mod = await orig<typeof import("../../ipc")>();
  const backend = new Proxy({}, { get: (_t, key) => h.b[key as keyof MemoryBackend] });
  return { ...mod, backend };
});

const DUNE = [
  "---",
  "library: book",
  "creator: Frank Herbert",
  "number: 1",
  "year: 1965",
  "status: Finished",
  "rating: Masterpiece",
  "tags: [scifi]",
  "publisher: Chilton",
  "---",
  "",
  "## Notes",
  "",
  "Spice.",
  "",
].join("\n");

const AKIRA = "---\nlibrary: movie\nstatus: Plan to watch\n---\n";

const setLibrary = (patch: Partial<typeof DEFAULT_CONFIG.plugins.library>) =>
  act(() =>
    useConfig.getState().update((c) => ({
      ...c,
      plugins: { ...c.plugins, library: { ...c.plugins.library, ...patch } },
    })),
  );

const read = async (path: string) => (await h.b.readFile(path)).content;

beforeEach(async () => {
  localStorage.clear();
  // jsdom has no object URLs; the memory backend shows saved images through them.
  URL.createObjectURL = vi.fn(() => "blob:cover");
  h.b = createMemoryBackend({
    "Library/Dune.md": DUNE,
    "Library/Akira.md": AKIRA,
    "Library/Reading list.md": "# Not an item\n",
    "Elsewhere/Stray.md": "---\nlibrary: book\n---\n",
  });
  useConfig.setState({ config: structuredClone(DEFAULT_CONFIG), loaded: true });
  useAppStore.setState({ vault: { root: "/v", name: "V" }, activePath: null, error: null });
  useLibraryRequests.setState({ pendingAdd: false });
  await act(() => useAppStore.getState().refreshTree());
});

const cards = () =>
  within(screen.getByRole("list", { name: "Library items" }))
    .getAllByRole("button", { name: /^Open / })
    .map((b) => b.getAttribute("aria-label"));

describe("AXISLibrary while off", () => {
  it("is off by default: no view, ribbon button or commands", () => {
    expect(DEFAULT_CONFIG.plugins.library.enabled).toBe(false);
    render(<LibraryView />);
    expect(screen.getByText("AXISLibrary is turned off.")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Library items" })).toBeNull();
    const config = useConfig.getState().config;
    expect(ribbonItems().some((i) => i.id === "library:open" && i.available!(config))).toBe(false);
    const on = allCommands()
      .filter((c) => c.available?.() ?? true)
      .map((c) => c.id);
    expect(on).not.toContain("library-open");
    expect(on).not.toContain("library-add");
  });
});

describe("AXISLibrary", () => {
  beforeEach(() => setLibrary({ enabled: true }));

  it("shows the library folder's items as cards with their details", async () => {
    render(<LibraryView />);
    await screen.findByRole("list", { name: "Library items" });
    expect(cards()).toEqual(["Open Akira", "Open Dune"]);
    const dune = screen.getByRole("button", { name: "Open Dune" });
    expect(dune.textContent).toContain("Frank Herbert · Book 1 · 1965");
    expect(dune.textContent).toContain("Masterpiece");
    expect(dune.textContent).toContain("#scifi");
    expect(dune.textContent).toContain("Finished");
    // An item without a rating or tags says so, and shows its type as the tag.
    const akira = screen.getByRole("button", { name: "Open Akira" });
    expect(akira.textContent).toContain("Not Rated Yet");
    expect(akira.textContent).toContain("#Movie");
  });

  it("filters by type, rating and search, and remembers the type", async () => {
    const { unmount } = render(<LibraryView />);
    await screen.findByRole("list", { name: "Library items" });
    fireEvent.click(screen.getByRole("tab", { name: /Movies/ }));
    expect(cards()).toEqual(["Open Akira"]);
    fireEvent.click(screen.getByRole("tab", { name: /All/ }));
    fireEvent.change(screen.getByRole("combobox", { name: "Rating" }), {
      target: { value: "Masterpiece" },
    });
    expect(cards()).toEqual(["Open Dune"]);
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Search the library" }), {
      target: { value: "zzz" },
    });
    expect(screen.getByText("Nothing matches these filters.")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /Books/ }));
    unmount();
    render(<LibraryView />);
    await screen.findByRole("list", { name: "Library items" });
    expect(screen.getByRole("tab", { name: /Books/ })).toHaveAttribute("aria-selected", "true");
  });

  it("opens an item's note when its card is clicked", async () => {
    render(<LibraryView />);
    fireEvent.click(await screen.findByRole("button", { name: "Open Dune" }));
    expect(useAppStore.getState().activePath).toBe("Library/Dune.md");
  });

  it("adds an item with an uploaded cover as a new note", async () => {
    render(<LibraryView />);
    await screen.findByRole("list", { name: "Library items" });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    const dialog = screen.getByRole("dialog", { name: "Add to the library" });
    const q = within(dialog);
    fireEvent.click(q.getByRole("radio", { name: /Show/ }));
    fireEvent.change(q.getByRole("textbox", { name: "Title" }), {
      target: { value: "Severance: Season 2" },
    });
    fireEvent.change(q.getByRole("textbox", { name: "Creator" }), {
      target: { value: "Dan Erickson" },
    });
    fireEvent.change(q.getByRole("textbox", { name: "Season" }), { target: { value: "2" } });
    fireEvent.change(q.getByRole("combobox", { name: "Rating" }), { target: { value: "Great" } });
    const png = new File([new Uint8Array([137, 80, 78, 71])], "poster.png", { type: "image/png" });
    fireEvent.change(q.getByLabelText("Cover image"), { target: { files: [png] } });
    await waitFor(() => expect(q.getByRole("img", { name: "Cover" })).toBeTruthy());
    fireEvent.click(q.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const text = await read("Library/Severance Season 2.md");
    expect(text).toContain("library: show");
    expect(text).toContain("creator: Dan Erickson");
    expect(text).toContain("number: 2");
    expect(text).toContain("rating: Great");
    expect(text).toContain("status: Plan to watch");
    expect(text).toMatch(/cover: "\[\[Library\/Covers\/Severance Season 2\.png\]\]"/);
    expect((await h.b.readFile("Library/Covers/Severance Season 2.png")).content).toBeDefined();
    await waitFor(() => expect(cards()).toContain("Open Severance Season 2"));
  });

  it("refuses a file that isn't an image, and an item without a title", async () => {
    render(<LibraryView />);
    await screen.findByRole("list", { name: "Library items" });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    const q = within(screen.getByRole("dialog"));
    const txt = new File(["hi"], "notes.txt", { type: "text/plain" });
    fireEvent.change(q.getByLabelText("Cover image"), { target: { files: [txt] } });
    expect(q.getByRole("alert").textContent).toMatch(/Choose an image file/);
    fireEvent.click(q.getByRole("button", { name: "Add" }));
    expect(q.getByRole("alert").textContent).toBe("Give it a title.");
  });

  it("edits an item's details in its note, keeping the rest, and renames it", async () => {
    render(<LibraryView />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Dune" }));
    const q = within(screen.getByRole("dialog", { name: "Edit Dune" }));
    expect(q.getByRole("textbox", { name: "Author" })).toHaveValue("Frank Herbert");
    fireEvent.change(q.getByRole("textbox", { name: "Title" }), {
      target: { value: "Dune Messiah" },
    });
    fireEvent.change(q.getByRole("textbox", { name: "Book number" }), { target: { value: "2" } });
    fireEvent.change(q.getByRole("combobox", { name: "Rating" }), { target: { value: "" } });
    fireEvent.click(q.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const text = await read("Library/Dune Messiah.md");
    expect(text).toContain("number: 2");
    expect(text).not.toContain("rating:");
    expect(text).toContain("publisher: Chilton");
    expect(text).toContain("Spice.");
    await expect(h.b.readFile("Library/Dune.md")).rejects.toBeTruthy();
  });

  it("opens the Add dialog from the command palette's Library: Add", async () => {
    const add = allCommands().find((c) => c.id === "library-add")!;
    expect(add.available?.()).toBe(true);
    act(() => void add.run());
    expect(useAppStore.getState().mainView).toBe("library");
    render(<LibraryView />);
    expect(await screen.findByRole("dialog", { name: "Add to the library" })).toBeTruthy();
    expect(useLibraryRequests.getState().pendingAdd).toBe(false);
  });

  it("reads items from the folder set in Settings", async () => {
    render(<PluginsSettings />);
    const folder = screen.getByRole("textbox", { name: "Library folder" });
    fireEvent.change(folder, { target: { value: " /Elsewhere/ " } });
    fireEvent.blur(folder);
    expect(useConfig.getState().config.plugins.library.folder).toBe("Elsewhere");
    fireEvent.click(screen.getByRole("checkbox", { name: "Rating" }));
    expect(useConfig.getState().config.plugins.library.showRating).toBe(false);
  });
});
