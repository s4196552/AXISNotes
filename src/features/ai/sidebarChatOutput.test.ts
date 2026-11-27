import { describe, expect, it } from "vitest";
import type { VaultEntry } from "../../ipc";
import {
  effectiveOutput,
  freePath,
  loadOutput,
  namesIn,
  outputProblem,
  outputTitle,
  saveOutput,
  withAnswer,
} from "./sidebarChatOutput";

describe("where an answer can go (T-298)", () => {
  it("allows a temporary chat answer except a drawing", () => {
    expect(outputProblem("markdown", "chat", "none")).toBeNull();
    expect(outputProblem("html", "chat", "note")).toBeNull();
    expect(outputProblem("canvas", "chat", "note")).toMatch(/needs a canvas/);
  });
  it("always allows a new file", () => {
    for (const f of ["markdown", "html", "canvas"] as const)
      for (const t of ["note", "notes", "canvas", "none"] as const)
        expect(outputProblem(f, "new", t)).toBeNull();
  });
  it("puts an answer in the same file only where it fits", () => {
    expect(outputProblem("markdown", "same", "note")).toBeNull();
    expect(outputProblem("canvas", "same", "canvas")).toBeNull();
    expect(outputProblem("html", "same", "note")).toMatch(/Markdown note/);
    expect(outputProblem("markdown", "same", "canvas")).toMatch(/can't go on a canvas/);
    expect(outputProblem("canvas", "same", "note")).toMatch(/Only a canvas/);
    expect(outputProblem("markdown", "same", "notes")).toMatch(/one note/);
    expect(outputProblem("markdown", "same", "none")).toMatch(/Open a note/);
  });
  it("falls back to a place that works", () => {
    expect(effectiveOutput({ format: "canvas", destination: "chat" }, "note")).toEqual({
      format: "canvas",
      destination: "new",
    });
    expect(effectiveOutput({ format: "canvas", destination: "chat" }, "canvas").destination).toBe(
      "same",
    );
    expect(effectiveOutput({ format: "html", destination: "same" }, "note").destination).toBe(
      "chat",
    );
    expect(effectiveOutput({ format: "markdown", destination: "same" }, "note").destination).toBe(
      "same",
    );
  });
});

describe("saved choices", () => {
  it("defaults to drawing on a canvas and to a chat answer about a note", () => {
    const root = `/v-${Math.random()}`;
    expect(loadOutput(root, "canvas")).toEqual({ format: "canvas", destination: "same" });
    expect(loadOutput(root, "note")).toEqual({ format: "markdown", destination: "chat" });
  });
  it("keeps notes' and canvases' choices apart, and ignores bad values", () => {
    const root = `/v-${Math.random()}`;
    saveOutput(root, "note", { format: "html", destination: "new" });
    expect(loadOutput(root, "note")).toEqual({ format: "html", destination: "new" });
    expect(loadOutput(root, "canvas").format).toBe("canvas");
    localStorage.setItem(`axisnotes:sidebar-output:canvas:${root}`, '{"format":"pdf"}');
    expect(loadOutput(root, "canvas")).toEqual({ format: "canvas", destination: "same" });
  });
});

describe("new files", () => {
  it("names a file from the question's first words", () => {
    expect(outputTitle('What is "ATP"? / energy: [[cells]]')).toBe("What is ATP energy cells");
    expect(outputTitle("   ...  ")).toBe("AI answer");
    const long = outputTitle("word ".repeat(40));
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long.endsWith("word")).toBe(true);
  });
  it("finds a free name in the folder", () => {
    const tree: VaultEntry = {
      path: "",
      name: "",
      kind: "dir",
      modifiedMs: 0,
      children: [
        {
          path: "School",
          name: "School",
          kind: "dir",
          modifiedMs: 0,
          children: [{ path: "School/Cells.md", name: "Cells.md", kind: "file", modifiedMs: 0 }],
        },
      ],
    };
    expect(namesIn(tree, "School")).toEqual(["Cells.md"]);
    expect(namesIn(tree, "Missing")).toEqual([]);
    expect(freePath("School", "Cells", ".md", namesIn(tree, "School"))).toBe("School/Cells 1.md");
    expect(freePath("", "Cells", ".md", [])).toBe("Cells.md");
  });
});

describe("adding to a note", () => {
  it("puts the answer after the selection, between blank lines", () => {
    expect(withAnswer("A\n\nB\n", 1, "\nNew\n")).toBe("A\n\nNew\n\nB\n");
  });
  it("adds to the end, or makes the whole note", () => {
    expect(withAnswer("A\n", 2, "New")).toBe("A\n\nNew\n");
    expect(withAnswer("", 0, "New")).toBe("New\n");
  });
});
