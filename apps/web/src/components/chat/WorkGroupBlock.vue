<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref } from "vue";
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

function clearHighlightTimer() {
  if (highlightTimer !== null) {
    window.clearTimeout(highlightTimer);
    highlightTimer = null;
  }
}

onUnmounted(clearHighlightTimer);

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
  clearHighlightTimer();
  highlightTimer = window.setTimeout(() => {
    highlightTimer = null;
    if (highlightStepId.value === stepId) highlightStepId.value = null;
  }, 1600);
  nextTick(() => {
    const safeId = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(stepId) : stepId;
    const el = rootRef.value?.querySelector(`[data-step-id="${safeId}"]`);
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

    <div v-if="showLivePreview" :id="detailsId" class="work-group-body preview">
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
.work-group-header.toggleable:hover {
  color: var(--text-secondary);
}
.work-group-header.toggleable:focus-visible {
  color: var(--text-secondary);
  outline: 2px solid var(--primary-color);
  outline-offset: -2px;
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
.work-overview-item.failure-action:hover {
  background: var(--rose-dim);
}
.work-overview-item.failure-action:focus-visible {
  background: var(--rose-dim);
  outline: 2px solid var(--primary-color);
  outline-offset: -2px;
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
