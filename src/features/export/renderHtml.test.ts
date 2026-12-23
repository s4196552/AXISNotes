import { describe, expect, it } from "vitest";
import {
  calloutsToHtml,
  type ExportHost,
  htmlDocument,
  renderMarkdown,
  sanitizeHtml,
} from "./renderHtml";

const notes: Record<string, string> = {
  "Cells.md": "---\ntags: [bio]\n---\n# Cells\nIntro.\n## Mitosis\nSplits in two. ^split\n\nMore.",
  "Loop.md": "Loop ![[Loop]]",
};

const host: ExportHost = {
  async readNote(target) {
    const path = `${target}.md`;
    return notes[path] ? { path, text: notes[path] } : null;
  },
  async image(target) {
    return target === "cat.png" ? "data:image/png;base64,AAAA" : null;
  },
  async mermaid(code) {
    return `<svg data-code="${code.length}"><style>.a{}</style></svg>`;
  },
  math(tex, display) {
    return `<math data-display="${display}">${tex}</math>`;
  },
};

const render = (md: string, from = "Note.md") => renderMarkdown(md, from, host);

describe("export to HTML", () => {
  it("renders Markdown without the frontmatter", async () => {
    const html = await render(
      "---\ntitle: x\n---\n# Hi\n\n**bold** and `code`\n\n- [x] done\n- [ ] open",
    );
    expect(html).not.toContain("title: x");
    expect(html).toContain("<h1>Hi</h1>");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toMatch(/<input checked="" disabled="" type="checkbox">/);
  });

  it("shows links, tags, highlights, comments and block ids", async () => {
    const html = await render(
      "See [[Cells#Mitosis|mitosis]] and [[Cells]] #bio/cells ==big== ==🟢 ok== %%secret%% end ^id1",
    );
    expect(html).toContain('<span class="internal-link">mitosis</span>');
    expect(html).toContain('<span class="internal-link">Cells</span>');
    expect(html).toContain('<span class="tag">#bio/cells</span>');
    expect(html).toContain("<mark>big</mark>");
    expect(html).toContain('<mark class="hl-green">ok</mark>');
    expect(html).not.toContain("secret");
    expect(html).toContain('<a id="^id1"></a>');
    expect(await render("color: a#b")).not.toContain("tag");
  });

  it("embeds images as data and notes (or their sections) one level deep", async () => {
    const html = await render(
      "![[cat.png|200]]\n\n![[Cells#Mitosis]]\n\n![[dog.png]]\n\n![[Nope]]",
    );
    expect(html).toContain('<img src="data:image/png;base64,AAAA" alt="cat.png" width="200">');
    expect(html).toContain('<div class="embed"><div class="embed-title">Cells › Mitosis</div>');
    expect(html).toContain("Splits in two.");
    expect(html).not.toContain("Intro.");
    expect(html).toContain('<span class="missing">dog.png</span>');
    expect(html).toContain('<span class="missing">Nope</span>');
    // A note that embeds itself stops instead of looping.
    expect(await render("![[Loop]]", "Other.md")).toContain("Loop");
  });

  it("keeps images that are side by side in the note side by side (T-349)", async () => {
    const row = await render("![[cat.png|200]] ![[cat.png|100]]");
    expect(row).toMatch(/^<p class="image-row"><img [^>]+width="200"> <img [^>]+width="100"><\/p>/);
    expect(
      await render('![[cat.png]] <!-- axis-image {"crop":[1,0,0,0]} --> ![x](https://x.org/a.png)'),
    ).toContain("image-row");
    for (const other of [
      "![[cat.png]]",
      "![[cat.png]] and ![[cat.png]]",
      "![[cat.png]] ![[Cells]]",
    ])
      expect(await render(other)).not.toContain("image-row");
  });

  it("renders math, mermaid, callouts and footnotes", async () => {
    const html = await render(
      [
        "Energy $E=mc^2$ costs $5 and $10.",
        "",
        String.raw`Escaped \$x$ stays text; $a \$ b$ keeps its dollar.`,
        "",
        "$$",
        "x^2",
        "$$",
        "",
        "```mermaid",
        "graph TD; A-->B",
        "```",
        "",
        "> [!warning] Careful",
        "> Hot **stove**",
        "",
        "Fact[^a] and aside^[inline note].",
        "",
        "[^a]: The source.",
      ].join("\n"),
    );
    expect(html).toContain('<math data-display="false">E=mc^2</math>');
    expect(html).toContain("costs $5 and $10");
    expect(html).not.toContain('<math data-display="false">5');
    expect(html).toContain('<math data-display="true">x^2</math>');
    expect(html).toContain("Escaped $x$ stays text");
    expect(html).toContain(String.raw`<math data-display="false">a \$ b</math>`);
    expect(html).toContain('<div class="mermaid"><svg');
    expect(html).toContain('<div class="callout" data-callout="warning">');
    expect(html).toContain('<div class="callout-title">Careful</div>');
    expect(html).toContain("Hot <strong>stove</strong>");
    expect(html).toContain('<a href="#fn-1" id="fnref-1">1</a>');
    expect(html).toContain('<a href="#fn-2" id="fnref-2">2</a>');
    expect(html).toMatch(/<li id="fn-1">The source\./);
    expect(html).toMatch(/<li id="fn-2">inline note/);
    expect(html).not.toContain("[^a]:");
  });

  it("keeps callout syntax inside code fences", () => {
    expect(calloutsToHtml("```\n> [!note]\n```")).toBe("```\n> [!note]\n```");
  });

  it("removes anything that could run", () => {
    const clean = sanitizeHtml(
      '<p onclick="x()">a</p><script>alert(1)</script><a href="javascript:x()">l</a><iframe src="y"></iframe><svg><style>.a{}</style></svg>',
    );
    expect(clean).toBe("<p>a</p><a>l</a><svg><style>.a{}</style></svg>");
  });

  it("wraps the page with its title and print styles", () => {
    const doc = htmlDocument("A <b>", "<p>x</p>");
    expect(doc).toContain("<title>A &lt;b&gt;</title>");
    expect(doc).toContain("@media print");
    expect(doc).not.toContain("<script");
  });
});
