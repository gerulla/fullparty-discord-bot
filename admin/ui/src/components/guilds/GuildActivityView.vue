<script setup lang="ts">
import { computed } from "vue";
import ApexChart from "../../lib/operationsChart.js";
import ActivityLink from "../activity/ActivityLink.vue";
import type { AdminGuildDashboardRecord } from "../../../../src/shared/contracts.js";
import { createDailyTotalsOptions, createSeries } from "../../lib/charts.js";
import {
  capitalize,
  formatDateLabel,
  formatDateTime,
  formatNumber,
  humanizeKey,
} from "../../lib/formatters.js";

const props = defineProps<{
  dashboard: AdminGuildDashboardRecord;
  mode: "summary" | "activity" | "automation";
}>();
const columns = [
  { field: "events", name: "Events" },
  { field: "guildMessages", name: "Messages" },
  { field: "commands", name: "Commands" },
  { field: "automationRuns", name: "Automation" },
  { field: "failures", name: "Health failures" },
] as const;
const buckets = computed(() => props.dashboard.trends.daily7d);
const series = computed(() =>
  columns.map(({ name, field }) => createSeries(name, field, buckets.value)),
);
const options = computed(() =>
  createDailyTotalsOptions(
    buckets.value.map(({ label }) => formatDateLabel(label)),
    "Server activity by day",
  ),
);
const totals = computed(() => {
  const value = props.dashboard.totals;
  return [
    {
      label: "Webhook events",
      value: value.events24h,
      note: `${formatNumber(value.eventFailures24h)} failed`,
    },
    {
      label: "Messages sent",
      value: value.guildMessagesSent24h,
      note: `${formatNumber(value.guildMessageFailures24h)} failed`,
    },
    {
      label: "Commands used",
      value: value.commands24h,
      note: `${formatNumber(value.commandFailures24h)} failed`,
    },
    {
      label: "Automation outcomes",
      value: value.automationRuns24h,
      note: `${formatNumber(value.automationFailures24h)} partial or failed`,
    },
  ];
});

const updates = computed(() => {
  const { recent } = props.dashboard;
  return [
    ...recent.events.map((row) => ({
      key: `event-${row.id}`,
      recordId: row.id,
      kind: "events" as const,
      at: row.occurredAt,
      title: row.eventType,
      type: "Webhook",
      status: row.status,
      detail: row.errorCode,
      context: row.requestId,
    })),
    ...recent.commandUsages.map((row) => ({
      key: `command-${row.id}`,
      recordId: row.id,
      kind: "commands" as const,
      at: row.occurredAt,
      title: `/${row.commandName}`,
      type: "Command",
      status: row.status,
      detail: row.errorCode,
      context: null,
    })),
    ...recent.guildMessages.map((row) => ({
      key: `message-${row.id}`,
      recordId: row.id,
      kind: "guild-messages" as const,
      at: row.occurredAt,
      title: humanizeKey(row.messageType),
      type: "Discord message",
      status: row.status,
      detail: row.errorMessage ?? row.errorCode,
      context: row.channelId,
    })),
    ...recent.failures.map((row) => ({
      key: `failure-${row.id}`,
      recordId: row.id,
      kind: "failures" as const,
      at: row.occurredAt,
      title: humanizeKey(row.action),
      type: row.affectsHealth ? "Health failure" : "Non-health failure",
      status: "failed",
      detail: row.message,
      context: row.errorCode,
    })),
  ].sort((a, b) => b.at.localeCompare(a.at) || a.key.localeCompare(b.key));
});
</script>

<template>
  <div class="detail-body">
    <template v-if="mode !== 'automation'">
      <section class="workspace-band">
        <div class="panel-heading"><h3>Last 24 hours</h3></div>
        <div class="stat-grid">
          <div v-for="total in totals" :key="total.label" class="stat-card">
            <span>{{ total.label }}</span
            ><strong>{{ formatNumber(total.value) }}</strong
            ><small>{{ total.note }}</small>
          </div>
        </div>
      </section>
      <section class="workspace-band">
        <div class="panel-heading">
          <div>
            <h3>Activity by day</h3>
            <p>7 days · UTC</p>
          </div>
        </div>
        <ApexChart type="bar" height="255" :options="options" :series="series" />
        <details class="inline-disclosure">
          <summary>View daily totals</summary>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th v-for="column in columns" :key="column.field" scope="col">
                    {{ column.name }}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="bucket in buckets" :key="bucket.label">
                  <th scope="row">{{ formatDateLabel(bucket.label) }}</th>
                  <td v-for="column in columns" :key="column.field">
                    {{ formatNumber(bucket[column.field]) }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </details>
      </section>
    </template>
    <section v-if="mode === 'activity'" class="workspace-band">
      <div class="panel-heading"><h3>Recent server activity</h3></div>
      <p v-if="!updates.length" class="workspace-empty">
        No activity has been recorded for this server.
      </p>
      <ul v-else class="workspace-feed">
        <li v-for="row in updates" :key="row.key">
          <div>
            <small>{{ row.type }}</small
            ><strong
              ><ActivityLink :kind="row.kind" :record-id="row.recordId">{{
                row.title
              }}</ActivityLink></strong
            >
            <p v-if="row.detail">{{ row.detail }}</p>
            <small v-if="row.context" class="mono">{{ row.context }}</small>
          </div>
          <div>
            <span
              class="status-chip"
              :class="
                row.status === 'failed'
                  ? 'unhealthy'
                  : row.status === 'skipped'
                    ? ''
                    : 'healthy'
              "
              >{{ capitalize(row.status) }}</span
            >
            <small>{{ formatDateTime(row.at) }}</small>
          </div>
        </li>
      </ul>
    </section>
    <section v-else-if="mode === 'automation'" class="workspace-band">
      <div class="panel-heading"><h3>Recent automation jobs</h3></div>
      <p v-if="!dashboard.recent.automationRuns.length" class="workspace-empty">
        No role, nickname, or cleanup jobs have been recorded.
      </p>
      <ul v-else class="workspace-feed">
        <li v-for="run in dashboard.recent.automationRuns" :key="run.id">
          <div>
            <small v-if="run.runId">Run #{{ run.runId }}</small
            ><strong
              ><ActivityLink kind="automation" :record-id="run.id">{{
                humanizeKey(run.automationType)
              }}</ActivityLink></strong
            >
            <p>
              {{ run.successCount }} succeeded / {{ run.failureCount }} failed /
              {{ run.skippedCount }} skipped
            </p>
            <small v-if="run.eventType" class="mono">{{ run.eventType }}</small>
          </div>
          <div>
            <span
              class="status-chip"
              :class="
                run.status === 'completed'
                  ? 'healthy'
                  : run.status === 'failed'
                    ? 'unhealthy'
                    : run.status === 'partial'
                      ? 'degraded'
                      : ''
              "
              >{{ capitalize(run.status) }}</span
            >
            <small>{{ formatDateTime(run.occurredAt) }}</small>
          </div>
        </li>
      </ul>
    </section>
  </div>
</template>
