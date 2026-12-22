<script setup lang="ts">
import { ref, computed, h, onMounted, onUnmounted, nextTick, watch } from "vue";
import { NSelect, NSwitch, type SelectOption } from "naive-ui";
import { useAgentStore, partsFromPersisted } from "../stores/agent.js";
import { useSessionStore } from "../stores/session.js";
import { useExpertStore } from "../stores/expert.js";
import { api } from "../api/client.js";
import { useI18n } from "../i18n/index.js";
import ImportSkillDialog from "./ImportSkillDialog.vue";
import ComposerPromptEditor from "./ComposerPromptEditor.vue";
import { useSkillStore } from "../stores/skill.js";
import { useKbBindingStore } from "../stores/kb-binding.js";
import { useKbStore } from "../stores/kb.js";
import { usePluginStore } from "../stores/plugin.js";
import { useConnectorStore } from "../stores/connector.js";
import { removeComposerSelection } from "../utils/composer-selection.js";
import ChatCapabilityToolbar from "./ChatCapabilityToolbar.vue";
import ConnectorIcon from "./ConnectorIcon.vue";
import ResourceKindIcon from "./ResourceKindIcon.vue";
import ChatKbBanner from "./ChatKbBanner.vue";
import type {
  MessagePart,
  ArtifactItem,
  ArtifactValidation,
  ModelType,
  SessionAuthorizationMode,
} from "@pi-web-ui/shared";
import { renderMarkdown } from "../utils/markdown.js";
import { TIP_BLOCK_RE, activeTipBody, activeTipLabel } from "../utils/skill-tips.js";
import { stripKbContext, getKbSearchMeta, renderKbCitations, type KbCallState, type KbCitationMeta, type KbSearchMeta } from "../utils/kb-context.js";
import { stripMarkdownSyntax } from "../utils/kb-citation-highlight.js";
import { parseArtifacts } from "../utils/artifacts.js";
import { summarizeTokenUsage } from "../utils/token-usage.js";
import { calculateTokensPerSecond, estimateStreamTokens } from "../utils/token-speed.js";
import { type ComposerResourceSelection, type ComposerResourceToken } from "../utils/composer-tokens.js";
import TokenUsage from "./TokenUsage.vue";
import {
  mergeChatMessageSources,
} from "../utils/chat-run-presentation.js";
import {
  annotateChatWorkRuns,
  getExpandedBlockState,
  setExpandedBlockState,
} from "../utils/chat-work-projection.js";
import ArtifactCard from "./ArtifactCard.vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import WorkGroupBlock from "./chat/WorkGroupBlock.vue";
import MessageActionBar from "./chat/MessageActionBar.vue";
import ComposerStatusBar from "./chat/ComposerStatusBar.vue";
import PendingQueueBubble from "./chat/PendingQueueBubble.vue";
import KbSourcesCard from "./chat/KbSourcesCard.vue";

