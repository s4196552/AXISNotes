import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PATH_MIME } from "../../lib/fileKinds";
import { droppedPaths, TreeDrop } from "./treeDrop";

// Files dragged out of the tree onto a note, board, canvas or heatmap (T-349).

class Data {
  private readonly held = new Map<string, string>();
  get types() {
    return [...this.held.keys()];
  }
  setData(type: string, value: string) {
    this.held.set(type, value);
  }
  getData(type: string) {
    return this.held.get(type) ?? "";
  }
}
class Drag extends MouseEvent {
  readonly dataTransfer: DataTransfer | null;
  constructor(type: string, init: DragEventInit) {
    super(type, init);
    this.dataTransfer = init.dataTransfer ?? null;
  }
}

let tree: HTMLElement;
let note: HTMLElement;
let under: Element | null;
beforeEach(() => {
  vi.stubGlobal("DataTransfer", Data);
  vi.stubGlobal("DragEvent", Drag);
  document.body.innerHTML = "<div id=tree></div><div id=note><p></p></div><div id=other></div>";
  tree = document.querySelector<HTMLElement>("#tree")!;
  note = document.querySelector<HTMLElement>("#note")!;
  document.elementFromPoint = () => under;
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

it("hands every dragged path to what takes them, and says when it leaves", () => {
  const seen: string[] = [];
  note.addEventListener("dragover", (e) => {
    if (e.dataTransfer!.types.includes(PATH_MIME)) e.preventDefault();
  });
  note.addEventListener("dragleave", () => seen.push("leave"));
  note.addEventListener("drop", (e) => {
    seen.push(...droppedPaths(e.dataTransfer), `${e.clientX},${e.clientY}`);
  });
  const drop = new TreeDrop(["a.png", "b.png"], () => tree);
  under = note.firstElementChild;
  expect(drop.over(5, 6)).toBe(true);
  under = document.querySelector("#other");
  expect(drop.over(5, 6)).toBe(false);
  expect(seen).toEqual(["leave"]);
  expect(drop.drop(5, 6)).toBe(false);
  under = note.firstElementChild;
  expect(drop.drop(7, 8)).toBe(true);
  expect(seen).toEqual(["leave", "a.png", "b.png", "7,8"]);
});

it("leaves drops in the tree to the tree", () => {
  tree.addEventListener("dragover", (e) => e.preventDefault());
  under = tree;
  expect(new TreeDrop(["a.png"], () => tree).over(1, 1)).toBe(false);
});
