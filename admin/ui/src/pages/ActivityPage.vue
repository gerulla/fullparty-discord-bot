<script setup lang="ts">
import { ChevronLeft, ChevronRight, Search } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import type {
  ActivityKind,
  ActivityPage,
  ActivityQuery,
  ActivityRow,
} from "../../../src/shared/contracts.js";
import {
  activityKindSchema,
  activityQuerySchema,
  activityWindowSchema,
  adminDiscordIdSchema,
} from "../../../src/shared/schemas.js";
import ActivityMetrics from "../components/activity/ActivityMetrics.vue";
import ActivityRecordDetail from "../components/activity/ActivityRecordDetail.vue";
import { useDashboardContext } from "../composables/dashboardContext.js";
import {
  activityHref,
  activityLabels,
  activityQuery,
  activitySections,
  activityStatuses,
  activityStatus,
  activityTitle,
  activityTone,
} from "../lib/activity.js";
import { formatDateTime, formatNumber } from "../lib/formatters.js";

const {
  api,
  activeSection,
  activeDetail,
  activeSearch,
  describeError,
  navigate,
  refreshVersion,
  setQuery,
} = useDashboardContext();
const section = computed(() => {
  const key = activeSection.value;
  return key === "messaging" || key === "automation" || key === "failures"
    ? key
    : "events";
});
const tabs = computed<readonly ActivityKind[]>(() => activitySections[section.value]);
const params = computed(() => new URLSearchParams(activeSearch.value));
const kind = computed<ActivityKind>(() => {
  const selected = activityKindSchema.safeParse(params.value.get("kind"));
  if (selected.success && tabs.value.includes(selected.data)) return selected.data;
  return tabs.value[0] ?? "events";
});
const query = computed<ActivityQuery>(() => {
  const result = activityQuerySchema.safeParse(Object.fromEntries(params.value));
  return result.success ? result.data : activityQuerySchema.parse({});
});
const detailId = computed(() =>
  /^[1-9]\d{0,14}$/u.test(activeDetail.value) ? Number(activeDetail.value) : null,
);
const canFilterGuild = computed(() => kind.value !== "dms" && kind.value !== "dm-queue");
const results = ref<ActivityPage | null>(null);
const scope = ref<ActivityKind | null>(null);
const loading = ref(false);
const error = ref("");
const q = ref("");
const guildId = ref("");
const guildError = ref("");

