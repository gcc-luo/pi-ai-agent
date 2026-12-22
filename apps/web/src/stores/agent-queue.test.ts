import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useAgentStore } from "./agent.js";
import { wsClient } from "../api/ws.js";

function makeItem(rawText: string, overrides: Partial<{ images: { name: string; mediaType: string; data: string }[]; connectorIds: string[] }> = {}) {
  return {
    rawText,
    content: rawText,
    skills: [],
    files: [],
    images: overrides.images ?? [],
    connectorIds: overrides.connectorIds ?? [],
  };
}

describe("useAgentStore queued messages", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.restoreAllMocks();
  });

  it("enqueues, reorders with bounds checking, and removes messages", () => {
    const store = useAgentStore();
    const first = store.enqueueMessage("s1", makeItem("第一条"));
    const second = store.enqueueMessage("s1", makeItem("第二条"));
    const third = store.enqueueMessage("s1", makeItem("第三条"));

    expect(store.queuedMessagesFor("s1").map((item) => item.rawText)).toEqual(["第一条", "第二条", "第三条"]);
    expect(store.moveQueuedMessage("s1", first.id, "up")).toBe(false);
    expect(store.moveQueuedMessage("s1", third.id, "down")).toBe(false);
    expect(store.moveQueuedMessage("s1", third.id, "up")).toBe(true);
    expect(store.queuedMessagesFor("s1").map((item) => item.rawText)).toEqual(["第一条", "第三条", "第二条"]);
    expect(store.moveQueuedMessage("s1", first.id, "down")).toBe(true);
    expect(store.queuedMessagesFor("s1").map((item) => item.rawText)).toEqual(["第三条", "第一条", "第二条"]);

    const removed = store.removeQueuedMessage("s1", second.id);
    expect(removed?.rawText).toBe("第二条");
    expect(store.queuedMessagesFor("s1").map((item) => item.rawText)).toEqual(["第三条", "第一条"]);
    expect(store.removeQueuedMessage("s1", "missing")).toBeNull();
  });

  it("auto-dequeues and sends the first item when a working run becomes idle normally", () => {
    const store = useAgentStore();
    const wsSend = vi.spyOn(wsClient, "send").mockReturnValue(true);

    store.runStates.s1 = "working";
    store.enqueueMessage("s1", makeItem("排队 1", { connectorIds: ["c1"] }));
    store.enqueueMessage("s1", makeItem("排队 2"));

    store.handle({ type: "agent_status", sessionId: "s1", status: "idle" });

    expect(wsSend).toHaveBeenCalledTimes(1);
    expect(wsSend).toHaveBeenCalledWith(expect.objectContaining({
      type: "send",
      sessionId: "s1",
      content: "排队 1",
      connectorIds: ["c1"],
    }));
    expect(store.queuedMessagesFor("s1").map((item) => item.rawText)).toEqual(["排队 2"]);
    expect(store.runStates.s1).toBe("working");
  });

  it("pauses queued items on interrupt and does not auto-send on idle", () => {
    const store = useAgentStore();
    const wsSend = vi.spyOn(wsClient, "send").mockReturnValue(true);

    store.runStates.s1 = "working";
    store.enqueueMessage("s1", makeItem("不要自动发"));

    store.interrupt("s1");
    expect(store.queuedMessagesFor("s1")[0]?.paused).toBe(true);

    wsSend.mockClear();
    store.handle({ type: "agent_status", sessionId: "s1", status: "idle" });
    expect(wsSend).not.toHaveBeenCalled();
    expect(store.queuedMessagesFor("s1")).toHaveLength(1);
    expect(store.queuedMessagesFor("s1")[0]?.paused).toBe(true);
  });

  it("sends a paused item now when idle and unpauses the remaining queue", () => {
    const store = useAgentStore();
    const wsSend = vi.spyOn(wsClient, "send").mockReturnValue(true);

    const a = store.enqueueMessage("s1", makeItem("A"));
    store.enqueueMessage("s1", makeItem("B"));
    store.pauseQueuedMessages("s1");

    expect(store.sendQueuedMessageNow("s1", a.id)).toBe(true);
    expect(wsSend).toHaveBeenCalledWith(expect.objectContaining({
      type: "send",
      sessionId: "s1",
      content: "A",
    }));
    expect(store.queuedMessagesFor("s1")).toHaveLength(1);
    expect(store.queuedMessagesFor("s1")[0]?.rawText).toBe("B");
    expect(store.queuedMessagesFor("s1")[0]?.paused).toBe(false);
  });

  it("steers a text item while busy and appends it locally, refusing images or failed sends", () => {
    const store = useAgentStore();
    const wsSend = vi.spyOn(wsClient, "send").mockReturnValue(true);
    store.runStates.s1 = "working";

    const withImage = store.enqueueMessage("s1", makeItem("带图", {
      images: [{ name: "a.png", mediaType: "image/png", data: "AAAA" }],
    }));
    const textOnly = store.enqueueMessage("s1", makeItem("插话内容"));

    expect(store.steerQueuedMessage("s1", withImage.id)).toBe(false);
    expect(wsSend).not.toHaveBeenCalled();

    wsSend.mockReturnValueOnce(false);
    expect(store.steerQueuedMessage("s1", textOnly.id)).toBe(false);
    expect(store.queuedMessagesFor("s1").map((i) => i.id)).toContain(textOnly.id);

    wsSend.mockReturnValueOnce(true);
    expect(store.steerQueuedMessage("s1", textOnly.id)).toBe(true);
    expect(wsSend).toHaveBeenLastCalledWith({ type: "steer", sessionId: "s1", content: "插话内容" });
    expect(store.queuedMessagesFor("s1").map((i) => i.id)).not.toContain(textOnly.id);
    expect(store.messagesFor("s1").some((m) => m.role === "user" && m.parts.some((p) => p.kind === "text" && p.text === "插话内容"))).toBe(true);
  });
});