const props = defineProps<{ sessionId: string; projectId: string }>();
const emit = defineEmits<{
  (e: "select-file", path: string): void;
  (e: "select-kb-citation", citation: KbCitationMeta, citations: KbCitationMeta[]): void;
  (e: "manage-connectors"): void;
}>();
const agent = useAgentStore();
const sessionStore = useSessionStore();
const expertStore = useExpertStore();
const { t } = useI18n();
const skillStore = useSkillStore();
const kbBindingStore = useKbBindingStore();
const kbStore = useKbStore();
const pluginStore = usePluginStore();
const connectorStore = useConnectorStore();
const showImportSkill = ref(false);
const input = ref("");
const selectedSkills = ref<string[]>([]);
const messagesEl = ref<HTMLElement | null>(null);
const fileInputEl = ref<HTMLInputElement | null>(null);
const composerAddMenuOpen = ref(false);
const composerResourceTokens = ref<ComposerResourceToken[]>([]);
const selectedCapabilityTokens = computed(() => {
  const seen = new Set<string>();
  const latestExpert = [...composerResourceTokens.value].reverse().find((token) => token.kind === "expert");
  return composerResourceTokens.value.filter((token) => {
    if (token.kind === "expert" && token !== latestExpert) return false;
    if (token.kind !== "expert") return false;
    const key = `${token.kind}:${token.resourceId ?? token.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
});
const selectedExpertToken = computed(() => {
  const session = sessionStore.sessions.find((item) => item.id === props.sessionId)
    ?? (sessionStore.current?.id === props.sessionId ? sessionStore.current : null);
  const expertId = session?.expertId;
  if (!expertId) return null;
  const expert = expertStore.experts.find((item) => item.id === expertId);
  if (expert) {
    return {
      id: `session-expert-${expert.id}`,
      resourceId: expert.id,
      kind: "expert" as const,
      label: expert.name,
      icon: expert.icon,
      value: "",
    };
  }
  return [...selectedCapabilityTokens.value].reverse().find(
    (token) => token.kind === "expert" && token.resourceId === expertId,
  ) ?? null;
});
const selectedConnectorTokens = computed(() => connectorStore.connectors.filter(
  (connector) => connector.enabled
    && (connector.scopeType === "user" || connector.scopeId === props.projectId),
));
const visibleConnectors = computed(() => connectorStore.connectors.filter(
  (connector) => connector.scopeType === "user" || connector.scopeId === props.projectId,
));
const visibleConnectorTokens = computed(() => selectedConnectorTokens.value.slice(0, 3));
const connectorListOpen = ref(false);
const promptEditorRef = ref<{
  insertToken: (token: ComposerResourceToken) => void;
  saveSelection: () => void;
  focus: () => void;
  getUserText: () => string;
  clear: () => void;
  removeTokens: (kind: ComposerResourceToken["kind"], resourceId?: string) => void;
  setText: (value: string) => void;
} | null>(null);
let composerTokenSequence = 0;

function nextComposerTokenId(kind: string): string {
  composerTokenSequence += 1;
  return `${kind}-${Date.now()}-${composerTokenSequence}`;
}

function addComposerResource(selection: ComposerResourceSelection) {
  if (selection.kind === "connector") {
    composerAddMenuOpen.value = false;
    return;
  }
  if (selection.kind === "expert") promptEditorRef.value?.removeTokens("expert");
  promptEditorRef.value?.insertToken({
    ...selection,
    id: nextComposerTokenId(selection.kind),
  });
  composerAddMenuOpen.value = false;
}

async function toggleSelectedConnector(connector: (typeof connectorStore.connectors)[number], enabled: boolean) {
  await connectorStore.update(connector.id, { enabled });
  promptEditorRef.value?.removeTokens("connector", connector.id);
}

async function toggleConnectorList() {
  connectorListOpen.value = !connectorListOpen.value;
  if (connectorListOpen.value && !connectorStore.connectors.length) {
    await connectorStore.load(props.projectId);
  }
}

function closeConnectorListOnOutsidePointerDown(event: PointerEvent) {
  if (!connectorListOpen.value) return;
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (target.closest(".composer-connector-group, .composer-connector-popover")) return;
  connectorListOpen.value = false;
}

interface AttachedFile {
  id: string;
  name: string;
  ext: string;
  content: string;
  size: number;
}
const attachedFiles = ref<AttachedFile[]>([]);

const MAX_FILE_SIZE = 1024 * 1024; // 1MB
const TEXT_EXTS = new Set([
  "txt", "md", "markdown", "json", "yaml", "yml", "csv", "tsv", "log",
  "js", "ts", "tsx", "jsx", "vue", "py", "rb", "go", "rs", "java", "kt",
  "c", "h", "cpp", "hpp", "cs", "php", "swift", "sh", "bash", "zsh",
  "html", "htm", "css", "scss", "less", "xml", "svg", "toml", "ini",
  "conf", "env", "sql", "graphql", "proto", "dart",
]);
const TEXT_EXTS_ACCEPT = Array.from(TEXT_EXTS).map((e) => `.${e}`).join(",");

// ─── Image attachment ───
interface AttachedImage {
  id: string;
  name: string;
  mediaType: string;
  data: string;      // base64 (no data: URI prefix)
  size: number;
  previewUrl: string; // data URL for <img> src
}
const attachedImages = ref<AttachedImage[]>([]);

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp"]);
const IMAGE_MEDIA_TYPES: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
  gif: "image/gif", webp: "image/webp",
};
const MAX_IMAGE_SIZE = 5 * 1024 * 1024; // 5MB
const MAX_IMAGE_COUNT = 5;
const IMAGE_EXTS_ACCEPT = Array.from(IMAGE_EXTS).map((e) => `.${e}`).join(",");
const ALL_EXTS_ACCEPT = `${TEXT_EXTS_ACCEPT},${IMAGE_EXTS_ACCEPT}`;

function triggerFilePick() {
  composerAddMenuOpen.value = false;
  fileInputEl.value?.click();
}

function onFilePicked(e: Event) {
  const target = e.target as HTMLInputElement;
  const files = target.files;
  if (!files) return;
  for (const file of Array.from(files)) {
    const ext = (file.name.split(".").pop() ?? "").toLowerCase();
    const label = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;

    // Image file path
    if (IMAGE_EXTS.has(ext)) {
      if (attachedImages.value.length >= MAX_IMAGE_COUNT) {
        alert(t("chat.tooManyImages") + ` (max ${MAX_IMAGE_COUNT})`);
        break;
      }
      if (file.size > MAX_IMAGE_SIZE) {
        alert(t("chat.imageTooLarge") + `: ${file.name}`);
        continue;
      }
      readImageFile(file, label);
      continue;
    }

    // Text file path
    if (!TEXT_EXTS.has(ext)) {
      alert(t("chat.fileUnsupported") + `: ${file.name}`);
      continue;
    }
    if (file.size > MAX_FILE_SIZE) {
      alert(t("chat.fileTooLarge") + `: ${file.name}`);
      continue;
    }
    const reader = new FileReader();
    const id = nextComposerTokenId("file");
    reader.onload = () => {
      const content = typeof reader.result === "string" ? reader.result : "";
      attachedFiles.value = [
        ...attachedFiles.value,
        { id, name: label, ext, content, size: file.size },
      ];
      addComposerResource({ resourceId: id, kind: "file", label, icon: "📄", value: "" });
    };
    reader.onerror = () => {
      console.error("Failed to read file:", file.name, reader.error);
    };
    reader.readAsText(file);
  }
  // Reset input so same file can be picked again later
  target.value = "";
}

function readImageFile(file: File, label = file.name) {
  const reader = new FileReader();
  reader.onload = () => {
    const dataUrl = typeof reader.result === "string" ? reader.result : "";
    const commaIdx = dataUrl.indexOf(",");
    if (commaIdx < 0) return;
    const base64Data = dataUrl.slice(commaIdx + 1);
    const mediaType = IMAGE_MEDIA_TYPES[(file.name.split(".").pop() ?? "").toLowerCase()] ?? "image/png";
    const id = nextComposerTokenId("image");
    attachedImages.value = [
      ...attachedImages.value,
      { id, name: label, mediaType, data: base64Data, size: file.size, previewUrl: dataUrl },
    ];
    addComposerResource({ resourceId: id, kind: "image", label, icon: "🖼️", value: "" });
  };
  reader.onerror = () => {
    console.error("Failed to read image:", file.name, reader.error);
  };
  reader.readAsDataURL(file);
}

async function onRemoveComposerToken(token: ComposerResourceToken) {
  if (token.kind === "file") {
    attachedFiles.value = attachedFiles.value.filter((file) => file.id !== token.resourceId);
  } else if (token.kind === "image") {
    attachedImages.value = attachedImages.value.filter((image) => image.id !== token.resourceId);
  } else if (token.kind === "skill") {
    selectedSkills.value = selectedSkills.value.filter((name) => name !== token.resourceId);
  } else {
    try {
      await removeComposerSelection(token, props.sessionId, {
        plugins: pluginStore,
        sessions: sessionStore,
        kbBindings: kbBindingStore,
        connectors: connectorStore,
      });
    } catch (error) {
      // The chip has already been removed by the editor. Restore it if persistence fails.
      promptEditorRef.value?.insertToken(token);
      console.error("Failed to remove composer resource:", error);
    }
  }
}

function handlePaste(e: ClipboardEvent) {
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of Array.from(items)) {
    if (item.type.startsWith("image/")) {
      e.preventDefault();
      if (attachedImages.value.length >= MAX_IMAGE_COUNT) {
        alert(t("chat.tooManyImages") + ` (max ${MAX_IMAGE_COUNT})`);
        return;
      }
      const blob = item.getAsFile();
      if (!blob) continue;
      const ext = item.type.split("/")[1] ?? "png";
      const name = `screenshot-${Date.now()}.${ext === "jpeg" ? "jpg" : ext}`;
      readImageFile(new File([blob], name, { type: item.type }));
    }
  }
}

// ─── Image lightbox ───
const previewImage = ref<{ data: string; mediaType: string; name: string } | null>(null);

function openImagePreview(part: { name: string; mediaType: string; data: string }) {
  previewImage.value = { data: part.data, mediaType: part.mediaType, name: part.name };
}
function closeImagePreview() {
  previewImage.value = null;
}

// Track kb_search states per user message — keyed by user message id
const kbSearchByMessage = ref<Record<string, KbCallState>>({});

// Watch agent store's kbSearches to assign to user messages
watch(
  () => agent.kbSearches[props.sessionId],
  (search) => {
    if (!search) return;
    // Find the last user message in the current messages
    const lastPersisted = [...persistedMessages.value].reverse().find((m) => m.role === "user");
    const lastLive = [...messages.value].reverse().find((m) => m.role === "user");
    const lastUser = lastLive ?? lastPersisted;
    if (lastUser) {
      const msgId = lastUser.id;
      kbSearchByMessage.value = {
        ...kbSearchByMessage.value,
        [msgId]: {
          phase: search.phase as KbCallState["phase"],
          query: search.query,
          hits: search.hits?.map((hit: any, index: number) => ({ ...hit, localId: index + 1 })),
          durationMs: search.durationMs,
          error: search.error,
          diagnostics: search.diagnostics,
        },
      };
    }
  },
);

const messages = computed(() => agent.messagesFor(props.sessionId));
const pendingPermission = computed(() => agent.pendingPermissions[props.sessionId] ?? null);
const sessionAuthorizationMode = computed(() => {
  const session = sessionStore.sessions.find((candidate) => candidate.id === props.sessionId)
    ?? (sessionStore.current?.id === props.sessionId ? sessionStore.current : null);
  return session?.authorizationMode ?? "risk_based";
});
const authorizationModeMenuOpen = ref(false);
const authorizationModeUpdating = ref(false);
const authorizationModeTrigger = ref<HTMLButtonElement | null>(null);
const authorizationModeMenu = ref<HTMLDivElement | null>(null);
const authorizationModeOptions = computed(() => ([
  "approve_each",
  "risk_based",
  "full_access",
] as SessionAuthorizationMode[]).map((mode) => ({
  mode,
  label: t(`chat.authorizationMode.${mode}`),
  description: t(`chat.authorizationMode.${mode}Description`),
})));

// Pi can finish one assistant message to execute a tool and then start another
// model turn. Use the run lifecycle so the control remains in its stop state
// throughout that complete sequence.
const isBusy = computed(() => agent.isSessionBusy(props.sessionId));
const modelTypeLabels = computed<Record<ModelType, string>>(() => ({
  text: t("model.typeText"),
  multimodal: t("model.typeMultimodal"),
  embedding: t("model.typeEmbedding"),
}));
const modelTypeLabelsById = computed(() => new Map(
  agent.modelDtos.map((model) => [model.id, modelTypeLabels.value[model.modelType]]),
));
const modelSelectOptions = computed(() => {
  return agent.models.map((model) => {
    return {
      label: model.label,
      value: model.id,
      modelTypeLabel: modelTypeLabelsById.value.get(model.id) ?? "",
    };
  });
});
const modelSelectMenuProps = {
  class: "composer-model-menu",
  style: {
    width: "max-content",
    minWidth: "260px",
    maxWidth: "min(360px, calc(100vw - 32px))",
  },
};
function renderModelOptionLabel(option: SelectOption) {
  const modelTypeLabel = modelTypeLabelsById.value.get(String(option.value ?? ""))
    ?? (typeof option.modelTypeLabel === "string" ? option.modelTypeLabel : "");
  return h("span", { class: "composer-model-option-label" }, [
    h("span", { class: "composer-model-option-name" }, String(option.label ?? "")),
    ...(modelTypeLabel
      ? [h("span", { class: "composer-model-option-type" }, modelTypeLabel)]
      : []),
  ]);
}
function renderSelectedModelLabel({ option }: { option: SelectOption; handleClose: () => void }) {
  return renderModelOptionLabel(option);
}
const expandedRevision = ref(0);
const durationClock = ref(Date.now());
const streamOutputStartedAt = ref<number | null>(null);
const showScrollButton = ref(false);
const followLiveOutput = ref(true);
const newContentBelow = ref(false);
let durationTimer: number | null = null;

const activeElapsedMs = computed(() => {
  const startedAt = agent.runStartedAtFor(props.sessionId);
  return isBusy.value && startedAt !== null
    ? Math.max(0, durationClock.value - startedAt)
    : null;
});

function stopDurationTimer() {
  if (durationTimer !== null) {
    window.clearInterval(durationTimer);
    durationTimer = null;
  }
}

watch(
  isBusy,
  (busy) => {
    stopDurationTimer();
    if (!busy) {
      streamOutputStartedAt.value = null;
      return;
    }
    durationClock.value = Date.now();
    durationTimer = window.setInterval(() => {
      durationClock.value = Date.now();
    }, 500);
  },
  { immediate: true },
);

watch(() => props.sessionId, () => {
  streamOutputStartedAt.value = null;
});

function isRunExpanded(runId: string | null): boolean {
  void expandedRevision.value;
  return runId ? getExpandedBlockState(props.sessionId, runId) : false;
}

function toggleRun(runId: string | null, canToggle: boolean) {
  if (!runId || !canToggle) return;
  setExpandedBlockState(props.sessionId, runId, !getExpandedBlockState(props.sessionId, runId));
  expandedRevision.value += 1;
}

function expandRun(runId: string | null) {
  if (!runId) return;
  setExpandedBlockState(props.sessionId, runId, true);
  expandedRevision.value += 1;
}

const compaction = computed(() => agent.compactionFor(props.sessionId));

watch(() => props.sessionId, () => {
  authorizationModeMenuOpen.value = false;
});

function toggleAuthorizationModeMenu() {
  if (authorizationModeUpdating.value) return;
  authorizationModeMenuOpen.value = !authorizationModeMenuOpen.value;
  if (authorizationModeMenuOpen.value) {
    nextTick(() => {
      const selected = authorizationModeMenu.value?.querySelector<HTMLButtonElement>("[aria-checked='true']");
      selected?.focus();
    });
  }
}

function handleAuthorizationModeMenuKeydown(event: KeyboardEvent) {
  if (event.key === "Escape") {
    event.preventDefault();
    authorizationModeMenuOpen.value = false;
    authorizationModeTrigger.value?.focus();
    return;
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const options = Array.from(authorizationModeMenu.value?.querySelectorAll<HTMLButtonElement>("button") ?? []);
  if (!options.length) return;
  event.preventDefault();
  const current = options.indexOf(document.activeElement as HTMLButtonElement);
  const step = event.key === "ArrowDown" ? 1 : -1;
  const next = current < 0 ? (step > 0 ? 0 : options.length - 1) : (current + step + options.length) % options.length;
  options[next]?.focus();
}

async function chooseAuthorizationMode(mode: SessionAuthorizationMode) {
  if (authorizationModeUpdating.value || mode === sessionAuthorizationMode.value) {
    authorizationModeMenuOpen.value = false;
    return;
  }
  authorizationModeUpdating.value = true;
  authorizationModeMenuOpen.value = false;
  try {
    await sessionStore.setAuthorizationMode(props.sessionId, mode);
  } catch (error) {
    agent.errors = [...agent.errors, {
      sessionId: props.sessionId,
      code: "authorization_mode_update_failed",
      message: error instanceof Error ? error.message : t("chat.authorizationMode.updateFailed"),
    }];
  } finally {
    authorizationModeUpdating.value = false;
    nextTick(() => authorizationModeTrigger.value?.focus());
  }
}

function boundedPermissionText(value: string, maxLength: number): string {
  return value.length > maxLength ? `${value.slice(0, maxLength)}…` : value;
}

function compactTokenCount(value?: number): string {
  if (value == null) return "";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${Math.round(value / 1_000)}K`;
  return String(value);
}

const compactionLabel = computed(() => {
  const state = compaction.value;
  if (!state) return "";
  if (state.phase === "started") return t("chat.compactionStarted");
  if (state.phase === "failed") return t("chat.compactionFailed");
  if (state.tokensBefore != null && state.estimatedTokensAfter != null) {
    return t("chat.compactionCompletedWithTokens", {
      before: compactTokenCount(state.tokensBefore),
      after: compactTokenCount(state.estimatedTokensAfter),
    });
  }
  return t("chat.compactionCompleted");
});

const knownSkillNames = computed(() => new Set(skillStore.skills.map((s) => s.name)));

/**
 * Strip `/skill:<name>` tokens the user picked from the dropdown out of the
 * visible text, returning the cleaned text plus the chip names to render.
 * Also strips any auto-injected skill-tip block (sentinel-wrapped) so the
 * user's bubble shows only what they typed — the tip is surfaced separately
 * via `tipLabel` so the user can still see *that* a tip was attached.
 * Only matches names that actually exist as installed skills so a stray
 * `/skill:foo` in code or prose is left untouched.
 */
function splitSkillsFromText(text: string): { text: string; skills: string[]; tipLabel: string | null; files: string[] } {
  const known = knownSkillNames.value;
  // Pull out the tip block first so it doesn't pollute the cleaned text.
  const tipMatch = text.match(/<!-- skill-tip:start -->/);
  let tipLabel: string | null = null;
  if (tipMatch) {
    // The body carries a 【...】 first line that names the skill — recover the
    // label from the first line so the badge reflects what was actually sent.
    const bodyMatch = text.match(/<!-- skill-tip:start -->\n([\s\S]*?)\n<!-- skill-tip:end -->/);
    if (bodyMatch) {
      const firstLine = (bodyMatch[1] ?? "").split("\n")[0] ?? "";
      const labelMatch = firstLine.match(/【([^】]+)】/);
      tipLabel = labelMatch && labelMatch[1] ? labelMatch[1] : t("chat.tipLabelFallback");
    } else {
      tipLabel = t("chat.tipLabelFallback");
    }
  }
  // Extract attached file code blocks (```ext title="filename" ... ```) so the
  // bubble shows a compact file chip instead of the full content.
  const files: string[] = [];
  const afterFiles = text.replace(/```(\w+)\s+title="([^"]+)"\n[\s\S]*?```\n?/g, (_match, _ext, name) => {
    files.push(name);
    return "";
  });
  const stripped = afterFiles.replace(TIP_BLOCK_RE, "").replace(/<!-- kb-context:start -->[\s\S]*?<!-- kb-context:end -->\n*/g, "");
  if (!known.size) {
    return { text: stripped.trim() || "", skills: [], tipLabel, files };
  }
  const skills: string[] = [];
  const cleaned = stripped.replace(/\/skill:([\w-]+)/g, (full, name: string) => {
    if (known.has(name)) {
      skills.push(name);
      return "";
    }
    return full;
  });
  return { text: cleaned.replace(/[ \t]{2,}/g, " ").replace(/\s+$/g, "").trim() || "", skills, tipLabel, files };
}
const persistedMessages = ref<{ id: string; role: string; content: string | null; metadata: Record<string, unknown> | null; createdAt: number }[]>([]);

async function loadMessages() {
  const sessionId = props.sessionId;
  const history = await api.listMessages(sessionId);
  // A slow response for the previous session must not overwrite the new one.
  if (props.sessionId !== sessionId) return;
  persistedMessages.value = history;
  // Restore kb_search metadata from persisted messages
  const restored: Record<string, KbCallState> = {};
  for (const m of persistedMessages.value) {
    if (m.role === "user") {
      const meta = getKbSearchMeta(m.metadata);
      if (meta) {
        restored[m.id] = {
          phase: meta.phase as KbCallState["phase"],
          query: meta.query,
          hits: meta.hits,
          durationMs: meta.durationMs,
          diagnostics: meta.diagnostics,
        };
      }
    }
  }
  kbSearchByMessage.value = { ...kbSearchByMessage.value, ...restored };
  await nextTick();
  scrollToBottom();
}

onMounted(async () => {
  document.addEventListener("pointerdown", closeConnectorListOnOutsidePointerDown);
  agent.subscribe(props.sessionId);
  void connectorStore.load(props.projectId);
  if (!expertStore.experts.length) void expertStore.loadAll().catch(() => undefined);
  await loadMessages();
  await kbBindingStore.load(props.sessionId);
  await kbStore.loadAll();
});

watch(() => props.projectId, (projectId) => { void connectorStore.load(projectId); });

watch(() => props.sessionId, async (sessionId, previousSessionId) => {
  agent.unsubscribe(previousSessionId);
  agent.subscribe(sessionId);
  kbSearchByMessage.value = {};
  persistedMessages.value = [];
  await loadMessages();
  await kbBindingStore.load(props.sessionId);
});

onUnmounted(() => {
  document.removeEventListener("pointerdown", closeConnectorListOnOutsidePointerDown);
  stopDurationTimer();
  if (revealMessageTimer !== null) window.clearTimeout(revealMessageTimer);
  agent.unsubscribe(props.sessionId);
});

watch(
  () => messages.value.length,
  () => {
    if (followLiveOutput.value) nextTick(scrollToBottom);
    else newContentBelow.value = true;
  },
);

const liveTextSignature = computed(() => messages.value.map((message) =>
  message.parts
    .filter((part) => part.kind === "text")
    .map((part) => part.kind === "text" ? part.text.length : 0)
    .join(","),
).join("|"));

watch(
  liveTextSignature,
  () => {
    if (followLiveOutput.value) nextTick(scrollToBottom);
    else newContentBelow.value = true;
  },
);

function scrollToBottom() {
  if (messagesEl.value) {
    messagesEl.value.scrollTop = messagesEl.value.scrollHeight;
  }
}

// ─── Scroll-to-bottom button ───────────────────────────────────────────
// ─── Conversation outline (user questions) ─────────────────────────────
const showOutline = ref(false);

interface OutlineItem {
  id: string;
  text: string;
  index: number;
  createdAt: number | null;
}

const userQuestions = computed<OutlineItem[]>(() => {
  let idx = 0;
  return allMessages.value
    .filter((m) => m.role === "user")
    .map((m) => {
      const textPart = m.parts.find((p) => p.kind === "text");
      let text = textPart ? textPart.text : "";
      // Strip skill tip wrappers
      const split = splitSkillsFromText(text);
      text = split.text.trim();
      // Truncate long questions
      if (text.length > 80) text = text.substring(0, 80) + "…";
      return { id: m.id, text: text || "—", index: ++idx, createdAt: m.createdAt ?? null };
    });
});

const revealedMessageId = ref<string | null>(null);
let revealMessageTimer: number | null = null;

function scrollToMessage(msgId: string): boolean {
  const container = messagesEl.value;
  if (!container) return false;
  const el = container.querySelector(`[data-msg-id="${msgId}"]`);
  if (!el) return false;
  el.scrollIntoView({ behavior: "smooth", block: "start" });
  revealedMessageId.value = msgId;
  if (revealMessageTimer !== null) window.clearTimeout(revealMessageTimer);
  revealMessageTimer = window.setTimeout(() => {
    if (revealedMessageId.value === msgId) revealedMessageId.value = null;
    revealMessageTimer = null;
  }, 1800);
  showOutline.value = false;
  return true;
}

async function revealNotificationMessage(messageId?: string) {
  await loadMessages();
  await nextTick();
  if (!messageId || !scrollToMessage(messageId)) scrollToBottom();
}

function closeOutlineOnOutsideClick(event: MouseEvent) {
  const target = event.target;
  if (composerAddMenuOpen.value && target instanceof Element && !target.closest(".composer-input-wrap")) {
    composerAddMenuOpen.value = false;
  }
  if (
    authorizationModeMenuOpen.value
    && target instanceof Element
    && !target.closest(".authorization-mode-control")
  ) authorizationModeMenuOpen.value = false;
  if (!showOutline.value) return;
  if (target instanceof Element && target.closest(".outline-panel, .outline-entry")) return;
  showOutline.value = false;
}

// Copy-message button (ChatGPT-style): shows a check briefly after copying
const copiedMsgId = ref<string | null>(null);
let copiedTimer: ReturnType<typeof setTimeout> | null = null;

function messagePlainText(m: { role: string; parts: MessagePart[] }): string {
  const texts: string[] = [];
  for (const part of m.parts) {
    if (part.kind !== "text") continue;
    // For user messages, strip skill-tip / file-attachment wrappers so the
    // copied text matches what's visually rendered in the bubble.
    texts.push(m.role === "user" ? splitSkillsFromText(part.text).text : part.text);
  }
  return texts.join("\n").trim();
}

function retryUserMessage(messageId: string) {
  if (isBusy.value) return;
  agent.dismissPromptErrors(props.sessionId);
  agent.retryUserMessage(props.sessionId, messageId);
}

function editFailedMessage(m: { id: string; role: string; parts: MessagePart[] }) {
  if (isBusy.value) return;
  input.value = messagePlainText(m);
  attachedImages.value = m.parts
    .filter((part): part is Extract<MessagePart, { kind: "image" }> => part.kind === "image")
    .map((part) => ({
      id: nextComposerTokenId("image"),
      name: part.name,
      mediaType: part.mediaType,
      data: part.data,
      size: Math.ceil(part.data.length * 0.75),
      previewUrl: `data:${part.mediaType};base64,${part.data}`,
    }));
  agent.dismissPromptErrors(props.sessionId);
  agent.removeLocalMessage(props.sessionId, m.id);
  nextTick(() => {
    promptEditorRef.value?.setText(input.value);
    for (const file of attachedFiles.value) {
      addComposerResource({ resourceId: file.id, kind: "file", label: file.name, icon: "📄", value: "" });
    }
    for (const name of selectedSkills.value) {
      addComposerResource({ resourceId: name, kind: "skill", label: name, icon: "✳", value: "" });
    }
    for (const image of attachedImages.value) {
      addComposerResource({ resourceId: image.id, kind: "image", label: image.name, icon: "🖼️", value: "" });
    }
    promptEditorRef.value?.focus();
  });
}

async function copyMessage(m: { id: string; role: string; parts: MessagePart[] }) {
  const text = messagePlainText(m);
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Fallback for non-secure contexts
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
  }
  copiedMsgId.value = m.id;
  if (copiedTimer) clearTimeout(copiedTimer);
  copiedTimer = setTimeout(() => { copiedMsgId.value = null; }, 2000);
}

// Event delegation for code-block copy buttons rendered inside v-html.
// The button markup is produced by renderMarkdown (wrapCodeBlocks).
const activeCitationId = ref<number | null>(null);
const hoveredCitation = ref<{ citation: KbCitationMeta; left: number; top: number } | null>(null);

function sortedCitationsFor(chunkMap: Record<number, KbCitationMeta>): KbCitationMeta[] {
  return Object.values(chunkMap).sort((a, b) => a.localId - b.localId);
}

function selectCitationFromMap(chunkMap: Record<number, KbCitationMeta>, localId: number) {
  const citation = chunkMap[localId];
  if (!citation) return;
  activeCitationId.value = localId;
  hoveredCitation.value = null;
  emit("select-kb-citation", citation, sortedCitationsFor(chunkMap));
}

function onSelectKbHit(message: { chunkMap: Record<number, KbCitationMeta> }, localId: number) {
  selectCitationFromMap(message.chunkMap, localId);
}

function onSelectSourceCardCitation(message: { chunkMap: Record<number, KbCitationMeta> }, citation: KbCitationMeta) {
  activeCitationId.value = citation.localId;
  hoveredCitation.value = null;
  emit("select-kb-citation", citation, sortedCitationsFor(message.chunkMap));
}

function onMsgContentMouseOver(e: MouseEvent) {
  const target = e.target as HTMLElement;
  const chip = target.closest?.<HTMLButtonElement>(".kb-citation-chip");
  if (!chip) return;
  const messageId = chip.closest<HTMLElement>(".msg")?.dataset.msgId;
  const localId = Number(chip.dataset.localId);
  const message = allMessages.value.find((candidate) => candidate.id === messageId);
  const citation = message?.chunkMap[localId];
  if (!citation) return;
  const rect = chip.getBoundingClientRect();
  const cardWidth = 310;
  const left = Math.min(window.innerWidth - cardWidth - 12, Math.max(12, rect.left - 24));
  const top = Math.min(window.innerHeight - 160, rect.bottom + 8);
  hoveredCitation.value = { citation, left, top };
}

function onMsgContentMouseOut(e: MouseEvent) {
  const target = e.target as HTMLElement;
  if (target.closest?.(".kb-citation-chip")) {
    hoveredCitation.value = null;
  }
}

function citationExcerpt(citation: KbCitationMeta): string {
  const text = stripMarkdownSyntax(citation.content ?? "").replace(/\s+/g, " ").trim();
  return text.length > 140 ? `${text.slice(0, 140)}…` : text;
}

async function onMsgContentClick(e: MouseEvent) {
  const target = e.target as HTMLElement;
  const citationButton = target.closest?.<HTMLButtonElement>(".kb-citation-chip");
  if (citationButton) {
    const messageId = citationButton.closest<HTMLElement>(".msg")?.dataset.msgId;
    const localId = Number(citationButton.dataset.localId);
    const message = allMessages.value.find((candidate) => candidate.id === messageId);
    if (message) selectCitationFromMap(message.chunkMap, localId);
    return;
  }

  const btn = target.closest?.(".code-copy-btn");
  if (!btn) return;
  const wrap = btn.closest(".code-block-wrap");
  const code = wrap?.querySelector("pre code")?.textContent ?? "";
  if (!code) return;
  try {
    await navigator.clipboard.writeText(code);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = code;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
  }
  btn.classList.add("copied");
  setTimeout(() => btn.classList.remove("copied"), 2000);
}

function onMessagesScroll() {
  const el = messagesEl.value;
  if (!el) return;
  // Show when user has scrolled up more than 200px from the bottom
  const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
  showScrollButton.value = distanceFromBottom > 200;
  followLiveOutput.value = distanceFromBottom < 64;
  if (followLiveOutput.value) newContentBelow.value = false;
}

function handleClickScrollToBottom() {
  const el = messagesEl.value;
  if (!el) return;
  followLiveOutput.value = true;
  newContentBelow.value = false;
  el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
}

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

function toolArtifacts(result: unknown): ArtifactItem[] {
  const found: ArtifactItem[] = [];
  const seen = new Set<unknown>();
  const visit = (value: unknown, depth: number) => {
    if (depth > 5 || !value || typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    const record = value as Record<string, unknown>;
    if (
      typeof record.path === "string"
      && typeof record.name === "string"
      && typeof record.mimeType === "string"
      && (record.path.startsWith("browser/") || record.path.startsWith("computer/") || record.source === "agent_browser")
    ) {
      found.push({
        path: record.path,
        name: record.name,
        mimeType: record.mimeType,
      });
    }
    for (const child of Object.values(record)) visit(child, depth + 1);
  };
  visit(result, 0);
  return found.filter((item, index) =>
    found.findIndex((candidate) => candidate.path === item.path) === index,
  );
}

const queuedMessages = computed(() => agent.queuedMessagesFor(props.sessionId));
const hasComposerContent = computed(() =>
  Boolean(input.value.trim() || selectedSkills.value.length || attachedFiles.value.length || attachedImages.value.length),
);

watch(
  () => queuedMessages.value.length,
  () => {
    if (followLiveOutput.value) nextTick(scrollToBottom);
    else newContentBelow.value = true;
  },
);

function send() {
  const text = promptEditorRef.value?.getUserText() ?? input.value;
  const skills = selectedSkills.value;
  const files = attachedFiles.value;
  const images = attachedImages.value;
  if (!text.trim() && !skills.length && !files.length && !images.length) return;
  const skillSuffix = skills.map((n) => ` /skill:${n}`).join("");
  const tipPrefix = activeTipBody(skills) ?? "";
  const filePrefix = files.length
    ? files
        .map(
          (f) =>
            `\n\`\`\`${f.ext || "text"} title="${f.name}"\n${f.content}\n\`\`\`\n`,
        )
        .join("\n") + "\n"
    : "";
  const imageAttachments = images.length
    ? images.map((img) => ({ name: img.name, mediaType: img.mediaType, data: img.data }))
    : undefined;
  const connectorIds = selectedConnectorTokens.value.map((connector) => connector.id);
  const fullContent = `${tipPrefix}${filePrefix}${text}${skillSuffix}`;
  if (isBusy.value) {
    agent.enqueueMessage(props.sessionId, {
      rawText: text,
      content: fullContent,
      skills: [...skills],
      files: files.map((f) => ({ ...f })),
      images: imageAttachments ? [...imageAttachments] : [],
      connectorIds,
    });
  } else {
    agent.send(props.sessionId, fullContent, imageAttachments, connectorIds);
  }
  input.value = "";
  promptEditorRef.value?.clear();
  selectedSkills.value = [];
  attachedFiles.value = [];
  attachedImages.value = [];
  nextTick(scrollToBottom);
}

function onSteerQueued(id: string) {
  if (agent.steerQueuedMessage(props.sessionId, id)) nextTick(scrollToBottom);
}

function onSendQueuedNow(id: string) {
  if (agent.sendQueuedMessageNow(props.sessionId, id)) nextTick(scrollToBottom);
}

function onEditQueued(id: string) {
  const removed = agent.removeQueuedMessage(props.sessionId, id);
  if (!removed) return;
  input.value = removed.rawText;
  selectedSkills.value = [...removed.skills];
  attachedFiles.value = removed.files.map((f) => ({ ...f }));
  attachedImages.value = removed.images.map((img) => ({
    id: nextComposerTokenId("image"),
    name: img.name,
    mediaType: img.mediaType,
    data: img.data,
    size: Math.ceil(img.data.length * 0.75),
    previewUrl: `data:${img.mediaType};base64,${img.data}`,
  }));
  nextTick(() => {
    promptEditorRef.value?.setText(removed.rawText);
    for (const file of attachedFiles.value) {
      addComposerResource({ resourceId: file.id, kind: "file", label: file.name, icon: "📄", value: "" });
    }
    for (const name of selectedSkills.value) {
      addComposerResource({ resourceId: name, kind: "skill", label: name, icon: "✳", value: "" });
    }
    for (const image of attachedImages.value) {
      addComposerResource({ resourceId: image.id, kind: "image", label: image.name, icon: "🖼️", value: "" });
    }
    promptEditorRef.value?.focus();
  });
}

function onMoveQueued(id: string, direction: "up" | "down") {
  agent.moveQueuedMessage(props.sessionId, id, direction);
}

function onRemoveQueued(id: string) {
  agent.removeQueuedMessage(props.sessionId, id);
}

const welcomeStarters = computed(() => [
  {
    id: "summarize",
    title: t("chat.welcome.starter1Title"),
    desc: t("chat.welcome.starter1Desc"),
    prompt: t("chat.welcome.starter1Prompt"),
  },
  {
    id: "draft",
    title: t("chat.welcome.starter2Title"),
    desc: t("chat.welcome.starter2Desc"),
    prompt: t("chat.welcome.starter2Prompt"),
  },
  {
    id: "analyze",
    title: t("chat.welcome.starter3Title"),
    desc: t("chat.welcome.starter3Desc"),
    prompt: t("chat.welcome.starter3Prompt"),
  },
  {
    id: "diagram",
    title: t("chat.welcome.starter4Title"),
    desc: t("chat.welcome.starter4Desc"),
    prompt: t("chat.welcome.starter4Prompt"),
  },
]);

function applyStarterPrompt(prompt: string) {
  input.value = prompt;
  nextTick(() => {
    promptEditorRef.value?.setText(prompt);
    promptEditorRef.value?.focus();
  });
}

function onSkillSelect(name: string) {
  if (!selectedSkills.value.includes(name)) {
    selectedSkills.value = [...selectedSkills.value, name];
    addComposerResource({ resourceId: name, kind: "skill", label: name, icon: "✳", value: "" });
  }
  composerAddMenuOpen.value = false;
}

function importSkill() {
  composerAddMenuOpen.value = false;
  showImportSkill.value = true;
}

function manageConnectors() {
  composerAddMenuOpen.value = false;
  emit("manage-connectors");
}

const isComposing = ref(false);

function handleKeySend(e: KeyboardEvent) {
  if (e.isComposing || isComposing.value) return;
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    send();
  }
}

// Artifact validation cache (path → validation result)
const artifactValidation = ref<Record<string, ArtifactValidation>>({});

function isAvailableArtifact(item: ArtifactItem): boolean {
  return artifactValidation.value[item.path]?.exists === true;
}

function isMissingArtifact(item: ArtifactItem): boolean {
  const validation = artifactValidation.value[item.path];
  return validation !== undefined && !validation.exists;
}

const mergedMessageSources = computed(() => {
  const persisted = persistedMessages.value.map((m) => ({
    id: m.id,
    role: m.role as "user" | "assistant",
    parts: partsFromPersisted(m.content, m.metadata),
    streaming: false,
    persisted: true,
    createdAt: m.createdAt,
    clientMessageId: typeof m.metadata?.clientMessageId === "string"
      ? m.metadata.clientMessageId
      : undefined,
    metadata: m.metadata,
    failed: false,
    error: undefined as string | undefined,
  }));
  const live = messages.value.map((m) => ({
    id: m.id,
    role: m.role,
    parts: m.parts,
    streaming: m.status === "streaming",
    persisted: false,
    createdAt: m.createdAt,
    clientMessageId: m.role === "user" ? m.id : undefined,
    metadata: m.metadata,
    failed: m.status === "error",
    error: m.error,
  }));
  return mergeChatMessageSources(persisted, live);
});
const tokenUsage = computed(() => summarizeTokenUsage(mergedMessageSources.value));

const allMessages = computed(() => {
  const all = mergedMessageSources.value;
  const latest = all.at(-1);
  const messageSources = isBusy.value && (!latest || latest.role === "user")
    ? [
        ...all,
        {
          id: `pending-assistant:${latest?.id ?? props.sessionId}`,
          role: "assistant" as const,
          parts: [] as MessagePart[],
          streaming: true,
          persisted: false,
          createdAt: agent.runStartedAtFor(props.sessionId) ?? Date.now(),
          metadata: null,
          failed: false,
          error: undefined,
        },
      ]
    : all;
  const decorated = messageSources.map((m, index) => {
    // Extract <artifacts> blocks from assistant text parts
    let artifacts: ArtifactItem[] = [];
    let parts = m.parts;
    if (m.role === "assistant") {
      const newParts: MessagePart[] = [];
      for (const p of parts) {
        if (p.kind === "text") {
          const parsed = parseArtifacts(p.text);
          if (parsed.items.length) {
            artifacts.push(...parsed.items);
            if (parsed.text) newParts.push({ kind: "text", text: parsed.text });
          } else {
            newParts.push(p);
          }
        } else {
          newParts.push(p);
          if (p.kind === "tool_call" && p.result !== undefined) {
            artifacts.push(...toolArtifacts(p.result));
          }
        }
      }
      parts = newParts;
    }
    const citationSource = m.role === "user"
      ? m
      : [...messageSources.slice(0, index)].reverse().find((candidate) => candidate.role === "user");

    return {
      ...m,
      parts,
      artifacts,
      hasNonTextContent: m.role === "assistant"
        && (parts.some((part) => part.kind !== "text") || artifacts.length > 0),
      hasVisibleContent: m.role === "assistant"
        && (parts.some((part) => part.kind === "image" || (part.kind === "text" && part.text.trim().length > 0))
          || artifacts.length > 0),
      kbSearch: kbSearchByMessage.value[m.id] ?? null,
      // Citations resolve against the search attached to this answer's user turn,
      // so older answers keep pointing at their own source files.
      chunkMap: citationSource
        ? buildChunkMap(citationSource.id, citationSource.metadata)
        : {},
    };
  });

  const annotated = annotateChatWorkRuns(decorated, {
    sessionId: props.sessionId,
    isBusy: isBusy.value,
    activeElapsedMs: activeElapsedMs.value,
    kbSearchByMessage: kbSearchByMessage.value,
    outcome: agent.runOutcomeFor(props.sessionId),
    waitingForPermission: Boolean(pendingPermission.value),
  });

  return annotated;
});

// Validate artifact files exist on disk
watch(allMessages, async (msgs) => {
  const items = msgs.flatMap((m) => m.artifacts);
  if (!items.length) return;
  const toValidate = items.filter((i) => !(i.path in artifactValidation.value));
  if (!toValidate.length) return;
  try {
    const results = await api.validateArtifacts(props.projectId, toValidate);
    let hasNewFile = false;
    for (const r of results) {
      artifactValidation.value[r.path] = r;
      if (r.exists) hasNewFile = true;
    }
    if (hasNewFile) {
      agent.fileChangeSeq++;
      agent.lastFileChange = { sessionId: props.sessionId, toolName: "artifact-validation", at: Date.now() };
    }
  } catch {
    // Validation failure is non-fatal — cards still render with default state
  }
}, { deep: true });

function buildChunkMap(
  msgId: string,
  metadata: Record<string, unknown> | null,
): Record<number, KbCitationMeta> {
  // From live kb_search state
  const liveSearch = kbSearchByMessage.value[msgId];
  if (liveSearch?.hits) {
    const map: Record<number, KbCitationMeta> = {};
    liveSearch.hits.forEach((hit: any, index: number) => {
      const localId = index + 1;
      map[localId] = {
        localId,
        chunkId: hit.chunkId,
        kbId: hit.kbId,
        fileId: hit.fileId,
        segmentId: hit.segmentId,
        revision: hit.revision,
        kbName: hit.kbName,
        fileName: hit.fileName,
        titlePath: hit.titlePath,
        pageStart: hit.pageStart,
        pageEnd: hit.pageEnd,
        modality: hit.modality,
        timeStartMs: hit.timeStartMs,
        timeEndMs: hit.timeEndMs,
        content: hit.content,
      };
    });
    return map;
  }
  const meta = getKbSearchMeta(metadata);
  const map: Record<number, KbCitationMeta> = {};
  for (const hit of meta?.hits ?? []) {
    map[hit.localId] = { ...hit };
  }
  return map;
}

const messageLevelErrorCodes = new Set([
  "pi_prompt_failed",
  "pi_prompt_write_failed",
  "pi_model_error",
  "project_workdir_missing",
]);
const sessionErrors = computed(() => {
  const hasFailedUserMessage = messages.value.some((message) => message.role === "user" && message.status === "error");
  return agent.errors.filter((error) =>
    error.sessionId === props.sessionId
      && !(hasFailedUserMessage && messageLevelErrorCodes.has(error.code)),
  );
});
const permissionMessage = computed(() => {
  const pending = pendingPermission.value;
  if (!pending) return "";
  const intent = pending.intent
    ? `\n${t("plugins.permissionIntent", { intent: boundedPermissionText(pending.intent, 180) })}`
    : "";
  const url = pending.context?.url
    ? `\n${t("plugins.permissionUrl", { url: boundedPermissionText(pending.context.url, 300) })}`
    : "";
  const target = pending.context?.target
    ? `\n${t("plugins.permissionTarget", { target: boundedPermissionText(pending.context.target, 180) })}`
    : "";
  const windowId = pending.context?.windowId
    ? `\n${t("plugins.permissionWindow", { windowId: boundedPermissionText(pending.context.windowId, 100) })}`
    : "";
  const files = pending.context?.files?.length
    ? `\n${t("plugins.permissionFiles", {
      files: pending.context.files.slice(0, 8).map((file) => boundedPermissionText(file, 160)).join(", "),
    })}`
    : "";
  const isCoreTool = pending.source === "core_tool" && Boolean(pending.toolName);
  const tool = isCoreTool
    ? t(`plugins.permissionCoreTool.${pending.toolName}`)
    : pending.pluginId ?? pending.toolName ?? pending.source;
  const action = isCoreTool
    ? t(`plugins.permissionCoreAction.${pending.toolName}`)
    : pending.action;
  return `${boundedPermissionText(pending.reason, 400)}\n${t("plugins.permissionAction", {
    tool: boundedPermissionText(tool, 100),
    action: boundedPermissionText(action, 240),
  })}${intent}${url}${target}${windowId}${files}`;
});

function respondToPermission(approved: boolean) {
  const pending = pendingPermission.value;
  if (!pending) return;
  agent.respondToPermission(props.sessionId, pending.requestId, approved);
}

// Label of the tip that will be auto-injected on send when one of the selected
// skills has an entry in SKILL_TIPS. Drives the inline composer banner so the
// user knows the reminder will be attached before they hit send.
const pendingTipLabel = computed(() => {
  const key = activeTipLabel(selectedSkills.value);
  return key ? t(key) : null;
});

const activeRunOutputTokens = computed(() => {
  if (!isBusy.value) return 0;
  const list = mergedMessageSources.value;
  let lastUserIdx = -1;
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i]!.role === "user") {
      lastUserIdx = i;
      break;
    }
  }
  let total = 0;
  for (let i = lastUserIdx + 1; i < list.length; i += 1) {
    const msg = list[i]!;
    if (msg.role !== "assistant") continue;
    const rawUsage = msg.metadata?.usage;
    const reportedOutput = rawUsage && typeof rawUsage === "object" && !Array.isArray(rawUsage)
      ? (rawUsage as Record<string, unknown>).output
      : null;
    if (typeof reportedOutput === "number" && Number.isFinite(reportedOutput) && reportedOutput > 0) {
      total += reportedOutput;
      continue;
    }
    for (const part of msg.parts ?? []) {
      if (part.kind === "text" || part.kind === "thinking") {
        total += estimateStreamTokens(part.text);
      }
    }
  }
  return total;
});

