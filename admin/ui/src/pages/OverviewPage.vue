<script setup lang="ts">
import { Activity, ArrowUpRight, CircleCheck, TriangleAlert } from "@lucide/vue";
import { computed, ref } from "vue";
import ApexChart from "../lib/operationsChart.js";
import { useDashboardContext } from "../composables/dashboardContext.js";
import { createCartesianOptions, createDailyTotalsOptions } from "../lib/charts.js";
import {
  capitalize,
  formatCheckName,
  formatDateTime,
  formatNumber,
} from "../lib/formatters.js";
import { botStateLabel } from "../lib/system.js";
import { activityQuery, activitySection } from "../lib/activity.js";
import type { ActivityKind } from "../../../src/shared/contracts.js";

const {
  dashboard,
  system,
  healthIssues,
  healthTone,
  statCards,
  activitySeries,
  hourlySeries,
  dailyLabels,
  hourlyLabels,
  navigate,
} = useDashboardContext();
const period = ref<"week" | "day">("week");
const series = computed(() =>
  period.value === "week" ? activitySeries.value : hourlySeries.value,
);
const labels = computed(() =>
  period.value === "week" ? dailyLabels.value : hourlyLabels.value,
);
const options = computed(() =>
  period.value === "week"
    ? createDailyTotalsOptions(labels.value, "")
    : createCartesianOptions(labels.value, ""),
);
const runtimeState = computed(() => system.value?.bot.state ?? "unknown");
const uptime = computed(() => {
  const seconds = dashboard.value?.health.uptime_seconds;
  if (runtimeState.value !== "online" || seconds === undefined) return "Unavailable";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours >= 24
    ? `${String(Math.floor(hours / 24))}d ${String(hours % 24)}h`
    : `${String(hours)}h ${String(minutes)}m`;
});
const ping = computed(() => dashboard.value?.health.checks.discord?.ping_ms);
const metricLinks: readonly (ActivityKind | "servers")[] = [
  "failures",
  "events",
  "dms",
  "guild-messages",
  "commands",
  "jobs",
  "servers",
];
function openMetric(index: number): void {
  const kind = metricLinks[index];
  if (!kind || kind === "servers") {
    navigate("servers");
    return;
  }
  navigate(
    activitySection(kind),
    undefined,
    activityQuery(
      kind,
      kind === "dms" || kind === "guild-messages" ? { status: "sent" } : {},
    ),
  );
}
</script>

<template>
  <div class="section-grid overview">
    <section class="service-summary" aria-label="Bot status">
      <div class="service-summary-title">
        <Activity :size="19" aria-hidden="true" /><strong>Discord bot</strong>
        <span class="runtime-pill" :data-state="runtimeState"
          ><i aria-hidden="true"></i>{{ botStateLabel(runtimeState) }}</span
        >
      </div>
      <dl>
        <div>
          <dt>Health</dt>
          <dd>
            <span class="status-chip" :class="healthTone">{{
              capitalize(healthTone)
            }}</span>
          </dd>
        </div>
        <div>
          <dt>Uptime</dt>
          <dd>{{ uptime }}</dd>
        </div>
        <div>
          <dt>Gateway ping</dt>
          <dd>
            {{
              runtimeState === "online" && typeof ping === "number" && ping >= 0
                ? `${String(ping)} ms`
                : "Unavailable"
            }}
          </dd>
        </div>
      </dl>
      <button class="text-button" type="button" @click="navigate('system')">
        System <ArrowUpRight :size="14" />
      </button>
    </section>

    <section class="stat-grid" aria-label="Operational counts">
      <button
        v-for="(metric, index) in statCards.slice(1)"
        :key="metric.label"
        class="stat-card metric-link"
        type="button"
        @click="openMetric(index + 1)"
      >
        <span>{{ metric.label }}</span>
        <strong>{{
          runtimeState !== "online" && metric.label === "Queue Depth"
            ? "Unavailable"
            : metric.value
        }}</strong>
        <small v-if="runtimeState === 'online' || metric.label !== 'Queue Depth'">{{
          metric.subvalue
        }}</small>
      </button>
    </section>

    <div class="overview-grid">
      <section class="panel activity-panel" aria-labelledby="activity-title">
        <div class="panel-heading">
          <div>
            <h2 id="activity-title">Activity</h2>
            <p>{{ period === "week" ? "Daily totals · UTC" : "Hourly totals · UTC" }}</p>
          </div>
          <div class="segmented-control" aria-label="Activity time range">
            <button
              type="button"
              :aria-pressed="period === 'day'"
              @click="period = 'day'"
            >
              24 hours
            </button>
            <button
              type="button"
              :aria-pressed="period === 'week'"
              @click="period = 'week'"
            >
              7 days
            </button>
          </div>
        </div>
        <ApexChart
          :key="period"
          :height="285"
          :type="period === 'week' ? 'bar' : 'line'"
          :options="options"
          :series="series"
        />
        <details class="json-details">
          <summary>View activity totals</summary>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Period</th>
                  <th v-for="entry in series" :key="entry.name">{{ entry.name }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(label, index) in labels" :key="`${label}-${String(index)}`">
                  <th scope="row">{{ label }}</th>
                  <td v-for="entry in series" :key="entry.name">
                    {{ formatNumber(entry.data[index] ?? 0) }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </details>
      </section>

      <section class="panel incidents-panel">
        <div class="panel-heading">
          <h2>Health checks</h2>
          <span class="status-chip" :class="healthTone">{{
            capitalize(healthTone)
          }}</span>
        </div>
        <p v-if="healthIssues.length === 0" class="health-clear">
          <CircleCheck :size="17" /> No active health issues
        </p>
        <ul v-else class="incident-list">
          <li v-for="issue in healthIssues" :key="issue.check">
            <TriangleAlert :size="16" aria-hidden="true" />
            <div>
              <h3>{{ formatCheckName(issue.check) }}</h3>
              <p>{{ issue.reason }}</p>
              <small v-if="issue.occurredAt">{{
                formatDateTime(issue.occurredAt)
              }}</small>
            </div>
          </li>
        </ul>
        <button
          class="text-button"
          type="button"
          @click="
            navigate(
              'failures',
              undefined,
              activityQuery('failures', { impact: 'health' }),
            )
          "
        >
          View failures <ArrowUpRight :size="14" />
        </button>
      </section>
    </div>
  </div>
</template>
