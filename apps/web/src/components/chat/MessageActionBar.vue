<script setup lang="ts">
import { computed, onUnmounted, ref } from "vue";
import { useI18n } from "../../i18n/index.js";
import { formatTokenCount } from "../../utils/format-token-count.js";
import { formatProcessingDuration } from "../../utils/chat-run-presentation.js";
import type { UsageTotals } from "../../utils/token-usage.js";

let nextTooltipId = 0;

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
const usageBtnRef = ref<HTMLButtonElement | null>(null);
const usageTooltipId = `usage-tooltip-${++nextTooltipId}`;
let listenersAttached = false;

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

function detachListeners() {
  if (!listenersAttached) return;
  document.removeEventListener("pointerdown", onOutsidePointerDown);
  document.removeEventListener("keydown", onKeyDown);
  listenersAttached = false;
}

function attachListeners() {
  if (listenersAttached) return;
  document.addEventListener("pointerdown", onOutsidePointerDown);
  document.addEventListener("keydown", onKeyDown);
  listenersAttached = true;
}

function setUsageOpen(open: boolean) {
  usageOpen.value = open;
  if (open) {
    attachListeners();
  } else {
    detachListeners();
  }
}

function onOutsidePointerDown(event: PointerEvent) {
  if (!usageOpen.value) {
    detachListeners();
    return;
  }
  const target = event.target;
  if (target instanceof Node && rootRef.value?.contains(target)) return;
  setUsageOpen(false);
}

function onKeyDown(event: KeyboardEvent) {
  if (event.key !== "Escape" || !usageOpen.value) return;
  const shouldRestoreFocus = Boolean(
    document.activeElement && rootRef.value?.contains(document.activeElement),
  );
  setUsageOpen(false);
  if (shouldRestoreFocus) {
    usageBtnRef.value?.focus();
  }
}

function toggleUsage() {
  setUsageOpen(!usageOpen.value);
}

function onUsageBlur() {
  setUsageOpen(false);
}

onUnmounted(() => {
  detachListeners();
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

    <div
      v-if="hasUsage && usage"
      class="usage-anchor"
      @mouseenter="setUsageOpen(true)"
      @mouseleave="setUsageOpen(false)"
    >
      <button
        ref="usageBtnRef"
        type="button"
        class="action-usage-btn"
        :aria-label="t('chat.actionBar.usage')"
        :aria-expanded="usageOpen"
        :aria-describedby="usageOpen ? usageTooltipId : undefined"
        @click.stop="toggleUsage"
        @blur="onUsageBlur"
      >
        <span class="usage-dot" aria-hidden="true" />
        <span>{{ formatTokenCount(totalTokens) }}</span>
      </button>

      <div v-if="usageOpen" :id="usageTooltipId" class="usage-popover" role="tooltip">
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
}
.action-btn:focus-visible {
  outline: 2px solid var(--primary-color);
  outline-offset: -2px;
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
}
.action-usage-btn:focus-visible {
  outline: 2px solid var(--primary-color);
  outline-offset: -2px;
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
