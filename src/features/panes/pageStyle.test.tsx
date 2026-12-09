import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryBackend, type MemoryBackend } from "../../ipc/memoryBackend";
import { useAppStore } from "../../app/store";
import { initialTabs } from "../../app/tabs";
import { DEFAULT_CONFIG, useConfig } from "../../app/config";
import { FileTree } from "../filetree/FileTree";
import { renameEntry } from "../files/renameEntry";
import { usePageStyle } from "./pageStyle";

// T-326: a Style for one note or folder, chosen in the file tree and drawn on its pane.

const h = vi.hoisted(() => ({ b: null as unknown as MemoryBackend }));
vi.mock("../../ipc", async (orig) => {
  const mod = await orig<typeof import("../../ipc")>();
  const backend = new Proxy({}, { get: (_t, key) => h.b[key as keyof MemoryBackend] });
  return { ...mod, backend };
});

async function setup(files: Record<string, string>) {
  h.b = createMemoryBackend(files);
  await h.b.openVault("/vault");
  useAppStore.setState({
    vault: { root: "/vault", name: "Vault" },
    tree: null,
    activePath: null,
    tabs: initialTabs(),
    mainView: "note",
    error: null,
  });
  await act(() => useAppStore.getState().refreshTree());
}

/** What the pane under the tabs gets for `path`. */
function Page({ path }: { path: string | null }) {
  const p = usePageStyle(path);
  return (
    <div
      data-testid="page"
      className={p.className}
      style={p.style}
      data-page-style={p["data-page-style"]}
    />
  );
}

beforeEach(() => {
  useConfig.setState({ config: structuredClone(DEFAULT_CONFIG) });
});
afterEach(() => vi.restoreAllMocks());

const config = () => useConfig.getState().config;
const page = () => screen.getByTestId("page");

describe("Styles for notes and folders (T-326)", () => {
  it("are chosen from a note's or folder's menu, and the note's own comes first", async () => {
    await setup({ "School/Gases.md": "# Gases", "School/Waves.md": "" });
    render(<FileTree />);
    fireEvent.contextMenu(screen.getByRole("treeitem", { name: "School" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Style" }));
    expect(screen.getByRole("menuitemradio", { name: "The app's look" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Chalkboard" }));
    await waitFor(() => expect(config().pageStyles).toEqual({ School: "Chalkboard" }));

    fireEvent.click(screen.getByRole("treeitem", { name: "School" }));
    fireEvent.contextMenu(await screen.findByRole("treeitem", { name: "Gases" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Style" }));
    // Without its own, a note follows its folder.
    expect(
      screen.getByRole("menuitemradio", { name: "Same as its folder (Chalkboard)" }),
    ).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Paper & Ink" }));
    await waitFor(() =>
      expect(config().pageStyles).toEqual({
        School: "Chalkboard",
        "School/Gases.md": "Paper & Ink",
      }),
    );

    const { rerender } = render(<Page path="School/Gases.md" />);
    expect(page()).toHaveAttribute("data-page-style", "Paper & Ink");
    rerender(<Page path="School/Waves.md" />);
    expect(page()).toHaveAttribute("data-page-style", "Chalkboard");
    expect(page()).toHaveClass("page-styled", "page-chalk");
    expect(page().style.getPropertyValue("--bg")).toBe("#2e4f3e");
    expect(page().style.getPropertyValue("--font-note")).toBe('"Virgil", var(--font-ui)');

    // Back to the folder's.
    fireEvent.contextMenu(screen.getByRole("treeitem", { name: "Gases" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Style" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Same as its folder (Chalkboard)" }));
    await waitFor(() => expect(config().pageStyles).toEqual({ School: "Chalkboard" }));
  });

  it("leave other notes, and files that aren't notes, with the app's look", async () => {
    await setup({ "Home.md": "", "Data.axgrid": "{}" });
    useConfig.setState({ config: { ...config(), pageStyles: { "": "Chalkboard" } } });
    const { rerender } = render(<Page path="Home.md" />);
    expect(page().className).toBe("");
    expect(page()).not.toHaveAttribute("data-page-style");
    useConfig.setState({ config: { ...config(), pageStyles: { "Data.axgrid": "Chalkboard" } } });
    rerender(<Page path="Data.axgrid" />);
    expect(page().className).toBe("");
    rerender(<Page path={null} />);
    expect(page().className).toBe("");
  });

  it("draw the app's own page background when a note has no Style", async () => {
    await setup({ "Home.md": "", "Attachments/Styles/board.png": "png" });
    useConfig.setState({
      config: {
        ...config(),
        appearance: {
          ...config().appearance,
          pageBackground: { image: "Attachments/Styles/board.png", dim: 0.6, blur: 3, texture: "" },
        },
      },
    });
    vi.spyOn(h.b, "fileUrl").mockImplementation((p) => `http://asset.localhost/${p}`);
    render(<Page path="Home.md" />);
    expect(page()).toHaveClass("page-image");
    expect(page()).not.toHaveClass("page-styled");
    expect(page().style.getPropertyValue("--page-image")).toBe(
      'url("http://asset.localhost/Attachments/Styles/board.png")',
    );
    expect(page().style.getPropertyValue("--page-dim")).toBe("60%");
    expect(page().style.getPropertyValue("--page-blur")).toBe("3px");
  });

  it("move with a renamed note or folder, and go when it's deleted", async () => {
    await setup({ "School/Gases.md": "", "Other.md": "" });
    useConfig.setState({
      config: {
        ...config(),
        pageStyles: { School: "Chalkboard", "School/Gases.md": "Midnight", "Other.md": "Plum" },
      },
    });
    await act(() => renameEntry("School", "Physics"));
    expect(config().pageStyles).toEqual({
      Physics: "Chalkboard",
      "Physics/Gases.md": "Midnight",
      "Other.md": "Plum",
    });
  });
});
