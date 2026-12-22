<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "../../i18n/index.js";
import { formatProcessingDuration } from "../../utils/chat-run-presentation.js";
import {
  projectWorkTimeline,
  type WorkGroupModel,
  type WorkPhaseSummary,
} from "../../utils/chat-work-projection.js";
import WorkStepRow from "./WorkStepRow.vue";

const props = defineProps<{
  group: WorkGroupModel;
  expanded: boolean;
  canToggle: boolean;
}>();

const emit = defineEmits<{
  (event: "toggle"): void;
  (event: "expand"): void;
  (event: "select-kb-hit", localId: number): void;
}>();

const { t } = useI18n();
const expandedPhaseKeys = ref<Set<string>>(new Set());

const isLive = computed(() => props.group.status === "running" || props.group.status === "waiting_permission");
const showToggle = computed(() => props.canToggle && props.group.steps.length > 0);
const isMultiPhase = computed(() => props.group.phases.length > 1);
const detailsId = computed(() => `work-group-${props.group.runId.replace(/[^a-zA-Z0-9_-]/g, "-")}`);

const statusLabel = computed(() => {
  switch (props.group.status) {
    case "running":
      return t("chat.workGroup.workingEllipsis");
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

// Live view splits out completed earlier phases from the active tail phase
// so completed phases stay collapsed with interleaved narration just like Cindy.
const liveCompletedPhases = computed(() => {
  if (!isLive.value || props.group.phases.length === 0) return [];
  const last = props.group.phases[props.group.phases.length - 1]!;
  return last.running ? props.group.phases.slice(0, -1) : props.group.phases;
});

const liveActivePhase = computed(() => {
  if (!isLive.value || props.group.phases.length === 0) return null;
  const last = props.group.phases[props.group.phases.length - 1]!;
  return last.running ? last : null;
});

const activePhaseElapsedMs = computed(() => {
  const phase = liveActivePhase.value;
  if (phase?.durationMs != null) return phase.durationMs;
  return props.group.durationMs ?? 0;
});

function phaseLabel(phase: WorkPhaseSummary): string {
  if (phase.running) return t("chat.workGroup.workingEllipsis");
  if (phase.durationMs != null) {
    return t("chat.workGroup.worked", { duration: formatProcessingDuration(phase.durationMs) });
  }
  return t("chat.workGroup.completed");
}

function isPhaseExpanded(key: string): boolean {
  return expandedPhaseKeys.value.has(key);
}

function togglePhase(key: string) {
  const next = new Set(expandedPhaseKeys.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  expandedPhaseKeys.value = next;
}

const singlePhaseSteps = computed(() => props.group.phases[0]?.steps ?? props.group.steps);
const singlePhaseTimeline = computed(() => projectWorkTimeline(singlePhaseSteps.value, isLive.value));

function phaseTimeline(phase: WorkPhaseSummary) {
  return projectWorkTimeline(phase.steps, phase.running);
}
</script>

<template>
  <section class="work-group" :class="group.status">
    <!-- Live state: completed phases flattened + active tail phase expanded -->
    <template v-if="isLive">
      <div v-for="phase in liveCompletedPhases" :key="phase.key" class="work-phase live-done">
        <div v-if="phase.narrationText" class="work-phase-narration">{{ phase.narrationText }}</div>
        <button
          type="button"
          class="work-phase-header"
          :class="{ failed: phase.failedCount > 0 }"
          :aria-expanded="isPhaseExpanded(phase.key)"
          @click="togglePhase(phase.key)"
        >
          <span class="work-group-icon" aria-hidden="true">
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
              <path d="M2 4.4 7 1.8l5 2.6L7 7 2 4.4Z" stroke="currentColor" stroke-width="1.15" stroke-linejoin="round" />
              <path d="m2 7 5 2.6L12 7M2 9.6l5 2.6 5-2.6" stroke="currentColor" stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </span>
          <span class="work-phase-title">{{ phaseLabel(phase) }}</span>
          <svg
            class="work-group-chevron"
            :class="{ open: isPhaseExpanded(phase.key) }"
            width="14"
            height="14"
            viewBox="0 0 14 14"
            fill="none"
            aria-hidden="true"
          >
            <path d="M5.25 3.25 9 7l-3.75 3.75" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </button>
        <div v-if="isPhaseExpanded(phase.key)" class="work-phase-steps">
          <WorkStepRow
            v-for="step in phase.steps"
            :key="step.id"
            :step="step"
            :node="phaseTimeline(phase).get(step.id)"
            @select-kb-hit="emit('select-kb-hit', $event)"
          />
        </div>
      </div>

      <div v-if="liveActivePhase?.narrationText" class="work-phase-narration">
        {{ liveActivePhase.narrationText }}
      </div>

      <div class="work-group-header live-active" :class="{ failed: group.status === 'failed' }">
        <span class="work-group-icon" aria-hidden="true">
          <span class="work-group-spinner" />
        </span>
        <span class="work-group-title">{{ statusLabel }}</span>
        <span class="work-group-elapsed right">{{ formatProcessingDuration(activePhaseElapsedMs) }}</span>
      </div>

      <div v-if="liveActivePhase?.steps.length" class="work-group-rail preview">
        <WorkStepRow
          v-for="step in liveActivePhase.steps"
          :key="step.id"
          :step="step"
          :node="phaseTimeline(liveActivePhase).get(step.id)"
          @select-kb-hit="emit('select-kb-hit', $event)"
        />
      </div>
    </template>

    <!-- Completed state: collapsible outer shell matching screenshot 1 -->
    <template v-else>
      <component
        :is="showToggle ? 'button' : 'div'"
        :type="showToggle ? 'button' : undefined"
        class="work-group-header"
        :class="{ toggleable: showToggle, failed: group.status === 'failed' }"
        :aria-expanded="showToggle ? expanded : undefined"
        :aria-controls="showToggle && expanded ? detailsId : undefined"
        @click="showToggle && emit('toggle')"
      >
        <span class="work-group-icon" aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
            <path d="M2 4.4 7 1.8l5 2.6L7 7 2 4.4Z" stroke="currentColor" stroke-width="1.15" stroke-linejoin="round" />
            <path d="m2 7 5 2.6L12 7M2 9.6l5 2.6 5-2.6" stroke="currentColor" stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </span>
        <span class="work-group-title">{{ statusLabel }}</span>
        <span v-if="group.failedCount > 0" class="work-group-failure-dot" aria-hidden="true" />
        <svg
          v-if="showToggle"
          class="work-group-chevron"
          :class="{ open: expanded }"
          width="14"
          height="14"
          viewBox="0 0 14 14"
          fill="none"
          aria-hidden="true"
        >
          <path d="M5.25 3.25 9 7l-3.75 3.75" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </component>

      <div v-if="expanded && group.steps.length" :id="detailsId" class="work-group-rail">
        <!-- Multi-phase: nested collapsed sub-phase rows with normal-size narration text interleaved -->
        <template v-if="isMultiPhase">
          <div v-for="phase in group.phases" :key="phase.key" class="work-phase">
            <div v-if="phase.narrationText" class="work-phase-narration">{{ phase.narrationText }}</div>
            <button
              type="button"
              class="work-phase-header"
              :class="{ failed: phase.failedCount > 0 }"
              :aria-expanded="isPhaseExpanded(phase.key)"
              @click="togglePhase(phase.key)"
            >
              <span class="work-group-icon" aria-hidden="true">
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                  <path d="M2 4.4 7 1.8l5 2.6L7 7 2 4.4Z" stroke="currentColor" stroke-width="1.15" stroke-linejoin="round" />
                  <path d="m2 7 5 2.6L12 7M2 9.6l5 2.6 5-2.6" stroke="currentColor" stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
              </span>
              <span class="work-phase-title">{{ phaseLabel(phase) }}</span>
              <svg
                class="work-group-chevron"
                :class="{ open: isPhaseExpanded(phase.key) }"
                width="14"
                height="14"
                viewBox="0 0 14 14"
                fill="none"
                aria-hidden="true"
              >
                <path d="M5.25 3.25 9 7l-3.75 3.75" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </button>

            <div v-if="isPhaseExpanded(phase.key)" class="work-phase-steps">
              <WorkStepRow
                v-for="step in phase.steps"
                :key="step.id"
                :step="step"
                :node="phaseTimeline(phase).get(step.id)"
                @select-kb-hit="emit('select-kb-hit', $event)"
              />
            </div>
          </div>
        </template>

        <!-- Single-phase: render steps directly without redundant double shell -->
        <template v-else>
          <div v-if="group.phases[0]?.narrationText" class="work-phase-narration">
            {{ group.phases[0].narrationText }}
          </div>
          <WorkStepRow
            v-for="step in singlePhaseSteps"
            :key="step.id"
            :step="step"
            :node="singlePhaseTimeline.get(step.id)"
            @select-kb-hit="emit('select-kb-hit', $event)"
          />
        </template>
      </div>
    </template>
  </section>
</template>

<style scoped>
.work-group {
  min-width: 0;
  width: min(880px, 100%);
  margin: 2px 0 8px;
}

.work-group-header,
.work-phase-header {
  width: 100%;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 4px 5px 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 13px;
  line-height: 1.45;
  text-align: left;
}

.work-group-header.toggleable,
.work-phase-header {
  cursor: pointer;
}

.work-group-header.toggleable:hover,
.work-phase-header:hover {
  color: var(--text-primary);
}

.work-group-header.toggleable:focus-visible,
.work-phase-header:focus-visible {
  color: var(--text-primary);
  outline: 2px solid var(--primary-color);
  outline-offset: -2px;
}

.work-group-header.failed,
.work-phase-header.failed {
  color: var(--rose);
}

.work-group-icon {
  width: 14px;
  height: 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 14px;
  color: currentColor;
  opacity: 0.85;
}

.work-group-spinner {
  width: 11px;
  height: 11px;
  box-sizing: border-box;
  border: 1.5px solid var(--work-rail);
  border-top-color: currentColor;
  border-radius: 50%;
  animation: work-group-spin 0.85s linear infinite;
}

@keyframes work-group-spin {
  to {
    transform: rotate(360deg);
  }
}

.work-group-title,
.work-phase-title {
  font-weight: 400;
  white-space: nowrap;
}

.work-group-elapsed {
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  color: var(--text-muted);
}

.work-group-elapsed.right {
  margin-left: auto;
}

.work-group-failure-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--rose);
  flex: 0 0 auto;
}

.work-group-chevron {
  margin-left: auto;
  flex: 0 0 auto;
  color: var(--text-muted);
  transition: transform var(--transition-fast);
}

.work-group-chevron.open {
  transform: rotate(90deg);
}

.work-group-rail {
  margin: 4px 0 6px 7px;
  padding-left: 16px;
  border-left: 1px solid var(--work-rail);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.work-phase {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.work-phase.live-done {
  margin-bottom: 4px;
}

.work-phase-narration {
  margin: 8px 0 6px;
  font-size: 14px;
  line-height: 1.65;
  color: var(--text-primary);
  white-space: pre-wrap;
  word-break: break-word;
}

.work-phase-steps {
  margin: 2px 0 6px 7px;
  padding-left: 10px;
  display: flex;
  flex-direction: column;
}

@media (prefers-reduced-motion: reduce) {
  .work-group-spinner {
    animation: none;
  }
  .work-group-chevron {
    transition: none;
  }
}
</style>
