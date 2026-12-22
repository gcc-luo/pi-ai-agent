<script setup lang="ts">
import { ref, onMounted, watch } from "vue";
import { useConnectionStore } from "../stores/connection.js";
import { useI18n } from "../i18n/index.js";
import { useTrashStore } from "../stores/trash.js";
import SettingsDialog from "./SettingsDialog.vue";
import UpdateDialog from "./UpdateDialog.vue";
import CapabilityCategoryIcon from "./CapabilityCategoryIcon.vue";
import { useUpdateStore } from "../stores/update.js";
import { isTauri } from "../utils/platform.js";

type NavKey =
  | "chat"
  | "model"
  | "skill-store"
  | "plugins"
  | "connectors"
  | "knowledge-base"
  | "experts"
  | "scheduled-tasks"
  | "channels"
  | "trash";

const SECONDARY_NAVS = new Set<NavKey>([
  "model",
  "skill-store",
  "plugins",
  "connectors",
  "channels",
  "trash",
]);

const props = defineProps<{
  activeNav: NavKey;
}>();

defineEmits<{
  (e: "navigate", nav: NavKey): void;
  (e: "new-chat"): void;
}>();

const connection = useConnectionStore();
const { t } = useI18n();
const trashStore = useTrashStore();
const showSettings = ref(false);
const showUpdateDialog = ref(false);
const moreToolsOpen = ref(SECONDARY_NAVS.has(props.activeNav));
const updateStore = useUpdateStore();

watch(
  () => props.activeNav,
  (nav) => {
    if (SECONDARY_NAVS.has(nav)) moreToolsOpen.value = true;
  },
  { immediate: true },
);

function handleViewVersionInfo() {
  showSettings.value = false;
  showUpdateDialog.value = true;
  void updateStore.loadVersionInfo();
}

onMounted(async () => {
  if (isTauri()) {
    await updateStore.getAppVersion();
    await updateStore.checkForUpdate();
    if (updateStore.isAvailable) {
      showUpdateDialog.value = true;
    }
  }
});

watch(() => updateStore.status, (newStatus) => {
  if (
    newStatus === "available"
    || newStatus === "downloading"
    || newStatus === "ready"
    || newStatus === "installing"
    || newStatus === "error"
  ) {
    showUpdateDialog.value = true;
  }
});
</script>

