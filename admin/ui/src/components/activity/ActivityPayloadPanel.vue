<script setup lang="ts">
import { ChevronRight, Copy, FileJson, RefreshCw } from "@lucide/vue";
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import type {
  ActivityPayloadDetail,
  ActivityPayloadSource,
} from "../../../../src/shared/contracts.js";
import { useDashboardContext } from "../../composables/dashboardContext.js";
import { formatDateTime } from "../../lib/formatters.js";

const props = defineProps<{ trace: string }>();
const { api, describeError } = useDashboardContext();
const life = new AbortController();
let viewer: AbortController | undefined;
const captures = ref<Omit<ActivityPayloadDetail, "json">[]>([]);
const selection = ref<ActivityPayloadDetail | null>(null);
const activeId = ref<number | null>(null);
const next = ref<number | null>(null);
const loading = ref(false);
const previewLoading = ref(false);
const listError = ref("");
const previewError = ref("");
const copyStatus = ref("");

const names: Record<ActivityPayloadSource, string> = {
  webhook: "Webhook received",
  webhook_result: "Webhook result",
  interaction: "Discord interaction",
  fullparty_request: "FullParty API request",
  fullparty_response: "FullParty API response",
  automation_input: "Worker input",
  automation_result: "Worker result",
  discord_dm: "Discord DM layout",
  discord_channel: "Discord message layout",
};
const json = computed(() => {
  if (!selection.value) return "";
  const raw = selection.value.json;
  // Avoid expanding unusually large arrays into millions of rendered characters.
  return raw.length > 200_000 ? raw : JSON.stringify(JSON.parse(raw) as unknown, null, 2);
});

async function load(more = false): Promise<void> {
  if (loading.value) return;
  loading.value = true;
  listError.value = "";
  try {
    const { data } = await api.getActivityPayloads(
      props.trace,
      more ? next.value : null,
      life.signal,
    );
    if (life.signal.aborted) return;
    captures.value = more ? [...captures.value, ...data.captures] : data.captures;
    next.value = data.next;
  } catch (error) {
    if (!life.signal.aborted) listError.value = describeError(error);
  } finally {
    loading.value = false;
  }
}

async function select(id: number): Promise<void> {
  viewer?.abort();
  const request = new AbortController();
  viewer = request;
  activeId.value = id;
  selection.value = null;
  previewLoading.value = true;
  previewError.value = "";
  copyStatus.value = "";
  try {
    const { data } = await api.getActivityPayload(props.trace, id, request.signal);
    if (!request.signal.aborted) selection.value = data;
  } catch (error) {
    if (!request.signal.aborted) previewError.value = describeError(error);
  } finally {
    if (!request.signal.aborted) previewLoading.value = false;
  }
}

async function copy(): Promise<void> {
  try {
    await navigator.clipboard.writeText(json.value);
    copyStatus.value = "Copied.";
  } catch {
    copyStatus.value = "Clipboard not available.";
  }
}

onMounted(() => {
  void load();
});
onBeforeUnmount(() => {
  life.abort();
  viewer?.abort();
});
</script>

<template>
  <section class="workspace-band" aria-label="Trace payloads">
    <div class="panel-heading">
      <h2>Trace payloads</h2>
      <button type="button" class="inline-button" :disabled="loading" @click="load()">
        <RefreshCw :size="15" /> Refresh
      </button>
    </div>
    <p v-if="listError" class="error-message" role="alert">{{ listError }}</p>
    <p v-else-if="loading && !captures.length" class="loading-line" role="status">
      Loading captures...
    </p>
    <p v-else-if="!captures.length" class="workspace-empty">
      No payloads were saved for this trace.
    </p>
    <template v-if="captures.length">
      <ul class="trace-captures">
        <li v-for="capture in captures" :key="capture.id">
          <button
            type="button"
            class="trace-capture"
            :aria-pressed="activeId === capture.id"
            @click="select(capture.id)"
          >
            <FileJson :size="17" />
            <span>
              <strong>{{ names[capture.source] }}</strong>
              <small>{{ capture.label }}</small>
            </span>
            <time :datetime="capture.capturedAt">{{
              formatDateTime(capture.capturedAt)
            }}</time>
            <ChevronRight :size="15" />
          </button>
        </li>
      </ul>
      <button
        v-if="next !== null"
        type="button"
        class="inline-button"
        :disabled="loading"
        @click="load(true)"
      >
        Load more
      </button>
    </template>
    <p v-if="previewLoading" class="loading-line" role="status">Loading payload...</p>
    <p v-if="previewError" class="error-message" role="alert">{{ previewError }}</p>
    <div v-if="selection" class="trace-payload-view" aria-label="Saved payload">
      <div class="panel-heading">
        <div>
          <h3>{{ names[selection.source] }}</h3>
          <p>
            {{ selection.truncated ? "Preview only (size limit)" : "Filtered JSON" }} ·
            {{ selection.bytes.toLocaleString() }} bytes
          </p>
        </div>
        <div class="button-row">
          <span v-if="copyStatus" class="supporting-text" role="status">{{
            copyStatus
          }}</span>
          <button type="button" class="inline-button" @click="copy">
            <Copy :size="15" /> Copy JSON
          </button>
        </div>
      </div>
      <pre tabindex="0" aria-label="Payload JSON"><code>{{ json }}</code></pre>
    </div>
  </section>
</template>

<style scoped>
.trace-captures {
  padding: 0;
  margin: 0;
  list-style: none;
}
.trace-capture {
  display: grid;
  grid-template-columns: 17px minmax(0, 1fr) auto 15px;
  gap: 10px;
  align-items: center;
  width: 100%;
  min-height: 48px;
  padding: 8px 10px;
  text-align: left;
  color: inherit;
  background: transparent;
  border: 0;
  border-bottom: 1px solid var(--line);
  cursor: pointer;
}
.trace-capture:hover,
.trace-capture[aria-pressed="true"] {
  background: var(--subtle);
}
.trace-capture[aria-pressed="true"] {
  box-shadow: inset 3px 0 var(--accent);
}
.trace-capture strong,
.trace-capture small {
  display: block;
  overflow-wrap: anywhere;
}
.trace-capture small,
.trace-capture time {
  color: var(--soft);
  font-size: 12px;
}
.trace-payload-view {
  min-width: 0;
  margin-top: 16px;
}
.trace-payload-view pre {
  max-height: 55vh;
  overflow: auto;
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--subtle);
  font-size: 12px;
  line-height: 1.55;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
@media (max-width: 600px) {
  .trace-capture {
    grid-template-columns: 17px minmax(0, 1fr) 15px;
  }
  .trace-capture time {
    grid-column: 2;
    grid-row: 2;
  }
  .trace-capture > svg:last-child {
    grid-column: 3;
    grid-row: 1 / 3;
  }
}
</style>
