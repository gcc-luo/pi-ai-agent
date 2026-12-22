# 参考 Cindy 的回复交互重构 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 `apps/web` 的助手回复交互全面重构为参考 `makecindy/cindy` 的模块化体验（`WorkGroupBlock` + `WorkRhythmBar` + `WorkStepRow` + `MessageActionBar`），并将知识库检索（`kb_search`）无缝融入过程工作区首条步骤，完整保留正文 `[N]` 引用 chip 与 `KbCitationViewer`。

**Architecture:** 采用纯 TS 投影层（`chat-tool-descriptor.ts`、`chat-work-projection.ts`）+ 4 个聚焦 Vue 3 SFC（`apps/web/src/components/chat/`）的分层架构；不改动后端 WebSocket 协议与数据库结构，100% 兼容历史会话持久化数据。

**Tech Stack:** Vue 3 (`<script setup lang="ts">`)、TypeScript、Pinia、Vitest、CSS Custom Properties（支持 light / dark / gray 主题）。

---

## File Structure

- **Create**
  - `apps/web/src/utils/chat-tool-descriptor.ts` — 工具语义化动词、目标提取、4 级节拍分类、失败/空结果判定、连续同路径读取合并。
  - `apps/web/src/utils/chat-tool-descriptor.test.ts` — `chat-tool-descriptor.ts` 单元测试。
  - `apps/web/src/utils/chat-work-projection.ts` — 轮次聚合、KB 检索首条注入、多阶段切分与标题提取、4 级 Rhythm 统计、纯探索计数、时间线 4 态与 `live` 节点投影、实时 5 条预览窗口、按 `sessionId + blockId` 内存展开记忆。
  - `apps/web/src/utils/chat-work-projection.test.ts` — `chat-work-projection.ts` 单元测试。
  - `apps/web/src/components/chat/WorkStepRow.vue` — 1px 时间线竖轨 + 4 态圆点 + `WorkStepSheen` 扫光 + `kb_search` / `thinking` / `tool` / `narration` 四类步骤。
  - `apps/web/src/components/chat/WorkRhythmBar.vue` — 四级柱状节拍簇 + 200ms 延迟阶段悬停概览卡 + 键盘左右切换 + `brush` 刷亮。
  - `apps/web/src/components/chat/WorkGroupBlock.vue` — 轨道动画图标 + 标题/纯探索计数 + 实时预览 + 展开 `WorkOverviewLine` + 点击节拍跳转高亮。
  - `apps/web/src/components/chat/MessageActionBar.vue` — 常驻 Cindy 风格底栏：复制（变勾 2s）+ 相对/绝对时间 + Token 用量悬浮明细 Popover。
- **Modify**
  - `apps/web/src/utils/kb-context.ts` — 承接迁移过来的 `KbCallState` 类型导出。
  - `apps/web/src/i18n/messages.ts` — 补齐 `chat.workGroup.*`、`chat.workRhythm.*`、`chat.workStep.*`、`chat.actionBar.*` 中英文文案键。
  - `apps/web/src/styles/global.css` — 补充 `--work-rail`、`--work-step-beam`、`--work-tooltip-bg`、`--work-tooltip-text` 浅/深/灰三主题语义变量。
  - `apps/web/src/components/ChatPanel.vue` — 接入 `annotateChatWorkRuns`、`WorkGroupBlock`、`MessageActionBar`，移除旧 `AgentActivity` 与用户消息下方 `ChatKbCallCard`，保留 `renderKbCitations`、`ArtifactCard`、失败重试/编辑与全部既有功能。
  - `apps/web/src/components/ChatPanel.test.ts` — 更新断言以验证新组件族集成与 KB 融合。
- **Delete**（Task 8 确认无其他引用后删除）
  - `apps/web/src/components/AgentActivity.vue`
  - `apps/web/src/components/ChatKbCallCard.vue`

---

### Task 1: 工具语义化描述符与连续读取合并（`chat-tool-descriptor.ts`）

**Files:**
- Create: `apps/web/src/utils/chat-tool-descriptor.ts`
- Test: `apps/web/src/utils/chat-tool-descriptor.test.ts`

- [ ] **Step 1: 编写失败测试 `apps/web/src/utils/chat-tool-descriptor.test.ts`**

```ts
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
    expect(normalizePathKey("D:\\Repo\\apps\\web\\src\\App.vue")).toBe("d:/repo/apps/web/src/App.vue");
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
    expect(resolveToolResultState("complete", { content: [{ type: "text", text: "   " }] })).toBe("empty");
    expect(resolveToolResultState("complete", { content: [{ type: "text", text: "ok" }] })).toBe("completed");
  });

  it("extracts readable text from structured tool results", () => {
    expect(extractToolResultText("plain output")).toBe("plain output");
    expect(extractToolResultText({ content: [{ text: "line 1" }, { text: "line 2" }] })).toBe("line 1\nline 2");
    expect(extractToolResultText({ ok: true })).toBe('{\n  "ok": true\n}');
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm --filter @pi-web-ui/web exec vitest run src/utils/chat-tool-descriptor.test.ts`
Expected: FAIL with module `./chat-tool-descriptor.js` not found.

- [ ] **Step 3: 编写实现 `apps/web/src/utils/chat-tool-descriptor.ts`**

```ts
export type WorkBeatLevel = 1 | 2 | 3 | 4;

export type ToolVerb =
  | "read"
  | "search"
  | "list"
  | "edit"
  | "create"
  | "delete"
  | "run"
  | "verify"
  | "browser"
  | "computer"
  | "use";

export type ExplorationKind = "read" | "search" | "list";

export interface EditedFileRef {
  path: string;
  fileName: string;
}

export interface ToolDescriptor {
  toolName: string;
  verb: ToolVerb;
  level: WorkBeatLevel;
  target: string;
  exploration: ExplorationKind | null;
  readKey: string | null;
  editedFile: EditedFileRef | null;
}

export type ToolResultState = "running" | "completed" | "empty" | "error";

function stringArg(args: unknown, keys: string[]): string {
  if (!args || typeof args !== "object") return "";
  const record = args as Record<string, unknown>;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function commandFromArgs(args: unknown): string {
  return stringArg(args, ["command", "cmd"]).toLowerCase();
}

export function normalizePathKey(rawPath: string | null | undefined): string | null {
  const trimmed = rawPath?.trim();
  if (!trimmed) return null;
  const slashPath = trimmed.replace(/\\/g, "/");
  const isUnc = /^\/\/[^/]/.test(slashPath);
  const isAbsolute = !isUnc && slashPath.startsWith("/");
  const prefix = isUnc ? "//" : isAbsolute ? "/" : "";
  const body = prefix ? slashPath.slice(prefix.length) : slashPath;
  const segments: string[] = [];
  for (const segment of body.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === ".." && segments.length > 0 && segments[segments.length - 1] !== "..") {
      segments.pop();
      continue;
    }
    if (segment === ".." && prefix) continue;
    segments.push(segment);
  }
  const normalized = `${prefix}${segments.join("/")}`;
  if (!normalized) return null;
  return /^[A-Za-z]:\//.test(normalized)
    ? `${normalized[0]!.toLowerCase()}${normalized.slice(1)}`
    : normalized;
}

function fileNameFromPath(path: string): string {
  const normalized = path.replace(/\\/g, "/").replace(/\/+$/, "");
  const index = normalized.lastIndexOf("/");
  return index >= 0 ? normalized.slice(index + 1) : normalized;
}

function compactTarget(raw: string): string {
  const singleLine = raw.replace(/\s+/g, " ").trim();
  return singleLine.length > 120 ? `${singleLine.slice(0, 117)}…` : singleLine;
}

export function describeToolCall(name: string, args: unknown): ToolDescriptor {
  const lower = name.toLowerCase();
  const command = commandFromArgs(args);

  let verb: ToolVerb = "use";
  let level: WorkBeatLevel = 3;
  let exploration: ExplorationKind | null = null;
  let target = "";
  let editedFile: EditedFileRef | null = null;

  const filePathArg = stringArg(args, ["file_path", "path", "filename", "name"]);

  if (lower.startsWith("browser_")) {
    verb = "browser";
    level = 3;
    target = stringArg(args, ["url", "query", "text"]);
  } else if (lower.startsWith("computer_")) {
    verb = "computer";
    level = 3;
    target = stringArg(args, ["app", "action", "text"]);
  } else if (/delete_file|remove_file|unlink/.test(lower)) {
    verb = "delete";
    level = 4;
    target = filePathArg;
  } else if (/write_file|create_file|^write$/.test(lower)) {
    verb = "create";
    level = 4;
    target = filePathArg;
  } else if (/edit|patch|modify|update_file|replace/.test(lower)) {
    verb = "edit";
    level = 4;
    target = filePathArg;
  } else if (/read|cat|open_file|view_file/.test(lower)) {
    verb = "read";
    level = 2;
    exploration = "read";
    target = filePathArg;
  } else if (/^(ls|list|list_dir|list_files)$|list_dir|list_files/.test(lower)) {
    verb = "list";
    level = 2;
    exploration = "list";
    target = stringArg(args, ["path", "dir", "directory", "pattern"]);
  } else if (/search|find|grep|glob|ripgrep/.test(lower)) {
    verb = "search";
    level = 2;
    exploration = "search";
    target = stringArg(args, ["pattern", "query", "path", "glob"]);
  } else if (/bash|shell|command|exec/.test(lower)) {
    target = stringArg(args, ["command", "cmd"]);
    if (/(^|\s)(pnpm|npm|yarn|vitest|jest|pytest|cargo\s+test|go\s+test|tsc)(\s|$)|vite\s+build/.test(command)) {
      verb = "verify";
      level = 3;
    } else if (/(apply_patch|sed\s+-i|set-content|add-content|new-item|remove-item|move-item)/.test(command)) {
      verb = "edit";
      level = 4;
    } else if (/(^|[;&|]\s*)(rg|grep|find|fd|select-string)(\s|$)/.test(command)) {
      verb = "search";
      level = 2;
      exploration = "search";
    } else if (/(^|[;&|]\s*)(ls|dir|get-childitem)(\s|$)/.test(command)) {
      verb = "list";
      level = 2;
      exploration = "list";
    } else if (/(^|[;&|]\s*)(cat|type|get-content)(\s|$)/.test(command)) {
      verb = "read";
      level = 2;
      exploration = "read";
    } else {
      verb = "run";
      level = 3;
    }
  }

  if (!target) {
    target = stringArg(args, [
      "file_path",
      "path",
      "command",
      "cmd",
      "pattern",
      "query",
      "url",
      "name",
      "task",
    ]);
  }

  if (level === 4 && filePathArg) {
    const normalized = filePathArg.replace(/\\/g, "/");
    editedFile = {
      path: normalized,
      fileName: fileNameFromPath(normalized),
    };
  }

  const readKey = exploration === "read" && filePathArg ? normalizePathKey(filePathArg) : null;

  return {
    toolName: name,
    verb,
    level,
    target: compactTarget(target),
    exploration,
    readKey,
    editedFile,
  };
}

export function extractToolResultText(result: unknown): string {
  if (result === undefined || result === null) return "";
  if (typeof result === "string") return result;
  if (Array.isArray(result)) {
    return result.map(extractToolResultText).filter(Boolean).join("\n");
  }
  if (typeof result === "object") {
    const record = result as Record<string, unknown>;
    if (typeof record.content === "string") return record.content;
    if (Array.isArray(record.content)) {
      const joined = record.content
        .filter((part): part is { text: string } =>
          Boolean(part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"),
        )
        .map((part) => part.text)
        .join("\n");
      if (joined) return joined;
    }
    try {
      return JSON.stringify(result, null, 2);
    } catch {
      return String(result);
    }
  }
  return String(result);
}

export function resolveToolResultState(
  status: "running" | "complete",
  result: unknown,
): ToolResultState {
  if (status === "running") return "running";
  if (result && typeof result === "object" && (result as { isError?: unknown }).isError === true) {
    return "error";
  }
  const text = extractToolResultText(result);
  return text.trim().length > 0 ? "completed" : "empty";
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `pnpm --filter @pi-web-ui/web exec vitest run src/utils/chat-tool-descriptor.test.ts`
Expected: PASS (all tests passing).

- [ ] **Step 5: 提交 Task 1**

```powershell
git add apps/web/src/utils/chat-tool-descriptor.ts apps/web/src/utils/chat-tool-descriptor.test.ts
git commit -m "feat(web): 新增工具语义化描述与结果状态判定模块" -m "Co-Authored-By: Codex <noreply@anthropic.com>"
```

---

### Task 2: 轮次聚合、KB 融合、多阶段与 Rhythm 投影层（`chat-work-projection.ts`）

**Files:**
- Modify: `apps/web/src/utils/kb-context.ts:12-58`（迁移导出 `KbCallState`）
- Create: `apps/web/src/utils/chat-work-projection.ts`
- Test: `apps/web/src/utils/chat-work-projection.test.ts`

- [ ] **Step 1: 在 `apps/web/src/utils/kb-context.ts` 增加 `KbCallState` 导出**

在 `KbSearchMeta` 接口定义下方新增：

```ts
export interface KbCallState {
  phase: "searching" | "done" | "empty" | "failed";
  query: string;
  hits?: {
    localId: number;
    chunkId: number;
    kbId?: string;
    fileId?: string;
    kbName: string;
    fileName: string;
    titlePath: string | null;
    pageStart: number | null;
    pageEnd: number | null;
  }[];
  durationMs?: number;
  error?: string;
  diagnostics?: KbSearchDiagnostics;
}
```

- [ ] **Step 2: 编写失败测试 `apps/web/src/utils/chat-work-projection.test.ts`**

```ts
import { describe, expect, it, beforeEach } from "vitest";
import type { MessagePart } from "@pi-web-ui/shared";
import type { KbCallState } from "./kb-context.js";
import {
  annotateChatWorkRuns,
  clearExpandedBlockStates,
  getExpandedBlockState,
  narrationHeadline,
  pickLiveWorkPreview,
  projectWorkTimeline,
  setExpandedBlockState,
  type ChatWorkSource,
} from "./chat-work-projection.js";

