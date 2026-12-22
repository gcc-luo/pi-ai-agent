import { describe, expect, it } from "vitest";
import { highlightCitationText, stripMarkdownSyntax } from "./kb-citation-highlight.js";

describe("highlightCitationText", () => {
  it("highlights a citation across inline markdown nodes", () => {
    const root = document.createElement("div");
    root.innerHTML = "<p>系统应先识别<strong>用户真实意图</strong>，再检索相关内容。</p>";

    const mark = highlightCitationText(root, "用户真实意图，再检索相关内容");

    expect(mark).not.toBeNull();
    expect(root.querySelectorAll("mark.kb-citation-highlight").length).toBeGreaterThan(1);
    expect(root.textContent).toContain("用户真实意图，再检索相关内容");
  });

  it("normalizes whitespace when matching a passage", () => {
    const root = document.createElement("div");
    root.innerHTML = "<pre>第一行内容\n第二行引用内容</pre>";

    const mark = highlightCitationText(root, "第一行内容 第二行引用内容");

    expect(mark).not.toBeNull();
    expect(root.querySelector("mark.kb-citation-highlight")?.textContent).toBe("第一行内容\n第二行引用内容");
  });

  it("matches raw markdown chunks against rendered HTML headings and list items", () => {
    const root = document.createElement("div");
    root.innerHTML = "<h3>3.5 运维与监控</h3><ul><li><strong>F5.1</strong> 检索 latency、命中率实时可见</li></ul>";

    const rawChunk = "### 3.5 运维与监控\n- **F5.1** 检索 latency、命中率实时可见";
    const mark = highlightCitationText(root, rawChunk, "3.5 运维与监控");

    expect(mark).not.toBeNull();
    expect(root.querySelectorAll("mark.kb-citation-highlight").length).toBeGreaterThanOrEqual(2);
    expect(root.querySelector("h3 mark.kb-citation-highlight")?.textContent).toContain("3.5 运维与监控");
  });

  it("falls back to heading highlight when chunk body cannot match verbatim", () => {
    const root = document.createElement("div");
    root.innerHTML = "<h3>3.5 运维与监控</h3><p>内容已被重排。</p>";

    const mark = highlightCitationText(root, "完全不同的原始片段", "3.5 运维与监控");

    expect(mark).not.toBeNull();
    expect(mark?.textContent).toContain("3.5 运维与监控");
  });

  it("strips markdown markers for clean plain-text excerpts", () => {
    expect(stripMarkdownSyntax("### 标题\n- **加粗** 和 `code`")).toBe("标题\n加粗 和 code");
  });

  it("returns no highlight when the citation is absent", () => {
    const root = document.createElement("div");
    root.innerHTML = "<p>这里是另一段正文。</p>";

    expect(highlightCitationText(root, "没有出现在正文里的引用" )).toBeNull();
    expect(root.querySelector("mark.kb-citation-highlight")).toBeNull();
  });
});
