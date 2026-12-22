<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { NSpin } from "naive-ui";
import type { KbChunkDto, KbFileDto } from "@pi-web-ui/shared";
import { api } from "../api/client.js";
import { useI18n } from "../i18n/index.js";
import { renderMarkdown } from "../utils/markdown.js";
import { clearCitationHighlights, highlightCitationText } from "../utils/kb-citation-highlight.js";
import { formatShortTitlePath, type KbCitationMeta } from "../utils/kb-context.js";

const props = defineProps<{
  citation: KbCitationMeta;
  citations?: KbCitationMeta[];
}>();

const { t } = useI18n();

const activeCitation = ref<KbCitationMeta>(props.citation);
const viewMode = ref<"full" | "chunks">("full");
const file = ref<KbFileDto | null>(null);
const fileContent = ref<string | null>(null);
const chunks = ref<KbChunkDto[]>([]);
const resolvedKbName = ref("");
const loadedFileId = ref<string | null>(null);
const loading = ref(false);
const error = ref("");
const documentRoot = ref<HTMLElement | null>(null);
const highlightFound = ref(false);
let requestId = 0;

const citationList = computed<KbCitationMeta[]>(() =>
  props.citations?.length ? props.citations : [props.citation],
);

const activeIndex = computed(() => {
  const idx = citationList.value.findIndex((item) => item.localId === activeCitation.value.localId);
  return idx >= 0 ? idx : 0;
});

const hasOriginalText = computed(() => fileContent.value !== null);
const isMarkdown = computed(() => file.value?.ext.toLowerCase() === "md");
const formattedText = computed(() => {
  if (fileContent.value === null) return "";
  if (isMarkdown.value) return renderMarkdown(fileContent.value);
  return `<pre class="kb-plain-text">${escapeHtml(fileContent.value)}</pre>`;
});

const renderedChunks = computed(() =>
  chunks.value
    .filter((chunk) => chunk.content.trim())
    .map((chunk) => ({ ...chunk, html: renderMarkdown(chunk.content) })),
);

const targetChunk = computed(() => findChunkFor(activeCitation.value));

const highlightText = computed(() =>
  activeCitation.value.content || targetChunk.value?.content || "",
);

const pageLabel = computed(() => formatPageRange(activeCitation.value.pageStart, activeCitation.value.pageEnd));

const fileExtBadge = computed(() => {
  const name = file.value?.name ?? activeCitation.value.fileName;
  const match = name.match(/\.([^.]+)$/);
  return match?.[1]?.toUpperCase() || "DOC";
});

const matchedChunkCards = computed(() =>
  citationList.value.map((item) => {
    const chunk = findChunkFor(item);
    const rawExcerpt = (item.content || chunk?.content || "").trim();
    return {
      citation: item,
      shortTitle: formatShortTitlePath(item.titlePath, item.fileName),
      excerpt: rawExcerpt,
      html: rawExcerpt ? renderMarkdown(rawExcerpt) : "",
      page: formatPageRange(item.pageStart, item.pageEnd),
    };
  }),
);

function findChunkFor(citation: KbCitationMeta): KbChunkDto | null {
  return chunks.value.find((chunk) =>
    (citation.segmentId && chunk.segmentId === citation.segmentId)
    || chunk.id === citation.chunkId,
  ) ?? null;
}

function formatPageRange(start: number | null, end: number | null): string {
  if (start == null) return "";
  return end != null && end !== start
    ? t("kb.context.pageRange", { start, end })
    : t("kb.context.pageSingle", { n: start });
}

function isSameFile(a: KbCitationMeta, b: KbCitationMeta): boolean {
  if (a.fileId && b.fileId) return a.fileId === b.fileId;
  return a.kbName === b.kbName && a.fileName === b.fileName;
}

async function resolveFileId(citation: KbCitationMeta): Promise<{ fileId: string; kbName: string }> {
  if (citation.fileId) return { fileId: citation.fileId, kbName: citation.kbName };

  const knowledgeBases = citation.kbId
    ? [await api.getKnowledgeBase(citation.kbId)]
    : (await api.listKnowledgeBases()).filter((kb) => kb.name === citation.kbName);
  for (const kb of knowledgeBases) {
    const page = await api.listKbFiles(kb.id, { search: citation.fileName, pageSize: 100 });
    const match = page.items.find((candidate) => candidate.name === citation.fileName);
    if (match) return { fileId: match.id, kbName: kb.name };
  }
  throw new Error(t("kb.chat.citation.fileUnavailable"));
}