watch(activeRunOutputTokens, (tokens) => {
  if (isBusy.value && tokens > 0 && streamOutputStartedAt.value === null) {
    streamOutputStartedAt.value = Date.now();
  }
});

const activeTokensPerSec = computed(() => {
  if (!isBusy.value || streamOutputStartedAt.value === null) return null;
  return calculateTokensPerSecond(
    activeRunOutputTokens.value,
    Math.max(250, durationClock.value - streamOutputStartedAt.value),
  );
});

const activeComposerStatus = computed(() => {
  if (!isBusy.value) return "";
  if (pendingPermission.value) return t("chat.statusBar.waitingPermission");
  const activeGroup = [...allMessages.value].reverse().find((m) => m.role === "assistant" && m.workGroup)?.workGroup ?? null;
  if (!activeGroup) return t("chat.statusBar.generating");
  const runningStep = [...activeGroup.steps].reverse().find((step) => step.state === "running");
  if (!runningStep) return t("chat.statusBar.generating");
  if (runningStep.kind === "kb_search") return t("chat.statusBar.kbSearching");
  if (runningStep.kind === "thinking") return t("chat.statusBar.thinking");
  if (runningStep.kind === "tool") {
    switch (runningStep.descriptor.verb) {
      case "run":
      case "verify":
        return t("chat.statusBar.runningShell");
      case "read":
        return t("chat.statusBar.reading");
      case "search":
      case "list":
        return t("chat.statusBar.searching");
      case "edit":
      case "create":
      case "delete":
        return t("chat.statusBar.editing");
      case "browser":
        return t("chat.statusBar.browser");
      case "computer":
        return t("chat.statusBar.computer");
      default:
        return t("chat.statusBar.runningTool", { tool: runningStep.descriptor.toolName });
    }
  }
  return t("chat.statusBar.generating");
});

