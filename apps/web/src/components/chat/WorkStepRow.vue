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

const emit = defineEmits<{
  (e: "select-kb-hit", localId: number): void;
}>();

const { t } = useI18n();
const expanded = ref(false);
const textRef = ref<HTMLElement | null>(null);
const thinkingOverflow = ref(false);

const isThinking = computed(() => props.step.kind === "thinking");
const isKb = computed(() => props.step.kind === "kb_search");
const isTool = computed(() => props.step.kind === "tool");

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
let rafId: number | null = null;

function observeTextElement(el: HTMLElement | null) {
  resizeObserver?.disconnect();
  resizeObserver = null;
  if (typeof ResizeObserver !== "undefined" && el) {
    resizeObserver = new ResizeObserver(measureThinkingOverflow);
    resizeObserver.observe(el);
  }
  measureThinkingOverflow();
}

watch(textRef, (el) => {
  observeTextElement(el);
}, { flush: "post" });

onMounted(() => {
  observeTextElement(textRef.value);
});
onUnmounted(() => {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  resizeObserver?.disconnect();
  resizeObserver = null;
});
watch(() => (props.step.kind === "thinking" ? props.step.text : ""), () => {
  if (rafId !== null) cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(() => {
    rafId = null;
    measureThinkingOverflow();
  });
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
  if (!diagnostics?.mode) return "";
  const key = `kb.chat.card.mode.${diagnostics.mode}`;
  const label = t(key);
  return label === key ? "" : label;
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

const isCommandStep = computed(() =>
  props.step.kind === "tool"
  && (props.step.descriptor.verb === "run" || props.step.descriptor.verb === "verify")
  && Boolean(props.step.descriptor.target),
);

const commandHeadingLabel = computed(() => {
  if (props.step.kind !== "tool") return "";
  return props.step.descriptor.verb === "verify"
    ? t("chat.workStep.verb.verify")
    : t("chat.workStep.runCommand");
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
  <div v-if="step.kind === 'narration'" class="work-narration">{{ step.text }}</div>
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
      :class="{ toggleable: canToggle, expanded, thinking: isThinking, command: isCommandStep }"
      :aria-expanded="canToggle ? expanded : undefined"
      @click="toggle"
    >
      <template v-if="isCommandStep && step.kind === 'tool'">
        <div class="command-step-main">
          <div class="command-step-top">
            <span v-if="step.state === 'running'" class="command-step-spinner" aria-hidden="true" />
            <span class="command-step-heading">{{ commandHeadingLabel }}</span>
            <span v-if="step.repeatCount > 1" class="work-step-repeat">×{{ step.repeatCount }}</span>
            <svg
              class="work-step-chevron command-chevron"
              :class="{ open: expanded }"
              width="12"
              height="12"
              viewBox="0 0 12 12"
              fill="none"
              aria-hidden="true"
            >
              <path d="M4.5 2.5 8 6 4.5 9.5" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </div>
          <div class="command-step-line" :title="step.descriptor.target">{{ step.descriptor.target }}</div>
        </div>
      </template>
      <template v-else>
        <span class="work-step-text">
          <span
            ref="textRef"
            class="work-step-label"
            :class="{ italic: isThinking, truncated: !expanded, expanded }"
            :title="expanded ? undefined : labelText"
          >{{ isThinking && expanded && step.kind === 'thinking' ? step.text : labelText }}</span>
          <span v-if="node?.live && !expanded" class="work-step-sheen" aria-hidden="true">
            <span class="work-step-sheen-text" :class="{ italic: isThinking }">{{ labelText }}</span>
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
      </template>
    </component>

    <!-- KB search details -->
    <div v-if="expanded && isKb && step.kind === 'kb_search'" class="work-step-details kb-details">
      <div v-if="step.kb.hits?.length" class="kb-hits">
        <button
          v-for="hit in step.kb.hits"
          :key="hit.localId"
          type="button"
          class="kb-hit kb-hit-btn"
          :data-test="`kb-hit-btn-${hit.localId}`"
          @click="emit('select-kb-hit', hit.localId)"
        >
          <span class="kb-hit-id">[{{ hit.localId }}]</span>
          <span class="kb-hit-file">{{ hit.fileName }}</span>
          <span v-if="hit.titlePath" class="kb-hit-title">{{ hit.titlePath }}</span>
          <span v-if="hit.pageStart != null" class="kb-hit-page">
            p.{{ hit.pageStart }}{{ hit.pageEnd != null && hit.pageEnd !== hit.pageStart ? `–${hit.pageEnd}` : "" }}
          </span>
        </button>
      </div>
      <div
        v-if="modeText(step.kb.diagnostics) || diagnosticText(step.kb.diagnostics)"
        class="kb-mode-row"
      >
        <span
          class="kb-mode-pill"
          :title="diagnosticText(step.kb.diagnostics) || undefined"
        >
          <svg v-if="diagnosticText(step.kb.diagnostics)" width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="8" cy="8" r="6.5" stroke="currentColor" stroke-width="1.4" />
            <path d="M8 7v4.2M8 4.8v.4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
          </svg>
          <span>{{ modeText(step.kb.diagnostics) || diagnosticText(step.kb.diagnostics) }}</span>
        </span>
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
.work-step-button.command {
  padding-top: 4px;
  padding-bottom: 4px;
}
.command-step-main {
  width: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.command-step-top {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.command-step-spinner {
  width: 10px;
  height: 10px;
  box-sizing: border-box;
  border: 1.5px solid var(--work-rail);
  border-top-color: var(--text-secondary);
  border-radius: 50%;
  flex: 0 0 10px;
  animation: work-step-spin 0.85s linear infinite;
}
@keyframes work-step-spin {
  to { transform: rotate(360deg); }
}
.command-step-heading {
  font-size: 13px;
  color: var(--text-primary);
}
.command-step-line {
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.45;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.work-step-chevron.command-chevron {
  opacity: 1;
}
.work-step-button.toggleable {
  cursor: pointer;
}
.work-step-button.toggleable:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}
.work-step-button.toggleable:focus-visible {
  background: var(--bg-hover);
  color: var(--text-primary);
  outline: 2px solid var(--primary-color);
  outline-offset: -2px;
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
  -webkit-mask-image: linear-gradient(90deg, transparent, currentColor 35%, currentColor 65%, transparent);
  -webkit-mask-size: calc(100% * var(--sheen-width)) 100%;
  -webkit-mask-repeat: no-repeat;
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
.work-step-sheen-text.italic {
  font-style: italic;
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
  gap: 2px;
}
.kb-hit-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-width: 0;
  padding: 4px 6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  font-family: var(--font-sans);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition: background var(--transition-fast), color var(--transition-fast);
}
.kb-hit-btn:hover {
  background: var(--accent-dim);
  color: var(--text-accent);
}
.kb-hit-id {
  color: var(--text-accent);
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
.kb-hit-btn:hover .kb-hit-file,
.kb-hit-btn:hover .kb-hit-title {
  color: var(--text-accent);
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
.kb-mode-row {
  margin-top: 6px;
  display: flex;
  align-items: center;
}
.kb-mode-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 7px;
  border: 1px solid var(--border-default);
  border-radius: 999px;
  background: var(--bg-surface);
  font-family: var(--font-sans);
  font-size: 11px;
  color: var(--text-muted);
}
.kb-diagnostic {
  margin-top: 6px;
  font-family: var(--font-sans);
  font-size: 11px;
  color: var(--text-muted);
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
