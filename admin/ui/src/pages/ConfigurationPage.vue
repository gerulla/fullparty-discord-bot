<script setup lang="ts">
import {
  Activity,
  Clock3,
  History,
  RotateCcw,
  Save,
  SlidersHorizontal,
} from "@lucide/vue";
import { computed, onMounted, onUnmounted, ref } from "vue";
import type {
  OperationalChange,
  OperationalConfiguration,
  OperationalDiagnostics,
  OperationalField,
  OperationalOverrides,
  OperationalPreview,
  OperationalValues,
} from "../../../src/shared/contracts.js";
import { useDashboardContext } from "../composables/dashboardContext.js";
import { formatDateTime, formatNumber } from "../lib/formatters.js";

type NumericField = Exclude<OperationalField, "logLevel">;
const numericFields = [
  {
    key: "dmLimit",
    name: "DMs per user",
    unit: "messages",
    step: 1,
    factor: 1,
    min: 1,
    max: 5,
  },
  {
    key: "dmWindowMs",
    name: "DM cooldown",
    unit: "seconds",
    step: 1,
    factor: 1_000,
    min: 5,
    max: 3_600,
  },
  {
    key: "automationConcurrency",
    name: "Automation concurrency",
    unit: "jobs",
    step: 1,
    factor: 1,
    min: 1,
    max: 3,
  },
  {
    key: "memberCacheRefreshMs",
    name: "Member cache refresh interval",
    unit: "hours",
    step: 1,
    factor: 3_600_000,
    min: 1,
    max: 72,
  },
] as const satisfies readonly {
  key: NumericField;
  name: string;
  unit: string;
  step: number;
  factor: number;
  min: number;
  max: number;
}[];
const labels: Record<OperationalField, string> = {
  logLevel: "Log level",
  dmLimit: "DMs per user",
  dmWindowMs: "DM cooldown",
  automationConcurrency: "Automation concurrency",
  memberCacheRefreshMs: "Member cache refresh interval",
};
const checkNames = {
  discord: "Discord gateway",
  fullparty: "FullParty website",
  guild_cache: "Guild member cache",
  automation_queue: "Automation queue",
} as const;
const { api } = useDashboardContext();
const configuration = ref<OperationalConfiguration | null>(null);
const draft = ref<OperationalOverrides>({});
const baseVersion = ref(0);
const baseValues = ref<OperationalOverrides>({});
const diagnostics = ref<OperationalDiagnostics | null>(null);
const minutes = ref<5 | 15 | 30>(15);
const confirmed = ref<{ change: OperationalChange; preview: OperationalPreview } | null>(
  null,
);
const dialog = ref<HTMLDialogElement | null>(null);
const loading = ref(true);
const busy = ref(false);
const diagnosing = ref(false);
const error = ref("");
const dialogError = ref("");
const checksError = ref("");
const notice = ref("");
const fields = Object.keys(labels) as OperationalField[];
const dirty = computed(() =>
  fields.some((key) => draft.value[key] !== baseValues.value[key]),
);
const stale = computed(
  () => configuration.value !== null && baseVersion.value !== configuration.value.version,
);
const pendingRestart = computed(
  () => configuration.value?.pending.filter((key) => key !== "logLevel") ?? [],
);
let timer: ReturnType<typeof setInterval> | undefined;
let reading = false;
let generation = 0;
const requestScope = new AbortController();

function accept(snapshot: OperationalConfiguration, replaceDraft: boolean): void {
  configuration.value = snapshot;
  if (replaceDraft || !dirty.value) {
    baseVersion.value = snapshot.version;
    baseValues.value = { ...snapshot.values };
    draft.value = { ...snapshot.values };
  }
}

async function load(reportErrors: boolean): Promise<void> {
  if (reading || busy.value) return;
  reading = true;
  const prior = generation;
  try {
    const response = await api.getConfiguration(requestScope.signal);
    if (prior === generation) {
      accept(response.data, false);
      if (reportErrors) error.value = "";
    }
  } catch (issue) {
    if (reportErrors && !requestScope.signal.aborted)
      error.value = message(issue, "Configuration is unavailable.");
  } finally {
    reading = false;
    loading.value = false;
  }
}

onMounted(() => {
  void load(true);
  timer = setInterval(() => {
    if (document.visibilityState === "visible") void load(false);
  }, 4_000);
});
onUnmounted(() => {
  requestScope.abort();
  clearInterval(timer);
});

