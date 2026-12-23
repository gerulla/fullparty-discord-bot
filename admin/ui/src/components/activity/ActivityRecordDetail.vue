<script setup lang="ts">
import { ArrowLeft, ArrowUpRight, Terminal } from "@lucide/vue";
import { ref, watch } from "vue";
import type {
  ActivityDetail,
  ActivityKind,
  ActivityRow,
} from "../../../../src/shared/contracts.js";
import { useDashboardContext } from "../../composables/dashboardContext.js";
import {
  activityHref,
  activityLabels,
  activityQuery,
  activitySection,
  activityStatus,
  activityTitle,
  activityTone,
} from "../../lib/activity.js";
import { formatDateTime } from "../../lib/formatters.js";
import ActivityPayloadPanel from "./ActivityPayloadPanel.vue";

const props = defineProps<{ kind: ActivityKind; id: number; returnSearch: string }>();
const { api, describeError, navigate, refreshVersion } = useDashboardContext();
const detail = ref<ActivityDetail | null>(null);
const loading = ref(false);
const error = ref("");
const issue = (event: MouseEvent) =>
  !event.ctrlKey &&
  !event.metaKey &&
  !event.shiftKey &&
  !event.altKey &&
  event.button === 0;
const pageDate = (at: string) => at.slice(0, 10);

function openRelated(event: MouseEvent, row: ActivityRow): void {
  if (!issue(event)) return;
  event.preventDefault();
  navigate(activitySection(row.kind), String(row.id), activityQuery(row.kind));
}

function openConsole(event: MouseEvent, row: ActivityRow): void {
  if (!issue(event) || !row.trace) return;
  event.preventDefault();
  navigate(
    "console",
    undefined,
    new URLSearchParams({ q: row.trace, from: pageDate(row.at) }),
  );
}
function goBack(): void {
  navigate(
    activitySection(props.kind),
    undefined,
    new URLSearchParams(props.returnSearch),
  );
}

watch(
  () => [props.kind, props.id, refreshVersion.value],
  (_, __, onCleanup) => {
    if (detail.value?.record.kind !== props.kind || detail.value.record.id !== props.id)
      detail.value = null;
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    loading.value = true;
    error.value = "";
    void api
      .getActivityDetail(props.kind, props.id, controller.signal)
      .then(({ data }) => {
        if (!controller.signal.aborted) detail.value = data;
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) error.value = describeError(failure);
      })
      .finally(() => {
        if (!controller.signal.aborted) loading.value = false;
      });
  },
  { immediate: true },
);
</script>

<template>
  <div class="detail-body" :aria-busy="loading">
    <button class="text-button back-button" type="button" @click="goBack">
      <ArrowLeft :size="16" /> Back to {{ activityLabels[kind].toLowerCase() }}
    </button>
    <p v-if="error" class="error-message" role="alert">{{ error }}</p>
    <p v-if="loading && !detail" class="loading-line" role="status">Loading record...</p>
    <template v-if="detail">
      <section class="workspace-band activity-record">
        <div class="panel-heading">
          <div>
            <p>{{ activityLabels[detail.record.kind] }} #{{ detail.record.id }}</p>
            <h2>{{ activityTitle(detail.record) }}</h2>
          </div>
          <span class="status-chip" :class="activityTone(detail.record.status)">{{
            activityStatus(detail.record.status)
          }}</span>
        </div>
        <p class="activity-summary">{{ detail.summary }}</p>
        <dl class="settings-summary record-facts">
          <div>
            <dt>Recorded at</dt>
            <dd>{{ formatDateTime(detail.record.at) }}</dd>
          </div>
          <div v-if="detail.record.guildId">
            <dt>Discord server</dt>
            <dd>
              <a
                v-if="/^[1-9][0-9]{16,19}$/.test(detail.record.guildId)"
                :href="`/admin/servers/${detail.record.guildId}`"
                >{{ detail.record.guildName ?? detail.record.guildId }}</a
              >
              <span v-else>{{ detail.record.guildName ?? detail.record.guildId }}</span>
            </dd>
          </div>
          <div v-for="fact in detail.facts" :key="fact.label">
            <dt>{{ fact.label }}</dt>
            <dd>{{ fact.value }}</dd>
          </div>
          <div v-if="detail.record.trace">
            <dt>Trace ID</dt>
            <dd class="mono">{{ detail.record.trace }}</dd>
          </div>
        </dl>
        <ul v-if="detail.hints.length" class="activity-hints">
          <li v-for="hint in detail.hints" :key="hint">{{ hint }}</li>
        </ul>
        <p v-for="note in detail.opsNotes" :key="note" class="supporting-text">
          {{ note }}
        </p>
        <a
          v-if="detail.record.trace"
          class="inline-button activity-console-link"
          :href="`/admin/console?q=${detail.record.trace}&from=${pageDate(detail.record.at)}`"
          @click="openConsole($event, detail.record)"
          ><Terminal :size="15" /> View trace in console</a
        >
      </section>
      <ActivityPayloadPanel
        v-if="detail.record.trace"
        :key="detail.record.trace"
        :trace="detail.record.trace"
      />
      <section class="workspace-band">
        <div class="panel-heading"><h2>Related activity</h2></div>
        <p v-if="!detail.related.length" class="workspace-empty">
          No linked activity was recorded.
        </p>
        <ul v-else class="workspace-feed">
          <li v-for="row in detail.related" :key="`${row.kind}:${row.id}`">
            <div>
              <small>{{ activityLabels[row.kind] }} · {{ formatDateTime(row.at) }}</small>
              <a :href="activityHref(row.kind, row.id)" @click="openRelated($event, row)"
                >{{ activityTitle(row) }} <ArrowUpRight :size="13"
              /></a>
              <p v-if="row.code" class="mono">{{ row.code }}</p>
            </div>
            <span class="status-chip" :class="activityTone(row.status)">{{
              activityStatus(row.status)
            }}</span>
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>
