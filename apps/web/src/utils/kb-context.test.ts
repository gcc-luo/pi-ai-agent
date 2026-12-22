import { describe, expect, it } from "vitest";
import { renderMarkdown } from "./markdown.js";
import { formatShortTitlePath, renderKbCitations, type KbCitationMeta } from "./kb-context.js";

describe("renderKbCitations", () => {
  it("renders compact numbered citation buttons with accessible source metadata", () => {
    const citation: KbCitationMeta = {
      localId: 1,
      chunkId: 42,
      kbId: "kb-1",
      fileId: "file-1",
      kbName: "产品知识库",
      fileName: "部署指南.md",
      titlePath: "Docker 部署",
      pageStart: 3,
      pageEnd: null,
    };
    const root = document.createElement("div");
    root.innerHTML = renderKbCitations(renderMarkdown("请查看 [1]。"), { 1: citation });

    const button = root.querySelector<HTMLButtonElement>("button.kb-citation-chip");
    expect(button?.type).toBe("button");
    expect(button?.dataset.localId).toBe("1");
    expect(button?.textContent).toBe("1");
    expect(button?.getAttribute("title")).toContain("部署指南.md");
    expect(button?.getAttribute("aria-label")).toContain("查看来源");
    expect(button?.getAttribute("aria-label")).toContain("Docker 部署");
  });
});

describe("formatShortTitlePath", () => {
  it("returns the leaf heading segment or filename stem fallback", () => {
    expect(formatShortTitlePath("PRD > 3. 功能需求 > 3.1 智能解析引擎", "PRD.md")).toBe("3.1 智能解析引擎");
    expect(formatShortTitlePath(null, "部署指南.md")).toBe("部署指南");
  });
});