defineExpose({ revealNotificationMessage });
</script>

<template>
  <div class="chat-panel" @click="closeOutlineOnOutsideClick">
    <!-- Error Banner -->
    <div v-if="sessionErrors.length" class="error-banner">
      <div v-for="(err, i) in sessionErrors" :key="i" class="error-item">
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
          <circle cx="7" cy="7" r="6" stroke="currentColor" stroke-width="1.3" />
          <path d="M7 4v3.5M7 9.5v.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
        </svg>
        <span class="error-text">{{ err.message }}</span>
        <button class="error-dismiss" @click="agent.dismissError(agent.errors.indexOf(err))">&times;</button>
      </div>
    </div>

    <!-- Messages wrapper (scroll + button) -->
    <div class="messages-wrap">
      <div
        v-if="userQuestions.length"
        class="outline-entry"
      >
        <button
          class="outline-toggle-btn"
          :class="{ active: showOutline }"
          :title="t('chat.outline')"
          :aria-label="t('chat.outline')"
          :aria-expanded="showOutline"
          aria-controls="conversation-outline-panel"
          @click.stop="showOutline = !showOutline"
        >
          <span class="outline-handle" aria-hidden="true" />
          <span class="outline-toggle-content">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="8" cy="8" r="5.5" stroke="currentColor" stroke-width="1.4" />
              <path d="M8 5v3l2 1.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <span class="outline-toggle-label">{{ t('chat.outline') }}</span>
          </span>
        </button>
      </div>

      <Transition name="outline-slide">
        <aside v-if="showOutline" id="conversation-outline-panel" class="outline-panel">
          <div class="outline-header">
            <span class="outline-title">{{ t('chat.outline') }}</span>
            <button class="outline-close" @click="showOutline = false">
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
              </svg>
            </button>
          </div>
          <div class="outline-timeline">
            <div
              v-for="q in userQuestions"
              :key="q.id"
              class="timeline-node"
              @click="scrollToMessage(q.id)"
            >
              <div class="timeline-dot" />
              <div class="timeline-content">
                <div class="timeline-time" v-if="q.createdAt">
                  {{ formatTime(q.createdAt) }}
                </div>
                <div class="timeline-text">{{ q.text }}</div>
              </div>
            </div>
          </div>
        </aside>
      </Transition>

    <div class="messages" ref="messagesEl" @scroll="onMessagesScroll">
      <div v-if="!allMessages.length && !queuedMessages.length" class="empty-state">
        <div class="welcome-head">
          <div class="empty-icon" aria-hidden="true">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
              <path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2L12 3Z" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" />
            </svg>
          </div>
          <h2 class="welcome-title">{{ t('chat.welcome.title') }}</h2>
          <p class="empty-text">{{ t('chat.welcome.subtitle') }}</p>
        </div>
        <div class="welcome-starters" data-test="chat-welcome-starters">
          <button
            v-for="starter in welcomeStarters"
            :key="starter.id"
            type="button"
            class="starter-card"
            :data-test="`starter-card-${starter.id}`"
            @click="applyStarterPrompt(starter.prompt)"
          >
            <span class="starter-icon" aria-hidden="true">
              <svg v-if="starter.id === 'summarize'" width="17" height="17" viewBox="0 0 20 20" fill="none">
                <path d="M5 3.5h7l3 3v10A1.5 1.5 0 0 1 13.5 18h-8A1.5 1.5 0 0 1 4 16.5v-11A1.5 1.5 0 0 1 5.5 3.5Z" stroke="currentColor" stroke-width="1.5" />
                <path d="M7.5 10h5M7.5 13h3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
              </svg>
              <svg v-else-if="starter.id === 'draft'" width="17" height="17" viewBox="0 0 20 20" fill="none">
                <path d="M13.5 3.5l3 3-9.5 9.5H4v-3l9.5-9.5Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" />
              </svg>
              <svg v-else-if="starter.id === 'analyze'" width="17" height="17" viewBox="0 0 20 20" fill="none">
                <path d="M4 15.5V9M10 15.5V4.5M16 15.5v-4.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
              </svg>
              <svg v-else width="17" height="17" viewBox="0 0 20 20" fill="none">
                <rect x="3" y="4" width="14" height="12" rx="2.5" stroke="currentColor" stroke-width="1.5" />
                <circle cx="7.5" cy="8.5" r="1.4" fill="currentColor" />
                <path d="M4 14l4-4 3 3 2.5-2.5 2.5 2.5" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" />
              </svg>
            </span>
            <span class="starter-copy">
              <span class="starter-title">{{ starter.title }}</span>
              <span class="starter-desc">{{ starter.desc }}</span>
            </span>
          </button>
        </div>
      </div>

      <template v-for="m in allMessages" :key="m.id">
      <div
        v-if="!m.hidden"
        class="msg"
        :data-msg-id="m.id"
        :class="[m.role, {
          streaming: m.streaming,
          continued: !m.showHeader && !m.statusOnly,
          'run-status-only': m.statusOnly,
          revealed: revealedMessageId === m.id,
        }]"
      >
        <WorkGroupBlock
          v-if="m.showWorkGroup && m.workGroup"
          :group="m.workGroup"
          :expanded="isRunExpanded(m.runId)"
          :can-toggle="m.workGroup.steps.length > 0"
          @toggle="toggleRun(m.runId, m.workGroup.steps.length > 0)"
          @expand="expandRun(m.runId)"
          @select-kb-hit="onSelectKbHit(m, $event)"
        />
        <div v-if="!m.statusOnly" class="msg-body">
          <template v-for="(p, pi) in m.parts" :key="pi">
            <!-- Image part — show thumbnail in message bubble -->
            <div v-if="p.kind === 'image'" class="msg-image-wrap">
              <img
                :src="`data:${p.mediaType};base64,${p.data}`"
                :alt="p.name"
                class="msg-image"
                @click="openImagePreview(p)"
              />
            </div>
            <template v-else-if="p.kind === 'text' && m.role === 'user'">
              <template v-for="split in [splitSkillsFromText(p.text)]" :key="0">
                <div v-if="split.tipLabel" class="msg-tip-badge">
                  <svg width="11" height="11" viewBox="0 0 12 12" fill="none">
                    <circle cx="6" cy="6" r="5" stroke="currentColor" stroke-width="1.2" />
                    <path d="M6 5v3M6 3.5v.5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" />
                  </svg>
                  <span>{{ split.tipLabel }}</span>
                </div>
                <div v-if="split.skills.length" class="msg-skill-chips">
                  <span v-for="name in split.skills" :key="name" class="skill-chip static">
                    <svg class="chip-icon" width="11" height="11" viewBox="0 0 12 12" fill="none">
                      <path d="M6 1.2l4.2 2.4v4.8L6 10.8 1.8 8.4V3.6z" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round" />
                      <circle cx="6" cy="6" r="1.4" fill="currentColor" />
                    </svg>
                    <span class="chip-name">{{ name }}</span>
                  </span>
                </div>
                <div v-if="split.files.length" class="msg-file-chips">
                  <span v-for="fname in split.files" :key="fname" class="file-chip static">
                    <svg class="chip-icon" width="11" height="11" viewBox="0 0 12 12" fill="none">
                      <path d="M3 1.5h4L9 3.5v7a1 1 0 01-1 1H3a1 1 0 01-1-1v-8a1 1 0 011-1z" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round" />
                      <path d="M7 1.5v2h2" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round" />
                    </svg>
                    <span class="chip-name">{{ fname }}</span>
                  </span>
                </div>
                <div v-if="split.text" class="msg-content" @click="onMsgContentClick" v-html="renderMarkdown(split.text)"></div>
              </template>
            </template>
            <div v-else-if="p.kind === 'text' && !m.hideActivityText" class="msg-content" @click="onMsgContentClick" @mouseover="onMsgContentMouseOver" @mouseout="onMsgContentMouseOut" v-html="renderKbCitations(renderMarkdown(p.text), m.chunkMap)"></div>
          </template>
          <!-- Artifact cards (files delivered by the agent) -->
          <template v-if="m.artifacts?.length">
            <div v-if="m.artifacts.some(isAvailableArtifact)" class="artifact-cards">
              <ArtifactCard
                v-for="a in m.artifacts.filter(isAvailableArtifact)"
                :key="a.path"
                :project-id="projectId"
                :artifact="a"
                :exists="true"
                :size="artifactValidation[a.path]?.size ?? null"
                @preview="(p) => emit('select-file', p)"
              />
            </div>
            <div v-if="m.artifacts.some(isMissingArtifact)" class="artifact-invalid-list" role="status">
              <div v-for="a in m.artifacts.filter(isMissingArtifact)" :key="a.path" class="artifact-invalid">
                <span class="artifact-invalid-name">{{ a.name }}</span>
                <span>{{ t('artifact.invalidDeclaration') }}</span>
              </div>
            </div>
          </template>
        </div>
        <KbSourcesCard
          v-if="m.role === 'assistant' && !m.statusOnly && m.showMessageActions && !m.streaming && Object.keys(m.chunkMap).length > 0"
          :citations="sortedCitationsFor(m.chunkMap)"
          :active-citation-id="activeCitationId"
          @select="onSelectSourceCardCitation(m, $event)"
        />
        <MessageActionBar
          v-if="m.role === 'assistant' && !m.statusOnly && m.showMessageActions && !m.streaming"
          :copy-text="messagePlainText(m)"
          :copied="copiedMsgId === m.id"
          :created-at="m.createdAt"
          :usage="m.turnUsage"
          :duration-ms="m.turnDurationMs"
          @copy="copyMessage(m)"
        />
        <div
          v-if="m.role === 'user' && !m.statusOnly && m.showMessageActions && !m.streaming"
          class="msg-actions user"
        >
          <button
            v-if="!m.streaming && messagePlainText(m)"
            type="button"
            class="msg-copy-btn"
            :class="{ copied: copiedMsgId === m.id }"
            :title="copiedMsgId === m.id ? t('chat.copied') : t('chat.copy')"
            :aria-label="copiedMsgId === m.id ? t('chat.copied') : t('chat.copy')"
            @click="copyMessage(m)"
          >
            <svg v-if="copiedMsgId === m.id" width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
              <path d="M2.5 7.5 5.5 10.5 11.5 3.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <svg v-else width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
              <rect x="4.5" y="4.5" width="8" height="8" rx="2" stroke="currentColor" stroke-width="1.3" />
              <path d="M9.5 4.5v-1a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v4a2 2 0 0 0 2 2h1" stroke="currentColor" stroke-width="1.3" />
            </svg>
          </button>
          <div
            v-if="m.createdAt && !m.streaming"
            class="msg-time"
            :title="formatTimeFull(m.createdAt)"
          >{{ formatTime(m.createdAt) }}</div>
        </div>
        <div v-if="m.role === 'user' && m.failed" class="message-failure" role="alert">
          <span>{{ m.error && m.error !== 'connection_unavailable' ? m.error : t('chat.messageFailed') }}</span>
          <button type="button" @click="retryUserMessage(m.id)">{{ t('chat.retry') }}</button>
          <button type="button" @click="editFailedMessage(m)">{{ t('chat.editAndResend') }}</button>
        </div>
      </div>
      </template>
      <PendingQueueBubble
        v-for="(q, qi) in queuedMessages"
        :key="q.id"
        :item="q"
        :index="qi"
        :total="queuedMessages.length"
        :is-busy="isBusy"
        @steer="onSteerQueued"
        @send-now="onSendQueuedNow"
        @edit="onEditQueued"
        @move="onMoveQueued"
        @remove="onRemoveQueued"
      />
    </div>

      <Transition name="scroll-btn-fade">
        <button
          v-if="showScrollButton"
          class="scroll-to-bottom-btn"
          :class="{ 'has-new-content': newContentBelow }"
          :title="t('chat.scrollToBottom')"
          :aria-label="newContentBelow ? t('chat.newReply') : t('chat.scrollToBottom')"
          @click="handleClickScrollToBottom"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <path d="M8 3v10M4 9l4 4 4-4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          <span v-if="newContentBelow">{{ t('chat.newReply') }}</span>
        </button>
      </Transition>
    </div>

    <!-- Composer -->
    <div class="composer">
      <ChatKbBanner :session-id="sessionId" />
      <div v-if="pendingTipLabel" class="tip-banner">
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
          <circle cx="6" cy="6" r="5" stroke="currentColor" stroke-width="1.2" />
          <path d="M6 5v3M6 3.5v.5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" />
        </svg>
        <span class="tip-banner-label">{{ pendingTipLabel }}</span>
        <span class="tip-banner-hint">{{ t('chat.tipAutoAttached') }}</span>
      </div>
      <input
        ref="fileInputEl"
        type="file"
        multiple
        class="file-input-hidden"
        :accept="ALL_EXTS_ACCEPT"
        @change="onFilePicked"
      />
      <ComposerStatusBar
        v-if="isBusy"
        :status-text="activeComposerStatus"
        :elapsed-ms="activeElapsedMs ?? 0"
        :tokens-per-sec="activeTokensPerSec"
      />
      <div class="composer-input-wrap">
        <ComposerPromptEditor
          ref="promptEditorRef"
          :placeholder="t('chat.placeholder')"
          @update="input = $event"
          @update-tokens="composerResourceTokens = $event"
          @keydown="handleKeySend"
          @compositionstart="isComposing = true"
          @compositionend="isComposing = false"
          @paste="handlePaste"
          @remove-token="onRemoveComposerToken"
        />
        <div class="composer-footer">
          <div class="composer-add-and-auth">
            <button
              type="button"
              class="composer-add-trigger"
              :aria-label="t('chat.addMenu')"
              :aria-expanded="composerAddMenuOpen"
              aria-haspopup="dialog"
              aria-controls="composer-add-menu"
              @mousedown="promptEditorRef?.saveSelection()"
              @click="composerAddMenuOpen = !composerAddMenuOpen"
            >
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
                <path d="M9 3.5v11M3.5 9h11" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
              </svg>
            </button>
            <div class="authorization-mode-control">
              <button
                ref="authorizationModeTrigger"
                type="button"
                class="authorization-mode-trigger"
                :class="{ 'full-access': sessionAuthorizationMode === 'full_access' }"
                :aria-label="t('chat.authorizationMode.control')"
                :aria-expanded="authorizationModeMenuOpen"
                aria-haspopup="menu"
                :aria-controls="`authorization-mode-menu-${sessionId}`"
                :disabled="authorizationModeUpdating"
                @click="toggleAuthorizationModeMenu"
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M8 1.5 13 3.4v4.1c0 3.1-2 5.5-5 7-3-1.5-5-3.9-5-7V3.4L8 1.5Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" />
                  <path v-if="sessionAuthorizationMode === 'full_access'" d="m5.5 7.8 1.7 1.7 3.4-3.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
                <span>{{ t(`chat.authorizationMode.${sessionAuthorizationMode}`) }}</span>
                <svg class="authorization-mode-chevron" width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                  <path d="m2 3.5 3 3 3-3" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
              </button>
              <div
                v-if="authorizationModeMenuOpen"
                :id="`authorization-mode-menu-${sessionId}`"
                ref="authorizationModeMenu"
                class="authorization-mode-menu"
                role="menu"
                :aria-label="t('chat.authorizationMode.control')"
                @keydown="handleAuthorizationModeMenuKeydown"
              >
                <button
                  v-for="option in authorizationModeOptions"
                  :key="option.mode"
                  type="button"
                  class="authorization-mode-option"
                  :class="{ selected: sessionAuthorizationMode === option.mode, emphasized: option.mode === 'full_access' }"
                  role="menuitemradio"
                  :aria-checked="sessionAuthorizationMode === option.mode"
                  @click="chooseAuthorizationMode(option.mode)"
                >
                  <span class="authorization-mode-option-copy">
                    <span class="authorization-mode-option-label">{{ option.label }}</span>
                    <span class="authorization-mode-option-description">{{ option.description }}</span>
                  </span>
                  <svg v-if="sessionAuthorizationMode === option.mode" width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="m3.5 8.3 2.7 2.7 6.3-6.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
                  </svg>
                </button>
              </div>
            </div>
          </div>
          <div
            v-if="selectedExpertToken || selectedConnectorTokens.length"
            class="composer-selected-resources"
            role="group"
            aria-label="已选择的专家和连接器"
          >
            <span
              v-if="selectedExpertToken"
              class="composer-selected-resource"
              :title="selectedExpertToken.label"
            >
              <ResourceKindIcon kind="expert" :expert-id="selectedExpertToken.resourceId" :name="selectedExpertToken.label" :size="18" />
              <span class="composer-selected-resource-label">{{ selectedExpertToken.label }}</span>
            </span>
            <button
              v-if="selectedConnectorTokens.length"
              type="button"
              class="composer-connector-group"
              :class="{ open: connectorListOpen }"
              :title="selectedConnectorTokens.map((connector) => connector.name).join('、')"
              :aria-label="`已启用连接器：${selectedConnectorTokens.map((connector) => connector.name).join('、')}`"
              :aria-expanded="connectorListOpen"
              aria-haspopup="dialog"
              @click="toggleConnectorList"
            >
              <span
                v-for="connector in visibleConnectorTokens"
                :key="connector.id"
                class="composer-connector-icon"
              ><ConnectorIcon :icon="connector.icon" :builtin-key="connector.builtinKey" :size="18" /></span>
              <span v-if="selectedConnectorTokens.length > visibleConnectorTokens.length" class="composer-connector-count">
                +{{ selectedConnectorTokens.length - visibleConnectorTokens.length }}
              </span>
            </button>
            <div v-if="connectorListOpen" class="composer-connector-popover" role="dialog" aria-label="连接器列表">
              <div v-if="!visibleConnectors.length" class="composer-connector-empty">暂无可用连接器</div>
              <div
                v-for="connector in visibleConnectors"
                :key="connector.id"
                class="composer-connector-popover-item"
              >
                <span class="composer-connector-popover-icon"><ConnectorIcon :icon="connector.icon" :builtin-key="connector.builtinKey" :size="20" /></span>
                <span class="composer-connector-name">{{ connector.name }}</span>
                <NSwitch
                  size="small"
                  :value="connector.enabled"
                  :disabled="isBusy"
                  :aria-label="`启用${connector.name}`"
                  @update:value="toggleSelectedConnector(connector, $event)"
                />
              </div>
              <button
                type="button"
                class="composer-connector-manage"
                @click="connectorListOpen = false; emit('manage-connectors')"
              >
                管理连接器
              </button>
            </div>
          </div>
          <div
            v-if="composerAddMenuOpen"
            id="composer-add-menu"
            class="composer-add-popover"
            role="dialog"
            :aria-label="t('chat.addMenu')"
            @mousedown="promptEditorRef?.saveSelection()"
          >
            <div class="composer-add-heading">{{ t('chat.addMenu') }}</div>
            <ChatCapabilityToolbar
              :menu-layout="true"
              mode="session"
              :session-id="sessionId"
              :project-id="projectId"
              :disabled="isBusy"
              @select-skill="onSkillSelect"
              @resource-selected="addComposerResource"
              @pick-files="triggerFilePick"
              @import-skill="importSkill"
              @manage-connectors="manageConnectors"
            />
          </div>
          <div class="composer-actions">
            <span
              v-if="compaction"
              class="compaction-status"
              :class="compaction.phase"
              :title="compaction.error || t('chat.compactionHint')"
            >
              <span v-if="compaction.phase === 'started'" class="compaction-spinner"></span>
              <span v-else class="compaction-icon">↻</span>
              {{ compactionLabel }}
            </span>
            <NSelect
              v-if="agent.models.length"
              :value="agent.currentModel"
              :options="modelSelectOptions"
              :render-label="renderModelOptionLabel"
              :render-tag="renderSelectedModelLabel"
              :consistent-menu-width="false"
              :menu-props="modelSelectMenuProps"
              placement="top"
              size="small"
              :placeholder="t('model.selectForChat')"
              class="composer-model-select"
              @update:value="agent.switchModel($event, sessionId)"
            />
            <button
              v-if="isBusy && hasComposerContent"
              type="button"
              class="send-btn queue embedded"
              data-test="composer-queue-btn"
              @click="send"
              :title="t('chat.queue.enqueueBtn')"
              :aria-label="t('chat.queue.enqueueBtn')"
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M2.5 4h7.5M2.5 7.5h5.5M2.5 11h4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
                <path d="M12.5 4v5.5a1.5 1.5 0 0 1-1.5 1.5H9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
                <path d="M10.2 9.4 8.6 11l1.6 1.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
              <span class="send-label">{{ t('chat.queue.enqueueBtn') }}</span>
            </button>
            <button
              v-if="isBusy"
              class="send-btn stop embedded"
              @click="agent.interrupt(props.sessionId)"
              :title="t('chat.stop')"
              :aria-label="t('chat.stop')"
            >
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                <rect x="2" y="2" width="10" height="10" rx="1.5" fill="currentColor" />
              </svg>
            </button>
            <button
              v-else
              class="send-btn embedded"
              :disabled="!input.trim() && !selectedSkills.length && !attachedFiles.length && !attachedImages.length"
              @click="send"
              :title="t('chat.send')"
              :aria-label="t('chat.send')"
            >
              <svg width="16" height="16" viewBox="0 0 18 18" fill="none">
                <path
                  d="M2 9l14-7-7 14V9H2z"
                  fill="currentColor"
                />
              </svg>
              <span class="send-label">{{ t('chat.send') }}</span>
            </button>
          </div>
        </div>
      </div>
      <div class="composer-token-usage">
        <TokenUsage :key="sessionId" :usage="tokenUsage" :busy="isBusy" @compact="agent.compact(sessionId)" />
      </div>
      <div v-if="isBusy" class="composer-busy-hint">{{ t('chat.busyDraftHint') }}</div>
    </div>
    <ImportSkillDialog
      data-test="import-skill-dialog"
      :show="showImportSkill"
      @close="showImportSkill = false"
    />
    <ConfirmDialog
      data-test="tool-permission-dialog"
      :show="Boolean(pendingPermission)"
      :title="t('plugins.permissionTitle')"
      :message="permissionMessage"
      :confirm-label="t('plugins.permissionApprove')"
      :cancel-label="t('plugins.permissionDeny')"
      danger
      @confirm="respondToPermission(true)"
      @close="respondToPermission(false)"
    />
    <Teleport to="body">
      <div
        v-if="hoveredCitation"
        class="kb-hover-card"
        role="tooltip"
        :style="{ left: `${hoveredCitation.left}px`, top: `${hoveredCitation.top}px` }"
      >
        <div class="kb-hover-head">
          <span class="kb-hover-num">{{ hoveredCitation.citation.localId }}</span>
          <span class="kb-hover-file truncate">{{ hoveredCitation.citation.fileName }}</span>
        </div>
        <div v-if="hoveredCitation.citation.titlePath" class="kb-hover-path truncate">{{ hoveredCitation.citation.titlePath }}</div>
        <div v-if="citationExcerpt(hoveredCitation.citation)" class="kb-hover-excerpt">{{ citationExcerpt(hoveredCitation.citation) }}</div>
        <div class="kb-hover-foot">{{ t('kb.chat.hover.locateHint') }}</div>
      </div>
      <div v-if="previewImage" class="image-lightbox" @click="closeImagePreview">
        <img :src="`data:${previewImage.mediaType};base64,${previewImage.data}`" :alt="previewImage.name" class="lightbox-img" />
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.chat-panel {
  --chat-content-gutter: clamp(16px, 15%, 280px);
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}

