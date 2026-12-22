<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from "vue";
import { useI18n } from "../../i18n/index.js";
import type { QueuedPrompt } from "../../stores/agent.js";

const props = defineProps<{
  item: QueuedPrompt;
  index: number;
  total: number;
  isBusy: boolean;
}>();

const emit = defineEmits<{
  (e: "steer", id: string): void;
  (e: "send-now", id: string): void;
  (e: "edit", id: string): void;
  (e: "move", id: string, direction: "up" | "down"): void;
  (e: "remove", id: string): void;
}>();

const { t } = useI18n();
const menuOpen = ref(false);
const wrapRef = ref<HTMLElement | null>(null);
const triggerRef = ref<HTMLButtonElement | null>(null);

function toggleMenu() {
  menuOpen.value = !menuOpen.value;
}

function closeMenu() {
  menuOpen.value = false;
}

function onPrimarySend() {
  if (props.isBusy && props.item.images.length > 0) return;
  closeMenu();
  if (props.isBusy) emit("steer", props.item.id);
  else emit("send-now", props.item.id);
}

function onEdit() {
  closeMenu();
  emit("edit", props.item.id);
}

function onMove(direction: "up" | "down") {
  closeMenu();
  emit("move", props.item.id, direction);
}

function onRemove() {
  closeMenu();
  emit("remove", props.item.id);
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === "Escape" && menuOpen.value) {
    event.preventDefault();
    closeMenu();
    triggerRef.value?.focus();
  }
}

function onOutsidePointerDown(event: PointerEvent) {
  if (!menuOpen.value) return;
  const target = event.target;
  if (target instanceof Node && wrapRef.value?.contains(target)) return;
  closeMenu();
}

onMounted(() => {
  document.addEventListener("pointerdown", onOutsidePointerDown);
});

onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onOutsidePointerDown);
});
</script>

<template>
  <div
    class="pending-queue-item"
    :class="{ paused: item.paused }"
    :data-pending-queue-id="item.id"
    data-test="pending-queue-item"
    @keydown="onKeydown"
  >
    <div class="pending-queue-bubble">
      <div v-if="item.images.length" class="pending-queue-images">
        <img
          v-for="(img, idx) in item.images"
          :key="`${img.name}-${idx}`"
          :src="`data:${img.mediaType};base64,${img.data}`"
          :alt="img.name"
          class="pending-queue-image"
        />
      </div>
      <div v-if="item.skills.length" class="pending-queue-chips">
        <span v-for="name in item.skills" :key="name" class="pending-chip skill">
          <svg class="chip-icon" width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
            <path d="M6 1.2l4.2 2.4v4.8L6 10.8 1.8 8.4V3.6z" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round" />
            <circle cx="6" cy="6" r="1.4" fill="currentColor" />
          </svg>
          <span class="chip-name">{{ name }}</span>
        </span>
      </div>
      <div v-if="item.files.length" class="pending-queue-chips">
        <span v-for="file in item.files" :key="file.id" class="pending-chip file">
          <svg class="chip-icon" width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
            <path d="M3 1.5h4L9 3.5v7a1 1 0 01-1 1H3a1 1 0 01-1-1v-8a1 1 0 011-1z" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round" />
            <path d="M7 1.5v2h2" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round" />
          </svg>
          <span class="chip-name">{{ file.name }}</span>
        </span>
      </div>
      <div v-if="item.rawText.trim()" class="pending-queue-text">{{ item.rawText }}</div>
    </div>

    <div ref="wrapRef" class="pending-queue-status-wrap">
      <button
        ref="triggerRef"
        type="button"
        class="pending-queue-pill"
        :class="{ open: menuOpen, paused: item.paused }"
        data-test="pending-queue-pill"
        :aria-expanded="menuOpen"
        aria-haspopup="menu"
        :aria-label="t('chat.queue.menuLabel')"
        @click="toggleMenu"
      >
        <svg v-if="item.paused" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="4" y="3" width="2.8" height="10" rx="0.8" fill="currentColor" />
          <rect x="9.2" y="3" width="2.8" height="10" rx="0.8" fill="currentColor" />
        </svg>
        <svg v-else width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M2.5 4h7.5M2.5 7.5h5.5M2.5 11h4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
          <path d="M12.5 4v5.5a1.5 1.5 0 0 1-1.5 1.5H9" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
          <path d="M10.2 9.4 8.6 11l1.6 1.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        <span>{{ item.paused ? t('chat.queue.paused') : t('chat.queue.queued') }}</span>
        <svg class="pending-queue-chevron" :class="{ open: menuOpen }" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <path d="M3 4.5 6 7.5 9 4.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>

      <div
        v-if="menuOpen"
        class="pending-queue-menu"
        role="menu"
        :aria-label="t('chat.queue.menuLabel')"
      >
        <button
          type="button"
          class="pending-queue-menu-item"
          role="menuitem"
          data-test="queue-action-steer"
          :disabled="isBusy && item.images.length > 0"
          :title="isBusy && item.images.length > 0 ? t('chat.queue.steerDisabledImages') : undefined"
          @click="onPrimarySend"
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M8 12.5V3.5M4.5 7 8 3.5 11.5 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          <span>{{ t('chat.queue.steerNow') }}</span>
        </button>

        <button
          type="button"
          class="pending-queue-menu-item"
          role="menuitem"
          data-test="queue-action-edit"
          @click="onEdit"
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M11.2 2.8a1.4 1.4 0 0 1 2 2L5.5 12.5l-2.8.8.8-2.8 7.7-7.7Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round" />
          </svg>
          <span>{{ t('chat.queue.edit') }}</span>
        </button>

        <button
          v-if="index > 0"
          type="button"
          class="pending-queue-menu-item"
          role="menuitem"
          data-test="queue-action-up"
          @click="onMove('up')"
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M8 12.5V3.5M4.5 7 8 3.5 11.5 7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          <span>{{ t('chat.queue.moveUp') }}</span>
        </button>

        <button
          v-if="index < total - 1"
          type="button"
          class="pending-queue-menu-item"
          role="menuitem"
          data-test="queue-action-down"
          @click="onMove('down')"
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M8 3.5v9M4.5 9 8 12.5 11.5 9" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          <span>{{ t('chat.queue.moveDown') }}</span>
        </button>

        <button
          type="button"
          class="pending-queue-menu-item danger"
          role="menuitem"
          data-test="queue-action-remove"
          @click="onRemove"
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.6 8.2a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.6-8.2" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          <span>{{ t('chat.queue.cancel') }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pending-queue-item {
  align-self: flex-end;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
  max-width: 80%;
  margin-bottom: 6px;
}

