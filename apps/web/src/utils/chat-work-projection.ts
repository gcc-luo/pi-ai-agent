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
  const match = compact.match(/^(.{1,80}?(?:[。！？]|[.!?](?:\s|$)))/);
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
  durationMs: number | null = null,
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
    durationMs,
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
  const rawStepTimestamps = new Map<string, number>();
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
    const msgTs = typeof message.createdAt === "number" && Number.isFinite(message.createdAt)
      ? message.createdAt
      : null;
    const includeText = messageIndex !== responseIndex;

    (message.parts ?? []).forEach((part, partIndex) => {
      if (part.kind === "text") {
        if (includeText && part.text.trim()) {
          const id = `narration:${message.id}:${partIndex}`;
          rawSteps.push({
            id,
            kind: "narration",
            level: 1,
            state: "completed",
            text: part.text.trim(),
          });
          if (msgTs !== null) rawStepTimestamps.set(id, msgTs);
        }
        return;
      }
      if (part.kind === "thinking") {
        const id = `thinking:${message.id}:${partIndex}`;
        rawSteps.push({
          id,
          kind: "thinking",
          level: 1,
          state: "completed",
          text: part.text,
          durationMs: messageDurationMs,
        });
        if (msgTs !== null) rawStepTimestamps.set(id, msgTs);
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
      if (msgTs !== null) rawStepTimestamps.set(part.toolCallId, msgTs);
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
  const phaseBuckets: Array<{ narration: string | null; steps: WorkStep[]; boundaryTs: number | null }> = [];
  let pendingNarration: string | null = null;
  let pendingBoundaryTs: number | null = null;
  let bucket: WorkStep[] = [];
  const flushBucket = () => {
    if (!bucket.length) return;
    phaseBuckets.push({ narration: pendingNarration, steps: bucket, boundaryTs: pendingBoundaryTs });
    pendingNarration = null;
    pendingBoundaryTs = null;
    bucket = [];
  };

  for (const step of rawSteps) {
    if (step.kind === "narration") {
      flushBucket();
      pendingNarration = step.text;
      pendingBoundaryTs = rawStepTimestamps.get(step.id) ?? null;
      continue;
    }
    bucket.push(step);
  }
  flushBucket();

  const storedDuration = storedDurationMs(messages[messages.length - 1]);
  const totalDurationMs = isActive ? (activeElapsedMs ?? 0) : storedDuration;
  const responseCreatedAt = responseIndex !== null && typeof messages[responseIndex]?.createdAt === "number"
    ? messages[responseIndex]!.createdAt!
    : null;

  const bucketStartTs = (entry: (typeof phaseBuckets)[number]): number | null => {
    if (entry.boundaryTs !== null) return entry.boundaryTs;
    for (const step of entry.steps) {
      const ts = rawStepTimestamps.get(step.id);
      if (ts !== undefined) return ts;
    }
    return null;
  };

  const phases: WorkPhaseSummary[] = phaseBuckets.map((entry, phaseIndex) => {
    const isLast = phaseIndex === phaseBuckets.length - 1;
    let phaseDurationMs: number | null = null;

    if (phaseBuckets.length === 1) {
      phaseDurationMs = totalDurationMs;
    } else {
      const startTs = bucketStartTs(entry);
      const nextStartTs = !isLast
        ? bucketStartTs(phaseBuckets[phaseIndex + 1]!)
        : responseCreatedAt;
      if (startTs !== null && nextStartTs !== null && nextStartTs > startTs) {
        phaseDurationMs = nextStartTs - startTs;
      } else {
        const timestamps = entry.steps
          .map((step) => rawStepTimestamps.get(step.id))
          .filter((ts): ts is number => ts !== undefined);
        if (timestamps.length >= 2) {
          const minTs = Math.min(...timestamps);
          const maxTs = Math.max(...timestamps);
          if (maxTs > minTs) phaseDurationMs = maxTs - minTs;
        }
        if (phaseDurationMs === null && entry.steps.length === 1 && entry.steps[0]!.kind === "kb_search") {
          const kbDuration = entry.steps[0]!.kb.durationMs;
          if (typeof kbDuration === "number" && Number.isFinite(kbDuration) && kbDuration >= 0) {
            phaseDurationMs = kbDuration;
          }
        }
      }
    }

    return createPhaseSummary(
      `${runId}:phase:${phaseIndex}`,
      entry.narration,
      entry.steps,
      isActive && isLast && !answerStreaming,
      phaseDurationMs,
    );
  });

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
    durationMs: totalDurationMs,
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
      workGroup: showWorkGroup ? workGroup : null,
      turnUsage: isResponse ? workGroup.usage : null,
      turnDurationMs: isResponse ? turnDurationMs : null,
    };
  });
}