async function applyHighlight() {
  await nextTick();
  highlightFound.value = false;
  if (!documentRoot.value || viewMode.value !== "full") return;
  clearCitationHighlights(documentRoot.value);
  if (highlightText.value || activeCitation.value.titlePath) {
    const fallbackHeading = formatShortTitlePath(activeCitation.value.titlePath, activeCitation.value.fileName);
    const mark = highlightCitationText(documentRoot.value, highlightText.value, fallbackHeading);
    highlightFound.value = Boolean(mark);
    if (mark) mark.scrollIntoView?.({ block: "center", behavior: "smooth" });
  } else if (targetChunk.value) {
    const targetEl = documentRoot.value.querySelector(".target-chunk");
    targetEl?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  }
}

async function loadCitation(citation: KbCitationMeta) {
  const currentRequest = ++requestId;
  loading.value = true;
  error.value = "";
  file.value = null;
  fileContent.value = null;
  chunks.value = [];
  loadedFileId.value = null;
  resolvedKbName.value = citation.kbName;
  highlightFound.value = false;

  try {
    const resolved = await resolveFileId(citation);
    const detail = await api.getKbFile(resolved.fileId);
    const chunkPromise = api.getKbFileChunks(resolved.fileId).catch(() => [] as KbChunkDto[]);
    let textContent: string | null = null;
    if (detail.ext === "txt" || detail.ext === "md") {
      try {
        textContent = (await api.getKbFileContent(resolved.fileId)).content;
      } catch {
        // A reparsing or storage issue can still leave readable indexed chunks.
      }
    }
    const fileChunks = await chunkPromise;
    if (currentRequest !== requestId) return;

    file.value = detail;
    loadedFileId.value = resolved.fileId;
    resolvedKbName.value = resolved.kbName;
    fileContent.value = textContent;
    chunks.value = fileChunks;
    loading.value = false;

    await applyHighlight();
  } catch (loadError) {
    if (currentRequest !== requestId) return;
    error.value = loadError instanceof Error ? loadError.message : t("kb.chat.citation.loadFailed");
  } finally {
    if (currentRequest === requestId) loading.value = false;
  }
}

function selectCitation(citation: KbCitationMeta, switchToFull = false) {
  const previous = activeCitation.value;
  activeCitation.value = citation;
  if (switchToFull) viewMode.value = "full";
  if (loadedFileId.value && isSameFile(previous, citation)) {
    void applyHighlight();
  } else {
    void loadCitation(citation);
  }
}

function stepCitation(delta: number) {
  const nextIdx = activeIndex.value + delta;
  const next = citationList.value[nextIdx];
  if (next) selectCitation(next);
}

function switchViewMode(mode: "full" | "chunks") {
  viewMode.value = mode;
  if (mode === "full") void applyHighlight();
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character] ?? character);
}

watch(
  () => props.citation,
  (citation) => {
    const previous = activeCitation.value;
    activeCitation.value = citation;
    if (loadedFileId.value && isSameFile(previous, citation)) {
      void applyHighlight();
    } else {
      void loadCitation(citation);
    }
  },
  { immediate: true },
);

onBeforeUnmount(() => { requestId++; });
</script>