function userMsg(id: string, text: string, metadata: Record<string, unknown> | null = null, createdAt = 1000): ChatWorkSource {
  return { id, role: "user", parts: [{ kind: "text", text }], metadata, createdAt };
}

function assistantMsg(
  id: string,
  parts: MessagePart[],
  opts: Partial<ChatWorkSource> = {},
): ChatWorkSource {
  return {
    id,
    role: "assistant",
    parts,
    metadata: opts.metadata ?? null,
    createdAt: opts.createdAt ?? 2000,
    streaming: opts.streaming ?? false,
    artifacts: opts.artifacts,
    hasNonTextContent: opts.hasNonTextContent,
    hasVisibleContent: opts.hasVisibleContent,
  };
}

describe("annotateChatWorkRuns", () => {
  beforeEach(() => clearExpandedBlockStates());

  it("injects live kb_search as the first step of the assistant WorkGroup and overrides persisted metadata", () => {
    const persistedKb = {
      phase: "done",
      query: "old",
      hits: [{ localId: 1, chunkId: 1, kbName: "KB", fileName: "old.md", titlePath: null, pageStart: 1, pageEnd: 1 }],
      durationMs: 12,
    };
    const liveKb: KbCallState = {
      phase: "done",
      query: "new",
      hits: [
        { localId: 1, chunkId: 10, kbName: "KB", fileName: "guide.md", titlePath: "Install", pageStart: 2, pageEnd: 3 },
      ],
      durationMs: 45,
    };

    const annotated = annotateChatWorkRuns(
      [
        userMsg("u1", "how to install", { kbSearch: persistedKb }),
        assistantMsg("a1", [{ kind: "text", text: "See [1]." }]),
      ],
      {
        sessionId: "s1",
        isBusy: false,
        activeElapsedMs: null,
        kbSearchByMessage: { u1: liveKb },
      },
    );

    const assistant = annotated[1]!;
    expect(assistant.showWorkGroup).toBe(true);
    expect(assistant.workGroup?.steps[0]).toMatchObject({
      kind: "kb_search",
      level: 2,
      state: "completed",
      kb: { query: "new", durationMs: 45 },
    });
    expect(assistant.workGroup?.steps).toHaveLength(1);
    expect(assistant.workGroup?.isPureExploration).toBe(true);
    expect(assistant.workGroup?.explorationCounts).toEqual({ read: 0, search: 1, list: 0 });
  });

  it("shows a running WorkGroup on pending-assistant when kb_search starts before assistant delta", () => {
    const annotated = annotateChatWorkRuns(
      [
        userMsg("u1", "find policy"),
        assistantMsg("pending-assistant:u1", [], { streaming: true }),
      ],
      {
        sessionId: "s1",
        isBusy: true,
        activeElapsedMs: 1200,
        kbSearchByMessage: { u1: { phase: "searching", query: "find policy" } },
      },
    );

    const pending = annotated[1]!;
    expect(pending.showWorkGroup).toBe(true);
    expect(pending.workGroup?.status).toBe("running");
    expect(pending.workGroup?.steps[0]).toMatchObject({
      kind: "kb_search",
      state: "running",
    });
    expect(pending.workGroup?.livePreview.map((s) => s.kind)).toEqual(["kb_search"]);
  });

  it("hides WorkGroup for plain single-turn replies without kb, thinking or tools", () => {
    const annotated = annotateChatWorkRuns(
      [
        userMsg("u1", "hi"),
        assistantMsg("a1", [{ kind: "text", text: "hello!" }]),
      ],
      {
        sessionId: "s1",
        isBusy: false,
        activeElapsedMs: null,
        kbSearchByMessage: {},
      },
    );

    expect(annotated[1]?.showWorkGroup).toBe(false);
    expect(annotated[1]?.workGroup).toBeNull();
    expect(annotated[1]?.showMessageActions).toBe(true);
  });

  it("splits phases on intermediate narration, deduplicates consecutive reads, and tracks edited files and failures", () => {
    const annotated = annotateChatWorkRuns(
      [
        userMsg("u1", "fix bug"),
        assistantMsg("a1", [
          { kind: "thinking", text: "Let me inspect ChatPanel.vue first." },
          { kind: "tool_call", toolCallId: "t1", name: "read_file", args: { path: "src/ChatPanel.vue" }, status: "complete", result: "code" },
          { kind: "tool_call", toolCallId: "t2", name: "read_file", args: { path: "src/ChatPanel.vue" }, status: "complete", result: "code" },
          { kind: "text", text: "Now I will update the component. Applying minimal change." },
          { kind: "tool_call", toolCallId: "t3", name: "edit_file", args: { path: "src/ChatPanel.vue" }, status: "complete", result: "ok" },
          { kind: "tool_call", toolCallId: "t4", name: "bash", args: { command: "pnpm test" }, status: "complete", result: { isError: true, content: "fail" } },
        ], { createdAt: 2000 }),
        assistantMsg("a2", [{ kind: "text", text: "Done." }], {
          createdAt: 5000,
          metadata: { durationMs: 3000, usage: { input: 100, output: 20 } },
        }),
      ],
      {
        sessionId: "s1",
        isBusy: false,
        activeElapsedMs: null,
        kbSearchByMessage: {},
      },
    );

    const group = annotated[1]!.workGroup!;
    expect(group.phases).toHaveLength(2);
    expect(group.phases[0]!.steps.map((s) => s.kind)).toEqual(["thinking", "tool"]);
    expect(group.phases[0]!.steps[1]).toMatchObject({ kind: "tool", repeatCount: 2 });
    expect(group.phases[1]!.title).toBe("Now I will update the component.");
    expect(group.phases[1]!.editedFiles).toEqual([{ path: "src/ChatPanel.vue", fileName: "ChatPanel.vue" }]);
    expect(group.phases[1]!.failedCount).toBe(1);
    expect(group.phases[1]!.firstFailure?.stepId).toBe("t4");
    expect(group.isPureExploration).toBe(false);
    expect(annotated[2]!.showMessageActions).toBe(true);
    expect(annotated[2]!.workGroup).toBeNull();
  });

  it("handles waiting_permission, interrupted and failed outcomes", () => {
    const baseMessages = [
      userMsg("u1", "run"),
      assistantMsg("a1", [{ kind: "tool_call", toolCallId: "t1", name: "bash", args: { command: "rm -rf tmp" }, status: "running" }]),
    ];

    const waiting = annotateChatWorkRuns(baseMessages, {
      sessionId: "s1",
      isBusy: true,
      activeElapsedMs: 1000,
      kbSearchByMessage: {},
      waitingForPermission: true,
    });
    expect(waiting[1]!.workGroup?.status).toBe("waiting_permission");

    const interrupted = annotateChatWorkRuns(baseMessages, {
      sessionId: "s1",
      isBusy: false,
      activeElapsedMs: null,
      kbSearchByMessage: {},
      outcome: "interrupted",
    });
    expect(interrupted[1]!.workGroup?.status).toBe("interrupted");

    const failed = annotateChatWorkRuns(baseMessages, {
      sessionId: "s1",
      isBusy: false,
      activeElapsedMs: null,
      kbSearchByMessage: {},
      outcome: "failed",
    });
    expect(failed[1]!.workGroup?.status).toBe("failed");
  });

  it("keeps live preview limited to last 5 steps while preserving earlier running steps", () => {
    const steps = Array.from({ length: 7 }, (_, i) => ({
      id: `t${i}`,
      kind: "tool" as const,
      level: 2 as const,
      state: i === 0 ? ("running" as const) : ("completed" as const),
      descriptor: {
        toolName: "read_file",
        verb: "read" as const,
        level: 2 as const,
        target: `f${i}.ts`,
        exploration: "read" as const,
        readKey: `f${i}.ts`,
        editedFile: null,
      },
      part: { kind: "tool_call" as const, toolCallId: `t${i}`, name: "read_file", args: { path: `f${i}.ts` }, status: i === 0 ? "running" as const : "complete" as const },
      repeatCount: 1,
    }));

    const preview = pickLiveWorkPreview(steps, 5);
    expect(preview.map((s) => s.id)).toEqual(["t0", "t2", "t3", "t4", "t5", "t6"]);
  });

  it("computes timeline live pointer and last flag", () => {
    const timeline = projectWorkTimeline(
      [
        { id: "k1", kind: "kb_search", level: 2, state: "completed", kb: { phase: "done", query: "q" } },
        { id: "t1", kind: "tool", level: 3, state: "running", repeatCount: 1, descriptor: { toolName: "bash", verb: "run", level: 3, target: "npm test", exploration: null, readKey: null, editedFile: null }, part: { kind: "tool_call", toolCallId: "t1", name: "bash", args: { command: "npm test" }, status: "running" } },
        { id: "th1", kind: "thinking", level: 1, state: "completed", text: "wait" },
      ],
      true,
    );
    expect(timeline.get("k1")).toEqual({ state: "completed", live: false, last: false });
    expect(timeline.get("t1")).toEqual({ state: "running", live: true, last: false });
    expect(timeline.get("th1")).toEqual({ state: "completed", live: false, last: true });
  });

  it("extracts concise narration headline and isolates expanded state per session", () => {
    expect(narrationHeadline("First sentence. Second sentence.")).toBe("First sentence.");
    expect(narrationHeadline("第一句结论。第二句补充。")).toBe("第一句结论。");

    setExpandedBlockState("s1", "run:u1", true);
    expect(getExpandedBlockState("s1", "run:u1")).toBe(true);
    expect(getExpandedBlockState("s2", "run:u1")).toBe(false);
    setExpandedBlockState("s1", "run:u1", false);
    expect(getExpandedBlockState("s1", "run:u1")).toBe(false);
  });
});
```

- [ ] **Step 3: 运行测试确认失败**

Run: `pnpm --filter @pi-web-ui/web exec vitest run src/utils/chat-work-projection.test.ts`
Expected: FAIL with module `./chat-work-projection.js` not found.

- [ ] **Step 4: 编写实现 `apps/web/src/utils/chat-work-projection.ts`**

```ts
import type { ArtifactItem, MessagePart } from "@pi-web-ui/shared";
import { getKbSearchMeta, type KbCallState } from "./kb-context.js";
import { summarizeTokenUsage, type UsageTotals } from "./token-usage.js";
import {
  describeToolCall,
  resolveToolResultState,
  type EditedFileRef,
  type ExplorationKind,
  type ToolDescriptor,
  type ToolResultState,
  type WorkBeatLevel,
} from "./chat-tool-descriptor.js";

export interface ChatWorkSource {
  id: string;
  role: "user" | "assistant";
  metadata: Record<string, unknown> | null;
  createdAt?: number;
  hasNonTextContent?: boolean;
  hasVisibleContent?: boolean;
  artifacts?: ArtifactItem[];
  parts?: MessagePart[];
  streaming?: boolean;
}

