<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "../../i18n/index.js";
import { formatShortTitlePath, type KbCitationMeta } from "../../utils/kb-context.js";

const props = defineProps<{
  citations: KbCitationMeta[];
  activeCitationId?: number | null;
}>();

const emit = defineEmits<{
  (e: "select", citation: KbCitationMeta): void;
}>();

const { t } = useI18n();
const collapsed = ref(false);

interface SourceGroup {
  key: string;
  fileName: string;
  ext: string;
  kbName: string;
  items: KbCitationMeta[];
}

const groups = computed<SourceGroup[]>(() => {
  const map = new Map<string, SourceGroup>();
  for (const item of props.citations) {
    const key = item.fileId || `${item.kbName}::${item.fileName}`;
    let group = map.get(key);
    if (!group) {
      const extMatch = item.fileName.match(/\.([^.]+)$/);
      group = {
        key,
        fileName: item.fileName,
        ext: extMatch?.[1]?.toUpperCase() || "DOC",
        kbName: item.kbName,
        items: [],
      };
      map.set(key, group);
    }
    group.items.push(item);
  }
  return Array.from(map.values());
});

const summaryLabel = computed(() =>
  t("kb.chat.sources.summary", {
    files: groups.value.length,
    citations: props.citations.length,
  }),
);
</script>

<template>
  <section v-if="citations.length" class="kb-sources-card" :class="{ collapsed }" data-test="kb-sources-card">
    <button
      type="button"
      class="kb-sources-head"
      data-test="kb-sources-toggle"
      :aria-expanded="!collapsed"
      @click="collapsed = !collapsed"
    >
      <span class="kb-sources-head-left">
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M3 3.5A1.5 1.5 0 0 1 4.5 2H8v11.5H4.5A1.5 1.5 0 0 0 3 15V3.5ZM13 3.5A1.5 1.5 0 0 0 11.5 2H8v11.5h3.5A1.5 1.5 0 0 1 13 15V3.5Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round" />
        </svg>
        <span class="kb-sources-title">{{ t('kb.chat.sources.title') }}</span>
        <span class="kb-sources-summary">{{ summaryLabel }}</span>
      </span>
      <span class="kb-sources-head-right">
        <span class="kb-sources-hint">{{ t('kb.chat.sources.hint') }}</span>
        <svg class="kb-sources-chevron" :class="{ rotated: collapsed }" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <path d="M3 4.5 6 7.5 9 4.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </span>
    </button>

    <div v-show="!collapsed" class="kb-sources-body">
      <div v-for="group in groups" :key="group.key" class="kb-source-doc" data-test="kb-source-doc">
        <div class="kb-source-doc-top">
          <span class="kb-source-doc-name">
            <span class="kb-source-ext">{{ group.ext }}</span>
            <span class="kb-source-file truncate" :title="group.fileName">{{ group.fileName }}</span>
          </span>
          <span v-if="group.kbName" class="kb-source-kb">{{ group.kbName }}</span>
        </div>

        <div class="kb-source-chips">
          <button
            v-for="item in group.items"
            :key="item.localId"
            type="button"
            class="kb-source-chip"
            :class="{ active: activeCitationId === item.localId }"
            :data-test="`kb-source-chip-${item.localId}`"
            :title="item.titlePath || item.fileName"
            @click="emit('select', item)"
          >
            <span class="kb-source-chip-num">[{{ item.localId }}]</span>
            <span class="kb-source-chip-label truncate">{{ formatShortTitlePath(item.titlePath, item.fileName) }}</span>
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.kb-sources-card {
  width: 100%;
  margin-top: 8px;
  border: 1px solid var(--border-default);
  border-radius: 12px;
  background: var(--bg-elevated);
  overflow: hidden;
}

.kb-sources-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  padding: 9px 13px;
  border: 0;
  background: transparent;
  color: var(--text-primary);
  font: inherit;
  cursor: pointer;
  transition: background var(--transition-fast);
}

.kb-sources-head:hover {
  background: var(--bg-hover);
}

.kb-sources-head-left {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  color: var(--text-primary);
}

.kb-sources-head-left svg {
  color: var(--text-accent);
  flex-shrink: 0;
}

.kb-sources-title {
  font-size: 12.5px;
  font-weight: 600;
}

.kb-sources-summary {
  font-size: 12px;
  color: var(--text-muted);
}

.kb-sources-head-right {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.kb-sources-hint {
  font-size: 11.5px;
  color: var(--text-muted);
}

.kb-sources-chevron {
  color: var(--text-muted);
  transition: transform var(--transition-fast);
}

.kb-sources-chevron.rotated {
  transform: rotate(-90deg);
}

.kb-sources-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 0 12px 12px;
}

.kb-source-doc {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--border-default);
  border-radius: 10px;
  background: var(--bg-surface);
}

.kb-source-doc-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.kb-source-doc-name {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.kb-source-ext {
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--accent-dim);
  color: var(--text-accent);
  font-size: 10.5px;
  font-weight: 700;
  flex-shrink: 0;
}

.kb-source-file {
  min-width: 0;
}

.kb-source-kb {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-default);
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 500;
  flex-shrink: 0;
}

.kb-source-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.kb-source-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  padding: 3px 9px;
  border: 1px solid var(--border-default);
  border-radius: 7px;
  background: var(--bg-elevated);
  color: var(--text-secondary);
  font-size: 11.5px;
  cursor: pointer;
  transition: border-color var(--transition-fast), background var(--transition-fast), color var(--transition-fast);
}

.kb-source-chip:hover,
.kb-source-chip.active {
  border-color: var(--accent);
  background: var(--accent-dim);
  color: var(--text-accent);
}

.kb-source-chip-num {
  font-weight: 700;
  color: var(--text-accent);
  flex-shrink: 0;
}

.kb-source-chip-label {
  max-width: 240px;
}

@media (max-width: 640px) {
  .kb-sources-hint {
    display: none;
  }
}
</style>