<template>
  <div class="kb-citation-viewer">
    <!-- Single-row compact topbar (no triple-repeated title) -->
    <div class="citation-topbar">
      <div class="citation-file-meta">
        <span class="file-type">{{ fileExtBadge }}</span>
        <span class="citation-file-name truncate" :title="file?.name ?? activeCitation.fileName">
          {{ file?.name ?? activeCitation.fileName }}
        </span>
        <span v-if="resolvedKbName" class="kb-name-pill">{{ resolvedKbName }}</span>
      </div>

      <div class="viewer-mode-seg" role="tablist" :aria-label="t('kb.chat.viewer.modeFull')">
        <button
          type="button"
          :class="{ active: viewMode === 'full' }"
          data-test="viewer-mode-full"
          @click="switchViewMode('full')"
        >{{ t('kb.chat.viewer.modeFull') }}</button>
        <button
          type="button"
          :class="{ active: viewMode === 'chunks' }"
          data-test="viewer-mode-chunks"
          @click="switchViewMode('chunks')"
        >{{ t('kb.chat.viewer.modeChunks', { count: citationList.length }) }}</button>
      </div>
    </div>

    <!-- Sticky Citation Navigator Bar -->
    <div v-if="citationList.length" class="citation-nav" data-test="citation-nav">
      <div class="citation-nav-row">
        <div class="citation-nav-pills">
          <button
            v-for="item in citationList"
            :key="item.localId"
            type="button"
            class="citation-nav-pill"
            :class="{ active: activeCitation.localId === item.localId }"
            :data-test="`citation-nav-pill-${item.localId}`"
            :title="item.titlePath || item.fileName"
            @click="selectCitation(item)"
          >{{ item.localId }}</button>
        </div>

        <div class="citation-nav-controls">
          <span class="citation-nav-counter">
            {{ t('kb.chat.viewer.counter', { current: activeIndex + 1, total: citationList.length }) }}
          </span>
          <button
            type="button"
            class="citation-step-btn"
            data-test="citation-prev-btn"
            :disabled="activeIndex <= 0"
            @click="stepCitation(-1)"
          >‹ {{ t('kb.chat.viewer.prev') }}</button>
          <button
            type="button"
            class="citation-step-btn"
            data-test="citation-next-btn"
            :disabled="activeIndex >= citationList.length - 1"
            @click="stepCitation(1)"
          >{{ t('kb.chat.viewer.next') }} ›</button>
        </div>
      </div>

      <div v-if="activeCitation.titlePath || pageLabel" class="citation-nav-breadcrumb truncate">
        <span v-if="activeCitation.titlePath">{{ activeCitation.titlePath }}</span>
        <span v-if="activeCitation.titlePath && pageLabel" class="meta-separator">·</span>
        <span v-if="pageLabel">{{ pageLabel }}</span>
      </div>
    </div>

    <div v-if="loading" class="citation-state">
      <NSpin size="small" />
      <span>{{ t("kb.chat.citation.loading") }}</span>
    </div>
    <div v-else-if="error" class="citation-state error" role="alert">
      <span>{{ error }}</span>
    </div>
    <div v-else class="citation-scroll">
      <!-- Matched Chunks Card View -->
      <div v-if="viewMode === 'chunks'" class="chunks-card-list" data-test="viewer-chunks-list">
        <div
          v-for="card in matchedChunkCards"
          :key="card.citation.localId"
          class="matched-chunk-card"
          :class="{ active: activeCitation.localId === card.citation.localId }"
        >
          <div class="matched-chunk-head">
            <span class="matched-chunk-title">
              <span class="matched-chunk-num">{{ card.citation.localId }}</span>
              <span class="truncate">{{ card.shortTitle }}</span>
              <span v-if="card.page" class="matched-chunk-page">{{ card.page }}</span>
            </span>
            <button
              type="button"
              class="matched-chunk-jump"
              @click="selectCitation(card.citation, true)"
            >{{ t('kb.chat.viewer.jumpFull') }}</button>
          </div>
          <div v-if="card.html" class="matched-chunk-body markdown-content" v-html="card.html" />
          <div v-else class="matched-chunk-empty">{{ t("kb.chat.citation.noText") }}</div>
        </div>
      </div>

      <!-- Full Document Highlight View -->
      <article v-else-if="file" class="citation-document">
        <div
          v-if="hasOriginalText"
          ref="documentRoot"
          class="document-content markdown-content"
          v-html="formattedText"
        />
        <div v-else-if="renderedChunks.length" ref="documentRoot" class="document-content chunk-content">
          <section
            v-for="chunk in renderedChunks"
            :key="chunk.id"
            class="document-chunk"
            :class="{ 'target-chunk': targetChunk?.id === chunk.id }"
          >
            <h2 v-if="chunk.titlePath">{{ chunk.titlePath }}</h2>
            <div v-html="chunk.html" />
            <div v-if="chunk.pageStart != null" class="chunk-page">
              {{ formatPageRange(chunk.pageStart, chunk.pageEnd) }}
            </div>
          </section>
        </div>
        <div v-else class="citation-state empty">
          {{ t("kb.chat.citation.noText") }}
        </div>
        <div v-if="!loading && !error && highlightText && !highlightFound" class="highlight-notice">
          {{ t("kb.chat.citation.highlightUnavailable") }}
        </div>
      </article>
    </div>
  </div>