/* ─── Error Banner ─── */

.error-banner {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 14px;
  background: var(--rose-dim);
  border-bottom: 1px solid var(--rose);
}

.error-item {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--rose);
  font-size: 12px;
  line-height: 1.4;
}

.error-text {
  flex: 1;
  min-width: 0;
  word-break: break-word;
}

.error-dismiss {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--rose);
  font-size: 14px;
  cursor: pointer;
  opacity: 0.6;
  transition: opacity var(--transition-fast);
}
.error-dismiss:hover {
  opacity: 1;
  background: rgba(239, 68, 68, 0.15);
}

/* ─── Messages ─── */

.messages-wrap {
  position: relative;
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

.messages {
  flex: 1;
  overflow-y: auto;
  padding: 24px var(--chat-content-gutter) 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* ─── Scroll-to-bottom Button ─── */

.scroll-to-bottom-btn {
  position: absolute;
  right: 24px;
  bottom: 16px;
  width: 36px;
  height: 36px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--border-default);
  border-radius: 50%;
  background: var(--bg-elevated);
  color: var(--text-secondary);
  cursor: pointer;
  box-shadow: var(--shadow-md);
  transition: all var(--transition-fast);
  z-index: 10;
}

.scroll-to-bottom-btn.has-new-content {
  width: auto;
  padding: 0 12px;
  gap: 6px;
  border-radius: 18px;
  color: var(--accent);
  font-size: 11px;
  font-weight: 600;
}

.scroll-to-bottom-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
  box-shadow: var(--shadow-lg);
}