<template>
  <nav class="nav-rail" aria-label="主导航">
    <!-- Brand -->
    <div class="nav-header">
      <span class="logo-mark" aria-hidden="true">π</span>
      <span class="logo-text">PI</span>
    </div>

    <!-- Primary New Chat CTA -->
    <button
      type="button"
      class="new-chat-btn"
      data-test="nav-new-chat"
      @click="$emit('new-chat')"
    >
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M8 3.2v9.6M3.2 8h9.6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
      </svg>
      <span>{{ t('nav.newChat') }}</span>
    </button>

    <!-- Primary Menu -->
    <div class="nav-menu">
      <button
        type="button"
        class="nav-item"
        :class="{ active: activeNav === 'chat' }"
        data-test="nav-item-chat"
        @click="$emit('navigate', 'chat')"
      >
        <svg class="nav-icon" width="17" height="17" viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <path d="M3 5a3 3 0 013-3h6a3 3 0 013 3v6a3 3 0 01-3 3H8.5L4 17v-3H6a3 3 0 01-3-3V5z" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round" />
          <path d="M6 7h6M6 9.5h4" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" />
        </svg>
        <span class="nav-label">{{ t('nav.chat') }}</span>
      </button>

      <button
        type="button"
        class="nav-item"
        :class="{ active: activeNav === 'experts' }"
        data-test="nav-item-experts"
        @click="$emit('navigate', 'experts')"
      >
        <CapabilityCategoryIcon class="nav-icon" name="experts" />
        <span class="nav-label">{{ t('nav.experts') }}</span>
      </button>

      <button
        type="button"
        class="nav-item"
        :class="{ active: activeNav === 'knowledge-base' }"
        data-test="nav-item-knowledge-base"
        @click="$emit('navigate', 'knowledge-base')"
      >
        <CapabilityCategoryIcon class="nav-icon" name="knowledge" />
        <span class="nav-label">{{ t('nav.knowledgeBase') }}</span>
      </button>

      <button
        type="button"
        class="nav-item"
        :class="{ active: activeNav === 'scheduled-tasks' }"
        data-test="nav-item-scheduled-tasks"
        @click="$emit('navigate', 'scheduled-tasks')"
      >
        <svg class="nav-icon" width="17" height="17" viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <circle cx="9" cy="10" r="6" stroke="currentColor" stroke-width="1.45" />
          <path d="M9 7v3l2 1.5" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" />
          <path d="M7 2h4M9 2v2" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" />
        </svg>
        <span class="nav-label">{{ t('nav.scheduledTasks') }}</span>
      </button>

      <!-- Collapsible Secondary Tools -->
      <button
        type="button"
        class="nav-more-toggle"
        :class="{ open: moreToolsOpen }"
        data-test="nav-more-tools"
        :aria-expanded="moreToolsOpen"
        aria-controls="nav-more-items"
        @click="moreToolsOpen = !moreToolsOpen"
      >
        <span>{{ t('nav.moreTools') }}</span>
        <span class="nav-more-right">
          <span v-if="!moreToolsOpen && trashStore.count > 0" class="nav-more-dot" :title="`${trashStore.count}`" />
          <svg class="nav-more-chevron" width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M4 6l4 4 4-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </span>
      </button>

      <div v-show="moreToolsOpen" id="nav-more-items" class="nav-more-items">
        <button
          type="button"
          class="nav-item secondary"
          :class="{ active: activeNav === 'model' }"
          data-test="nav-item-model"
          @click="$emit('navigate', 'model')"
        >
          <svg class="nav-icon" width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
            <path d="M9 2L15 5.5v7L9 16l-6-3.5v-7L9 2z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" />
            <path d="M9 9v7M9 9l6-3.5M9 9L3 5.5" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" />
          </svg>
          <span class="nav-label">{{ t('nav.model') }}</span>
        </button>

        <button
          type="button"
          class="nav-item secondary"
          :class="{ active: activeNav === 'skill-store' }"
          data-test="nav-item-skill-store"
          @click="$emit('navigate', 'skill-store')"
        >
          <CapabilityCategoryIcon class="nav-icon" name="skills" />
          <span class="nav-label">{{ t('nav.skillStore') }}</span>
        </button>

        <button
          type="button"
          class="nav-item secondary"
          :class="{ active: activeNav === 'plugins' }"
          data-test="nav-item-plugins"
          @click="$emit('navigate', 'plugins')"
        >
          <CapabilityCategoryIcon class="nav-icon" name="plugins" />
          <span class="nav-label">{{ t('nav.plugins') }}</span>
        </button>

        <button
          type="button"
          class="nav-item secondary"
          :class="{ active: activeNav === 'connectors' }"
          data-test="nav-item-connectors"
          @click="$emit('navigate', 'connectors')"
        >
          <CapabilityCategoryIcon class="nav-icon" name="connectors" />
          <span class="nav-label">{{ t('nav.connectors') }}</span>
        </button>

        <button
          type="button"
          class="nav-item secondary"
          :class="{ active: activeNav === 'channels' }"
          data-test="nav-item-channels"
          @click="$emit('navigate', 'channels')"
        >
          <svg class="nav-icon" width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
            <rect x="4.25" y="1.5" width="9.5" height="15" rx="2" stroke="currentColor" stroke-width="1.4" />
            <path d="M6.8 7.1l1.7 1.6-1.7 1.6M10 10.3h1.4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" />
            <path d="M8 13.7h2" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" />
          </svg>
          <span class="nav-label">{{ t('nav.channels') }}</span>
        </button>

        <button
          type="button"
          class="nav-item secondary"
          :class="{ active: activeNav === 'trash' }"
          data-test="nav-item-trash"
          @click="$emit('navigate', 'trash')"
        >
          <svg class="nav-icon" width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
            <path d="M4 5v9a2 2 0 002 2h6a2 2 0 002-2V5M3 5h12M7 5V3h4v2M7 8v5M11 8v5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          <span class="nav-label">{{ t('nav.trash') }}</span>
          <span v-if="trashStore.count > 0" class="nav-badge">{{ trashStore.count }}</span>
        </button>
      </div>
    </div>

    <div class="nav-spacer" />

    <!-- Footer -->
    <div class="nav-footer">
      <button
        type="button"
        class="nav-item settings-btn"
        :title="t('settings.title')"
        @click="showSettings = true"
      >
        <svg class="nav-icon" width="17" height="17" viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <path d="M7.5 2.5h3l.3 1.8a5.5 5.5 0 011.5.9l1.7-.6 1.5 2.6-1.4 1.2a5.5 5.5 0 010 1.7l1.4 1.2-1.5 2.6-1.7-.6a5.5 5.5 0 01-1.5.9l-.3 1.8h-3l-.3-1.8a5.5 5.5 0 01-1.5-.9l-1.7.6-1.5-2.6 1.4-1.2a5.5 5.5 0 010-1.7L3 6.3l1.5-2.6 1.7.6a5.5 5.5 0 011.5-.9l.3-1.8z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" />
          <circle cx="9" cy="9" r="2.2" stroke="currentColor" stroke-width="1.3" />
        </svg>
        <span class="nav-label">{{ t('settings.title') }}</span>
      </button>

      <div class="connection-indicator" :class="connection.status" :title="connection.status">
        <span class="conn-dot" aria-hidden="true" />
        <span class="conn-label">
          {{ connection.status === "connected" ? t('nav.serviceReady') : connection.status === "connecting" ? t('sidebar.connecting') : t('sidebar.disconnected') }}
        </span>
      </div>
    </div>

    <SettingsDialog
      :show="showSettings"
      @close="showSettings = false"
      @view-version-info="handleViewVersionInfo"
    />
    <UpdateDialog
      :show="showUpdateDialog || updateStore.isDownloading || updateStore.isReady || updateStore.status === 'installing' || updateStore.status === 'release-loading' || updateStore.status === 'release-info' || updateStore.status === 'error'"
      @close="showUpdateDialog = false"
    />
  </nav>
