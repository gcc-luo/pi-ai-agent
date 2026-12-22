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
    hoverTimer = null;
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
  if (index === -1) return;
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
.work-rhythm-cluster:hover {
  background: var(--bg-hover);
}
.work-rhythm-cluster:focus-visible {
  background: var(--bg-hover);
  outline: 2px solid var(--accent);
  outline-offset: 2px;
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

.work-rhythm:not([data-brush]):hover .work-rhythm-cluster:not(:hover) .work-rhythm-beat {
  opacity: 0.35;
}
.work-rhythm[data-brush] .work-rhythm-cluster .work-rhythm-beat {
  opacity: 0.25;
}
.work-rhythm[data-brush="1"] .work-rhythm-cluster .work-rhythm-beat[data-level="1"],
.work-rhythm[data-brush="2"] .work-rhythm-cluster .work-rhythm-beat[data-level="2"],
.work-rhythm[data-brush="3"] .work-rhythm-cluster .work-rhythm-beat[data-level="3"],
.work-rhythm[data-brush="4"] .work-rhythm-cluster .work-rhythm-beat[data-level="4"],
.work-rhythm[data-brush="error"] .work-rhythm-cluster .work-rhythm-beat[data-error="true"] {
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
.work-rhythm-card .work-rhythm-beat {
  color: var(--work-tooltip-text);
  opacity: 0.72;
}
.work-rhythm-card .work-rhythm-beat[data-level="3"],
.work-rhythm-card .work-rhythm-beat[data-level="4"] {
  opacity: 1;
}
.work-rhythm-card .work-rhythm-beat[data-error="true"] {
  color: #fca5a5;
  opacity: 1;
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

@media (prefers-reduced-motion: reduce) {
  .work-rhythm-beat {
    transition: none;
  }
}
</style>