export type WorkStepState = ToolResultState;

export type WorkStep =
  | {
      id: string;
      kind: "kb_search";
      level: 2;
      state: WorkStepState;
      kb: KbCallState;
    }
  | {
      id: string;
      kind: "thinking";
      level: 1;
      state: WorkStepState;
      text: string;
      durationMs?: number | null;
    }
  | {
      id: string;
      kind: "tool";
      level: WorkBeatLevel;
      state: WorkStepState;
      descriptor: ToolDescriptor;
      part: Extract<MessagePart, { kind: "tool_call" }>;
      repeatCount: number;
      durationMs?: number | null;
    }
  | {
      id: string;
      kind: "narration";
      level: 1;
      state: "completed";
      text: string;
    };

export interface WorkTimelineNode {
  state: WorkStepState;
  live: boolean;
  last: boolean;
}

export interface WorkBeat {
  level: WorkBeatLevel;
  error: boolean;
  stepId: string;
}

export interface WorkPhaseSummary {
  key: string;
  title: string;
  narrationText: string | null;
  steps: WorkStep[];
  beats: WorkBeat[];
  counts: Record<WorkBeatLevel, number>;
  failedCount: number;
  firstFailure: { stepId: string; label: string } | null;
  firstStepId: string | null;
  editedFiles: EditedFileRef[];
  running: boolean;
  durationMs: number | null;
}

export interface WorkGroupModel {
  runId: string;
  status: "running" | "waiting_permission" | "complete" | "failed" | "interrupted";
  durationMs: number | null;
  usage: UsageTotals;
  steps: WorkStep[];
  phases: WorkPhaseSummary[];
  totalBeats: number;
  counts: Record<WorkBeatLevel, number>;
  failedCount: number;
  firstFailureStepId: string | null;
  isPureExploration: boolean;
  explorationCounts: Record<ExplorationKind, number>;
  livePreview: WorkStep[];
}

export interface ChatWorkAnnotation {
  runId: string | null;
  hidden: boolean;
  showHeader: boolean;
  showWorkGroup: boolean;
  hideActivityText: boolean;
  statusOnly: boolean;
  showMessageActions: boolean;
  workGroup: WorkGroupModel | null;
  turnUsage: UsageTotals | null;
  turnDurationMs: number | null;
}

export interface ChatWorkOptions {
  sessionId: string;
  isBusy: boolean;
  activeElapsedMs: number | null;
  kbSearchByMessage: Record<string, KbCallState | undefined>;
  outcome?: "interrupted" | "failed" | null;
  waitingForPermission?: boolean;
}

const PREVIEW_LIMIT = 5;
const expandedBlocksBySession = new Map<string, Set<string>>();

export function getExpandedBlockState(sessionId: string, blockId: string): boolean {
  return expandedBlocksBySession.get(sessionId)?.has(blockId) ?? false;
}

export function setExpandedBlockState(sessionId: string, blockId: string, expanded: boolean): void {
  let set = expandedBlocksBySession.get(sessionId);
  if (!set) {
    if (!expanded) return;
    set = new Set();
    expandedBlocksBySession.set(sessionId, set);
  }
  if (expanded) set.add(blockId);
  else set.delete(blockId);
}

export function clearExpandedBlockStates(): void {
  expandedBlocksBySession.clear();
}

export function narrationHeadline(raw: string): string {
  const compact = raw.replace(/\s+/g, " ").trim();
  if (!compact) return "";
  const match = compact.match(/^(.{1,80}?[。.!?！？])(?:\s|$)/);
  if (match && match[1]) return match[1].trim();
  return compact.length > 72 ? `${compact.slice(0, 71)}…` : compact;
}

function storedDurationMs(message: ChatWorkSource | undefined): number | null {
  const durationMs = message?.metadata?.durationMs;
  return typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs >= 0
    ? durationMs
    : null;
}

function hasStandaloneContent(message: ChatWorkSource): boolean {
  if ((message.artifacts?.length ?? 0) > 0) return true;
  const parts = message.parts;
  if (parts) {
    if (parts.some((part) => part.kind === "image")) return true;
    const lastProcessIndex = parts
      .map((part) => part.kind === "thinking" || part.kind === "tool_call" || part.kind === "raw")
      .lastIndexOf(true);
    const lastTextIndex = parts
      .map((part) => part.kind === "text" && part.text.trim().length > 0)
      .lastIndexOf(true);
    if (lastTextIndex > lastProcessIndex) return true;
    return message.hasVisibleContent === true && parts.length === 0;
  }
  return message.hasVisibleContent ?? message.hasNonTextContent !== true;
}

function finalResponseIndex(messages: ChatWorkSource[]): number | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (hasStandaloneContent(messages[index]!)) return index;
  }
  return null;
}

function kbStateFromUserMessage(
  user: ChatWorkSource | undefined,
  liveMap: Record<string, KbCallState | undefined>,
): KbCallState | null {
  if (!user) return null;
  const live = liveMap[user.id];
  if (live) return live;
  const persisted = getKbSearchMeta(user.metadata);
  if (!persisted) return null;
  return {
    phase: persisted.phase as KbCallState["phase"],
    query: persisted.query,
    hits: persisted.hits.map((hit, index) => ({
      localId: hit.localId ?? index + 1,
      chunkId: hit.chunkId,
      kbId: hit.kbId,
      fileId: hit.fileId,
      kbName: hit.kbName,
      fileName: hit.fileName,
      titlePath: hit.titlePath,
      pageStart: hit.pageStart,
      pageEnd: hit.pageEnd,
    })),
    durationMs: persisted.durationMs,
    diagnostics: persisted.diagnostics,
  };
}

function kbStepState(phase: KbCallState["phase"]): WorkStepState {
  switch (phase) {
    case "searching":
      return "running";
    case "done":
      return "completed";
    case "empty":
      return "empty";
    case "failed":
      return "error";
  }
}

export function pickLiveWorkPreview(steps: readonly WorkStep[], limit = PREVIEW_LIMIT): WorkStep[] {
  const workSteps = steps.filter((step) => step.kind !== "narration");
  if (workSteps.length <= limit) return [...workSteps];
  const tailStart = workSteps.length - limit;
  const earlierRunning = workSteps.slice(0, tailStart).filter((step) => step.state === "running");
  return [...earlierRunning, ...workSteps.slice(tailStart)];
}

export function projectWorkTimeline(
  steps: readonly WorkStep[],
  isActive: boolean,
): Map<string, WorkTimelineNode> {
  const timeline = new Map<string, WorkTimelineNode>();
  const lastId = steps[steps.length - 1]?.id;
  let currentId = lastId;
  if (isActive) {
    for (let index = steps.length - 1; index >= 0; index -= 1) {
      const step = steps[index]!;
      if (step.kind !== "narration" && step.state === "running") {
        currentId = step.id;
        break;
      }
    }
  }
  for (const step of steps) {
    timeline.set(step.id, {
      state: step.state,
      live: isActive && step.id === currentId,
      last: step.id === lastId,
    });
  }
  return timeline;
}

function deduplicateConsecutiveReads(steps: WorkStep[]): WorkStep[] {
  const output: WorkStep[] = [];
  let lastReadKey: string | null = null;

  for (const step of steps) {
    if (step.kind === "tool" && step.descriptor.exploration === "read" && step.descriptor.readKey) {
      const previous = output[output.length - 1];
      if (
        lastReadKey === step.descriptor.readKey
        && previous?.kind === "tool"
        && previous.descriptor.readKey === step.descriptor.readKey
      ) {
        output[output.length - 1] = {
          ...previous,
          state: step.state,
          part: step.part,
          repeatCount: previous.repeatCount + 1,
        };
        continue;
      }
      lastReadKey = step.descriptor.readKey;
      output.push(step);
      continue;
    }
    if (step.kind === "tool" && !step.descriptor.exploration) {
      lastReadKey = null;
    }
    output.push(step);
  }
  return output;
}

function createPhaseSummary(
  key: string,
  narrationText: string | null,
  rawSteps: WorkStep[],
  running: boolean,
): WorkPhaseSummary {
  const steps = deduplicateConsecutiveReads(rawSteps);
  const counts: Record<WorkBeatLevel, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
  const beats: WorkBeat[] = [];
  const editedMap = new Map<string, EditedFileRef>();
  let failedCount = 0;
  let firstFailure: { stepId: string; label: string } | null = null;
  let firstStepId: string | null = null;
  let firstThinking: string | null = null;

  for (const step of steps) {
    if (step.kind === "narration") continue;
    firstStepId ??= step.id;
    const isError = step.state === "error";
    counts[step.level] += 1;
    beats.push({ level: step.level, error: isError, stepId: step.id });
    if (step.kind === "thinking" && !firstThinking && step.text.trim()) {
      firstThinking = step.text;
    }
    if (step.kind === "tool" && step.descriptor.editedFile) {
      editedMap.set(step.descriptor.editedFile.path, step.descriptor.editedFile);
    }
    if (isError) {
      failedCount += 1;
      if (!firstFailure) {
        const label = step.kind === "kb_search"
          ? step.kb.query
          : step.kind === "tool"
            ? `${step.descriptor.toolName}${step.descriptor.target ? ` · ${step.descriptor.target}` : ""}`
            : "thinking";
        firstFailure = { stepId: step.id, label };
      }
    }
  }

  const title = narrationText
    ? narrationHeadline(narrationText)
    : firstThinking
      ? narrationHeadline(firstThinking)
      : "";

  return {
    key,
    title,
    narrationText,
    steps,
    beats,
    counts,
    failedCount,
    firstFailure,
    firstStepId,
    editedFiles: [...editedMap.values()],
    running,
    durationMs: null,
  };
}

export function buildWorkGroup(
  runId: string,
  messages: ChatWorkSource[],
  kbSearch: KbCallState | null,
  isActive: boolean,
  activeElapsedMs: number | null,
  outcome: "interrupted" | "failed" | null = null,
  waitingForPermission = false,
  answerStreaming = false,
): WorkGroupModel {
  const responseIndex = finalResponseIndex(messages);
  const rawSteps: WorkStep[] = [];
  const toolIndexes = new Map<string, number>();

  if (kbSearch) {
    rawSteps.push({
      id: `kb:${runId}`,
      kind: "kb_search",
      level: 2,
      state: kbStepState(kbSearch.phase),
      kb: kbSearch,
    });
  }

  messages.forEach((message, messageIndex) => {
    const nextCreatedAt = messages
      .slice(messageIndex + 1)
      .find((candidate) => typeof candidate.createdAt === "number")
      ?.createdAt;
    const messageDurationMs = typeof message.createdAt === "number" && typeof nextCreatedAt === "number"
      ? Math.max(0, nextCreatedAt - message.createdAt)
      : null;
    const includeText = messageIndex !== responseIndex;

    (message.parts ?? []).forEach((part, partIndex) => {
      if (part.kind === "text") {
        if (includeText && part.text.trim()) {
          rawSteps.push({
            id: `narration:${message.id}:${partIndex}`,
            kind: "narration",
            level: 1,
            state: "completed",
            text: part.text.trim(),
          });
        }
        return;
      }
      if (part.kind === "thinking") {
        rawSteps.push({
          id: `thinking:${message.id}:${partIndex}`,
          kind: "thinking",
          level: 1,
          state: "completed",
          text: part.text,
          durationMs: messageDurationMs,
        });
        return;
      }
      if (part.kind !== "tool_call") return;

      const descriptor = describeToolCall(part.name, part.args);
      const state = resolveToolResultState(part.status, part.result);
      const toolStep: WorkStep = {
        id: part.toolCallId,
        kind: "tool",
        level: descriptor.level,
        state,
        descriptor,
        part,
        repeatCount: 1,
        durationMs: messageDurationMs,
      };
      const existingIndex = toolIndexes.get(part.toolCallId);
      if (existingIndex === undefined) {
        toolIndexes.set(part.toolCallId, rawSteps.length);
        rawSteps.push(toolStep);
      } else {
        rawSteps[existingIndex] = toolStep;
      }
    });
  });

  const lastRaw = rawSteps[rawSteps.length - 1];
  if (isActive && !answerStreaming && lastRaw?.kind === "thinking") {
    rawSteps[rawSteps.length - 1] = { ...lastRaw, state: "running" };
  }

  // Split into phases at narration boundaries.
  const phases: WorkPhaseSummary[] = [];
  let pendingNarration: string | null = null;
  let bucket: WorkStep[] = [];
  const flushPhase = (phaseIndex: number, isLast: boolean) => {
    if (!bucket.length) return;
    phases.push(
      createPhaseSummary(
        `${runId}:phase:${phaseIndex}`,
        pendingNarration,
        bucket,
        isActive && isLast && !answerStreaming,
      ),
    );
    pendingNarration = null;
    bucket = [];
  };

  for (const step of rawSteps) {
    if (step.kind === "narration") {
      flushPhase(phases.length, false);
      pendingNarration = step.text;
      continue;
    }
    bucket.push(step);
  }
  flushPhase(phases.length, true);

  const steps = phases.flatMap((phase) => phase.steps);
  const counts: Record<WorkBeatLevel, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
  const explorationCounts: Record<ExplorationKind, number> = { read: 0, search: 0, list: 0 };
  let failedCount = 0;
  let firstFailureStepId: string | null = null;
  let hasActionStep = false;
  let hasNonExplorationAction = false;

  for (const step of steps) {
    counts[step.level] += 1;
    if (step.state === "error") {
      failedCount += 1;
      firstFailureStepId ??= step.id;
    }
    if (step.kind === "kb_search") {
      hasActionStep = true;
      explorationCounts.search += 1;
    } else if (step.kind === "tool") {
      hasActionStep = true;
      if (step.descriptor.exploration) {
        explorationCounts[step.descriptor.exploration] += step.repeatCount;
      } else {
        hasNonExplorationAction = true;
      }
    }
  }

  const hasFinalResponse = responseIndex !== null;
  const storedDuration = storedDurationMs(messages[messages.length - 1]);
  const status: WorkGroupModel["status"] = waitingForPermission
    ? "waiting_permission"
    : answerStreaming
      ? "complete"
      : isActive
        ? "running"
        : outcome === "interrupted"
          ? "interrupted"
          : outcome === "failed" || (failedCount > 0 && !hasFinalResponse)
            ? "failed"
            : "complete";

  return {
    runId,
    status,
    durationMs: isActive ? (activeElapsedMs ?? 0) : storedDuration,
    usage: summarizeTokenUsage(messages).session,
    steps,
    phases,
    totalBeats: counts[1] + counts[2] + counts[3] + counts[4],
    counts,
    failedCount,
    firstFailureStepId,
    isPureExploration: hasActionStep && !hasNonExplorationAction,
    explorationCounts,
    livePreview: pickLiveWorkPreview(steps),
  };
}