.scroll-btn-fade-enter-active,
.scroll-btn-fade-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.scroll-btn-fade-enter-from,
.scroll-btn-fade-leave-to {
  opacity: 0;
  transform: translateY(8px);
}

/* ─── Empty State ─── */

.empty-state {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 36px 24px 28px;
  gap: 28px;
  text-align: center;
  animation: fadeIn 0.35s var(--ease-out) both;
}

.welcome-head {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.empty-icon {
  display: grid;
  width: 48px;
  height: 48px;
  margin-bottom: 6px;
  place-items: center;
  border-radius: 16px;
  background: var(--accent-dim);
  color: var(--text-accent);
}

.welcome-title {
  font-size: 23px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--text-primary);
}

.empty-text {
  font-size: 14px;
  color: var(--text-secondary);
}

.welcome-starters {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  width: 100%;
  max-width: 600px;
}

.starter-card {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 14px 16px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-lg);
  background: var(--bg-elevated);
  text-align: left;
  cursor: pointer;
  transition: border-color var(--transition-fast), background var(--transition-fast);
}

.starter-card:hover {
  border-color: var(--accent);
  background: var(--accent-dim);
}

.starter-icon {
  display: grid;
  width: 34px;
  height: 34px;
  flex: 0 0 34px;
  place-items: center;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--bg-surface);
  color: var(--text-accent);
}

.starter-copy {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.starter-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--text-primary);
}

.starter-desc {
  font-size: 12px;
  line-height: 1.45;
  color: var(--text-secondary);
}

@media (max-width: 680px) {
  .welcome-starters {
    grid-template-columns: 1fr;
  }
}

/* ─── Message Bubbles ─── */

.msg {
  position: relative;
  max-width: 80%;
  padding: 10px 14px;
  border-radius: var(--radius-lg);
}

.msg.revealed {
  outline: 2px solid color-mix(in srgb, var(--accent) 58%, transparent);
  outline-offset: 7px;
  animation: scheduled-message-reveal 1.8s var(--ease-out) both;
}

@keyframes scheduled-message-reveal {
  0%, 100% { outline-color: color-mix(in srgb, var(--accent) 0%, transparent); }
  18%, 72% { outline-color: color-mix(in srgb, var(--accent) 58%, transparent); }
}

/* User ─ right-aligned column: fixed avatar above, pale-blue bubble below, time under that */
.msg.user {
  align-self: flex-end;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
  padding: 0;
  border: none;
  background: transparent;
  box-shadow: none;
  animation: msgInRight 0.3s var(--ease-out) both;
  /* reserve space for the absolutely-positioned timestamp/copy row floating below the bubble */
  margin-bottom: 28px;
}

.msg.user + .msg.user,
.msg.user + .pending-queue-item {
  margin-top: 4px;
}

/* The bubble itself — very pale blue, snubbed bottom-right tail */
.msg.user .msg-body {
  position: relative;
  background: var(--chat-user-bg);
  border: 1px solid var(--chat-user-border);
  border-radius: 16px;
  border-bottom-right-radius: 5px;
  padding: 10px 15px;
  color: var(--chat-user-text);
  box-shadow: none;
}

/* Assistant replies are document-style content, not chat bubbles. */
.msg.assistant {
  align-self: flex-start;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  width: min(880px, 100%);
  max-width: 100%;
  padding: 4px 0 8px;
  border: none;
  background: transparent;
  box-shadow: none;
  border-radius: 0;
  animation: msgInLeft 0.3s var(--ease-out) both;
  margin-bottom: 6px;
}

.msg.assistant::before {
  display: none;
}

.msg.assistant.continued {
  margin-top: -4px;
}

.msg.assistant.run-status-only {
  margin-bottom: -8px;
  padding-bottom: 0;
  animation: none;
}

.msg.assistant.run-status-only::before {
  display: none;
}

/* chain consecutive assistant rails into a continuous line */
.msg.assistant.continued::before {
  top: 0;
  bottom: 10px;
  opacity: 0.5;
}

@keyframes msgInRight {
  from { opacity: 0; transform: translateX(6px)  translateY(2px); }
  to   { opacity: 1; transform: translateX(0)    translateY(0); }
}

@keyframes msgInLeft {
  from { opacity: 0; transform: translateX(-6px) translateY(2px); }
  to   { opacity: 1; transform: translateX(0)   translateY(0); }
}

/* ─── Message actions row (copy button + timestamp, role-aligned) ─── */

.msg-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 5px;
}

.msg-time {
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 500;
  letter-spacing: 0.04em;
  line-height: 1.2;
  white-space: nowrap;
  opacity: 0.7;
  color: var(--text-secondary);
}

.message-failure {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
  max-width: 520px;
  color: var(--rose);
  font-size: 11px;
}

.message-failure button {
  padding: 2px 7px;
  border: 1px solid color-mix(in srgb, var(--rose) 45%, var(--border-default));
  border-radius: var(--radius-sm);
  background: transparent;
  color: inherit;
  cursor: pointer;
  font: inherit;
}

.message-failure button:hover {
  background: var(--rose-dim);
}

/* User actions float below the bubble, right-aligned to its right edge —
   the bubble shrinks to body width instead of expanding to fit the row. */
.msg.user .msg-actions {
  position: absolute;
  top: 100%;
  right: 0;
  flex-direction: row-reverse;
  margin-top: 6px;
}

/* Copy button: always visible in the message actions row */
.msg-copy-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-faint, var(--text-secondary));
  cursor: pointer;
  opacity: 1;
  transition: opacity var(--transition-fast), color var(--transition-fast), background var(--transition-fast);
}

.msg-copy-btn:focus-visible,
.msg-copy-btn.copied {
  opacity: 1;
}

.msg-copy-btn:hover {
  color: var(--text-secondary);
  background: var(--bg-hover, rgba(128, 128, 128, 0.12));
}

.msg-copy-btn.copied {
  color: var(--accent);
}

/* ─── Artifact Cards ─── */

.artifact-cards {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 10px;
  width: 100%;
  max-width: none;
}

.artifact-invalid-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 10px;
  max-width: 420px;
}

.artifact-invalid {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 6px 10px;
  border: 1px dashed color-mix(in srgb, var(--danger-color) 45%, var(--border-default));
  border-radius: var(--radius-md, 8px);
  color: var(--danger-color);
  font-size: 11px;
}