function changeNumeric(field: (typeof numericFields)[number], text: string): void {
  if (text.trim() === "") delete draft.value[field.key];
  else draft.value[field.key] = Number(text) * field.factor;
}

function inputValue(field: (typeof numericFields)[number]): string | number {
  const value = draft.value[field.key];
  return value === undefined ? "" : value / field.factor;
}

function valueLabel(
  key: OperationalField,
  value: OperationalValues[OperationalField] | null | undefined,
): string {
  if (value === undefined || value === null) return "Unknown";
  if (typeof value !== "number") return value.toUpperCase();
  const field = numericFields.find((entry) => entry.key === key);
  if (!field) return formatNumber(value);
  const amount = value / field.factor;
  const unit = amount === 1 ? field.unit.slice(0, -1) : field.unit;
  return `${formatNumber(amount)} ${unit}`;
}

function bytes(value: number | null): string {
  if (value === null) return "Unknown";
  for (const [unit, divisor] of [
    ["GiB", 2 ** 30],
    ["MiB", 2 ** 20],
    ["KiB", 2 ** 10],
  ] as const) {
    if (value >= divisor)
      return `${formatNumber(Math.round((value / divisor) * 10) / 10)} ${unit}`;
  }
  return `${formatNumber(value)} B`;
}

function message(issue: unknown, fallback: string): string {
  return issue instanceof Error ? issue.message : fallback;
}

async function review(change: OperationalChange["change"]): Promise<void> {
  if (busy.value || !configuration.value || stale.value) return;
  busy.value = true;
  error.value = "";
  notice.value = "";
  const request = { expectedVersion: baseVersion.value, change };
  try {
    const { data } = await api.previewConfiguration(request);
    if (!data.comparison.length) {
      notice.value = "No settings would change.";
      return;
    }
    confirmed.value = { change: request, preview: data };
    dialogError.value = "";
    dialog.value?.showModal();
  } catch (issue) {
    error.value = message(issue, "Unable to preview these changes.");
  } finally {
    busy.value = false;
  }
}

async function apply(): Promise<void> {
  if (!confirmed.value || busy.value) return;
  busy.value = true;
  generation++;
  dialogError.value = "";
  try {
    const { data } = await api.applyConfiguration(confirmed.value.change);
    accept(data, true);
    notice.value = pendingRestart.value.length
      ? "Saved. Worker changes are staged for the next bot restart."
      : "Configuration saved.";
    dialog.value?.close();
  } catch (issue) {
    dialogError.value = message(issue, "Unable to save these changes.");
  } finally {
    busy.value = false;
  }
}

async function debug(action: "start" | "stop"): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  generation++;
  error.value = "";
  notice.value = "";
  try {
    const { data } = await api.updateDebug(
      action === "start" ? { action, minutes: minutes.value } : { action },
    );
    accept(data, false);
    notice.value =
      action === "start" ? "Temporary debug requested." : "Temporary debug stopped.";
  } catch (issue) {
    error.value = message(issue, "Unable to update temporary debug logging.");
  } finally {
    busy.value = false;
  }
}

async function runDiagnostics(): Promise<void> {
  if (diagnosing.value) return;
  diagnosing.value = true;
  checksError.value = "";
  try {
    diagnostics.value = (await api.runConfigurationDiagnostics()).data;
  } catch (issue) {
    checksError.value = message(issue, "Diagnostics are unavailable.");
  } finally {
    diagnosing.value = false;
  }
}
</script>