export function annotateChatWorkRuns<T extends ChatWorkSource>(
  messages: T[],
  options: ChatWorkOptions,
): Array<T & ChatWorkAnnotation> {
  const runIds = new Map<number, string>();
  const runIndexes = new Map<string, number[]>();
  const runUserMessages = new Map<string, ChatWorkSource>();
  let currentRunId: string | null = null;

  messages.forEach((message, index) => {
    if (message.role === "user") {
      currentRunId = `run:${message.id}`;
      runUserMessages.set(currentRunId, message);
      return;
    }
    if (!currentRunId) currentRunId = `run:orphan:${message.id}`;
    runIds.set(index, currentRunId);
    runIndexes.set(currentRunId, [...(runIndexes.get(currentRunId) ?? []), index]);
  });

  const artifactsByRun = new Map<string, ArtifactItem[]>();
  for (const [runId, indexes] of runIndexes) {
    const artifacts: ArtifactItem[] = [];
    for (const index of indexes) {
      for (const artifact of messages[index]!.artifacts ?? []) {
        if (!artifacts.some((item) => item.path === artifact.path)) artifacts.push(artifact);
      }
    }
    artifactsByRun.set(runId, artifacts);
  }

  const latestRunId = [...runIndexes.keys()].at(-1) ?? null;
  const groupsByRun = new Map<string, WorkGroupModel>();

  return messages.map((message, index) => {
    if (message.role !== "assistant") {
      return {
        ...message,
        runId: null,
        hidden: false,
        showHeader: true,
        showWorkGroup: false,
        hideActivityText: false,
        statusOnly: false,
        showMessageActions: true,
        workGroup: null,
        turnUsage: null,
        turnDurationMs: null,
      };
    }

    const runId = runIds.get(index)!;
    const indexes = runIndexes.get(runId)!;
    const firstIndex = indexes[0]!;
    const lastIndex = indexes[indexes.length - 1]!;
    const runMessages = indexes.map((messageIndex) => messages[messageIndex]!);
    const relativeResponseIndex = finalResponseIndex(runMessages);
    const responseIndex = relativeResponseIndex === null ? null : indexes[relativeResponseIndex]!;
    const responseMessage = relativeResponseIndex === null ? null : runMessages[relativeResponseIndex]!;
    const isFirst = index === firstIndex;
    const isResponse = index === responseIndex;
    const isActive = options.isBusy && runId === latestRunId;
    const answerStreaming = isActive && responseMessage?.streaming === true && hasStandaloneContent(responseMessage);
    const kbSearch = kbStateFromUserMessage(runUserMessages.get(runId), options.kbSearchByMessage);
    const workGroup = groupsByRun.get(runId) ?? buildWorkGroup(
      runId,
      runMessages,
      kbSearch,
      isActive,
      options.activeElapsedMs,
      runId === latestRunId ? (options.outcome ?? null) : null,
      isActive && options.waitingForPermission === true,
      answerStreaming,
    );
    groupsByRun.set(runId, workGroup);

    const runArtifacts = artifactsByRun.get(runId) ?? [];
    const hasProcessSteps = workGroup.steps.length > 0;
    const showWorkGroup = isFirst && (hasProcessSteps || isActive);
    const hideActivityText = !isResponse && hasProcessSteps;
    const statusOnly = hasProcessSteps && isFirst && !isResponse;
    const hidden = hasProcessSteps && !isFirst && !isResponse;
    const turnDurationMs = isActive ? (options.activeElapsedMs ?? 0) : storedDurationMs(messages[lastIndex]);

    return {
      ...message,
      artifacts: index === (responseIndex ?? lastIndex) ? runArtifacts : [],
      runId,
      hidden,
      showHeader: isFirst,
      showWorkGroup,
      hideActivityText,
      statusOnly,
      showMessageActions: isResponse,
      workGroup: isFirst ? workGroup : null,
      turnUsage: isResponse ? workGroup.usage : null,
      turnDurationMs: isResponse ? turnDurationMs : null,
    };
  });
}
```

- [ ] **Step 5: 运行测试确认通过**

Run: `pnpm --filter @pi-web-ui/web exec vitest run src/utils/chat-work-projection.test.ts`
Expected: PASS (all 8 tests passing).

- [ ] **Step 6: 提交 Task 2**

```powershell
git add apps/web/src/utils/kb-context.ts apps/web/src/utils/chat-work-projection.ts apps/web/src/utils/chat-work-projection.test.ts
git commit -m "feat(web): 新增轮次聚合与 KB 融合的回复投影层" -m "Co-Authored-By: Codex <noreply@anthropic.com>"
```

---

### Task 3: i18n 文案与主题语义变量

**Files:**
- Modify: `apps/web/src/i18n/messages.ts`（在英文 `chat.thinkingWorked` 后与中文 `chat.thinkingWorked` 后分别追加键）
- Modify: `apps/web/src/styles/global.css`（在 `:root`、`[data-theme="dark"]`、`[data-theme="gray"]` 中追加变量）

- [ ] **Step 1: 在 `apps/web/src/i18n/messages.ts` 英文块（第 210 行后）追加键**

```ts
    "chat.workGroup.working": "Working",
    "chat.workGroup.waitingPermission": "Waiting for approval",
    "chat.workGroup.failed": "Failed",
    "chat.workGroup.interrupted": "Stopped",
    "chat.workGroup.worked": "Worked for {duration}",
    "chat.workGroup.completed": "Work details",
    "chat.workGroup.explorationRead": "Read {count}",
    "chat.workGroup.explorationSearch": "Searched {count}",
    "chat.workGroup.explorationList": "Listed {count}",
    "chat.workRhythm.label": "Work rhythm",
    "chat.workRhythm.steps": "{count} steps",
    "chat.workRhythm.kind.thinking": "Thought",
    "chat.workRhythm.kind.looking": "Explored",
    "chat.workRhythm.kind.acting": "Ran",
    "chat.workRhythm.kind.editing": "Edited",
    "chat.workRhythm.kind.failed": "Failed",
    "chat.workRhythm.phase": "Phase {index}/{total}",
    "chat.workRhythm.running": "Running",
    "chat.workRhythm.edited": "Edited {files}",
    "chat.workRhythm.editedMore": "Edited {files} (+{count})",
    "chat.workRhythm.failedStep": "Failed: {step}",
    "chat.workRhythm.openPhase": "Click to expand",
    "chat.workRhythm.openFailure": "Click to jump to failure",
    "chat.workStep.emptyResult": "No output",
    "chat.workStep.verb.read": "Read",
    "chat.workStep.verb.search": "Searched",
    "chat.workStep.verb.list": "Listed",
    "chat.workStep.verb.edit": "Edited",
    "chat.workStep.verb.create": "Created",
    "chat.workStep.verb.delete": "Deleted",
    "chat.workStep.verb.run": "Ran",
    "chat.workStep.verb.verify": "Verified",
    "chat.workStep.verb.browser": "Browser",
    "chat.workStep.verb.computer": "Computer",
    "chat.workStep.verb.use": "Used",
    "chat.workStep.kbSearching": "Searching knowledge bases…",
    "chat.workStep.kbDone": "Searched knowledge bases · {chunks} chunks / {files} files · {ms}ms",
    "chat.workStep.kbEmpty": "Searched knowledge bases · No hits for \"{query}\"",
    "chat.workStep.kbFailed": "Knowledge base search failed",
    "chat.actionBar.usage": "Token usage",
    "chat.actionBar.total": "Total",
    "chat.actionBar.duration": "Duration",
```

- [ ] **Step 2: 在 `apps/web/src/i18n/messages.ts` 中文块（第 1162 行后）追加键**

```ts
    "chat.workGroup.working": "正在处理",
    "chat.workGroup.waitingPermission": "等待你确认",
    "chat.workGroup.failed": "处理失败",
    "chat.workGroup.interrupted": "已停止",
    "chat.workGroup.worked": "已耗时 {duration}",
    "chat.workGroup.completed": "处理详情",
    "chat.workGroup.explorationRead": "查阅 {count}",
    "chat.workGroup.explorationSearch": "搜索 {count}",
    "chat.workGroup.explorationList": "列表 {count}",
    "chat.workRhythm.label": "工作节奏",
    "chat.workRhythm.steps": "共 {count} 步",
    "chat.workRhythm.kind.thinking": "思考",
    "chat.workRhythm.kind.looking": "查阅",
    "chat.workRhythm.kind.acting": "执行",
    "chat.workRhythm.kind.editing": "编辑",
    "chat.workRhythm.kind.failed": "失败",
    "chat.workRhythm.phase": "第 {index}/{total} 阶段",
    "chat.workRhythm.running": "进行中",
    "chat.workRhythm.edited": "已修改 {files}",
    "chat.workRhythm.editedMore": "已修改 {files}（共 {count} 个）",
    "chat.workRhythm.failedStep": "失败：{step}",
    "chat.workRhythm.openPhase": "点击展开",
    "chat.workRhythm.openFailure": "点击定位失败步骤",
    "chat.workStep.emptyResult": "无输出",
    "chat.workStep.verb.read": "读取",
    "chat.workStep.verb.search": "搜索",
    "chat.workStep.verb.list": "列出",
    "chat.workStep.verb.edit": "编辑",
    "chat.workStep.verb.create": "创建",
    "chat.workStep.verb.delete": "删除",
    "chat.workStep.verb.run": "运行",
    "chat.workStep.verb.verify": "验证",
    "chat.workStep.verb.browser": "浏览器",
    "chat.workStep.verb.computer": "电脑操作",
    "chat.workStep.verb.use": "调用",
    "chat.workStep.kbSearching": "正在检索知识库…",
    "chat.workStep.kbDone": "检索知识库 · 命中 {chunks} 块 / {files} 文件 · {ms}ms",
    "chat.workStep.kbEmpty": "检索知识库 · 未命中「{query}」",
    "chat.workStep.kbFailed": "检索知识库 · 搜索失败",
    "chat.actionBar.usage": "Token 用量",
    "chat.actionBar.total": "合计",
    "chat.actionBar.duration": "耗时",