.artifact-invalid-name {
  overflow: hidden;
  color: var(--text-secondary);
  font-family: var(--font-mono);
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ─── Message Content ─── */

.msg-content {
  font-size: 13.5px;
  line-height: 1.65;
  letter-spacing: 0.005em;
  color: var(--text-primary);
  overflow-wrap: anywhere;
}

.msg.user .msg-content {
  color: var(--chat-user-text);
}

/* ─── Rendered Markdown ─── */

.msg-content :deep(p) {
  margin: 0 0 0.6em;
}
.msg-content :deep(p:last-child),
.msg-content :deep(*:last-child) {
  margin-bottom: 0;
}
.msg-content :deep(*:first-child) {
  margin-top: 0;
}

.msg-content :deep(h1),
.msg-content :deep(h2),
.msg-content :deep(h3),
.msg-content :deep(h4),
.msg-content :deep(h5),
.msg-content :deep(h6) {
  font-family: var(--font-sans);
  font-weight: 600;
  line-height: 1.3;
  color: var(--text-primary);
}
.msg-content :deep(h1) {
  font-size: 1.45em;
  margin: 1.2em 0 0.5em;
  padding-bottom: 0.25em;
  border-bottom: 1px solid var(--border-default);
}
.msg-content :deep(h2) {
  font-size: 1.25em;
  margin: 1.1em 0 0.5em;
  padding-bottom: 0.22em;
  border-bottom: 1px solid var(--border-subtle);
}
.msg-content :deep(h3) { font-size: 1.1em;  margin: 1em 0 0.4em; }
.msg-content :deep(h4) { font-size: 1em;    margin: 0.9em 0 0.4em; }
.msg-content :deep(h5),
.msg-content :deep(h6) {
  font-size: 0.95em;
  margin: 0.8em 0 0.4em;
  color: var(--text-secondary);
}

.msg-content :deep(a) {
  color: var(--accent);
  text-decoration: underline;
  text-underline-offset: 2px;
  text-decoration-color: var(--accent-dim);
  text-decoration-thickness: 1px;
  transition: text-decoration-color var(--transition-fast), color var(--transition-fast);
}
.msg-content :deep(a:hover) {
  text-decoration-color: var(--accent);
  color: var(--accent-hover);
}

.msg-content :deep(strong) { font-weight: 700; color: var(--text-primary); }
.msg-content :deep(em)     { font-style: italic; }
.msg-content :deep(del)    { color: var(--text-muted); }

.msg-content :deep(ul),
.msg-content :deep(ol) {
  margin: 0.3em 0 0.7em;
  padding-left: 1.4em;
}
.msg-content :deep(li) {
  margin: 0.15em 0;
}
.msg-content :deep(li::marker) {
  color: var(--accent);
  font-family: var(--font-mono);
}
.msg-content :deep(li p) { margin: 0 0 0.3em; }

.msg-content :deep(blockquote) {
  margin: 0.4em 0 0.8em;
  padding: 0.2em 0 0.2em 14px;
  border-left: 2px solid var(--accent);
  color: var(--text-secondary);
  font-style: italic;
}
.msg-content :deep(blockquote p) { margin: 0 0 0.3em; }

.msg-content :deep(code) {
  font-family: var(--font-mono);
  font-size: 0.88em;
  padding: 1.5px 5px;
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  border: 1px solid var(--border-subtle);
  color: var(--text-primary);
}

.msg-content :deep(pre) {
  margin: 0.4em 0 0.85em;
  padding: 10px 12px;
  background: var(--bg-void);
  border: 1px solid var(--border-default);
  border-left: 2px solid var(--accent);
  border-radius: var(--radius-sm);
  overflow-x: auto;
  font-size: 12px;
  line-height: 1.5;
}
.msg-content :deep(pre code) {
  background: transparent;
  border: none;
  padding: 0;
  font-size: 12px;
  color: var(--text-primary);
}

/* Code-block copy button — injected by renderMarkdown (wrapCodeBlocks) */
.msg-content :deep(.code-block-wrap) {
  position: relative;
}
.msg-content :deep(.code-block-wrap pre) {
  /* keep original pre styles; already applied to nested pre via selector above */
}
.msg-content :deep(.code-copy-btn) {
  position: absolute;
  top: 6px;
  right: 6px;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-faint, var(--text-secondary));
  cursor: pointer;
  opacity: 0;
  transition: opacity var(--transition-fast), color var(--transition-fast), background var(--transition-fast);
}
.msg-content :deep(.code-block-wrap:hover .code-copy-btn),
.msg-content :deep(.code-copy-btn:focus-visible),
.msg-content :deep(.code-copy-btn.copied) {
  opacity: 1;
}
.msg-content :deep(.code-copy-btn:hover) {
  color: var(--text-secondary);
  background: var(--bg-hover, rgba(128, 128, 128, 0.12));
}
.msg-content :deep(.code-copy-btn.copied) {
  color: var(--accent);
}

.msg-content :deep(.markdown-table-wrap) {
  max-width: 100%;
  margin: 0.4em 0 0.85em;
  overflow-x: auto;
  border-radius: var(--radius-sm);
}

.msg-content :deep(table) {
  border-collapse: collapse;
  width: max-content;
  min-width: 100%;
  margin: 0;
  font-size: 12.5px;
  display: table;
}
.msg-content :deep(thead) {
  display: table-header-group;
}
.msg-content :deep(tbody) {
  display: table-row-group;
}
.msg-content :deep(tr) {
  display: table-row;
}
.msg-content :deep(th),
.msg-content :deep(td) {
  display: table-cell;
  padding: 6px 10px;
  border: 1px solid var(--border-default);
  text-align: left;
  vertical-align: top;
}
.msg-content :deep(th) {
  background: var(--bg-elevated);
  font-weight: 600;
  color: var(--text-primary);
}
.msg-content :deep(td) {
  color: var(--text-secondary);
}

.msg-content :deep(hr) {
  border: none;
  height: 1px;
  margin: 1em 0;
  background: linear-gradient(to right, transparent, var(--border-active) 20%, var(--border-active) 80%, transparent);
}

.msg-content :deep(img) {
  max-width: 100%;
  border-radius: var(--radius-sm);
  vertical-align: middle;
}

/* ─── Message Body (parts) ─── */

.msg-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

/* Assistant messages use a left-aligned flex column, so the body must not
   fall back to its content's max-content width. Keep wide markdown inside the
   message and let its own wrappers provide horizontal scrolling. */
.msg.assistant .msg-body {
  width: 100%;
  min-width: 0;
}

.compaction-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--text-muted);
  font-size: 10px;
  white-space: nowrap;
}

.compaction-status.failed {
  color: var(--error-color, #d45b5b);
}

.compaction-icon {
  color: var(--accent);
  font-size: 12px;
}

.compaction-spinner {
  width: 9px;
  height: 9px;
  border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: compaction-spin 0.8s linear infinite;
}

@keyframes compaction-spin {
  to { transform: rotate(360deg); }
}

/* ─── Composer ─── */

.composer {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px var(--chat-content-gutter) 16px;
  background: var(--bg-surface);
  flex-shrink: 0;
}

.composer-busy-hint {
  margin-top: -4px;
  color: var(--text-muted);
  font-size: 10px;
  line-height: 1.4;
}

.tool-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: auto;
  min-width: 72px;
  height: 28px;
  gap: 5px;
  padding: 0 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition: all var(--transition-fast);
  flex-shrink: 0;
}
.tool-btn-label {
  font-size: 12px;
  white-space: nowrap;
}
.tool-btn:hover {
  color: var(--text-primary);
}

.browser-capability {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 8px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 10px;
  cursor: pointer;
  transition: all var(--transition-fast);
}

.browser-capability:hover:not(:disabled) {
  color: var(--text-primary);
  background: var(--bg-hover);
}

.browser-capability.enabled {
  border-color: color-mix(in srgb, var(--accent) 45%, var(--border-default));
  background: var(--accent-dim);
  color: var(--accent);
}

.browser-capability.error {
  border-color: color-mix(in srgb, var(--rose) 45%, var(--border-default));
  background: var(--rose-dim);
  color: var(--rose);
}

.browser-capability:disabled {
  cursor: not-allowed;
  opacity: 0.65;
}

.browser-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.45;
}

.browser-capability.running .browser-dot {
  opacity: 1;
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 16%, transparent);
}

.browser-spinner {
  width: 10px;
  height: 10px;
  border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent);
  border-top-color: currentColor;
  border-radius: 50%;
  animation: compaction-spin 0.8s linear infinite;
}

.file-input-hidden {
  display: none;
}

.composer-input-wrap {
  position: relative;
  display: flex;
  container-type: inline-size;
  min-width: 0;
  flex-direction: column;
  border: 0;
  border-radius: var(--radius-xl);
  background: var(--bg-surface);
  box-shadow: var(--composer-shadow);
  transition: box-shadow var(--transition-normal);
}

.composer-input-wrap:focus-within {
  box-shadow: var(--composer-focus-shadow);
}

.composer-token-usage {
  display: flex;
  justify-content: flex-end;
  min-height: 16px;
  padding: 0 2px;
}

.composer-footer {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
  padding: 0 8px 7px;
}

.composer-selected-resources {
  position: relative;
  display: flex;
  min-width: 0;
  max-width: min(360px, 34%);
  align-items: center;
  gap: 5px;
  overflow: visible;
}

.composer-selected-resource {
  display: inline-flex;
  min-width: 0;
  height: 27px;
  align-items: center;
  gap: 5px;
  padding: 0 8px;
  border: 1px solid var(--border-subtle);
  border-radius: 14px;
  background: var(--bg-surface);
  color: var(--text-secondary);
  font-size: 12px;
  white-space: nowrap;
}

.composer-selected-resource-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.composer-connector-group {
  display: inline-flex;
  flex: 0 0 auto;
  height: 30px;
  align-items: center;
  padding: 0 7px;
  border: 1px solid transparent;
  border-radius: 16px;
  background: color-mix(in srgb, var(--bg-hover) 70%, var(--bg-surface));
  cursor: pointer;
}

.composer-connector-group:hover,
.composer-connector-group.open,
.composer-connector-group:focus-visible {
  border-color: color-mix(in srgb, var(--accent) 35%, var(--border-default));
  outline: none;
}

.composer-connector-icon {
  display: grid;
  flex: 0 0 24px;
  width: 24px;
  height: 24px;
  place-items: center;
  border: 2px solid var(--bg-surface);
  border-radius: 50%;
  background: var(--bg-surface);
  font-size: 16px;
  line-height: 1;
}

.composer-connector-icon + .composer-connector-icon {
  margin-left: -7px;
}

.composer-connector-count {
  margin-left: 3px;
  color: var(--text-secondary);
  font-size: 11px;
}

.composer-connector-popover {
  position: absolute;
  bottom: calc(100% + 8px);
  left: 0;
  z-index: 31;
  display: grid;
  min-width: 190px;
  max-width: min(320px, 70vw);
  max-height: 240px;
  gap: 2px;
  overflow: auto;
  padding: 6px;
  border: 1px solid var(--border-default);
  border-radius: 12px;
  background: var(--bg-surface);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.16);
}

.composer-connector-popover-item {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 9px;
  padding: 7px 9px;
  overflow: hidden;
  border-radius: 7px;
  color: var(--text-secondary);
  font-size: 13px;
}

.composer-connector-popover-item span:last-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.composer-connector-name {
  flex: 1;
  min-width: 0;
}

.composer-connector-empty {
  padding: 12px 9px;
  color: var(--text-muted);
  font-size: 12px;
  text-align: center;
}

.composer-connector-manage {
  margin-top: 4px;
  padding: 9px 9px 3px;
  border: 0;
  border-top: 1px solid var(--border-subtle);
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.composer-connector-manage:hover,
.composer-connector-manage:focus-visible {
  color: var(--accent);
  outline: none;
}

.composer-connector-popover-icon {
  display: grid;
  flex: 0 0 22px;
  width: 22px;
  height: 22px;
  place-items: center;
  font-size: 16px;
}

@container (max-width: 500px) {
  .composer-footer {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    row-gap: 4px;
  }

  .composer-add-and-auth {
    grid-column: 1;
    justify-self: start;
  }

  .composer-selected-resources {
    grid-column: 1;
    grid-row: 2;
    max-width: 100%;
    padding-left: 36px;
  }

  .composer-actions {
    grid-column: 1;
    grid-row: 3;
    justify-self: end;
    margin-left: 0;
  }
}

.composer-add-and-auth {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 2px;
}

.composer-add-trigger {
  display: grid;
  flex: 0 0 32px;
  width: 32px;
  height: 32px;
  place-items: center;
  border: 1px solid var(--border-default);
  border-radius: 50%;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  transition: color var(--transition-fast), background var(--transition-fast), border-color var(--transition-fast);
}

.composer-add-trigger:hover,
.composer-add-trigger[aria-expanded="true"],
.composer-add-trigger:focus-visible {
  outline: none;
  background: var(--bg-hover);
  color: var(--text-primary);
}

.composer-add-popover {
  box-sizing: border-box;
  position: absolute;
  bottom: calc(100% + 8px);
  left: 0;
  z-index: 30;
  display: flex;
  width: min(460px, 100%);
  max-height: min(60vh, 520px);
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--border-default);
  border-radius: 12px;
  background: color-mix(in srgb, var(--bg-surface) 97%, transparent);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.14);
  backdrop-filter: blur(16px);
}

.composer-add-heading {
  flex: 0 0 auto;
  padding: 10px 14px 8px;
  color: var(--text-muted);
  font-size: 13px;
  font-weight: 600;
  border-bottom: 1px solid var(--border-subtle);
}

.composer-add-popover :deep(.capability-menu) {
  flex: 0 0 auto;
  min-height: 0;
  grid-template-rows: minmax(0, 1fr);
}

.composer-add-popover :deep(.capability-menu-categories) {
  min-height: 0;
  overflow-y: auto;
}

.composer-add-popover :deep(.capability-menu-detail) {
  min-height: 0;
  max-height: none;
  overflow-y: auto;
}

.composer-actions {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 6px;
  margin-left: auto;
}

.authorization-mode-control {
  position: relative;
  display: flex;
  align-items: center;
  z-index: 3;
}