</template>

<style scoped>
.kb-citation-viewer {
  display: flex;
  height: 100%;
  min-height: 0;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg-surface);
}

.citation-topbar {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 46px;
  padding: 6px 14px;
  border-bottom: 1px solid var(--border-subtle);
  background: var(--bg-surface);
}

.citation-file-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.file-type {
  flex: 0 0 auto;
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--accent-dim);
  color: var(--text-accent);
  font-size: 10.5px;
  font-weight: 700;
}

.citation-file-name {
  min-width: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.kb-name-pill {
  flex: 0 0 auto;
  padding: 1px 8px;
  border-radius: 999px;
  border: 1px solid var(--border-default);
  background: var(--bg-elevated);
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 500;
}

.viewer-mode-seg {
  display: inline-flex;
  flex: 0 0 auto;
  padding: 2px;
  border-radius: 8px;
  background: var(--pill-bg, rgba(17, 24, 39, 0.06));
}

.viewer-mode-seg button {
  padding: 3px 9px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background var(--transition-fast), color var(--transition-fast);
}

.viewer-mode-seg button.active {
  background: var(--bg-surface);
  color: var(--text-primary);
  box-shadow: var(--shadow-sm);
}

/* ─── Sticky Citation Navigator ─── */

.citation-nav {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  gap: 5px;
  padding: 8px 14px;
  background: var(--bg-elevated);
  border-bottom: 1px solid var(--border-subtle);
}

.citation-nav-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.citation-nav-pills {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}

.citation-nav-pill {
  min-width: 24px;
  height: 24px;
  padding: 0 6px;
  border: 1px solid var(--border-default);
  border-radius: 6px;
  background: var(--bg-surface);
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: all var(--transition-fast);
}

.citation-nav-pill:hover {
  border-color: var(--accent);
  color: var(--text-accent);
}

.citation-nav-pill.active {
  background: var(--accent);
  border-color: var(--accent);
  color: #ffffff;
}

:global([data-theme="dark"]) .citation-nav-pill.active,
:global([data-theme="gray"]) .citation-nav-pill.active {
  color: #042f2e;
}

.citation-nav-controls {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--text-secondary);
}

.citation-nav-counter {
  font-variant-numeric: tabular-nums;
}

.citation-step-btn {
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--border-default);
  border-radius: 6px;
  background: var(--bg-surface);
  color: var(--text-primary);
  font-size: 11.5px;
  cursor: pointer;
  transition: border-color var(--transition-fast), color var(--transition-fast);
}

.citation-step-btn:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--text-accent);
}

.citation-step-btn:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}

.citation-nav-breadcrumb {
  font-size: 11.5px;
  color: var(--text-muted);
}

.meta-separator {
  margin: 0 5px;
}

/* ─── Scroll & Content ─── */

.citation-state {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 24px;
  color: var(--text-secondary);
  font-size: 13px;
}

.citation-state.error {
  color: var(--rose);
}

.citation-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 18px 22px 28px;
}

.citation-document {
  max-width: 680px;
  margin: 0 auto;
  color: var(--text-primary);
  font-size: 13.5px;
  line-height: 1.72;
}

.document-content :deep(h1) { margin: 0 0 10px; font-size: 20px; font-weight: 700; }
.document-content :deep(h2) { margin: 20px 0 8px; font-size: 15.5px; font-weight: 600; padding-bottom: 5px; border-bottom: 1px solid var(--border-subtle); }
.document-content :deep(h3) { margin: 14px 0 6px; font-size: 14px; font-weight: 600; }
.document-content :deep(p) { margin: 0 0 10px; color: var(--text-secondary); }
.document-content :deep(ul),
.document-content :deep(ol) { margin: 4px 0 10px; padding-left: 20px; color: var(--text-secondary); }
.document-content :deep(li) { margin-bottom: 4px; }
.document-content :deep(pre) {
  overflow-x: auto;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-subtle);
  font-family: var(--font-mono);
  font-size: 12px;
}