```

- [ ] **Step 3: 在 `apps/web/src/styles/global.css` 补充主题变量**

在 `:root`（`--scrollbar-thumb-hover` 后）新增：

```css
  /* Work group & timeline */
  --work-rail: #e2e8f0;
  --work-step-beam: #111827;
  --work-tooltip-bg: #1f2937;
  --work-tooltip-text: #f9fafb;
```

在 `[data-theme="dark"]`（`--scrollbar-thumb-hover` 后）新增：

```css
  --work-rail: #2f3542;
  --work-step-beam: #f3f4f6;
  --work-tooltip-bg: #2a2f3a;
  --work-tooltip-text: #f3f4f6;
```

在 `[data-theme="gray"]` 内新增：

```css
  --work-rail: #4d4d4d;
  --work-step-beam: #ffffff;
  --work-tooltip-bg: #222222;
  --work-tooltip-text: #ffffff;
```

- [ ] **Step 4: 验证构建通过并提交 Task 3**

Run: `pnpm --filter @pi-web-ui/web exec tsc --noEmit`
Expected: PASS (0 errors).

```powershell
git add apps/web/src/i18n/messages.ts apps/web/src/styles/global.css
git commit -m "feat(web): 补充 Cindy 风格回复交互的文案与主题变量" -m "Co-Authored-By: Codex <noreply@anthropic.com>"
```

---

### Task 4: 时间线步骤行组件（`WorkStepRow.vue`）

**Files:**
- Create: `apps/web/src/components/chat/WorkStepRow.vue`

- [ ] **Step 1: 创建 `apps/web/src/components/chat/WorkStepRow.vue`**

```vue
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import type { KbSearchDiagnostics } from "@pi-web-ui/shared";
import { useI18n } from "../../i18n/index.js";
import { extractToolResultText } from "../../utils/chat-tool-descriptor.js";
import { formatProcessingDuration } from "../../utils/chat-run-presentation.js";
import type { WorkStep, WorkTimelineNode } from "../../utils/chat-work-projection.js";

const props = defineProps<{
  step: WorkStep;
  node?: WorkTimelineNode;
  located?: boolean;
}>();

const { t } = useI18n();
const expanded = ref(false);
const textRef = ref<HTMLElement | null>(null);
const thinkingOverflow = ref(false);

const isThinking = computed(() => props.step.kind === "thinking");
const isKb = computed(() => props.step.kind === "kb_search");
const isTool = computed(() => props.step.kind === "tool");
const isNarration = computed(() => props.step.kind === "narration");

const hasThinkingLineBreak = computed(() =>
  props.step.kind === "thinking" && /[\r\n]/.test(props.step.text),
);

const canToggle = computed(() => {
  if (props.step.kind === "narration") return false;
  if (props.step.kind === "thinking") return expanded.value || hasThinkingLineBreak.value || thinkingOverflow.value;
  if (props.step.kind === "kb_search") {
    return (props.step.kb.hits?.length ?? 0) > 0
      || Boolean(diagnosticText(props.step.kb.diagnostics))
      || Boolean(modeText(props.step.kb.diagnostics))
      || Boolean(props.step.kb.error);
  }
  return true;
});

function measureThinkingOverflow() {
  if (props.step.kind !== "thinking" || expanded.value) return;
  const el = textRef.value;
  if (!el) return;
  thinkingOverflow.value = hasThinkingLineBreak.value || el.scrollWidth > el.clientWidth + 1;
}

let resizeObserver: ResizeObserver | null = null;
onMounted(() => {
  measureThinkingOverflow();
  if (typeof ResizeObserver !== "undefined" && textRef.value) {
    resizeObserver = new ResizeObserver(measureThinkingOverflow);
    resizeObserver.observe(textRef.value);
  }
});
onUnmounted(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
});
watch(() => (props.step.kind === "thinking" ? props.step.text : ""), () => {
  requestAnimationFrame(measureThinkingOverflow);
});

function diagnosticText(diagnostics?: KbSearchDiagnostics): string {
  if (!diagnostics) return "";
  if (diagnostics.searchableChunkCount === 0) return t("kb.chat.card.noSearchableContent");
  switch (diagnostics.semanticStatus) {
    case "not_configured":
      return t("kb.chat.card.keywordFallback");
    case "index_missing":
      return t("kb.chat.card.indexMissing", {
        indexed: diagnostics.indexedChunkCount,
        total: diagnostics.searchableChunkCount,
      });
    case "partial":
      return t("kb.chat.card.partialIndex", {
        indexed: diagnostics.indexedChunkCount,
        total: diagnostics.searchableChunkCount,
      });
    case "failed":
      return t("kb.chat.card.embeddingFailed");
    default:
      return "";
  }
}

function modeText(diagnostics?: KbSearchDiagnostics): string {
  if (!diagnostics) return "";
  return t(`kb.chat.card.mode.${diagnostics.mode}`);
}

const kbSummary = computed(() => {
  if (props.step.kind !== "kb_search") return "";
  const kb = props.step.kb;
  if (kb.phase === "searching") return t("chat.workStep.kbSearching");
  if (kb.phase === "failed") {
    return kb.error ? `${t("chat.workStep.kbFailed")}: ${kb.error}` : t("chat.workStep.kbFailed");
  }
  if (kb.phase === "empty") return t("chat.workStep.kbEmpty", { query: kb.query });
  return t("chat.workStep.kbDone", {
    chunks: kb.hits?.length ?? 0,
    files: new Set(kb.hits?.map((hit) => hit.fileName) ?? []).size,
    ms: kb.durationMs ?? 0,
  });
});

const toolVerbLabel = computed(() =>
  props.step.kind === "tool" ? t(`chat.workStep.verb.${props.step.descriptor.verb}`) : "",
);

const thinkingSummary = computed(() => {
  if (props.step.kind !== "thinking") return "";
  const compact = props.step.text.replace(/\s+/g, " ").trim();
  if (compact) return compact;
  if (props.step.state === "running") return t("chat.thinkingRunning");
  if (props.step.durationMs != null) {
    return t("chat.thinkingWorked", { duration: formatProcessingDuration(props.step.durationMs) });
  }
  return t("chat.thinkingCompleted");
});

const labelText = computed(() => {
  if (props.step.kind === "kb_search") return kbSummary.value;
  if (props.step.kind === "thinking") return thinkingSummary.value;
  if (props.step.kind === "tool") {
    const target = props.step.descriptor.target;
    return target ? `${toolVerbLabel.value} ${target}` : toolVerbLabel.value;
  }
  return props.step.text;
});

function formatJson(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

const toolInputText = computed(() =>
  props.step.kind === "tool" ? formatJson(props.step.part.args) : "",
);
const toolOutputText = computed(() =>
  props.step.kind === "tool" ? extractToolResultText(props.step.part.result) : "",
);
const toolProgressText = computed(() =>
  props.step.kind === "tool" && props.step.part.progress?.length
    ? formatJson(props.step.part.progress)
    : "",
);

function toggle() {
  if (!canToggle.value) return;
  expanded.value = !expanded.value;
}
</script>

<template>
  <div v-if="isNarration" class="work-narration">{{ step.text }}</div>
  <div
    v-else
    class="work-step"
    :class="{ located }"
    :data-step-id="step.id"
    :data-step-state="node?.state ?? step.state"
    :data-step-live="node?.live ? 'true' : undefined"
    :data-step-last="node?.last ? 'true' : undefined"
    :aria-current="node?.live ? 'step' : undefined"
  >
    <span class="work-step-dot" aria-hidden="true" />
    <component
      :is="canToggle ? 'button' : 'div'"
      :type="canToggle ? 'button' : undefined"
      class="work-step-button"
      :class="{ toggleable: canToggle, expanded, thinking: isThinking }"
      :aria-expanded="canToggle ? expanded : undefined"
      @click="toggle"
    >
      <span class="work-step-text">
        <span
          ref="textRef"
          class="work-step-label"
          :class="{ italic: isThinking, truncated: !expanded, expanded }"
          :title="expanded ? undefined : labelText"
        >{{ isThinking && expanded && step.kind === 'thinking' ? step.text : labelText }}</span>
        <span v-if="node?.live" class="work-step-sheen" aria-hidden="true">
          <span class="work-step-sheen-text">{{ labelText }}</span>
        </span>
      </span>
      <span v-if="isTool && step.kind === 'tool' && step.repeatCount > 1" class="work-step-repeat">
        ×{{ step.repeatCount }}
      </span>
      <svg
        v-if="canToggle"
        class="work-step-chevron"
        :class="{ open: expanded }"
        width="12"
        height="12"
        viewBox="0 0 12 12"
        fill="none"
        aria-hidden="true"
      >
        <path d="M4.5 2.5 8 6 4.5 9.5" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    </component>

    <!-- KB search details -->
    <div v-if="expanded && isKb && step.kind === 'kb_search'" class="work-step-details kb-details">
      <div v-if="step.kb.hits?.length" class="kb-hits">
        <div v-for="hit in step.kb.hits" :key="hit.localId" class="kb-hit">
          <span class="kb-hit-id">[{{ hit.localId }}]</span>
          <span class="kb-hit-file">{{ hit.fileName }}</span>
          <span v-if="hit.titlePath" class="kb-hit-title">{{ hit.titlePath }}</span>
          <span v-if="hit.pageStart != null" class="kb-hit-page">
            p.{{ hit.pageStart }}{{ hit.pageEnd != null && hit.pageEnd !== hit.pageStart ? `–${hit.pageEnd}` : "" }}
          </span>
        </div>
      </div>
      <div v-if="modeText(step.kb.diagnostics)" class="kb-diagnostic">{{ modeText(step.kb.diagnostics) }}</div>
      <div v-if="diagnosticText(step.kb.diagnostics)" class="kb-diagnostic warning">
        {{ diagnosticText(step.kb.diagnostics) }}
      </div>
      <div v-if="step.kb.error" class="kb-diagnostic error">{{ step.kb.error }}</div>
    </div>

    <!-- Tool call details -->
    <div v-else-if="expanded && isTool && step.kind === 'tool'" class="work-step-details tool-details">
      <div class="tool-meta">
        <span>Tool</span>
        <code>{{ step.part.name }}</code>
      </div>
      <pre v-if="toolInputText" class="detail-pre">{{ toolInputText }}</pre>
      <div v-if="toolInputText && (toolProgressText || toolOutputText)" class="detail-divider" />
      <pre v-if="toolProgressText" class="detail-pre muted">{{ toolProgressText }}</pre>
      <pre v-if="toolOutputText" class="detail-pre muted">{{ toolOutputText }}</pre>
      <span v-if="!toolInputText && !toolOutputText && !toolProgressText" class="detail-empty">
        {{ t("chat.workStep.emptyResult") }}
      </span>
    </div>
  </div>
</template>

<style scoped>
.work-narration {
  padding: 4px 2px 2px 22px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-secondary);
}

.work-step {
  --step-inset: 22px;
  --step-center-y: 12px;
  position: relative;
  min-width: 0;
  border-radius: var(--radius-sm);
  transition: background-color var(--transition-fast);
}

.work-step.located {
  background: var(--accent-dim);
}

.work-step::before,
.work-step:not([data-step-last="true"])::after {
  content: "";
  position: absolute;
  left: 7.5px;
  width: 1px;
  background: var(--work-rail);
  pointer-events: none;
}
.work-step::before {
  top: 0;
  height: calc(var(--step-center-y) - 6px);
}
.work-step::after {
  top: calc(var(--step-center-y) + 6px);
  bottom: 0;
}

.work-step-dot {
  position: absolute;
  top: calc(var(--step-center-y) - 2.5px);
  left: 5.5px;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  color: var(--text-muted);
  background: currentColor;
  opacity: 0.7;
  pointer-events: none;
}
.work-step[data-step-state="empty"] .work-step-dot {
  border: 1px solid currentColor;
  background: transparent;
  opacity: 1;
}
.work-step[data-step-live="true"] .work-step-dot {
  border: 0;
  color: var(--text-primary);
  opacity: 1;
}
.work-step[data-step-state="error"] .work-step-dot {
  border-radius: 0;
  color: var(--rose);
  opacity: 1;
}