.authorization-mode-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 166px;
  height: 30px;
  padding: 0 10px;
  overflow: hidden;
  border: 1px solid transparent;
  border-radius: 16px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  white-space: nowrap;
  text-overflow: ellipsis;
  cursor: pointer;
  transition: color var(--transition-fast), border-color var(--transition-fast), background var(--transition-fast);
}

.authorization-mode-trigger:hover:not(:disabled),
.authorization-mode-trigger[aria-expanded="true"],
.authorization-mode-trigger:focus-visible {
  border-color: color-mix(in srgb, var(--accent) 45%, var(--border-default));
  color: var(--accent);
  background: var(--accent-dim);
}

.authorization-mode-trigger.full-access {
  border-color: transparent;
  color: var(--orange, #f28b45);
  background: transparent;
}

.authorization-mode-trigger.full-access:hover:not(:disabled),
.authorization-mode-trigger.full-access[aria-expanded="true"],
.authorization-mode-trigger.full-access:focus-visible {
  border-color: color-mix(in srgb, var(--orange, #f28b45) 45%, var(--border-default));
  background: color-mix(in srgb, var(--orange, #f28b45) 10%, var(--bg-surface));
}

.authorization-mode-trigger:disabled {
  cursor: not-allowed;
  opacity: 0.62;
}

.authorization-mode-trigger > span {
  overflow: hidden;
  text-overflow: ellipsis;
}

.authorization-mode-chevron {
  flex: 0 0 auto;
  margin-left: auto;
}

.authorization-mode-menu {
  position: absolute;
  left: 0;
  bottom: 38px;
  display: flex;
  flex-direction: column;
  width: min(340px, calc(100vw - 32px));
  padding: 6px;
  border: 1px solid var(--border-default);
  border-radius: 14px;
  background: color-mix(in srgb, var(--bg-surface) 96%, transparent);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.24);
  backdrop-filter: blur(16px);
}

.authorization-mode-option {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 10px 12px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--text-primary);
  text-align: left;
  cursor: pointer;
}

.authorization-mode-option:hover,
.authorization-mode-option:focus-visible {
  outline: none;
  background: var(--bg-hover);
}

.authorization-mode-option.selected {
  background: var(--accent-dim);
}

.authorization-mode-option.emphasized .authorization-mode-option-label,
.authorization-mode-option.emphasized > svg {
  color: var(--orange, #f28b45);
}

.authorization-mode-option-copy {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 3px;
}

.authorization-mode-option-label {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.35;
}

.authorization-mode-option-description {
  color: var(--text-muted);
  font-size: 11px;
  line-height: 1.4;
}

.composer-model-select {
  width: max-content;
  min-width: 150px;
  max-width: min(280px, 55cqw);
}
.composer-model-select :deep(.n-base-selection) {
  background: var(--bg-surface);
  font-size: 12px;
}
.composer-model-select :deep(.n-base-selection .n-base-selection-label) {
  background: var(--bg-surface);
}
.composer-model-select :deep(.n-base-selection-input) {
  background: transparent;
}

:global(.composer-model-option-label) {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 6px;
}

:global(.composer-model-menu .composer-model-option-label) {
  width: 100%;
}

.composer-model-select :deep(.composer-model-option-label) {
  max-width: 100%;
}

:global(.composer-model-option-name) {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

:global(.composer-model-option-type) {
  flex: 0 0 auto;
  padding: 3px 6px;
  border-radius: 999px;
  background: var(--accent-dim);
  color: var(--accent);
  font-size: 10px;
  line-height: 1;
  white-space: nowrap;
}

/* Embedded send button */
.send-btn.embedded {
  width: auto;
  height: 32px;
  padding: 0 14px;
  gap: 5px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 600;
  z-index: 1;
}
.send-label {
  line-height: 1;
  white-space: nowrap;
}

/* ─── Skill Chips ─── */

.skill-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 2px 0;
}

/* ─── Attached File Chips ─── */

.file-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 2px 0;
}

.file-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 4px 3px 8px;
  border-radius: 999px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-active);
  color: var(--text-secondary);
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.02em;
  line-height: 1.2;
  white-space: nowrap;
}

.chip-meta {
  color: var(--text-muted);
  font-size: 10px;
}

.skill-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 4px 3px 8px;
  border-radius: 999px;
  background: var(--amber-dim);
  border: 1px solid rgba(229, 168, 18, 0.35);
  color: var(--amber);
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.02em;
  line-height: 1.2;
  white-space: nowrap;
}

.skill-chip.static {
  padding-right: 10px;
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

.chip-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: inherit;
  cursor: pointer;
  opacity: 0.55;
  transition: all var(--transition-fast);
  flex-shrink: 0;
}
.chip-remove:hover {
  opacity: 1;
  background: rgba(229, 168, 18, 0.2);
}

/* Chip row above a user message bubble */
.msg-skill-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;
}

.msg-file-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;
}

.file-chip.static {
  padding-right: 10px;
}

/* Badge shown in the user bubble when an auto-injected tip was attached to
   that message. Lets the user see *that* the rule was included without
   having to wade through the full injected code block. */
.msg-tip-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  margin-bottom: 8px;
  border-radius: 999px;
  background: var(--accent-dim);
  border: 1px solid var(--accent);
  color: var(--accent);
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.03em;
}

/* Inline banner above the composer — visible while the user is still typing,
   so they know a tip will be attached to the next send. */
.tip-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-radius: var(--radius-sm);
  background: var(--accent-dim);
  border: 1px dashed var(--accent);
  color: var(--accent);
  font-size: 11px;
}
.tip-banner-label {
  font-family: var(--font-mono);
  font-weight: 600;
}
.tip-banner-hint {
  color: var(--text-muted);
  font-size: 10px;
}

.send-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: var(--radius-md);
  border: none;
  background: var(--accent);
  color: #ffffff;
  cursor: pointer;
  transition: all var(--transition-fast);
  flex-shrink: 0;
}
:global([data-theme="dark"]) .send-btn:not(.stop),
:global([data-theme="gray"]) .send-btn:not(.stop) {
  color: #042f2e;
}
.send-btn:hover:not(:disabled) {
  background: var(--accent-hover);
  box-shadow: var(--shadow-glow);
  transform: translateY(-1px);
}
.send-btn:active:not(:disabled) {
  background: var(--accent-pressed);
  transform: translateY(0);
}
.send-btn:disabled {
  opacity: 0.25;
  cursor: not-allowed;
}

/* Stop state — replaces the send button while the agent is streaming. */
.send-btn.stop {
  background: var(--rose);
  color: #fff;
}
.send-btn.stop:hover {
  background: var(--rose-hover, #e11d48);
  box-shadow: 0 0 0 4px rgba(244, 63, 94, 0.18);
  transform: translateY(-1px);
}
.send-btn.stop:active {
  transform: translateY(0);
}

/* ─── KB Citation Chips ─── */

.msg-content :deep(.kb-citation-chip) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 17px;
  padding: 0 4px;
  margin: 0 2px;
  border: 0;
  border-radius: 5px;
  background: var(--accent-dim);
  color: var(--text-accent);
  font-family: var(--font-sans);
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
  cursor: pointer;
  appearance: none;
  white-space: nowrap;
  vertical-align: 2px;
  transition: background var(--transition-fast), color var(--transition-fast), transform var(--transition-fast);
}
.msg-content :deep(.kb-citation-chip:hover) {
  background: var(--accent);
  color: #ffffff;
  transform: translateY(-0.5px);
}
:global([data-theme="dark"]) .msg-content :deep(.kb-citation-chip:hover),
:global([data-theme="gray"]) .msg-content :deep(.kb-citation-chip:hover) {
  color: #042f2e;
}

:global(.kb-hover-card) {
  position: fixed;
  z-index: 1200;
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 310px;
  padding: 11px 13px;
  border: 1px solid var(--border-default);
  border-radius: 12px;
  background: var(--bg-surface);
  box-shadow: var(--shadow-lg);
  pointer-events: none;
}
:global(.kb-hover-head) {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary);
}
:global(.kb-hover-num) {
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
:global(.kb-hover-file) {
  min-width: 0;
}
:global(.kb-hover-path) {
  font-size: 11.5px;
  color: var(--text-muted);
}
:global(.kb-hover-excerpt) {
  padding: 6px 8px;
  border-left: 2.5px solid var(--accent);
  border-radius: 7px;
  background: var(--bg-elevated);
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--text-secondary);
}
:global(.kb-hover-foot) {
  font-size: 11px;
  font-weight: 500;
  color: var(--text-accent);
}
.msg-content :deep(.kb-citation-chip:focus-visible) {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

/* ─── Image Previews in Composer ─── */

.image-previews {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 4px 0;
}

.image-preview-chip {
  position: relative;
  display: inline-block;
  border-radius: var(--radius-md);
  overflow: hidden;
  border: 1px solid var(--border-active);
  background: var(--bg-elevated);
}

.image-preview-thumb {
  display: block;
  width: 64px;
  height: 64px;
  object-fit: cover;
}

.image-preview-chip .chip-remove {
  position: absolute;
  top: 2px;
  right: 2px;
  width: 16px;
  height: 16px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  border: none;
  border-radius: 50%;
  cursor: pointer;
  padding: 0;
}

/* ─── Images in Message Bubbles ─── */

.msg-image-wrap {
  margin-bottom: 8px;
}

.msg-image {
  max-width: 240px;
  max-height: 240px;
  border-radius: var(--radius-md);
  cursor: pointer;
  object-fit: contain;
  border: 1px solid var(--border-default);
  transition: opacity var(--transition-fast);
}

.msg-image:hover {
  opacity: 0.85;
}

/* ─── Image Lightbox ─── */

.image-lightbox {
  position: fixed;
  inset: 0;
  z-index: 9999;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.8);
  cursor: pointer;
}

.lightbox-img {
  max-width: 90vw;
  max-height: 90vh;
  object-fit: contain;
  border-radius: var(--radius-md);
}
/* ─── Conversation Outline (Timeline) ─── */

.outline-toggle-btn {
  width: 28px;
  height: 96px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 0;
  border: 1px solid color-mix(in srgb, var(--primary-color) 28%, var(--border-default));
  border-right: none;
  border-radius: 10px 0 0 10px;
  background: color-mix(in srgb, var(--bg-surface) 90%, transparent);
  color: var(--text-secondary);
  cursor: pointer;
  position: relative;
  box-shadow: -4px 0 18px color-mix(in srgb, var(--primary-color) 8%, transparent), var(--shadow-sm);
  backdrop-filter: blur(10px);
  overflow: hidden;
  transition: width var(--transition-normal), color var(--transition-fast),
    background var(--transition-fast), border-color var(--transition-fast);
}
.outline-entry {
  position: absolute;
  top: 50%;
  right: 0;
  z-index: 10;
  width: 40px;
  height: 104px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  transform: translateY(-50%);
}
.outline-entry:hover .outline-toggle-btn,
.outline-toggle-btn:focus-visible,
.outline-toggle-btn.active {
  color: var(--text-primary);
  background: color-mix(in srgb, var(--primary-color) 8%, var(--bg-surface));
}
.outline-entry:hover .outline-toggle-btn,
.outline-toggle-btn:focus-visible,
.outline-toggle-btn.active {
  border-color: color-mix(in srgb, var(--primary-color) 62%, var(--border-default));
  box-shadow: -6px 0 22px color-mix(in srgb, var(--primary-color) 14%, transparent), var(--shadow-sm);
}
.outline-toggle-btn:focus-visible {
  outline: 2px solid var(--primary-color);
  outline-offset: -2px;
}
.outline-toggle-content {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  opacity: 1;
  transition: opacity var(--transition-fast);
}
.outline-toggle-content svg {
  position: static;
  flex-shrink: 0;
}
.outline-toggle-label {
  color: currentColor;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.25;
  letter-spacing: 0.18em;
  white-space: nowrap;
  writing-mode: vertical-rl;
  text-orientation: upright;
}
.outline-handle {
  display: none;
}
.outline-toggle-btn.active {
  color: var(--primary-color);
}

.outline-panel {
  position: absolute;
  top: 0;
  right: 0;
  height: 100%;
  z-index: 9;
  display: flex;
  flex-direction: column;
  width: min(320px, 88vw);
  max-width: none;
  background: rgba(var(--bg-deep-rgb), 0.92);
  backdrop-filter: blur(12px);
  border-left: 1px solid var(--border-default);
  box-shadow: -18px 0 42px rgba(0, 0, 0, 0.18);
  overflow: hidden;
}

.outline-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border-default);
  flex-shrink: 0;
}

.outline-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.outline-close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.outline-close:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.outline-timeline {
  flex: 1;
  overflow-y: auto;
  padding: 12px 16px 12px 20px;
  position: relative;
}
.outline-timeline::before {
  content: "";
  position: absolute;
  left: 26px;
  top: 20px;
  bottom: 20px;
  width: 1px;
  background: var(--border-default);
}

.timeline-node {
  position: relative;
  padding: 8px 0 8px 20px;
  cursor: pointer;
  transition: all var(--transition-fast);
}
.timeline-node:hover {
  background: var(--bg-hover);
  border-radius: var(--radius-sm);
}

.timeline-dot {
  position: absolute;
  left: 2px;
  top: 14px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--primary-color);
  border: 2px solid var(--bg-deep);
  z-index: 1;
}
.timeline-node:hover .timeline-dot {
  transform: scale(1.3);
  transition: transform var(--transition-fast);
}

.timeline-content {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.timeline-time {
  font-size: 10px;
  color: var(--text-muted);
  font-family: var(--font-mono);
  letter-spacing: 0.02em;
}

.timeline-text {
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.timeline-node:hover .timeline-text {
  color: var(--text-primary);
}

/* Outline slide transition */
.outline-slide-enter-active,
.outline-slide-leave-active {
  transition: transform 0.25s ease, opacity 0.25s ease;
}
.outline-slide-enter-from,
.outline-slide-leave-to {
  transform: translateX(100%);
  opacity: 0;
}

</style>
