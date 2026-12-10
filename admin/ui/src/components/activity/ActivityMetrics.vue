<script setup lang="ts">
import { computed, ref, watch } from "vue";
import ApexChart from "../../lib/operationsChart.js";
import type { ActivitySection } from "../../lib/activity.js";
import { useDashboardContext } from "../../composables/dashboardContext.js";
import {
  formatCheckName,
  formatDateTime,
  formatNumber,
  capitalize,
} from "../../lib/formatters.js";

const props = defineProps<{ section: ActivitySection }>();
const {
  dashboard,
  totals,
  healthIssues,
  eventOptions,
  eventSeries,
  notificationOptions,
  notificationSeries,
  donutOptions,
  dmStatusSeries,
  automationOptions,
  automationSeries,
  api,
  navigate,
  refreshVersion,
} = useDashboardContext();
const queue = ref<Awaited<ReturnType<typeof api.getDmQueueOverview>>["data"] | null>(
  null,
);
const queueError = ref("");
const cards = computed(() => {
  const data = totals.value;
  const dm = queue.value;
  if (props.section === "events")
    return [
      { label: "Webhook requests", count: data?.events24h, subtitle: "Last 24 hours" },
      {
        label: "Rejected or failed",
        count: data?.eventsFailed24h,
        subtitle: "Webhook request outcomes",
      },
      {
        label: "Command executions",
        count: data?.commandsUsed24h,
        subtitle: `${formatNumber(data?.commandsFailed24h ?? 0)} failed`,
      },
    ];
  if (props.section === "messaging")
    return [
      {
        label: "DMs sent",
        count: data?.dmsSent24h,
        subtitle: `${formatNumber(data?.dmsFailed24h ?? 0)} failed attempts · 24h`,
      },
      {
        label: "Server messages sent",
        count: data?.guildMessagesSent24h,
        subtitle: `${formatNumber(data?.guildMessagesFailed24h ?? 0)} failed · 24h`,
      },
      {
        label: "Persisted DM queue",
        count: dm?.awaiting,
        subtitle: dm ? `${formatNumber(dm.retrying)} retries scheduled` : "Unavailable",
      },
      { label: "Unconfirmed DMs", count: dm?.unknown24h, subtitle: "Last 24 hours" },
    ];
  if (props.section === "automation")
    return [
      {
        label: "Automation results",
        count: data?.automationRuns24h,
        subtitle: "Last 24 hours",
      },
      {
        label: "Partial or failed",
        count: data?.automationFailures24h,
        subtitle: "Last 24 hours",
      },
      {
        label: "Waiting jobs",
        count:
          dashboard.value?.queue.guildAutomation.jobsByStatus.queued ??
          (dashboard.value ? 0 : undefined),
        subtitle: "Persisted guild queue",
      },
      {
        label: "Processing jobs",
        count:
          dashboard.value?.queue.guildAutomation.jobsByStatus.processing ??
          (dashboard.value ? 0 : undefined),
        subtitle: "Persisted guild queue",
      },
    ];
  return [
    { label: "Recorded failures", count: data?.failures24h, subtitle: "Last 24 hours" },
    {
      label: "Health-impacting failures",
      count: data?.healthFailures24h,
      subtitle: "Last 24 hours",
    },
    {
      label: "Active health findings",
      count: dashboard.value ? healthIssues.value.length : undefined,
      subtitle: "Latest health snapshot",
    },
  ];
});
watch(
  () => [props.section, refreshVersion.value],
  (_, __, onCleanup) => {
    if (props.section !== "messaging") return;
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    queueError.value = "";
    void api
      .getDmQueueOverview(controller.signal)
      .then(({ data }) => {
        if (!controller.signal.aborted) queue.value = data;
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted)
          queueError.value =
            failure instanceof Error ? failure.message : "DM queue unavailable.";
      });
  },
  { immediate: true },
);
</script>

<template>
  <section class="activity-metrics" aria-label="Activity summary">
    <dl class="stat-grid">
      <div v-for="card in cards" :key="card.label" class="stat-card">
        <dt>{{ card.label }}</dt>
        <dd>
          <strong>{{
            card.count === undefined ? "Unknown" : formatNumber(card.count)
          }}</strong>
        </dd>
        <small>{{ card.subtitle }}</small>
      </div>
    </dl>
    <p v-if="section === 'messaging' && queue?.oldestAt" class="supporting-text">
      Oldest waiting DM: {{ formatDateTime(queue.oldestAt) }}
    </p>
    <p v-if="section === 'messaging' && queueError" class="error-message" role="alert">
      {{ queueError }}
    </p>
    <details
      v-if="section === 'failures' && healthIssues.length"
      class="workspace-band inline-disclosure"
    >
      <summary>Active health findings</summary>
      <ul class="finding-list">
        <li v-for="finding in healthIssues" :key="finding.check">
          <span class="status-chip" :class="finding.status">{{
            capitalize(finding.status)
          }}</span>
          <div>
            <strong>{{ formatCheckName(finding.check) }}</strong>
            <p>{{ finding.reason }}</p>
          </div>
          <small v-if="finding.occurredAt">{{
            formatDateTime(finding.occurredAt)
          }}</small>
        </li>
      </ul>
    </details>
    <details v-else-if="section !== 'failures'" class="workspace-band inline-disclosure">
      <summary>
        {{ section === "automation" ? "Daily automation trend" : "Activity breakdown" }}
      </summary>
      <div v-if="section === 'events'" class="activity-chart-grid">
        <div>
          <h3>Webhook types · 24h</h3>
          <ApexChart
            height="250"
            type="bar"
            :options="eventOptions"
            :series="eventSeries"
          />
        </div>
        <div>
          <h3>Notification types · 24h</h3>
          <ApexChart
            height="250"
            type="bar"
            :options="notificationOptions"
            :series="notificationSeries"
          />
        </div>
      </div>
      <div v-else-if="section === 'messaging'">
        <h3>DM attempt outcomes · 24h</h3>
        <ApexChart
          v-if="dmStatusSeries.some((n) => n > 0)"
          height="240"
          type="donut"
          :options="donutOptions"
          :series="dmStatusSeries"
        />
        <p v-else class="workspace-empty">No DM attempts recorded in this window.</p>
      </div>
      <ApexChart
        v-else
        height="255"
        type="bar"
        :options="automationOptions"
        :series="automationSeries"
      />
    </details>
    <button
      v-if="section === 'failures' && healthIssues.length"
      class="text-button"
      type="button"
      @click="navigate('system')"
    >
      View system status
    </button>
  </section>
</template>
