<script setup lang="ts">
import { computed } from "vue";
import { formatProcessingDuration } from "../../utils/chat-run-presentation.js";
import { formatTokenSpeed } from "../../utils/token-speed.js";

const props = defineProps<{
  statusText: string;
  elapsedMs: number;
  tokensPerSec?: number | null;
}>();

const speedLabel = computed(() => formatTokenSpeed(props.tokensPerSec));
</script>

<template>
  <div class="composer-status-bar" role="status" aria-live="polite">
    <span class="composer-status-left">
      <svg class="composer-status-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path
          d="M7.2 1.8c.2-.6 1-.6 1.2 0l1.1 3.3c.2.5.6.9 1.1 1.1l3.3 1.1c.6.2.6 1 0 1.2l-3.3 1.1c-.5.2-.9.6-1.1 1.1l-1.1 3.3c-.2.6-1 .6-1.2 0l-1.1-3.3a1.7 1.7 0 0 0-1.1-1.1L1.7 8.5c-.6-.2-.6-1 0-1.2L5 6.2c.5-.2.9-.6 1.1-1.1l1.1-3.3Z"
          stroke="currentColor"
          stroke-width="1.3"
          stroke-linejoin="round"
        />
        <path d="M12.5 1.8v2.4M11.3 3h2.4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" />
      </svg>
      <span class="composer-status-text">{{ statusText }}</span>
    </span>
    <span class="composer-status-right">
      <span v-if="speedLabel" class="composer-status-speed">{{ speedLabel }}</span>
      <span v-if="speedLabel" class="composer-status-sep" aria-hidden="true">·</span>
      <span class="composer-status-elapsed">{{ formatProcessingDuration(elapsedMs) }}</span>
    </span>
  </div>
</template>

<style scoped>
.composer-status-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 4px 6px;
  font-size: 13px;
  line-height: 1.4;
}

.composer-status-left {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  color: #e67e22;
}

:global([data-theme="dark"]) .composer-status-left,
:global([data-theme="gray"]) .composer-status-left {
  color: #f59e0b;
}

.composer-status-icon {
  flex: 0 0 14px;
}

.composer-status-text {
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.composer-status-right {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
}

.composer-status-speed {
  white-space: nowrap;
}

.composer-status-sep {
  color: var(--text-muted);
}

.composer-status-elapsed {
  white-space: nowrap;
}
</style>
