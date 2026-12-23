<script setup lang="ts">
import { ArrowDown, FileJson, Pause, Play, Search, X } from "@lucide/vue";
import { reactive, ref, watch } from "vue";
import ActivityPayloadPanel from "../components/activity/ActivityPayloadPanel.vue";
import { useDashboardContext } from "../composables/dashboardContext.js";
import { formatLogTime, formatNumber, humanizeKey } from "../lib/formatters.js";

const {
  runtimeLogs,
  retentionDays,
  isLogLoading,
  logErrorMessage,
  logMode,
  logMissed,
  olderCursor,
  logFilters,
  applyLogFilters,
  activeSearch,
  browseOlderLogs,
  pauseLogs,
  resumeLogs,
} = useDashboardContext();
const draft = reactive({ ...logFilters.value });
const expanded = ref("");
const selectedTrace = ref("");
watch(
  activeSearch,
  (value) => {
    const params = new URLSearchParams(value);
    if (!value) return;
    Object.assign(draft, {
      q: params.get("q")?.slice(0, 120) ?? "",
      from: params.get("from") ?? "",
      through: params.get("through") ?? "",
      level: params.get("level") ?? "",
      guild: params.get("guild") ?? "",
    });
    applyLogFilters(draft);
  },
  { immediate: true },
);
</script>

<template>
  <section class="console-layout" aria-label="Retained bot logs">
    <header class="console-head">
      <div>
        <h2>Bot process</h2>
        <p>
          {{ retentionDays }}-day history <span aria-hidden="true">·</span> Newest first
        </p>
      </div>
      <div class="button-row">
        <span
          class="runtime-pill"
          :data-state="
            logErrorMessage ? 'unknown' : logMode === 'live' ? 'online' : 'starting'
          "
        >
          <i aria-hidden="true"></i
          >{{
            logErrorMessage
              ? "Unavailable"
              : logMode === "live"
                ? "Following"
                : logMode === "paused"
                  ? "Paused"
                  : "History"
          }}
        </span>
        <button
          v-if="logMode === 'live'"
          class="inline-button"
          type="button"
          @click="pauseLogs"
        >
          <Pause :size="16" /> Pause
        </button>
        <button v-else class="inline-button" type="button" @click="resumeLogs">
          <Play :size="16" /> Follow live
        </button>
      </div>
    </header>
    <form class="console-filters" @submit.prevent="applyLogFilters(draft)">
      <label
        >Search logs<input
          v-model="draft.q"
          type="search"
          maxlength="120"
          placeholder="Message or request ID"
      /></label>
      <label
        >Level<select v-model="draft.level">
          <option value="">All levels</option>
          <option value="error">Error</option>
          <option value="warn">Warning</option>
          <option value="info">Info</option>
          <option value="log">Log</option>
          <option value="debug">Debug</option>
        </select></label
      >
      <label
        >Server ID<input
          v-model="draft.guild"
          inputmode="numeric"
          pattern="[1-9][0-9]{16,19}"
      /></label>
      <label
        >From (UTC)<input
          v-model="draft.from"
          type="date"
          :max="draft.through || undefined"
      /></label>
      <label
        >Through (UTC)<input
          v-model="draft.through"
          type="date"
          :min="draft.from || undefined"
      /></label>
      <button class="inline-button" type="submit"><Search :size="16" /> Filter</button>
    </form>
    <p v-if="logErrorMessage" class="error-message" role="alert">{{ logErrorMessage }}</p>
    <p v-if="logMissed" class="console-notice" role="status">
      More entries arrived than fit in the live view. Browse older entries to review them.
    </p>
    <div
      class="log-stream console-output"
      role="region"
      aria-label="Console entries"
      tabindex="0"
    >
      <p v-if="runtimeLogs.length === 0" class="console-empty" role="status">
        {{ isLogLoading ? "Loading retained logs..." : "No logs match these filters." }}
      </p>
      <article v-for="entry in runtimeLogs" :key="entry.id" class="console-entry">
        <div class="log-row" :class="entry.level">
          <time :datetime="entry.timestamp">{{ formatLogTime(entry.timestamp) }}</time>
          <span>{{ entry.level.toUpperCase() }}</span>
          <button
            v-if="Object.keys(entry.context).length"
            class="console-message"
            type="button"
            :aria-expanded="expanded === entry.id"
            @click="expanded = expanded === entry.id ? '' : entry.id"
          >
            {{ entry.message }}
          </button>
          <code v-else>{{ entry.message }}</code>
        </div>
        <template v-if="entry.id === expanded">
          <dl class="console-context compact-details">
            <div v-for="(value, key) in entry.context" :key="key">
              <dt>{{ humanizeKey(key) }}</dt>
              <dd>{{ value }}</dd>
            </div>
          </dl>
          <button
            v-if="entry.context.traceId"
            type="button"
            class="inline-button"
            @click="selectedTrace = entry.context.traceId"
          >
            <FileJson :size="15" /> View trace payloads
          </button>
        </template>
      </article>
    </div>
    <footer class="console-foot">
      <span>{{ formatNumber(runtimeLogs.length) }} entries shown</span>
      <button
        class="inline-button"
        type="button"
        :disabled="!olderCursor || isLogLoading"
        @click="browseOlderLogs"
      >
        <ArrowDown :size="16" /> Older entries
      </button>
    </footer>
    <div v-if="selectedTrace">
      <div class="panel-heading">
        <span class="mono">{{ selectedTrace }}</span>
        <button
          type="button"
          class="inline-button"
          aria-label="Close trace payloads"
          @click="selectedTrace = ''"
        >
          <X :size="15" />
        </button>
      </div>
      <ActivityPayloadPanel :key="selectedTrace" :trace="selectedTrace" />
    </div>
  </section>
</template>
