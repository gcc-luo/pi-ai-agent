import { describe, expect, it } from "vitest";
import {
  describeToolCall,
  extractToolResultText,
  normalizePathKey,
  resolveToolResultState,
} from "./chat-tool-descriptor.js";

describe("describeToolCall", () => {
  it("classifies read, search, list, edit, verify and command tools", () => {
    expect(describeToolCall("read_file", { file_path: "src/App.vue" })).toMatchObject({
      level: 2,
      verb: "read",
      exploration: "read",
      target: "src/App.vue",
      readKey: "src/App.vue",
    });

    expect(describeToolCall("grep", { pattern: "kbSearch" })).toMatchObject({
      level: 2,
      verb: "search",
      exploration: "search",
      target: "kbSearch",
    });

    expect(describeToolCall("bash", { command: "ls -la apps/web" })).toMatchObject({
      level: 2,
      verb: "list",
      exploration: "list",
      target: "ls -la apps/web",
    });

    expect(describeToolCall("write_file", { path: "apps/web/src/utils/a.ts" })).toMatchObject({
      level: 4,
      verb: "create",
      editedFile: { path: "apps/web/src/utils/a.ts", fileName: "a.ts" },
    });

    expect(describeToolCall("edit_file", { path: "D:\\repo\\src\\ChatPanel.vue" })).toMatchObject({
      level: 4,
      verb: "edit",
      editedFile: { path: "D:/repo/src/ChatPanel.vue", fileName: "ChatPanel.vue" },
    });

    expect(describeToolCall("bash", { command: "pnpm --filter @pi-web-ui/web test" })).toMatchObject({
      level: 3,
      verb: "verify",
      exploration: null,
    });

    expect(describeToolCall("browser_open", { url: "https://example.com" })).toMatchObject({
      level: 3,
      verb: "browser",
      target: "https://example.com",
    });

    expect(describeToolCall("computer_click", { action: "left_click" })).toMatchObject({
      level: 3,
      verb: "computer",
      target: "left_click",
    });

    expect(describeToolCall("custom_mcp_tool", { query: "hello" })).toMatchObject({
      level: 3,
      verb: "use",
      target: "hello",
    });
  });

  it("truncates overly long targets to 120 characters on a single line", () => {
    const longCmd = `echo ${"a".repeat(160)}\nnext-line`;
    const descriptor = describeToolCall("bash", { command: longCmd });
    expect(descriptor.target.length).toBeLessThanOrEqual(120);
    expect(descriptor.target.endsWith("…")).toBe(true);
    expect(descriptor.target).not.toContain("\n");
  });

  it("normalizes Windows and POSIX path keys consistently", () => {
    expect(normalizePathKey("D:\\Repo\\apps\\web\\src\\App.vue")).toBe("d:/repo/apps/web/src/app.vue");
    expect(normalizePathKey("./src/../src/App.vue")).toBe("src/App.vue");
    expect(normalizePathKey("   ")).toBeNull();
  });
});

describe("resolveToolResultState", () => {
  it("distinguishes running, error, empty and completed results", () => {
    expect(resolveToolResultState("running", undefined)).toBe("running");
    expect(resolveToolResultState("complete", { isError: true, content: "boom" })).toBe("error");
    expect(resolveToolResultState("complete", undefined)).toBe("empty");
    expect(resolveToolResultState("complete", "")).toBe("empty");
    expect(resolveToolResultState("complete", { content: [] })).toBe("empty");
    expect(resolveToolResultState("complete", { content: [{ type: "text", text: "" }] })).toBe("empty");
    expect(resolveToolResultState("complete", { content: [{ type: "text", text: "   " }] })).toBe("empty");
    expect(resolveToolResultState("complete", { content: [{ type: "image", data: "x" }] })).toBe("completed");
    expect(resolveToolResultState("complete", { content: [{ type: "text", text: "ok" }] })).toBe("completed");
  });

  it("extracts readable text from structured tool results", () => {
    expect(extractToolResultText("plain output")).toBe("plain output");
    expect(extractToolResultText({ content: [{ text: "line 1" }, { text: "line 2" }] })).toBe("line 1\nline 2");
    expect(extractToolResultText({ ok: true })).toBe('{\n  "ok": true\n}');
  });
});