function configureQuery(
  patch: Partial<Record<keyof ActivityQuery, string | undefined>>,
  replace = false,
  paginating = false,
): void {
  const url = new URLSearchParams(params.value);
  if (!paginating) {
    url.delete("before");
    url.delete("after");
  }
  for (const [field, value] of Object.entries(patch)) {
    if (value) url.set(field, value);
    else url.delete(field);
  }
  setQuery(url, replace);
}
function openTab(event: MouseEvent, tab: ActivityKind): void {
  if (!plainClick(event)) return;
  event.preventDefault();
  const url = activityQuery(tab, { window: query.value.window });
  if (query.value.guild && tab !== "dms" && tab !== "dm-queue")
    url.set("guild", query.value.guild);
  navigate(section.value, undefined, url);
}
function plainClick(event: MouseEvent): boolean {
  return (
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    !event.altKey &&
    event.button === 0
  );
}
function showDetail(event: MouseEvent, row: ActivityRow): void {
  if (!plainClick(event)) return;
  event.preventDefault();
  const url = new URLSearchParams(params.value);
  url.set("kind", row.kind);
  navigate(section.value, String(row.id), url);
}
function filterGuild(): void {
  const value = guildId.value.trim();
  if (value && !adminDiscordIdSchema.safeParse(value).success) {
    guildError.value = "Enter a Discord server ID.";
    return;
  }
  guildError.value = "";
  configureQuery({ guild: value });
}
function selectFilter(
  field: "status" | "window" | "type" | "impact",
  event: Event,
): void {
  if (event.target instanceof HTMLSelectElement)
    configureQuery({ [field]: event.target.value });
}
watch(
  query,
  (value) => {
    q.value = value.q;
    guildId.value = value.guild ?? "";
  },
  { immediate: true },
);
watch(q, (value, _, onCleanup) => {
  if (value.trim() === query.value.q) return;
  const timer = setTimeout(() => configureQuery({ q: value.trim() }, true), 250);
  onCleanup(() => clearTimeout(timer));
});
watch(
  [kind, params, detailId, refreshVersion],
  ([source, current, id], _, onCleanup) => {
    if (id) return;
    if (scope.value !== source) {
      results.value = null;
      scope.value = source;
    }
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    loading.value = true;
    error.value = "";
    void api
      .getActivity(source, current, controller.signal)
      .then(({ data }) => {
        if (!controller.signal.aborted) results.value = data;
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
  <ActivityRecordDetail
    v-if="detailId"
    :key="`${kind}:${detailId}`"
    :kind="kind"
    :id="detailId"
    :return-search="activeSearch"
  />
  <div v-else class="activity-workspace">
    <ActivityMetrics :section="section" />
    <nav v-if="tabs.length > 1" class="section-tabs" aria-label="Activity sources">
      <a
        v-for="tab in tabs"
        :key="tab"
        :href="activityHref(tab)"
        :aria-current="tab === kind ? 'page' : undefined"
        @click="openTab($event, tab)"
        >{{ activityLabels[tab] }}</a
      >
    </nav>
    <section
      class="activity-explorer"
      :aria-label="activityLabels[kind]"
      :aria-busy="loading"
    >
      <form class="activity-filters" @submit.prevent="filterGuild">
        <label class="activity-search"
          ><span>Search {{ activityLabels[kind].toLowerCase() }}</span>
          <span class="search-input"
            ><Search :size="16" /><input
              v-model="q"
              type="search"
              maxlength="80"
              placeholder="Type, name or error code"
          /></span>
        </label>
        <label
          >Time range
          <select :value="query.window" @change="selectFilter('window', $event)">
            <option
              v-for="window in activityWindowSchema.options"
              :key="window"
              :value="window"
            >
              Last
              {{ window === "24h" ? "24 hours" : window === "7d" ? "7 days" : "30 days" }}
            </option>
          </select>
        </label>
        <label
          >{{ kind === "failures" ? "Severity" : "Outcome" }}
          <select :value="query.status ?? ''" @change="selectFilter('status', $event)">
            <option value="">All</option>
            <option
              v-for="status in activityStatuses[kind]"
              :key="status"
              :value="status"
            >
              {{ activityStatus(status) }}
            </option>
          </select>
        </label>
        <label
          >Type
          <select :value="query.type ?? ''" @change="selectFilter('type', $event)">
            <option value="">All types</option>
            <option
              v-if="query.type && !results?.types.includes(query.type)"
              :value="query.type"
            >
              {{ query.type }}
            </option>
            <option v-for="type in results?.types" :key="type" :value="type">
              {{ activityTitle({ kind, title: type }) }}
            </option>
          </select>
        </label>
        <label v-if="kind === 'failures'"
          >Health impact
          <select :value="query.impact ?? ''" @change="selectFilter('impact', $event)">
            <option value="">All failures</option>
            <option value="health">Affects health</option>
            <option value="non-health">Does not affect health</option>
          </select>
        </label>
        <label v-if="canFilterGuild"
          >Server ID
          <input
            v-model="guildId"
            inputmode="numeric"
            maxlength="20"
            placeholder="All servers"
            @change="filterGuild"
          />
        </label>
      </form>
      <div v-if="query.trace" class="trace-filter">
        <span
          >Trace <code>{{ query.trace }}</code></span
        >
        <button
          type="button"
          class="text-button"
          @click="configureQuery({ trace: undefined })"
        >
          Clear trace
        </button>
      </div>
      <p v-if="guildError || error" role="alert" class="error-message">
        {{ guildError || error }}
      </p>
      <div class="directory-list">
        <div class="activity-row activity-columns" aria-hidden="true">
          <span>Record</span><span>Outcome</span><span>Scope</span><span>When</span
          ><span></span>
        </div>
        <p v-if="loading && !results" class="directory-placeholder" role="status">
          Loading records...
        </p>
        <p v-else-if="results?.rows.length === 0" class="directory-placeholder">
          No records match these filters.
        </p>
        <ul v-if="results?.rows.length">
          <li v-for="row in results.rows" :key="row.id">
            <a
              class="activity-row directory-link"
              :href="activityHref(row.kind, row.id, params)"
              @click="showDetail($event, row)"
            >
              <span class="activity-record-name">
                <strong>{{ activityTitle(row) }}</strong>
                <small v-if="row.subtitle || row.code">{{
                  [row.subtitle, row.code].filter(Boolean).join(" · ")
                }}</small>
              </span>
              <span class="activity-state"
                ><span class="status-chip" :class="activityTone(row.status)">{{
                  activityStatus(row.status)
                }}</span></span
              >
              <span class="activity-scope">{{
                row.guildName ??
                row.guildId ??
                (row.kind === "dms" || row.kind === "dm-queue" ? "Private DM" : "Global")
              }}</span>
              <span class="activity-time">{{ formatDateTime(row.at) }}</span>
              <ChevronRight class="activity-chevron" :size="17" />
            </a>
          </li>
        </ul>
        <nav v-if="results" class="page-controls" aria-label="Activity pages">
          <span role="status">{{ formatNumber(results.total) }} matching records</span>
          <div class="button-row">
            <button
              type="button"
              class="tool-button"
              title="Newer"
              aria-label="Newer records"
              :disabled="loading || !results.after"
              @click="
                configureQuery(
                  { after: results.after ?? undefined, before: undefined },
                  false,
                  true,
                )
              "
            >
              <ChevronLeft :size="17" />
            </button>
            <button
              type="button"
              class="tool-button"
              title="Older"
              aria-label="Older records"
              :disabled="loading || !results.before"
              @click="
                configureQuery(
                  { before: results.before ?? undefined, after: undefined },
                  false,
                  true,
                )
              "
            >
              <ChevronRight :size="17" />
            </button>
          </div>
        </nav>
      </div>
    </section>
  </div>
</template>
