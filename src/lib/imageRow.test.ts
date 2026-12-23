import { describe, expect, it } from "vitest";
import { fitSizes, joinRow, mediaCells, resizeEmbed, rowCells } from "./imageRow";

describe("image rows (T-349)", () => {
  const texts = (line: string) => rowCells(line)?.map((c) => c.text) ?? null;

  it("splits a line of media embeds, each with its own size, alias and crop", () => {
    const crop = '<!-- axis-image {"crop":[10,0,0,0]} -->';
    const line = `![[a.png|300]] ${crop}  ![Cat|200](https://x.org/cat.jpg) ![[clip.mp4]]`;
    expect(texts(line)).toEqual([
      `![[a.png|300]] ${crop}`,
      "![Cat|200](https://x.org/cat.jpg)",
      "![[clip.mp4]]",
    ]);
    for (const c of rowCells(line)!) expect(line.slice(c.from, c.to)).toBe(c.text);
    expect(texts("![[a.png]]![[b.png]]")).toEqual(["![[a.png]]", "![[b.png]]"]);
    expect(rowCells("  ![[a.png]] ![[b.png]]  ")![0]!.from).toBe(2);
  });

  it("leaves anything else alone", () => {
    for (const line of [
      "![[a.png]]", // one image isn't a row
      "![[a.png]] and ![[b.png]]",
      "- ![[a.png]] ![[b.png]]",
      "![[Note]] ![[Other]]",
      "![[a.png]] ![[Note]]",
      "![[a.png]] ![",
      "",
    ])
      expect(rowCells(line)).toBeNull();
    expect(mediaCells("![[a.png]]")).toHaveLength(1);
  });

  it("joins embeds into a line and says where each starts", () => {
    const { line, starts } = joinRow(["![[a.png]] ", "![[b.png]]", "![[c.png]]"]);
    expect(line).toBe("![[a.png]] ![[b.png]] ![[c.png]]");
    expect(starts).toEqual([0, 11, 22]);
  });

  it("puts images at one height, scaled down only when the row is too wide", () => {
    const a = { width: 300, height: 200 };
    expect(fitSizes([a], { width: 600, height: 800 }, 1, 700, 12)).toEqual([
      { width: 300, height: 200 },
      { width: 150, height: 200 },
    ]);
    const fitted = fitSizes(
      [{ width: 700, height: 350 }],
      { width: 800, height: 400 },
      0,
      700,
      12,
    )!;
    expect(fitted).toEqual([
      { width: 344, height: 172 },
      { width: 344, height: 172 },
    ]);
    expect(fitSizes([null], a, 1, 700, 12)).toBeNull();
    expect(fitSizes([a], null, 1, 700, 12)).toBeNull();
    expect(fitSizes([{ width: 0, height: 0 }], a, 1, 700, 12)).toBeNull();
  });

  it("writes a size without losing an alias, crop or set height", () => {
    const size = { width: 120, height: 90 };
    expect(resizeEmbed("![[a.png]]", size)).toBe("![[a.png|120]]");
    expect(resizeEmbed("![[a.png|300x400]]", size)).toBe("![[a.png|120x90]]");
    expect(resizeEmbed("![Cat|300](c.png)", size)).toBe("![Cat|120](c.png)");
    expect(resizeEmbed('![[a.png|300]] <!-- axis-image {"crop":[10,0,0,0]} -->', size)).toBe(
      '![[a.png|120]] <!-- axis-image {"crop":[10,0,0,0]} -->',
    );
  });
});
