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

  it("falls back to persisted user.metadata.kbSearch when kbSearchByMessage is empty", () => {
    const persistedKb = {
      phase: "done",
      query: "persisted query",
      kbIds: ["kb-1"],
      hits: [
        {
          localId: 1,
          chunkId: 42,
          kbName: "Docs",
          fileName: "faq.md",
          titlePath: "Setup",
          pageStart: 1,
          pageEnd: 2,
        },
      ],
      durationMs: 28,
      timestamp: 1000,
    };

    const annotated = annotateChatWorkRuns(
      [
        userMsg("u1", "how to setup", { kbSearch: persistedKb }),
        assistantMsg("a1", [{ kind: "text", text: "See [1]." }]),
      ],
      {
        sessionId: "s1",
        isBusy: false,
        activeElapsedMs: null,
        kbSearchByMessage: {},
      },
    );

    const assistant = annotated[1]!;
    expect(assistant.showWorkGroup).toBe(true);
    expect(assistant.workGroup?.steps[0]).toMatchObject({
      kind: "kb_search",
      level: 2,
      state: "completed",
      kb: {
        phase: "done",
        query: "persisted query",
        durationMs: 28,
        hits: [
          {
            localId: 1,
            chunkId: 42,
            kbName: "Docs",
            fileName: "faq.md",
            titlePath: "Setup",
            pageStart: 1,
            pageEnd: 2,
          },
        ],
      },
    });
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

  it("computes per-phase durations from message timestamps across multi-phase runs", () => {
    const annotated = annotateChatWorkRuns(
      [
        userMsg("u1", "check context"),
        assistantMsg("a1", [
          { kind: "tool_call", toolCallId: "t1", name: "read_file", args: { path: "src/a.ts" }, status: "complete", result: "ok" },
        ], { createdAt: 10_000 }),
        assistantMsg("a2", [
          { kind: "text", text: "我改为按项目本身来看。" },
          { kind: "tool_call", toolCallId: "t2", name: "grep", args: { pattern: "contextWindow" }, status: "complete", result: "ok" },
        ], { createdAt: 15_000 }),
        assistantMsg("a3", [
          { kind: "text", text: "再确认一下校验逻辑。" },
          { kind: "tool_call", toolCallId: "t3", name: "read_file", args: { path: "src/b.ts" }, status: "complete", result: "ok" },
        ], { createdAt: 54_000 }),
        assistantMsg("a4", [{ kind: "text", text: "结论如下。" }], {
          createdAt: 128_000,
          metadata: { durationMs: 118_000 },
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
    expect(group.phases).toHaveLength(3);
    expect(group.phases.map((p) => p.durationMs)).toEqual([5_000, 39_000, 74_000]);
    expect(group.phases.map((p) => p.narrationText)).toEqual([
      null,
      "我改为按项目本身来看。",
      "再确认一下校验逻辑。",
    ]);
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
    expect(narrationHeadline("First sentence. 第二句。")).toBe("First sentence.");
    expect(narrationHeadline("Updated ChatPanel.vue. 接下来运行测试。")).toBe("Updated ChatPanel.vue.");
    expect(narrationHeadline("Check src/app.ts 文件。后面内容")).toBe("Check src/app.ts 文件。");

    setExpandedBlockState("s1", "run:u1", true);
    expect(getExpandedBlockState("s1", "run:u1")).toBe(true);
    expect(getExpandedBlockState("s2", "run:u1")).toBe(false);
    setExpandedBlockState("s1", "run:u1", false);
    expect(getExpandedBlockState("s1", "run:u1")).toBe(false);
  });
});