.pending-queue-bubble {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 14px;
  border-radius: 14px;
  border-bottom-right-radius: 4px;
  border: 1px solid var(--chat-user-border, var(--border-default));
  background: var(--chat-user-bg, var(--bg-elevated));
  color: var(--text-primary);
  font-size: 14px;
  line-height: 1.55;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.08);
  transition: opacity var(--transition-fast);
}

.pending-queue-item.paused .pending-queue-bubble {
  opacity: 0.65;
}

.pending-queue-text {
  white-space: pre-wrap;
  word-break: break-word;
}

.pending-queue-images {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.pending-queue-image {
  max-width: 160px;
  max-height: 120px;
  border-radius: 8px;
  object-fit: cover;
  border: 1px solid var(--border-default);
}

.pending-queue-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.pending-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 999px;
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 500;
  line-height: 1.3;
  white-space: nowrap;
}

.pending-chip.skill {
  background: var(--amber-dim);
  border: 1px solid rgba(229, 168, 18, 0.35);
  color: var(--amber);
}

.pending-chip.file {
  background: var(--bg-elevated);
  border: 1px solid var(--border-active, var(--border-default));
  color: var(--text-secondary);
}

.chip-icon {
  flex-shrink: 0;
  opacity: 0.85;
}

.chip-name {
  display: inline-block;
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pending-queue-status-wrap {
  position: relative;
  display: flex;
  justify-content: flex-end;
}

.pending-queue-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: color-mix(in srgb, var(--text-primary) 7%, transparent);
  color: var(--text-secondary);
  font-size: 12.5px;
  line-height: 1.2;
  cursor: pointer;
  transition: background var(--transition-fast), color var(--transition-fast), border-color var(--transition-fast);
}

.pending-queue-pill:hover,
.pending-queue-pill.open {
  background: color-mix(in srgb, var(--text-primary) 11%, transparent);
  color: var(--text-primary);
}

.pending-queue-pill:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--accent) 55%, transparent);
  outline-offset: 2px;
}

.pending-queue-chevron {
  opacity: 0.8;
  transition: transform var(--transition-fast);
}

.pending-queue-chevron.open {
  transform: rotate(180deg);
}

.pending-queue-menu {
  position: absolute;
  right: 0;
  bottom: calc(100% + 6px);
  z-index: 30;
  display: flex;
  flex-direction: column;
  min-width: 152px;
  padding: 4px;
  border: 1px solid var(--border-default);
  border-radius: 12px;
  background: var(--bg-elevated, var(--bg-surface));
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.18);
}

.pending-queue-menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--text-primary);
  font-size: 13px;
  line-height: 1.3;
  text-align: left;
  cursor: pointer;
  white-space: nowrap;
  transition: background var(--transition-fast), color var(--transition-fast);
}

.pending-queue-menu-item:hover:not(:disabled) {
  background: var(--bg-hover, color-mix(in srgb, var(--text-primary) 7%, transparent));
}

.pending-queue-menu-item:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--accent) 55%, transparent);
  outline-offset: -2px;
}

.pending-queue-menu-item:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}

.pending-queue-menu-item.danger:hover:not(:disabled) {
  background: var(--rose-dim, rgba(244, 63, 94, 0.12));
  color: var(--rose, #e11d48);
}
</style>