<template>
  <div class="section-grid">
    <p v-if="error" class="error-message" role="alert">{{ error }}</p>
    <p v-if="notice" class="supporting-text" role="status">{{ notice }}</p>
    <p v-if="loading && !configuration" class="empty-state" aria-busy="true">
      Loading configuration…
    </p>
    <button
      v-else-if="!configuration"
      type="button"
      class="inline-button"
      @click="load(true)"
    >
      Retry
    </button>
    <template v-else>
      <section class="panel">
        <div class="panel-heading">
          <div class="heading-with-icon">
            <SlidersHorizontal :size="18" />
            <h2>Runtime policy</h2>
          </div>
          <span
            class="runtime-pill"
            :data-state="configuration.botOnline ? 'online' : 'offline'"
            ><i aria-hidden="true"></i
            >{{ configuration.botOnline ? "Bot online" : "Bot offline" }}</span
          >
        </div>
        <p v-if="!configuration.runtime" class="supporting-text">
          The bot has not reported its host defaults yet.
        </p>
        <p v-else-if="!configuration.botOnline" class="supporting-text">
          Showing values from the last bot startup,
          {{ formatDateTime(configuration.runtime.observedAt) }}.
        </p>
        <p v-if="pendingRestart.length" class="config-notice" role="status">
          Restart required: {{ pendingRestart.map((key) => labels[key]).join(", ") }}.
          <a href="/admin/system">Open System</a>
        </p>
        <p v-if="configuration.ignoredOverrides.length" class="config-notice">
          Host limits now override:
          {{ configuration.ignoredOverrides.map((key) => labels[key]).join(", ") }}.
        </p>
        <div v-if="stale" class="config-notice">
          <span>Another operator saved a newer revision.</span>
          <button
            type="button"
            class="inline-button"
            @click="accept(configuration, true)"
          >
            Load latest revision
          </button>
        </div>
        <form
          v-if="configuration.runtime"
          class="config-form"
          @submit.prevent="review({ action: 'save', values: { ...draft } })"
        >
          <div class="config-grid config-columns" aria-hidden="true">
            <span>Setting</span><span>Host default</span><span>Running</span
            ><span>Override</span>
          </div>
          <div class="config-grid config-rule">
            <label for="operational-log"
              >Log level <span class="config-mode">Live</span></label
            >
            <div class="config-observed">
              <span>Host default</span
              >{{ valueLabel("logLevel", configuration.runtime.host.defaults.logLevel) }}
            </div>
            <div class="config-observed">
              <span>Running</span
              >{{ valueLabel("logLevel", configuration.runtime.active.logLevel)
              }}<small v-if="configuration.pending.includes('logLevel')"
                >Applying
                {{ valueLabel("logLevel", configuration.planned?.logLevel) }}</small
              >
            </div>
            <select
              id="operational-log"
              v-model="draft.logLevel"
              :disabled="busy || stale"
            >
              <option :value="undefined">Use host default</option>
              <option value="info">Info</option>
              <option value="warn">Warning</option>
              <option value="error">Error</option>
            </select>
          </div>
          <div
            v-for="field in numericFields"
            :key="field.key"
            class="config-grid config-rule"
          >
            <label :for="`operational-${field.key}`"
              >{{ field.name }} <span class="config-mode">Restart</span></label
            >
            <div class="config-observed">
              <span>Host default</span
              >{{ valueLabel(field.key, configuration.runtime.host.defaults[field.key]) }}
            </div>
            <div class="config-observed">
              <span>Running</span
              >{{ valueLabel(field.key, configuration.runtime.active[field.key])
              }}<small v-if="configuration.pending.includes(field.key)"
                >Next:
                {{ valueLabel(field.key, configuration.planned?.[field.key]) }}</small
              >
            </div>
            <div class="config-override">
              <input
                :id="`operational-${field.key}`"
                type="number"
                placeholder="Use host default"
                :disabled="busy || stale"
                :min="field.min"
                :max="field.max"
                :step="field.step"
                :value="inputValue(field)"
                @input="changeNumeric(field, ($event.target as HTMLInputElement).value)"
              />
              <span v-if="draft[field.key] !== undefined">{{ field.unit }}</span>
            </div>
          </div>
          <div class="button-row config-actions">
            <button
              type="button"
              class="inline-button"
              :disabled="busy || stale || !Object.keys(configuration.values).length"
              @click="review({ action: 'reset' })"
            >
              <RotateCcw :size="15" /> Use host defaults
            </button>
            <button
              type="submit"
              class="primary-button"
              :disabled="busy || stale || !dirty"
            >
              <Save :size="15" /> Review changes
            </button>
          </div>
        </form>
      </section>

      <section class="panel">
        <div class="panel-heading">
          <div class="heading-with-icon">
            <Clock3 :size="18" />
            <h2>Temporary debug logging</h2>
          </div>
        </div>
        <p v-if="configuration.requestedDebugUntil" class="supporting-text">
          {{
            configuration.runtime?.debugUntil === configuration.requestedDebugUntil &&
            configuration.botOnline
              ? "Active until"
              : "Requested until"
          }}
          {{ formatDateTime(configuration.requestedDebugUntil) }}.
        </p>
        <p v-else class="supporting-text">
          Off. The bot returns to its configured log level when the window expires.
        </p>
        <div class="config-debug-controls">
          <button
            v-if="configuration.requestedDebugUntil"
            type="button"
            class="inline-button"
            :disabled="busy"
            @click="debug('stop')"
          >
            Stop debug logging
          </button>
          <template v-else>
            <label for="debug-duration">Duration</label>
            <select id="debug-duration" v-model="minutes">
              <option :value="5">5 minutes</option>
              <option :value="15">15 minutes</option>
              <option :value="30">30 minutes</option>
            </select>
            <button
              type="button"
              class="inline-button"
              :disabled="busy || !configuration.botOnline"
              @click="debug('start')"
            >
              Enable debug logging
            </button>
          </template>
        </div>
      </section>

      <section class="panel">
        <div class="panel-heading">
          <div class="heading-with-icon">
            <Activity :size="18" />
            <h2>Diagnostics</h2>
          </div>
          <button
            type="button"
            class="inline-button"
            :disabled="diagnosing"
            @click="runDiagnostics"
          >
            {{ diagnosing ? "Checking…" : "Run checks" }}
          </button>
        </div>
        <p v-if="checksError" class="error-message" role="alert">{{ checksError }}</p>
        <template v-if="diagnostics">
          <ul class="config-checks" aria-label="Diagnostic results">
            <li v-for="check in diagnostics.checks" :key="check.key">
              <strong>{{ checkNames[check.key] }}</strong>
              <span
                class="runtime-pill"
                :data-state="
                  check.status === 'ok'
                    ? 'online'
                    : check.status === 'warning'
                      ? 'starting'
                      : check.status === 'failed'
                        ? 'offline'
                        : 'unknown'
                "
                >{{ check.status === "ok" ? "OK" : check.status }}</span
              >
              <span
                >{{ check.detail }}
                <span v-if="check.latencyMs !== null"
                  >{{ formatNumber(check.latencyMs) }} ms</span
                ></span
              >
            </li>
          </ul>
          <p class="supporting-text">
            Checked {{ formatDateTime(diagnostics.checkedAt) }}.
          </p>
        </template>
        <p v-else class="empty-state">No checks run in this session.</p>
        <p class="supporting-text">
          <a href="/admin/servers">Server permission checks</a> ·
          <a href="/admin/messaging">DM queue age and delivery</a>
        </p>
      </section>

      <section class="panel">
        <div class="panel-heading">
          <h2>Log storage</h2>
          <a href="/admin/console">Open Console</a>
        </div>
        <dl class="compact-details detail-band">
          <div>
            <dt>Retention</dt>
            <dd>{{ configuration.storage.retentionDays }} days</dd>
          </div>
          <div>
            <dt>Archived logs</dt>
            <dd>{{ bytes(configuration.storage.archiveBytes) }}</dd>
          </div>
          <div>
            <dt>Daily files</dt>
            <dd>{{ configuration.storage.archiveFiles ?? "Unknown" }}</dd>
          </div>
          <div>
            <dt>Free on log volume</dt>
            <dd>{{ bytes(configuration.storage.volumeFreeBytes) }}</dd>
          </div>
        </dl>
      </section>

      <section v-if="configuration.runtime" class="panel">
        <div class="panel-heading"><h2>Host credentials</h2></div>
        <dl class="compact-details detail-band">
          <div>
            <dt>Discord bot</dt>
            <dd>
              {{
                configuration.runtime.host.credentials.discord
                  ? "Configured"
                  : "Not configured"
              }}
            </dd>
          </div>
          <div>
            <dt>FullParty API</dt>
            <dd>
              {{
                configuration.runtime.host.credentials.fullPartyApi
                  ? "Configured"
                  : "Not configured"
              }}
            </dd>
          </div>
          <div>
            <dt>Webhook signature</dt>
            <dd>
              {{
                configuration.runtime.host.credentials.webhookSignature
                  ? "Configured"
                  : "Not configured"
              }}
            </dd>
          </div>
          <div>
            <dt>Root Discord MFA</dt>
            <dd>
              {{
                configuration.runtime.host.credentials.rootMfa
                  ? "Configured"
                  : "Not configured"
              }}
            </dd>
          </div>
        </dl>
      </section>

      <section class="panel">
        <div class="panel-heading">
          <div class="heading-with-icon">
            <History :size="18" />
            <h2>Revision history</h2>
          </div>
        </div>
        <p v-if="!configuration.history.length" class="empty-state">
          No overrides have been saved.
        </p>
        <ul v-else class="config-history">
          <li v-for="revision in configuration.history" :key="revision.id">
            <div>
              <strong>Revision {{ revision.id }}</strong> ·
              <span class="capitalize">{{ revision.action }}</span
              ><span v-if="revision.restoredFrom !== null">
                from {{ revision.restoredFrom }}</span
              >
              <div class="supporting-text">
                {{ revision.author }} · {{ formatDateTime(revision.at) }}
              </div>
            </div>
            <span v-if="revision.id === configuration.version" class="config-mode"
              >Current</span
            >
            <button
              v-else
              type="button"
              class="inline-button"
              :disabled="busy || stale"
              @click="review({ action: 'restore', revision: revision.id })"
            >
              <History :size="15" /> Review restore
            </button>
          </li>
        </ul>
      </section>
    </template>

    <dialog
      ref="dialog"
      class="confirm-dialog"
      @cancel.prevent="!busy && dialog?.close()"
    >
      <h2>Review configuration changes</h2>
      <ul v-if="confirmed" class="config-comparison">
        <li v-for="item in confirmed.preview.comparison" :key="item.key">
          <strong>{{ labels[item.key] }}</strong>
          <span
            >{{ valueLabel(item.key, item.previous) }} →
            {{ valueLabel(item.key, item.next)
            }}<span v-if="confirmed.preview.values[item.key] === undefined">
              (host default)</span
            ></span
          >
          <small>{{ item.mode === "live" ? "Applies live" : "Next bot restart" }}</small>
        </li>
      </ul>
      <p v-if="dialogError" class="error-message" role="alert">{{ dialogError }}</p>
      <div class="button-row">
        <button
          type="button"
          class="inline-button"
          :disabled="busy"
          @click="dialog?.close()"
        >
          Cancel
        </button>
        <button type="button" class="primary-button" :disabled="busy" @click="apply">
          <Save :size="15" /> Save configuration
        </button>
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.config-form {
  margin-top: 16px;
}
.config-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) minmax(0, 0.8fr) minmax(0, 0.8fr) minmax(0, 1fr);
  align-items: center;
  gap: 12px;
}
.config-columns {
  color: var(--soft);
  font-size: 12px;
  font-weight: 650;
  padding-bottom: 8px;
}
.config-rule {
  border-top: 1px solid var(--line);
  padding: 12px 0;
}
.config-rule > label {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px 8px;
  font-weight: 650;
}
.config-mode {
  color: var(--soft);
  font-size: 11px;
  font-weight: 650;
  padding: 1px 5px;
  background: var(--subtle);
  border-radius: 4px;
  white-space: nowrap;
}
.config-observed {
  font-variant-numeric: tabular-nums;
  min-width: 0;
}
.config-observed > small {
  display: block;
  color: var(--amber);
}
.config-observed > span {
  display: none;
}
.config-override {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.config-override > span {
  font-size: 12px;
  color: var(--soft);
}
.config-rule input,
.config-rule select,
.config-debug-controls select {
  min-width: 0;
  min-height: 34px;
  padding: 5px 8px;
  border: 1px solid var(--line);
  border-radius: 5px;
  color: var(--ink);
  background: var(--surface);
}
.config-rule input {
  width: 100%;
}
.config-actions {
  border-top: 1px solid var(--line);
  padding-top: 12px;
  flex-wrap: wrap;
}
.config-notice {
  margin-top: 8px;
  padding: 8px 10px;
  background: var(--amber-soft);
  color: var(--amber);
  border-radius: 4px;
}
.config-notice .inline-button {
  margin-left: 8px;
}
.config-debug-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
}
.config-debug-controls select {
  width: auto;
}
.config-checks,
.config-history,
.config-comparison {
  list-style: none;
  padding: 0;
  margin: 0;
}
.config-checks > li {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 105px minmax(0, 2fr);
  align-items: center;
  gap: 10px;
  border-top: 1px solid var(--line);
  padding: 10px 0;
}
.config-checks .runtime-pill {
  justify-self: start;
  text-transform: capitalize;
}
.config-history > li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border-top: 1px solid var(--line);
  padding: 10px 0;
}
.config-comparison > li {
  border-top: 1px solid var(--line);
  display: grid;
  gap: 3px;
  padding: 8px 0;
}
.config-comparison small {
  color: var(--soft);
}
@media (max-width: 760px) {
  .config-columns {
    display: none;
  }
  .config-rule {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 7px 12px;
  }
  .config-rule > label,
  .config-rule > select,
  .config-override {
    grid-column: 1 / -1;
  }
  .config-observed > span {
    display: block;
    color: var(--soft);
    font-size: 11px;
  }
  .config-checks > li {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 5px;
  }
  .config-checks > li > :last-child {
    grid-column: 1 / -1;
  }
}
</style>