</template>

<style scoped>
.nav-rail {
  width: var(--nav-rail-width);
  height: 100vh;
  display: flex;
  flex-direction: column;
  padding: 10px 10px 12px;
  background: var(--background-page);
  flex-shrink: 0;
}

/* ─── Header ── */

.nav-header {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 6px 8px 14px;
}

.logo-mark {
  display: grid;
  width: 28px;
  height: 28px;
  place-items: center;
  border-radius: 9px;
  background: var(--primary-color);
  color: #ffffff;
  font-size: 16px;
  font-weight: 700;
  line-height: 1;
  flex-shrink: 0;
}

[data-theme="dark"] .logo-mark,
[data-theme="gray"] .logo-mark {
  color: #042f2e;
}

.logo-text {
  font-size: 15px;
  font-weight: 700;
  color: var(--text-primary);
  letter-spacing: -0.01em;
}

/* ─── New Chat CTA ── */

.new-chat-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  height: 36px;
  margin-bottom: 12px;
  padding: 0 12px;
  border: 1px solid var(--border-color);
  border-radius: 999px;
  background: var(--background-panel);
  color: var(--text-primary);
  font-size: 13px;
  font-weight: 600;
  box-shadow: var(--shadow-sm);
  cursor: pointer;
  transition: border-color var(--transition-fast), color var(--transition-fast), background var(--transition-fast);
}

.new-chat-btn:hover {
  border-color: var(--primary-color);
  color: var(--text-accent);
}

/* ─── Menu ─── */

.nav-menu {
  display: flex;
  flex-direction: column;
  gap: 2px;
  overflow-y: auto;
}

.nav-item {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 9px;
  height: 36px;
  padding: 0 10px;
  border: none;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  text-align: left;
  transition: background var(--transition-fast), color var(--transition-fast);
}

.nav-item.secondary {
  height: 32px;
  font-size: 13px;
}

.nav-item:hover {
  background: var(--background-hover);
  color: var(--text-primary);
}

.nav-item.active {
  background: var(--background-selected);
  color: var(--text-accent);
  font-weight: 600;
}

.nav-icon {
  flex-shrink: 0;
  opacity: 0.88;
}

.nav-item.active .nav-icon {
  opacity: 1;
}

.nav-label {
  font-size: 13.5px;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.nav-item.secondary .nav-label {
  font-size: 13px;
}

.nav-item.active .nav-label {
  font-weight: 600;
}

.nav-more-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 32px;
  padding: 0 10px;
  margin-top: 8px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background var(--transition-fast), color var(--transition-fast);
}

.nav-more-toggle:hover {
  background: var(--background-hover);
  color: var(--text-secondary);
}

.nav-more-right {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.nav-more-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--danger-color);
}

.nav-more-chevron {
  transition: transform var(--transition-fast);
}

.nav-more-toggle.open .nav-more-chevron {
  transform: rotate(180deg);
}

.nav-more-items {
  display: flex;
  flex-direction: column;
  gap: 1px;
  margin-top: 2px;
}

.nav-badge {
  margin-left: auto;
  min-width: 17px;
  height: 17px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--danger-color);
  color: #ffffff;
  font-size: 10px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
}

/* ─── Spacer ─── */

.nav-spacer {
  flex: 1;
}

/* ─── Footer ─── */

.nav-footer {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  padding-top: 8px;
  border-top: 1px solid var(--border-color);
  gap: 2px;
}

.connection-indicator {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px 10px 2px;
  font-size: 12px;
  color: var(--text-muted);
}

.conn-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--text-disabled);
  flex-shrink: 0;
}

.conn-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.connection-indicator.connected .conn-dot {
  background: var(--success-color);
}

.connection-indicator.connecting .conn-dot {
  background: var(--warning-color);
  animation: pulse 1.5s ease infinite;
}

.connection-indicator.disconnected {
  color: var(--danger-color);
}

.connection-indicator.disconnected .conn-dot {
  background: var(--danger-color);
}

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.4; }
}
</style>
