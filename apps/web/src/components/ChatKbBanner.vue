<script setup lang="ts">
import { computed, watch } from "vue";
import { useKbBindingStore } from "../stores/kb-binding.js";
import { useKbStore } from "../stores/kb.js";
import { useKbFileStore } from "../stores/kb-file.js";
import { useI18n } from "../i18n/index.js";

const props = defineProps<{
  sessionId: string;
}>();

const kbStore = useKbStore();
const kbBindingStore = useKbBindingStore();
const kbFileStore = useKbFileStore();
const { t } = useI18n();

const bindings = computed(() => kbBindingStore.getForSession(props.sessionId));

watch(
  () => bindings.value.map((b) => b.kbId),
  (kbIds, prevKbIds) => {
    const prev = new Set(prevKbIds ?? []);
    for (const id of kbIds) {
      if (!prev.has(id)) kbFileStore.loadSearchableFiles(id);
    }
  },
  { immediate: true },
);

const summary = computed(() => {
  const kbIds = new Set(bindings.value.map((b) => b.kbId));
  const fileCount = bindings.value.reduce((acc, b) => {
    if (b.fileFilter && b.fileFilter.length > 0) return acc + b.fileFilter.length;
    return acc + kbFileStore.searchableFiles(b.kbId).length;
  }, 0);
  return { kbCount: kbIds.size, fileCount };
});

const kbNames = computed(() =>
  bindings.value.map((b) => kbStore.knowledgeBases.find((k) => k.id === b.kbId)?.name ?? b.kbId),
);

function dismiss() {
  kbBindingStore.save(props.sessionId, []);
}
</script>

<template>
  <div v-if="bindings.length > 0" class="kb-banner">
    <svg width="14" height="14" viewBox="0 0 18 18" fill="none" class="kb-banner-icon" aria-hidden="true">
      <path d="M3 3h4a2 2 0 012 2v10a1.5 1.5 0 00-1.5-1.5H3V3z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round" />
      <path d="M15 3h-4a2 2 0 00-2 2v10a1.5 1.5 0 011.5-1.5H15V3z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round" />
    </svg>
    <span class="kb-banner-label">{{ t('kb.chat.banner.scope') }}</span>
    <div class="kb-banner-chips">
      <span v-for="name in kbNames" :key="name" class="kb-banner-chip" :title="name">{{ name }}</span>
    </div>
    <span class="kb-banner-count">{{ t('kb.chat.banner', { kbCount: summary.kbCount, fileCount: summary.fileCount }) }}</span>
    <button type="button" class="kb-banner-dismiss" @click="dismiss" :title="t('kb.chat.banner.dismiss')" :aria-label="t('kb.chat.banner.dismiss')">
      <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
        <path d="M2 2l6 6M8 2l-6 6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
      </svg>
    </button>
  </div>
</template>

<style scoped>
.kb-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-radius: 10px;
  background: var(--accent-dim);
  border: 1px solid color-mix(in srgb, var(--accent) 26%, var(--border-default));
  color: var(--text-accent);
  font-size: 12px;
}

.kb-banner-icon {
  flex-shrink: 0;
}

.kb-banner-label {
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
}

.kb-banner-chips {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  overflow: hidden;
  flex: 1;
}

.kb-banner-chip {
  max-width: 180px;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--bg-surface);
  border: 1px solid color-mix(in srgb, var(--accent) 22%, var(--border-default));
  color: var(--text-primary);
  font-size: 11.5px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kb-banner-count {
  color: var(--text-secondary);
  font-size: 11.5px;
  white-space: nowrap;
  flex-shrink: 0;
}

.kb-banner-dismiss {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-accent);
  cursor: pointer;
  flex-shrink: 0;
  opacity: 0.7;
  transition: opacity var(--transition-fast), background var(--transition-fast);
}

.kb-banner-dismiss:hover {
  opacity: 1;
  background: color-mix(in srgb, var(--accent) 16%, transparent);
}
</style>
