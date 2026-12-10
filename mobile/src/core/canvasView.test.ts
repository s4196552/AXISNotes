import { describe, expect, it } from "vitest";
import {
  canvasShapes,
  cardPreview,
  darkColor,
  fitView,
  hitAt,
  MAX_ZOOM,
  moveView,
  parseCanvas,
  shapeBounds,
} from "./canvasView";

const SCENE = JSON.stringify({
  type: "excalidraw",
  version: 2,
  source: "axis",
  elements: [
    {
      id: "r",
      type: "rectangle",
      x: 0,
      y: 0,
      width: 200,
      height: 100,
      strokeColor: "#1e1e1e",
      backgroundColor: "#ffec99",
      fillStyle: "hachure",
      strokeStyle: "dashed",
      strokeWidth: 2,
      roundness: { type: 3 },
      opacity: 100,
      angle: Math.PI / 2,
    },
    {
      id: "t",
      type: "text",
      x: 10,
      y: 30,
      width: 180,
      height: 50,
      text: "Hello\nworld",
      fontSize: 20,
      textAlign: "center",
      fontFamily: 2,
    },
    {
      id: "a",
      type: "arrow",
      x: 200,
      y: 50,
      width: 100,
      height: 0,
      points: [
        [0, 0],
        [100, 0],
      ],
      endArrowhead: "arrow",
      startArrowhead: null,
    },
    { id: "gone", type: "ellipse", x: 0, y: 0, width: 10, height: 10, isDeleted: true },
    {
      id: "c",
      type: "embeddable",
      x: 320,
      y: -20,
      width: 320,
      height: 220,
      link: "axis:School/Biology.md",
    },
    {
      id: "w",
      type: "embeddable",
      x: 700,
      y: 0,
      width: 100,
      height: 100,
      link: "https://example.com",
    },
    {
      id: "evil",
      type: "rectangle",
      x: 0,
      y: 0,
      width: 1,
      height: 1,
      backgroundColor: "url(https://x)",
    },
    { id: "img", type: "image", x: 0, y: 200, width: 50, height: 50, fileId: "f1" },
    { id: "remote", type: "image", x: 0, y: 200, width: 50, height: 50, fileId: "f2" },
  ],
  appState: { viewBackgroundColor: "#ffffff" },
  files: {
    f1: { mimeType: "image/png", dataURL: "data:image/png;base64,iVBORw0KGgo=" },
    f2: { mimeType: "image/png", dataURL: "https://example.com/tracker.png" },
  },
});

describe("phone canvas view", () => {
  const shapes = canvasShapes(parseCanvas(SCENE));

  it("turns the scene into shapes in order, leaving out deleted ones", () => {
    expect(shapes.map((s) => `${s.kind}:${s.id}`)).toEqual([
      "rect:r",
      "text:t",
      "path:a",
      "card:c",
      "link:w",
      "rect:evil",
      "image:img",
    ]);
  });

  it("keeps the look: fills, dashes, rounding, rotation, text alignment, arrowheads", () => {
    const r = shapes[0]!;
    expect(r).toMatchObject({
      fill: "#ffec99",
      fillOpacity: 0.45,
      dash: "16 12",
      r: 25,
      rotate: 90,
      cx: 100,
      cy: 50,
    });
    expect(shapes[1]).toMatchObject({
      lines: ["Hello", "world"],
      x: 100,
      anchor: "middle",
      family: "sans",
    });
    const arrow = shapes[2] as { d: string };
    expect(arrow.d.startsWith("M200 50 L300 50 M")).toBe(true); // line, then the head
  });

  it("never draws a fill or image that would be fetched from the network", () => {
    expect(shapes.find((s) => s.id === "evil")).toMatchObject({ fill: undefined });
    expect(shapes.some((s) => s.id === "remote")).toBe(false);
  });

  it("finds note cards and links under a tap, topmost first", () => {
    expect(hitAt(shapes, 400, 100)).toMatchObject({ kind: "card", note: "School/Biology.md" });
    expect(hitAt(shapes, 750, 50)).toMatchObject({ kind: "link" });
    expect(hitAt(shapes, 50, 50)).toBeNull();
    const b = shapeBounds(shapes, 0);
    expect(b).toMatchObject({ x: 0, y: -20, w: 800 });
  });

  it("darkens colours like the desktop's dark canvas", () => {
    expect(darkColor("#ffffff")).toBe("#121212");
    expect(darkColor("#000000")).toBe("#ededed");
    expect(darkColor("#1e1e1e")).toBe("#d3d3d3");
    expect(darkColor("not a colour")).toBe("not a colour");
  });

  it("previews a note card's text without frontmatter or marks", () => {
    expect(
      cardPreview("---\ntags: [x]\n---\n# Title\n\n- [ ] Do **it**\n- See [[Cells|cells]]\n"),
    ).toEqual(["Title", "☐ Do it", "• See cells"]);
  });

  it("fits the scene, pans with one finger and pinches about the fingers' midpoint", () => {
    const fit = fitView({ x: 100, y: 0, w: 800, h: 400 }, 400, 800);
    expect(fit).toEqual({ k: 0.5, x: -50, y: 300 }); // 400 wide, centred vertically
    expect(moveView(fit, { x: 10, y: 10 }, { x: 40, y: -20 })).toEqual({ k: 0.5, x: -20, y: 270 });
    // Pinching to twice the spread: the scene point under the midpoint stays put.
    const mid = { x: 200, y: 400 };
    const scene = { x: (mid.x - fit.x) / fit.k, y: (mid.y - fit.y) / fit.k };
    const zoomed = moveView(fit, mid, mid, 2);
    expect(zoomed.k).toBe(1);
    expect(scene.x * zoomed.k + zoomed.x).toBeCloseTo(mid.x);
    expect(scene.y * zoomed.k + zoomed.y).toBeCloseTo(mid.y);
    expect(moveView(fit, mid, mid, 1000).k).toBe(MAX_ZOOM);
  });
});