.work-step-button {
  width: 100%;
  min-width: 0;
  min-height: 24px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 6px 2px var(--step-inset);
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 12.5px;
  line-height: 1.5;
  text-align: left;
}
.work-step-button.expanded.thinking {
  align-items: flex-start;
}
.work-step-button.toggleable {
  cursor: pointer;
}
.work-step-button.toggleable:hover,
.work-step-button.toggleable:focus-visible {
  background: var(--bg-hover);
  color: var(--text-primary);
  outline: none;
}
.work-step[data-step-state="error"] .work-step-button {
  color: var(--rose);
}

.work-step-text {
  position: relative;
  display: flex;
  align-items: center;
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
}
.work-step-label {
  min-width: 0;
}
.work-step-label.italic {
  font-style: italic;
  color: var(--text-muted);
}
.work-step-label.truncated {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.work-step-label.expanded {
  white-space: pre-wrap;
  word-break: break-word;
}

.work-step-sheen {
  --sheen-width: 0.32;
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  user-select: none;
  mask-image: linear-gradient(90deg, transparent, currentColor 35%, currentColor 65%, transparent);
  mask-size: calc(100% * var(--sheen-width)) 100%;
  mask-repeat: no-repeat;
  animation: work-step-sheen 2.4s linear infinite;
}
.work-step-sheen-text {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  white-space: nowrap;
  color: var(--work-step-beam);
  animation: work-step-sheen-text 2.4s linear infinite;
}
@keyframes work-step-sheen {
  from { transform: translateX(calc(-100% * var(--sheen-width))); }
  60%, to { transform: translateX(100%); }
}
@keyframes work-step-sheen-text {
  from { transform: translateX(calc(100% * var(--sheen-width))); }
  60%, to { transform: translateX(-100%); }
}

.work-step-repeat {
  flex: 0 0 auto;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-subtle);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
}

.work-step-chevron {
  margin-left: auto;
  flex: 0 0 auto;
  color: var(--text-muted);
  transition: transform var(--transition-fast), opacity var(--transition-fast);
}
.work-step-chevron.open {
  transform: rotate(90deg);
}
@media (hover: hover) and (pointer: fine) {
  .work-step-chevron {
    opacity: 0;
  }
  .work-step-button:hover .work-step-chevron,
  .work-step-button:focus-visible .work-step-chevron,
  .work-step-button.expanded .work-step-chevron {
    opacity: 1;
  }
}

.work-step-details {
  margin: 4px 6px 8px var(--step-inset);
  padding: 8px 10px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--bg-elevated);
  font-family: var(--font-mono);
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--text-primary);
}

.tool-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 6px;
  font-size: 11px;
  color: var(--text-muted);
}
.tool-meta code {
  padding: 1px 5px;
  border-radius: var(--radius-sm);
  background: var(--bg-hover);
  color: var(--text-primary);
}
.detail-pre {
  margin: 0;
  max-height: 220px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
}
.detail-pre.muted {
  color: var(--text-secondary);
}
.detail-divider {
  height: 1px;
  margin: 8px 0;
  background: var(--border-subtle);
}
.detail-empty {
  color: var(--text-muted);
}

