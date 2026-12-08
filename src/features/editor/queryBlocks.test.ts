import { describe, expect, it } from "vitest";
import { HL_END, HL_START } from "../../ipc";
import { queryText, snippetNodes } from "./queryBlocks";

describe("```query blocks", () => {
  it("joins the block's lines into one search", () => {
    expect(queryText("tag:#bio\n\n  path:School  \n")).toBe("tag:#bio path:School");
    expect(queryText("\n \n")).toBe("");
  });

  it("marks the matches in a snippet without parsing HTML", () => {
    const nodes = snippetNodes(`a ${HL_START}<b>cell</b>${HL_END} wall`);
    const div = document.createElement("div");
    div.append(...nodes);
    expect(div.innerHTML).toBe("a <mark>&lt;b&gt;cell&lt;/b&gt;</mark> wall");
  });
});