.document-content :deep(mark.kb-citation-highlight) {
  padding: 2px 4px;
  border-radius: 5px;
  background: color-mix(in srgb, var(--accent) 22%, #e6f6f4);
  color: var(--text-primary);
  box-shadow: inset 0 -2px 0 var(--accent);
  animation: kb-cite-pulse 0.9s var(--ease-out);
}

:global([data-theme="dark"]) .document-content :deep(mark.kb-citation-highlight),
:global([data-theme="gray"]) .document-content :deep(mark.kb-citation-highlight) {
  background: color-mix(in srgb, var(--accent) 28%, transparent);
  color: var(--text-primary);
}

@keyframes kb-cite-pulse {
  0% {
    background: color-mix(in srgb, var(--accent) 42%, transparent);
  }
  100% {
    background: color-mix(in srgb, var(--accent) 22%, #e6f6f4);
  }
}

.document-chunk {
  padding: 12px 14px;
  margin-bottom: 10px;
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  background: var(--bg-surface);
}

.document-chunk.target-chunk {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 7%, var(--bg-surface));
  box-shadow: inset 3px 0 0 var(--accent);
}

.document-chunk h2 {
  margin: 0 0 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  border: 0;
  padding: 0;
}

.chunk-page {
  margin-top: 6px;
  font-size: 11px;
  color: var(--text-muted);
}

.highlight-notice {
  margin-top: 14px;
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-default);
  color: var(--text-muted);
  font-size: 12px;
}

/* ─── Matched Chunks Card List ─── */

.chunks-card-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-width: 680px;
  margin: 0 auto;
}

.matched-chunk-card {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 12px 14px;
  border: 1px solid var(--border-default);
  border-radius: 12px;
  background: var(--bg-surface);
  transition: border-color var(--transition-fast), background var(--transition-fast);
}

.matched-chunk-card.active {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 6%, var(--bg-surface));
}

.matched-chunk-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.matched-chunk-title {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-primary);
}

.matched-chunk-num {
  display: inline-grid;
  place-items: center;
  min-width: 19px;
  height: 19px;
  border-radius: 5px;
  background: var(--accent);
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
  flex-shrink: 0;
}

:global([data-theme="dark"]) .matched-chunk-num,
:global([data-theme="gray"]) .matched-chunk-num {
  color: #042f2e;
}

.matched-chunk-page {
  flex: 0 0 auto;
  font-size: 11px;
  font-weight: 500;
  color: var(--text-muted);
}

.matched-chunk-jump {
  flex: 0 0 auto;
  padding: 2px 9px;
  border: 0;
  border-radius: 6px;
  background: var(--accent-dim);
  color: var(--text-accent);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition: background var(--transition-fast), color var(--transition-fast);
}

.matched-chunk-jump:hover {
  background: var(--accent);
  color: #ffffff;
}

.matched-chunk-body {
  font-size: 13px;
  line-height: 1.62;
  color: var(--text-secondary);
  word-break: break-word;
}
.matched-chunk-body :deep(h1),
.matched-chunk-body :deep(h2),
.matched-chunk-body :deep(h3),
.matched-chunk-body :deep(h4) {
  margin: 0 0 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}
.matched-chunk-body :deep(p) {
  margin: 0 0 6px;
}
.matched-chunk-body :deep(p:last-child),
.matched-chunk-body :deep(ul:last-child),
.matched-chunk-body :deep(ol:last-child) {
  margin-bottom: 0;
}
.matched-chunk-body :deep(ul),
.matched-chunk-body :deep(ol) {
  margin: 4px 0 6px;
  padding-left: 18px;
}
.matched-chunk-body :deep(li) {
  margin-bottom: 3px;
}
.matched-chunk-body :deep(code) {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--bg-elevated);
  font-family: var(--font-mono);
  font-size: 12px;
}
.matched-chunk-body :deep(strong) {
  color: var(--text-primary);
  font-weight: 600;
}

.matched-chunk-empty {
  font-size: 12px;
  color: var(--text-muted);
}
</style>