.kb-hits {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.kb-hit {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 11px;
}
.kb-hit-id {
  color: var(--accent);
  font-weight: 700;
  flex-shrink: 0;
}
.kb-hit-file {
  color: var(--text-primary);
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.kb-hit-title {
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.kb-hit-page {
  margin-left: auto;
  color: var(--text-muted);
  flex-shrink: 0;
}
.kb-diagnostic {
  margin-top: 6px;
  font-family: var(--font-sans);
  font-size: 11px;
  color: var(--text-muted);
}
.kb-diagnostic.warning {
  color: var(--amber);
}
.kb-diagnostic.error {
  color: var(--rose);
}

@media (prefers-reduced-motion: reduce) {
  .work-step-sheen,
  .work-step-sheen-text {
    animation: none;
    display: none;
  }
}
@media (forced-colors: active) {
  .work-step-sheen {
    display: none;
  }
}
</style>
```

- [ ] **Step 2: 运行类型检查**

Run: `pnpm --filter @pi-web-ui/web exec tsc --noEmit`
Expected: PASS.

- [ ] **Step 3: 提交 Task 4**

```powershell
git add apps/web/src/components/chat/WorkStepRow.vue
git commit -m "feat(web): 新增时间线步骤行组件并融合 KB 检索展示" -m "Co-Authored-By: Codex <noreply@anthropic.com>"
```

---

### Task 5: 四级节拍条组件（`WorkRhythmBar.vue`）

**Files:**
- Create: `apps/web/src/components/chat/WorkRhythmBar.vue`

- [ ] **Step 1: 创建 `apps/web/src/components/chat/WorkRhythmBar.vue`**

```vue
<script setup lang="ts">
import { onUnmounted, ref } from "vue";
import { useI18n } from "../../i18n/index.js";
import { formatProcessingDuration } from "../../utils/chat-run-presentation.js";
import type { WorkBeatLevel } from "../../utils/chat-tool-descriptor.js";
import type { WorkPhaseSummary } from "../../utils/chat-work-projection.js";

export type RhythmBrush = WorkBeatLevel | "error" | undefined;

const props = defineProps<{
  phases: WorkPhaseSummary[];
  brush?: RhythmBrush;
}>();

const emit = defineEmits<{
  (event: "open-phase", phase: WorkPhaseSummary): void;
}>();

const { t } = useI18n();
const hoveredKey = ref<string | null>(null);
let hoverTimer: number | null = null;

const BEAT_KINDS: Array<{ level: WorkBeatLevel; labelKey: string }> = [
  { level: 1, labelKey: "chat.workRhythm.kind.thinking" },
  { level: 2, labelKey: "chat.workRhythm.kind.looking" },
  { level: 3, labelKey: "chat.workRhythm.kind.acting" },
  { level: 4, labelKey: "chat.workRhythm.kind.editing" },
];

function clearHoverTimer() {
  if (hoverTimer !== null) {
    window.clearTimeout(hoverTimer);
    hoverTimer = null;
  }
}

function scheduleHover(key: string) {
  clearHoverTimer();
  hoverTimer = window.setTimeout(() => {
    hoveredKey.value = key;
  }, 200);
}

function clearHover() {
  clearHoverTimer();
  hoveredKey.value = null;
}

onUnmounted(clearHoverTimer);

function editedText(phase: WorkPhaseSummary): string {
  const files = phase.editedFiles;
  if (!files.length) return "";
  const shown = files.slice(0, 3).map((item) => item.fileName).join("、");
  if (files.length > 3) {
    return t("chat.workRhythm.editedMore", { files: shown, count: files.length - 3 });
  }
  return t("chat.workRhythm.edited", { files: shown });
}

function onKeyDown(event: KeyboardEvent) {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  const target = event.currentTarget as HTMLElement | null;
  if (!target) return;
  const clusters = Array.from(target.querySelectorAll<HTMLButtonElement>(".work-rhythm-cluster"));
  const index = clusters.indexOf(event.target as HTMLButtonElement);
  const next = clusters[index + (event.key === "ArrowRight" ? 1 : -1)];
  if (!next) return;
  event.preventDefault();
  next.focus();
}
</script>

<template>
  <span
    class="work-rhythm"
    role="group"
    :aria-label="t('chat.workRhythm.label')"
    :data-brush="brush"
    @keydown="onKeyDown"
  >
    <span
      v-for="(phase, index) in phases"
      :key="phase.key"
      class="work-rhythm-slot"
      @mouseenter="scheduleHover(phase.key)"
      @mouseleave="clearHover"
    >
      <button
        type="button"
        class="work-rhythm-cluster"
        :tabindex="index === 0 ? 0 : -1"
        :aria-label="phase.title || t('chat.workRhythm.phase', { index: index + 1, total: phases.length })"
        :data-failed="phase.failedCount > 0 ? 'true' : undefined"
        @focus="hoveredKey = phase.key"
        @blur="clearHover"
        @click.stop="emit('open-phase', phase)"
      >
        <i
          v-for="(beat, beatIndex) in phase.beats"
          :key="`${phase.key}-${beatIndex}`"
          class="work-rhythm-beat"
          :data-level="beat.level"
          :data-error="beat.error ? 'true' : undefined"
        />
      </button>

      <div v-if="hoveredKey === phase.key" class="work-rhythm-card" role="tooltip">
        <div v-if="phase.title" class="work-rhythm-card-title">{{ phase.title }}</div>
        <div class="work-rhythm-card-counts">
          <template v-for="kind in BEAT_KINDS" :key="kind.level">
            <span v-if="phase.counts[kind.level] > 0" class="work-rhythm-count">
              <i class="work-rhythm-beat" :data-level="kind.level" aria-hidden="true" />
              <span>{{ t(kind.labelKey) }}</span>
              <span class="tabular">{{ phase.counts[kind.level] }}</span>
            </span>
          </template>
        </div>
        <div v-if="editedText(phase)" class="work-rhythm-card-line">{{ editedText(phase) }}</div>
        <div v-if="phase.firstFailure" class="work-rhythm-card-line error">
          <i class="work-rhythm-beat" data-level="3" data-error="true" aria-hidden="true" />
          <span>{{ t("chat.workRhythm.failedStep", { step: phase.firstFailure.label }) }}</span>
        </div>
        <div class="work-rhythm-card-foot">
          <span>
            {{ t("chat.workRhythm.phase", { index: index + 1, total: phases.length }) }}
            <template v-if="phase.running"> · {{ t("chat.workRhythm.running") }}</template>
            <template v-else-if="phase.durationMs != null"> · {{ formatProcessingDuration(phase.durationMs) }}</template>
          </span>
          <span>{{ phase.firstFailure ? t("chat.workRhythm.openFailure") : t("chat.workRhythm.openPhase") }}</span>
        </div>
      </div>
    </span>
  </span>
</template>

<style scoped>
.work-rhythm {
  position: relative;
  display: inline-flex;
  align-items: center;
  min-width: 0;
  height: 20px;
  margin-left: 6px;
}

.work-rhythm-slot {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.work-rhythm-cluster {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: 20px;
  padding: 0 5px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  cursor: pointer;
}
.work-rhythm-cluster:hover,
.work-rhythm-cluster:focus-visible {
  background: var(--bg-hover);
  outline: none;
}

.work-rhythm-beat {
  display: block;
  flex: 0 0 2px;
  width: 2px;
  height: 2px;
  background: currentColor;
  color: var(--text-muted);
  transition: opacity var(--transition-fast);
}
.work-rhythm-beat[data-level="2"] {
  height: 5px;
  color: var(--text-secondary);
}
.work-rhythm-beat[data-level="3"] {
  height: 9px;
  color: var(--text-secondary);
}
.work-rhythm-beat[data-level="4"] {
  height: 13px;
  color: var(--text-primary);
}
.work-rhythm-beat[data-error="true"] {
  color: var(--rose);
}

.work-rhythm:hover .work-rhythm-cluster:not(:hover) .work-rhythm-beat {
  opacity: 0.35;
}
.work-rhythm[data-brush] .work-rhythm-beat {
  opacity: 0.25;
}
.work-rhythm[data-brush="1"] .work-rhythm-beat[data-level="1"],
.work-rhythm[data-brush="2"] .work-rhythm-beat[data-level="2"],
.work-rhythm[data-brush="3"] .work-rhythm-beat[data-level="3"],
.work-rhythm[data-brush="4"] .work-rhythm-beat[data-level="4"],
.work-rhythm[data-brush="error"] .work-rhythm-beat[data-error="true"] {
  opacity: 1;
}

.work-rhythm-card {
  position: absolute;
  bottom: calc(100% + 6px);
  left: 50%;
  transform: translateX(-50%);
  z-index: 30;
  width: max-content;
  max-width: 300px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--work-tooltip-bg);
  color: var(--work-tooltip-text);
  box-shadow: var(--shadow-lg);
  font-size: 11.5px;
  line-height: 1.45;
  display: flex;
  flex-direction: column;
  gap: 6px;
  pointer-events: none;
}
.work-rhythm-card-title {
  font-size: 12.5px;
  font-weight: 600;
}
.work-rhythm-card-counts {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
}
.work-rhythm-count {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.work-rhythm-card-line {
  display: flex;
  align-items: center;
  gap: 6px;
  opacity: 0.9;
}
.work-rhythm-card-line.error {
  color: #fca5a5;
}
.work-rhythm-card-foot {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  font-size: 11px;
  opacity: 0.72;
}
.tabular {
  font-variant-numeric: tabular-nums;
}
</style>
```

- [ ] **Step 2: 运行类型检查**

Run: `pnpm --filter @pi-web-ui/web exec tsc --noEmit`
Expected: PASS.

- [ ] **Step 3: 提交 Task 5**

```powershell
git add apps/web/src/components/chat/WorkRhythmBar.vue
git commit -m "feat(web): 新增四级工作节奏节拍条组件" -m "Co-Authored-By: Codex <noreply@anthropic.com>"
```

---

### Task 6: 过程工作区容器（`WorkGroupBlock.vue`）

**Files:**
- Create: `apps/web/src/components/chat/WorkGroupBlock.vue`

- [ ] **Step 1: 创建 `apps/web/src/components/chat/WorkGroupBlock.vue`**

```vue
<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { useI18n } from "../../i18n/index.js";
import { formatProcessingDuration } from "../../utils/chat-run-presentation.js";
import type { WorkBeatLevel } from "../../utils/chat-tool-descriptor.js";
import {
  projectWorkTimeline,
  type WorkGroupModel,
  type WorkPhaseSummary,
  type WorkStep,
} from "../../utils/chat-work-projection.js";
import WorkRhythmBar, { type RhythmBrush } from "./WorkRhythmBar.vue";
import WorkStepRow from "./WorkStepRow.vue";

const props = defineProps<{
  group: WorkGroupModel;
  expanded: boolean;
  canToggle: boolean;
}>();

const emit = defineEmits<{
  (event: "toggle"): void;
  (event: "expand"): void;
}>();

const { t } = useI18n();
const rootRef = ref<HTMLElement | null>(null);
const brush = ref<RhythmBrush>(undefined);
const highlightStepId = ref<string | null>(null);
let highlightTimer: number | null = null;

const isLive = computed(() => props.group.status === "running" || props.group.status === "waiting_permission");
const showToggle = computed(() => props.canToggle && props.group.steps.length > 0);
const showRhythm = computed(() => props.group.totalBeats >= 2 && props.group.phases.length > 0);
const showLivePreview = computed(() => isLive.value && !props.expanded && props.group.livePreview.length > 0);

const BEAT_KINDS: Array<{ level: WorkBeatLevel; labelKey: string }> = [
  { level: 1, labelKey: "chat.workRhythm.kind.thinking" },
  { level: 2, labelKey: "chat.workRhythm.kind.looking" },
  { level: 3, labelKey: "chat.workRhythm.kind.acting" },
  { level: 4, labelKey: "chat.workRhythm.kind.editing" },
];

const statusLabel = computed(() => {
  switch (props.group.status) {
    case "running":
      return t("chat.workGroup.working");
    case "waiting_permission":
      return t("chat.workGroup.waitingPermission");
    case "failed":
      return t("chat.workGroup.failed");
    case "interrupted":
      return t("chat.workGroup.interrupted");
    default:
      return props.group.durationMs != null
        ? t("chat.workGroup.worked", { duration: formatProcessingDuration(props.group.durationMs) })
        : t("chat.workGroup.completed");
  }
});

const explorationSummary = computed(() => {
  if (!props.group.isPureExploration) return "";
  const parts: string[] = [];
  if (props.group.explorationCounts.read > 0) {
    parts.push(t("chat.workGroup.explorationRead", { count: props.group.explorationCounts.read }));
  }
  if (props.group.explorationCounts.search > 0) {
    parts.push(t("chat.workGroup.explorationSearch", { count: props.group.explorationCounts.search }));
  }
  if (props.group.explorationCounts.list > 0) {
    parts.push(t("chat.workGroup.explorationList", { count: props.group.explorationCounts.list }));
  }
  return parts.join(" · ");
});

const expandedSteps = computed<WorkStep[]>(() => {
  const all: WorkStep[] = [];
  for (const phase of props.group.phases) {
    if (phase.narrationText) {
      all.push({
        id: `${phase.key}:narration`,
        kind: "narration",
        level: 1,
        state: "completed",
        text: phase.narrationText,
      });
    }
    all.push(...phase.steps);
  }
  return all;
});

const visibleSteps = computed(() => (showLivePreview.value ? props.group.livePreview : expandedSteps.value));
const timeline = computed(() => projectWorkTimeline(visibleSteps.value, isLive.value));
const detailsId = computed(() => `work-group-${props.group.runId.replace(/[^a-zA-Z0-9_-]/g, "-")}`);

function locateStep(stepId: string | null) {
  if (!stepId) return;
  if (!props.expanded) emit("expand");
  highlightStepId.value = stepId;
  if (highlightTimer !== null) window.clearTimeout(highlightTimer);
  highlightTimer = window.setTimeout(() => {
    if (highlightStepId.value === stepId) highlightStepId.value = null;
  }, 1600);
  nextTick(() => {
    const el = rootRef.value?.querySelector(`[data-step-id="${CSS.escape(stepId)}"]`);
    if (el instanceof HTMLElement) {
      el.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  });
}

function handleOpenPhase(phase: WorkPhaseSummary) {
  locateStep(phase.firstFailure?.stepId ?? phase.firstStepId);
}
</script>

<template>
  <section ref="rootRef" class="work-group" :class="group.status">
    <div class="work-group-header-row">
      <component
        :is="showToggle ? 'button' : 'div'"
        :type="showToggle ? 'button' : undefined"
        class="work-group-header"
        :class="{ toggleable: showToggle, failed: group.status === 'failed' }"
        :aria-expanded="showToggle ? expanded || showLivePreview : undefined"
        :aria-controls="showToggle ? detailsId : undefined"
        @click="showToggle && emit('toggle')"
      >
        <span class="work-group-glyph" :data-running="isLive ? 'true' : undefined" aria-hidden="true">
          <span class="work-group-orbit"><span class="work-group-ring" /></span>
        </span>
        <span class="work-group-title">{{ statusLabel }}</span>
        <span v-if="isLive" class="work-group-elapsed">{{ formatProcessingDuration(group.durationMs ?? 0) }}</span>
        <span v-if="explorationSummary" class="work-group-meta">· {{ explorationSummary }}</span>
        <svg
          v-if="showToggle"
          class="work-group-chevron"
          :class="{ open: expanded }"
          width="13"
          height="13"
          viewBox="0 0 12 12"
          fill="none"
          aria-hidden="true"
        >
          <path d="M4.5 2.5 8 6 4.5 9.5" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </component>

      <WorkRhythmBar
        v-if="showRhythm"
        :phases="group.phases"
        :brush="brush"
        @open-phase="handleOpenPhase"
      />
    </div>

    <div v-if="showLivePreview" class="work-group-body preview">
      <WorkStepRow
        v-for="step in visibleSteps"
        :key="step.id"
        :step="step"
        :node="timeline.get(step.id)"
        :located="highlightStepId === step.id"
      />
    </div>

    <div v-else-if="expanded && expandedSteps.length" :id="detailsId" class="work-group-body">
      <div v-if="group.totalBeats >= 2" class="work-overview">
        <span class="work-overview-total">{{ t("chat.workRhythm.steps", { count: group.totalBeats }) }}</span>
        <template v-for="kind in BEAT_KINDS" :key="kind.level">
          <span
            v-if="group.counts[kind.level] > 0"
            class="work-overview-item"
            @mouseenter="brush = kind.level"
            @mouseleave="brush = undefined"
          >
            <i class="overview-beat" :data-level="kind.level" aria-hidden="true" />
            <span>{{ t(kind.labelKey) }}</span>
            <span class="tabular">{{ group.counts[kind.level] }}</span>
          </span>
        </template>
        <button
          v-if="group.failedCount > 0"
          type="button"
          class="work-overview-item failure-action"
          @mouseenter="brush = 'error'"
          @mouseleave="brush = undefined"
          @focus="brush = 'error'"
          @blur="brush = undefined"
          @click="locateStep(group.firstFailureStepId)"
        >
          <i class="overview-beat" data-level="3" data-error="true" aria-hidden="true" />
          <span>{{ t("chat.workRhythm.kind.failed") }}</span>
          <span class="tabular">{{ group.failedCount }}</span>
        </button>
      </div>

      <WorkStepRow
        v-for="step in expandedSteps"
        :key="step.id"
        :step="step"
        :node="timeline.get(step.id)"
        :located="highlightStepId === step.id"
      />
    </div>
  </section>
</template>

<style scoped>
.work-group {
  min-width: 0;
  width: min(880px, 100%);
  margin: 2px 0 8px;
}

.work-group-header-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 4px;
  min-width: 0;
}

.work-group-header {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  padding: 4px 6px 4px 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: 12.5px;
  text-align: left;
}
.work-group-header.toggleable {
  cursor: pointer;
}
.work-group-header.toggleable:hover,
.work-group-header.toggleable:focus-visible {
  color: var(--text-secondary);
  outline: none;
}
.work-group-header.failed {
  color: var(--rose);
}

.work-group-glyph {
  position: relative;
  flex: 0 0 16px;
  width: 16px;
  height: 16px;
  color: currentColor;
}
.work-group-glyph::after,
.work-group-orbit,
.work-group-ring {
  position: absolute;
  border-radius: 50%;
}
.work-group-glyph::after {
  content: "";
  inset: 5px;
  background: currentColor;
  transition: opacity var(--transition-normal), transform var(--transition-normal);
}
.work-group-orbit {
  inset: 2px;
  opacity: 0;
  transform: scale(1.4);
  transition: opacity var(--transition-normal), transform var(--transition-normal);
}
.work-group-ring {
  inset: 0;
  border: 1.5px solid var(--work-rail);
  border-top-color: currentColor;
}
.work-group-glyph[data-running="true"]::after {
  opacity: 0;
  transform: scale(0.6);
}
.work-group-glyph[data-running="true"] .work-group-orbit {
  opacity: 1;
  transform: none;
}
.work-group-glyph[data-running="true"] .work-group-ring {
  animation: work-group-orbit 1.1s linear infinite;
}
@keyframes work-group-orbit {
  to { transform: rotate(1turn); }
}

.work-group-title {
  font-weight: 500;
}
.work-group-elapsed {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.work-group-meta {
  color: var(--text-muted);
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.work-group-chevron {
  flex: 0 0 auto;
  transition: transform var(--transition-fast);
}
.work-group-chevron.open {
  transform: rotate(90deg);
}

.work-group-body {
  margin-top: 2px;
  display: flex;
  flex-direction: column;
}

.work-overview {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 12px;
  min-height: 24px;
  padding: 2px 0 4px 22px;
  font-size: 11.5px;
  color: var(--text-secondary);
}
.work-overview-total {
  color: var(--text-muted);
}
.work-overview-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 0;
  background: transparent;
  padding: 0;
  color: inherit;
  font: inherit;
}
.work-overview-item.failure-action {
  padding: 1px 6px;
  margin: 0 -6px;
  border-radius: 999px;
  color: var(--rose);
  cursor: pointer;
}
.work-overview-item.failure-action:hover,
.work-overview-item.failure-action:focus-visible {
  background: var(--rose-dim);
  outline: none;
}

.overview-beat {
  display: block;
  width: 2px;
  height: 2px;
  background: currentColor;
  color: var(--text-muted);
}
.overview-beat[data-level="2"] { height: 5px; color: var(--text-secondary); }
.overview-beat[data-level="3"] { height: 8px; color: var(--text-secondary); }
.overview-beat[data-level="4"] { height: 11px; color: var(--text-primary); }
.overview-beat[data-error="true"] { color: var(--rose); }
.tabular { font-variant-numeric: tabular-nums; }

@media (prefers-reduced-motion: reduce) {
  .work-group-glyph[data-running="true"] .work-group-ring {
    animation: none;
  }
}
</style>
```

- [ ] **Step 2: 运行类型检查**

Run: `pnpm --filter @pi-web-ui/web exec tsc --noEmit`
Expected: PASS.

- [ ] **Step 3: 提交 Task 6**

```powershell
git add apps/web/src/components/chat/WorkGroupBlock.vue
git commit -m "feat(web): 新增助手过程工作区组件 WorkGroupBlock" -m "Co-Authored-By: Codex <noreply@anthropic.com>"
```

---

### Task 7: 常驻 Cindy 风格底栏（`MessageActionBar.vue`）

**Files:**
- Create: `apps/web/src/components/chat/MessageActionBar.vue`

- [ ] **Step 1: 创建 `apps/web/src/components/chat/MessageActionBar.vue`**

```vue
<script setup lang="ts">
import { computed, onUnmounted, ref } from "vue";
import { useI18n } from "../../i18n/index.js";
import { formatTokenCount } from "../../utils/format-token-count.js";
import { formatProcessingDuration } from "../../utils/chat-run-presentation.js";
import type { UsageTotals } from "../../utils/token-usage.js";

const props = defineProps<{
  copyText: string;
  copied: boolean;
  createdAt?: number | null;
  usage?: UsageTotals | null;
  durationMs?: number | null;
}>();

const emit = defineEmits<{
  (event: "copy"): void;
}>();

const { t } = useI18n();
const usageOpen = ref(false);
const rootRef = ref<HTMLElement | null>(null);

const hasUsage = computed(() => Boolean(props.usage && props.usage.modelCalls > 0));
const totalTokens = computed(() => (props.usage ? props.usage.prompt + props.usage.output : 0));

function formatTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatTimeFull(ts: number): string {
  return new Date(ts).toLocaleString(undefined, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZoneName: "short",
  });
}

function onOutsidePointerDown(event: PointerEvent) {
  if (!usageOpen.value) return;
  const target = event.target;
  if (target instanceof Node && rootRef.value?.contains(target)) return;
  usageOpen.value = false;
}

function toggleUsage() {
  usageOpen.value = !usageOpen.value;
  if (usageOpen.value) {
    document.addEventListener("pointerdown", onOutsidePointerDown);
  } else {
    document.removeEventListener("pointerdown", onOutsidePointerDown);
  }
}

onUnmounted(() => {
  document.removeEventListener("pointerdown", onOutsidePointerDown);
});
</script>

<template>
  <div ref="rootRef" class="message-action-bar">
    <button
      v-if="copyText"
      type="button"
      class="action-btn"
      :class="{ copied }"
      :title="copied ? t('chat.copied') : t('chat.copy')"
      :aria-label="copied ? t('chat.copied') : t('chat.copy')"
      @click="emit('copy')"
    >
      <svg v-if="copied" width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
        <path d="M2.5 7.5 5.5 10.5 11.5 3.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
      <svg v-else width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
        <rect x="4.5" y="4.5" width="8" height="8" rx="2" stroke="currentColor" stroke-width="1.3" />
        <path d="M9.5 4.5v-1a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v4a2 2 0 0 0 2 2h1" stroke="currentColor" stroke-width="1.3" />
      </svg>
    </button>

    <div v-if="hasUsage && usage" class="usage-anchor" @mouseenter="usageOpen = true" @mouseleave="usageOpen = false">
      <button
        type="button"
        class="action-usage-btn"
        :aria-label="t('chat.actionBar.usage')"
        :aria-expanded="usageOpen"
        @click.stop="toggleUsage"
      >
        <span class="usage-dot" aria-hidden="true" />
        <span>{{ formatTokenCount(totalTokens) }}</span>
      </button>

      <div v-if="usageOpen" class="usage-popover" role="tooltip">
        <div class="usage-row">
          <span>{{ t("chat.usageInput") }}</span>
          <span class="tabular">{{ usage.prompt.toLocaleString() }}</span>
        </div>
        <div class="usage-row">
          <span>{{ t("chat.usageOutput") }}</span>
          <span class="tabular">{{ usage.output.toLocaleString() }}</span>
        </div>
        <div class="usage-row total">
          <span>{{ t("chat.actionBar.total") }}</span>
          <span class="tabular">{{ totalTokens.toLocaleString() }}</span>
        </div>
        <div class="usage-divider" />
        <div class="usage-row muted">
          <span>{{ t("chat.usageCalls", { count: usage.modelCalls }) }}</span>
          <span v-if="durationMs != null" class="tabular">{{ formatProcessingDuration(durationMs) }}</span>
        </div>
      </div>
    </div>

    <span v-if="createdAt" class="action-time" :title="formatTimeFull(createdAt)">
      {{ formatTime(createdAt) }}
    </span>
  </div>
</template>

<style scoped>
.message-action-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 24px;
  margin-top: 6px;
  color: var(--text-muted);
  font-size: 11.5px;
}

.action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition: background-color var(--transition-fast), color var(--transition-fast);
}
.action-btn:hover,
.action-btn:focus-visible {
  background: var(--bg-hover);
  color: var(--text-primary);
  outline: none;
}
.action-btn.copied {
  color: var(--green);
}

.usage-anchor {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.action-usage-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 6px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition: background-color var(--transition-fast), color var(--transition-fast);
}
.action-usage-btn:hover,
.action-usage-btn:focus-visible {
  background: var(--bg-hover);
  color: var(--text-secondary);
  outline: none;
}

.usage-dot {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.7;
}

.usage-popover {
  position: absolute;
  bottom: calc(100% + 6px);
  left: 0;
  z-index: 30;
  min-width: 170px;
  padding: 8px 10px;
  border-radius: var(--radius-md);
  background: var(--work-tooltip-bg);
  color: var(--work-tooltip-text);
  box-shadow: var(--shadow-lg);
  font-size: 11.5px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.usage-row {
  display: flex;
  justify-content: space-between;
  gap: 14px;
}
.usage-row.total {
  font-weight: 600;
}
.usage-row.muted {
  opacity: 0.76;
  font-size: 11px;
}
.usage-divider {
  height: 1px;
  margin: 2px 0;
  background: rgba(255, 255, 255, 0.14);
}

.action-time {
  margin-left: 2px;
  color: var(--text-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.tabular {
  font-variant-numeric: tabular-nums;
}
</style>
```

- [ ] **Step 2: 运行类型检查**

Run: `pnpm --filter @pi-web-ui/web exec tsc --noEmit`
Expected: PASS.

- [ ] **Step 3: 提交 Task 7**

```powershell
git add apps/web/src/components/chat/MessageActionBar.vue
git commit -m "feat(web): 新增常驻 Cindy 风格消息操作栏组件" -m "Co-Authored-By: Codex <noreply@anthropic.com>"
```

---

### Task 8: `ChatPanel.vue` 集成、移除旧组件、更新测试并全量验证

**Files:**
- Modify: `apps/web/src/components/ChatPanel.vue`
- Modify: `apps/web/src/components/ChatPanel.test.ts`
- Delete: `apps/web/src/components/AgentActivity.vue`
- Delete: `apps/web/src/components/ChatKbCallCard.vue`

- [ ] **Step 1: 更新 `apps/web/src/components/ChatPanel.vue` 的导入与状态管理**

1. 移除第 21-22 行 `ChatKbCallCard` 与第 44 行 `AgentActivity` 导入，改为：
   ```ts
   import { stripKbContext, getKbSearchMeta, renderKbCitations, type KbCallState, type KbCitationMeta, type KbSearchMeta } from "../utils/kb-context.js";
   import {
     formatProcessingDuration,
     mergeChatMessageSources,
   } from "../utils/chat-run-presentation.js";
   import {
     annotateChatWorkRuns,
     getExpandedBlockState,
     setExpandedBlockState,
   } from "../utils/chat-work-projection.js";
   import WorkGroupBlock from "./chat/WorkGroupBlock.vue";
   import MessageActionBar from "./chat/MessageActionBar.vue";
   ```
2. 将 `expandedRunIds` 与 `toggleRun` 改为桥接 `chat-work-projection.ts` 的按会话内存记忆（保持**不触发 `scrollToBottom`**）：
   ```ts
   const expandedRevision = ref(0);

   function isRunExpanded(runId: string | null): boolean {
     void expandedRevision.value;
     return runId ? getExpandedBlockState(props.sessionId, runId) : false;
   }

   function toggleRun(runId: string | null, canToggle: boolean) {
     if (!runId || !canToggle) return;
     setExpandedBlockState(props.sessionId, runId, !getExpandedBlockState(props.sessionId, runId));
     expandedRevision.value += 1;
   }

   function expandRun(runId: string | null) {
     if (!runId) return;
     setExpandedBlockState(props.sessionId, runId, true);
     expandedRevision.value += 1;
   }
   ```
3. 在 `allMessages` computed（原第 1082 行）中，将 `annotateChatRuns(...)` 替换为：
   ```ts
   const annotated = annotateChatWorkRuns(decorated, {
     sessionId: props.sessionId,
     isBusy: isBusy.value,
     activeElapsedMs: activeElapsedMs.value,
     kbSearchByMessage: kbSearchByMessage.value,
     outcome: agent.runOutcomeFor(props.sessionId),
     waitingForPermission: Boolean(pendingPermission.value),
   });
   ```

- [ ] **Step 2: 更新 `apps/web/src/components/ChatPanel.vue` 模板**

1. 将 `<AgentActivity ... />` 与紧随其后的 `<button v-if="!m.showActivity ... class="assistant-duration">` 替换为：
   ```vue
   <WorkGroupBlock
     v-if="m.showWorkGroup && m.workGroup"
     :group="m.workGroup"
     :expanded="isRunExpanded(m.runId)"
     :can-toggle="m.workGroup.steps.length > 0"
     @toggle="toggleRun(m.runId, m.workGroup.steps.length > 0)"
     @expand="expandRun(m.runId)"
   />
   ```
2. 删除第 1403-1404 行用户消息下方的 `<ChatKbCallCard v-if="m.role === 'user' && m.kbSearch" :state="m.kbSearch" />`。
3. 将第 1405-1432 行的 `.msg-actions` 拆分为：
   - 助手消息使用常驻 `<MessageActionBar>`：
     ```vue
     <MessageActionBar
       v-if="m.role === 'assistant' && !m.statusOnly && m.showMessageActions && !m.streaming"
       :copy-text="messagePlainText(m)"
       :copied="copiedMsgId === m.id"
       :created-at="m.createdAt"
       :usage="m.turnUsage"
       :duration-ms="m.turnDurationMs"
       @copy="copyMessage(m)"
     />
     ```
   - 用户消息保留现有复制与时间 `.msg-actions`（以及第 1433-1437 行失败重试/编辑重发）。
4. 完整保留第 1380 行 `renderKbCitations(renderMarkdown(p.text), m.chunkMap)`、第 1383-1401 行 `ArtifactCard`、代码块复制与图片灯箱逻辑。

- [ ] **Step 3: 确认无其他引用并删除旧组件**

Run: `Select-String -Path "apps/web/src/**/*.ts","apps/web/src/**/*.vue" -Pattern "AgentActivity|ChatKbCallCard"`
确认除 `ChatPanel.test.ts` 外无任何引用后删除：

```powershell
Remove-Item apps/web/src/components/AgentActivity.vue, apps/web/src/components/ChatKbCallCard.vue
```

- [ ] **Step 4: 更新 `apps/web/src/components/ChatPanel.test.ts`**

更新第 14 行与第 70-79 行断言，验证新架构与 KB 融合：

```ts
  it("renders assistant replies as avatar-free document content", async () => {
    const source = await readFile(componentPath, "utf8");

    expect(source).not.toContain('src="/panda-agent-avatar-22px.svg"');
    expect(source).toContain("Assistant replies are document-style content");
    expect(source).toContain("width: min(880px, 100%);");
    expect(source).toContain('<MessageActionBar');
    expect(source).toContain('v-if="m.role === \'assistant\' && !m.statusOnly && m.showMessageActions && !m.streaming"');
  });

  it("delegates process rendering and kb search display to WorkGroupBlock", async () => {
    const source = await readFile(componentPath, "utf8");

    expect(source).toContain('import WorkGroupBlock from "./chat/WorkGroupBlock.vue"');
    expect(source).toContain("<WorkGroupBlock");
    expect(source).not.toContain("AgentActivity");
    expect(source).not.toContain("ChatKbCallCard");
    expect(source).toContain("renderKbCitations");
    expect(source).not.toContain("runArtifacts");
    expect(source).toContain('v-if="m.artifacts?.length && !m.hideNonTextContent"');
    expect(source).not.toContain("messages.value.map((m) => m.parts.length)");
    expect(source).toContain("liveTextSignature");
  });
```

- [ ] **Step 5: 运行全量前端测试与生产构建**

Run: `pnpm --filter @pi-web-ui/web test; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; pnpm --filter @pi-web-ui/web build`
Expected: 全部测试 PASS（包括 `chat-tool-descriptor.test.ts`、`chat-work-projection.test.ts`、`chat-run-presentation.test.ts`、`ChatPanel.test.ts`、`chat-content-responsive.test.ts`），且 `vite build` / 类型构建成功退出码 0。

- [ ] **Step 6: 提交 Task 8**

```powershell
git add -A
git commit -m "feat(web): 集成 Cindy 风格回复交互并融合 KB 检索步骤" -m "Co-Authored-By: Codex <noreply@anthropic.com>"
```
