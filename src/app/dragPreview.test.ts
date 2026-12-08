import { afterEach, describe, expect, it, vi } from "vitest";
import { startDragPreview } from "./dragPreview";

/** A list of `n` items laid out as a column (or a row), with boxes jsdom can't measure. */
function list(n: number, flow: "x" | "y" = "y") {
  const parent = document.createElement("div");
  const items = Array.from({ length: n }, (_, i) => {
    const el = document.createElement("div");
    el.className = "item";
    el.textContent = `Item ${i}`;
    const box =
      flow === "y"
        ? { left: 0, top: i * 24, width: 200, height: 20 }
        : { left: i * 84, top: 0, width: 80, height: 28 };
    el.getBoundingClientRect = () =>
      ({
        ...box,
        x: box.left,
        y: box.top,
        right: box.left + box.width,
        bottom: box.top + box.height,
        toJSON: () => box,
      }) as DOMRect;
    el.getClientRects = () => [el.getBoundingClientRect()] as unknown as DOMRectList;
    parent.append(el);
    return el;
  });
  document.body.append(parent);
  return { parent, items };
}

const line = () => document.querySelector<HTMLElement>(".drag-line");

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
  document.body.className = "";
});

describe("startDragPreview (T-314)", () => {
  it("fades the item in place and shows a translucent copy, moving nothing else", () => {
    const { items } = list(3);
    const preview = startDragPreview(items[0]!, 10, 10, { items: ".item" });
    expect(items[0]).toHaveAttribute("data-drag-source");
    expect(document.querySelector(".drag-ghost")).toHaveTextContent("Item 0");
    preview.slot({ el: items[2]!, after: true });
    for (const el of items) expect(el.style.translate).toBe("");
    preview.dispose();
  });

  it("lets the pointer through the copy to what is under it", () => {
    const { items } = list(2);
    const inner = document.createElement("span");
    inner.setAttribute("role", "button");
    inner.dataset.path = "Item.md";
    inner.style.pointerEvents = "auto";
    items[0]!.append(inner);
    const preview = startDragPreview(items[0]!, 10, 10, { items: ".item" });
    const ghost = document.querySelector(".drag-ghost")!;
    for (const el of ghost.querySelectorAll<HTMLElement>(".drag-ghost-body *")) {
      expect(el.style.pointerEvents).toBe("none");
      expect(el).not.toHaveAttribute("role");
      expect(el).not.toHaveAttribute("data-path");
    }
    preview.dispose();
  });

  it("draws a line across a column, between two rows", () => {
    const { items } = list(3);
    const preview = startDragPreview(items[0]!, 10, 10, { items: ".item" });
    preview.slot({ el: items[1]!, after: true });
    expect(line()).toHaveClass("shown");
    expect(line()).not.toHaveClass("vertical");
    // Between row 1 (ends at 44) and row 2 (starts at 48).
    expect(line()!.style.translate).toBe("0px 46px");
    expect(line()!.style.width).toBe("200px");
    expect(document.body).toHaveClass("drag-lined");
    preview.slot(null);
    expect(line()).not.toHaveClass("shown");
    expect(document.body).not.toHaveClass("drag-lined");
    preview.dispose();
  });

  it("stands the line upright beside an item of a row", () => {
    const { items } = list(3, "x");
    const preview = startDragPreview(items[2]!, 10, 10, { items: ".item" });
    preview.slot({ el: items[0]!, after: false });
    expect(line()).toHaveClass("vertical");
    expect(line()!.style.translate).toBe("0px 0px");
    expect(line()!.style.height).toBe("28px");
    preview.dispose();
  });

  it("starts the line further in for an item with --drop-indent", () => {
    const { items } = list(2);
    items[1]!.style.setProperty("--drop-indent", "30px");
    const preview = startDragPreview(items[0]!, 10, 10, { items: ".item" });
    preview.slot({ el: items[1]!, after: true });
    expect(line()!.style.translate).toBe("30px 44px");
    expect(line()!.style.width).toBe("170px");
    preview.dispose();
  });

  it("cancelling clears the line and unfades the item at once", () => {
    const { items } = list(3);
    const preview = startDragPreview(items[0]!, 10, 10, { items: ".item" });
    preview.slot({ el: items[2]!, after: true });
    preview.end(false);
    expect(line()).toBeNull();
    expect(items[0]).not.toHaveAttribute("data-drag-source");
  });

  it("a drop removes the copy at once and keeps the item faded until it shows in its new place", async () => {
    const { parent, items } = list(3);
    const preview = startDragPreview(items[0]!, 10, 10, { items: ".item" });
    preview.slot({ el: items[2]!, after: true });
    preview.end(true);
    expect(document.querySelector(".drag-ghost")).toBeNull();
    expect(line()).toBeNull();
    expect(items[0]).toHaveAttribute("data-drag-source");
    // Something only going away (a drop zone shown while dragging) isn't the new order.
    const zone = document.createElement("div");
    zone.className = "item";
    zone.getClientRects = () => [{}] as unknown as DOMRectList;
    parent.insertBefore(zone, items[1]!);
    await new Promise((r) => setTimeout(r, 0));
    zone.remove();
    await new Promise((r) => setTimeout(r, 0));
    expect(items[0]).toHaveAttribute("data-drag-source");
    // The app redraws the list in its new order.
    parent.append(items[0]!);
    await vi.waitFor(() => expect(items[0]).not.toHaveAttribute("data-drag-source"));
  });

  it("a drop where the item already is unfades it at once", () => {
    const { items } = list(3);
    const preview = startDragPreview(items[1]!, 10, 10, { items: ".item" });
    preview.slot({ el: items[0]!, after: true });
    preview.end(true);
    expect(items[1]).not.toHaveAttribute("data-drag-source");
  });

  it("unfades the item anyway if the app never shows a new order", () => {
    vi.useFakeTimers();
    const { items } = list(3);
    const preview = startDragPreview(items[0]!, 10, 10, { items: ".item" });
    preview.slot({ el: items[2]!, after: true });
    preview.end(true);
    expect(items[0]).toHaveAttribute("data-drag-source");
    vi.advanceTimersByTime(700);
    expect(items[0]).not.toHaveAttribute("data-drag-source");
  });

  it("shows a line the caller places (editor blocks)", () => {
    const { items } = list(1);
    const preview = startDragPreview(items[0]!, 10, 10, { hideSource: false });
    expect(items[0]).not.toHaveAttribute("data-drag-source");
    preview.line({ left: 12, top: 80, length: 300, vertical: false });
    expect(line()!.style.translate).toBe("12px 80px");
    preview.end(true);
    expect(line()).toBeNull();
  });
});
