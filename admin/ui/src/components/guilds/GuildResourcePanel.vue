<script setup lang="ts">
import { Pencil, RefreshCw, ShieldCheck } from "@lucide/vue";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import type {
  GuildResourceSnapshot,
  GuildSettingsChange,
} from "../../../../src/shared/contracts.js";
import { useDashboardContext } from "../../composables/dashboardContext.js";
import { formatDateTime, humanizeKey } from "../../lib/formatters.js";

const props = defineProps<{ guildId: string; mode: "settings" | "permissions" }>();
const emit = defineEmits<{ changed: [] }>();
const { api, describeError, refreshVersion } = useDashboardContext();
const response = ref<Awaited<ReturnType<typeof api.getGuildResources>>["data"] | null>(
  null,
);
const snapshot = computed(() => response.value?.snapshot ?? null);
const draft = ref<GuildResourceSnapshot["settings"] | null>(null);
const dialog = ref<HTMLDialogElement | null>(null);
const loading = ref(false);
const saving = ref(false);
const notice = ref("");
const error = ref("");
const permissionSearch = ref("");
const requestLife = new AbortController();
let refreshAbort: AbortController | undefined;

const settings = [
  { key: "botLogChannelId", label: "Bot log channel", kind: "channel" },
  { key: "runAnnouncementChannelId", label: "Member-facing channel", kind: "channel" },
  { key: "upcomingRaiderRoleId", label: "Template role", kind: "template" },
  { key: "botModeratorRoleId", label: "Moderation role", kind: "moderator" },
  { key: "syncDiscordNamesToFf14", label: "Nickname sync", kind: "boolean" },
  { key: "scheduleMode", label: "Schedule refresh", kind: "value" },
  { key: "scheduleFormat", label: "Schedule format", kind: "value" },
  { key: "scheduleRefreshIntervalDays", label: "Refresh frequency", kind: "days" },
] as const;
const channels = computed(
  () => snapshot.value?.channels.filter((entry) => entry.postChannel) ?? [],
);
const roles = computed(
  () => snapshot.value?.roles.filter((entry) => !entry.everyone) ?? [],
);
const permissions = computed(() => {
  const q = permissionSearch.value.trim().toLocaleLowerCase();
  return {
    channels: (snapshot.value?.channels ?? []).filter(
      (entry) => !q || entry.name.toLocaleLowerCase().includes(q) || entry.id.includes(q),
    ),
    roles: (snapshot.value?.roles ?? []).filter(
      (entry) => !q || entry.name.toLocaleLowerCase().includes(q) || entry.id.includes(q),
    ),
  };
});

type SettingsRow = (typeof settings)[number];
function display(row: SettingsRow, values: GuildResourceSnapshot["settings"]): string {
  if (row.kind === "channel") {
    const id = values[row.key];
    if (!id) return "Not configured";
    const channel = snapshot.value?.channels.find((entry) => entry.id === id);
    return channel ? `#${channel.name}` : `Unavailable channel (${id})`;
  }
  if (row.kind === "template" || row.kind === "moderator") {
    const id = values[row.key];
    if (!id) return "Not configured";
    return (
      roles.value.find((entry) => entry.id === id)?.name ?? `Unavailable role (${id})`
    );
  }
  if (row.kind === "boolean") return values[row.key] ? "Enabled" : "Disabled";
  if (row.kind === "days")
    return values[row.key] === 1
      ? "Daily"
      : values[row.key] === 7
        ? "Weekly"
        : `Every ${values[row.key]} days`;
  return humanizeKey(values[row.key]);
}

const changed = computed(() => {
  const current = snapshot.value?.settings;
  const next = draft.value;
  if (!current || !next) return [];
  return settings.filter((row) => current[row.key] !== next[row.key]);
});

async function load(refresh = false): Promise<void> {
  refreshAbort?.abort();
  const controller = new AbortController();
  refreshAbort = controller;
  loading.value = true;
  error.value = "";
  try {
    const { data } = await api.getGuildResources(
      props.guildId,
      controller.signal,
      refresh,
    );
    if (!controller.signal.aborted) {
      response.value = data;
      draft.value = null;
      if (refresh && data.live) {
        notice.value = `Discord data refreshed ${formatDateTime(data.observedAt)}.`;
        emit("changed");
      }
    }
  } catch (issue) {
    if (!controller.signal.aborted) error.value = describeError(issue);
  } finally {
    if (!controller.signal.aborted) loading.value = false;
  }
}

function edit(): void {
  if (response.value?.live && snapshot.value) {
    draft.value = { ...snapshot.value.settings };
    notice.value = "";
    error.value = "";
  }
}

async function save(): Promise<void> {
  const next = draft.value;
  const current = snapshot.value;
  if (!next || !current || !changed.value.length || saving.value) return;
  saving.value = true;
  error.value = "";
  try {
    const patch = Object.fromEntries(
      changed.value.map(({ key }) => [key, next[key]]),
    ) as GuildSettingsChange["patch"];
    const { data } = await api.saveGuildSettings(
      props.guildId,
      { revision: current.revision, patch, confirm: true },
      requestLife.signal,
    );
    if (requestLife.signal.aborted) return;
    response.value = data;
    draft.value = null;
    dialog.value?.close();
    notice.value = "Guild settings updated.";
    emit("changed");
  } catch (issue) {
    if (!requestLife.signal.aborted) error.value = describeError(issue);
  } finally {
    saving.value = false;
  }
}

watch(
  refreshVersion,
  () => {
    if (!draft.value) void load();
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  requestLife.abort();
  refreshAbort?.abort();
});
</script>

<template>
  <div class="detail-body">
    <p v-if="!snapshot && loading" role="status" class="loading-line">
      Checking server resources...
    </p>
    <p v-if="error" role="alert" class="error-message">{{ error }}</p>
    <p v-if="notice" role="status" class="detail-band">{{ notice }}</p>
    <p v-if="response && !response.live" role="status" class="detail-band">
      {{ response.reason ?? "Live Discord data is unavailable." }}
      <template v-if="response.observedAt">
        Showing saved data from {{ formatDateTime(response.observedAt) }}.</template
      >
    </p>
    <section v-if="mode === 'settings'" class="workspace-band">
      <div class="panel-heading">
        <div>
          <h3>Guild settings</h3>
          <p v-if="snapshot">Last changed {{ formatDateTime(snapshot.updatedAt) }}</p>
        </div>
        <div class="button-row">
          <button
            type="button"
            class="inline-button"
            :disabled="loading || saving"
            @click="load(true)"
          >
            <RefreshCw :size="15" /> Refresh from Discord
          </button>
          <button
            v-if="!draft"
            type="button"
            class="primary-button"
            :disabled="!response?.live || !snapshot || loading"
            @click="edit"
          >
            <Pencil :size="15" /> Edit settings
          </button>
        </div>
      </div>
      <p v-if="!snapshot && !loading" class="workspace-empty">
        No saved resource snapshot for this server.
      </p>
      <form
        v-else-if="draft && snapshot"
        class="guild-settings-form"
        @submit.prevent="dialog?.showModal()"
      >
        <label
          >Bot log channel
          <select v-model="draft.botLogChannelId">
            <option :value="null">Not configured</option>
            <option
              v-if="
                draft.botLogChannelId &&
                !channels.some((item) => item.id === draft?.botLogChannelId)
              "
              :value="draft.botLogChannelId"
              disabled
            >
              Currently unavailable
            </option>
            <option
              v-for="channel in channels"
              :key="channel.id"
              :value="channel.id"
              :disabled="!channel.viewable || !channel.sendable || !channel.canEmbed"
            >
              #{{ channel.name }}
            </option>
          </select>
        </label>
        <label
          >Member-facing channel
          <select v-model="draft.runAnnouncementChannelId">
            <option :value="null">Not configured</option>
            <option
              v-if="
                draft.runAnnouncementChannelId &&
                !channels.some((item) => item.id === draft?.runAnnouncementChannelId)
              "
              :value="draft.runAnnouncementChannelId"
              disabled
            >
              Currently unavailable
            </option>
            <option
              v-for="channel in channels"
              :key="channel.id"
              :value="channel.id"
              :disabled="!channel.viewable || !channel.sendable || !channel.canEmbed"
            >
              #{{ channel.name }}
            </option>
          </select>
        </label>
        <label
          >Template role
          <select v-model="draft.upcomingRaiderRoleId">
            <option :value="null">Not configured</option>
            <option
              v-if="
                draft.upcomingRaiderRoleId &&
                !roles.some((item) => item.id === draft?.upcomingRaiderRoleId)
              "
              :value="draft.upcomingRaiderRoleId"
              disabled
            >
              Currently unavailable
            </option>
            <option
              v-for="role in roles"
              :key="role.id"
              :value="role.id"
              :disabled="!role.assignable"
            >
              {{ role.name }}
            </option>
          </select>
        </label>
        <label
          >Moderation role
          <select v-model="draft.botModeratorRoleId">
            <option :value="null">Not configured</option>
            <option
              v-if="
                draft.botModeratorRoleId &&
                !roles.some((item) => item.id === draft?.botModeratorRoleId)
              "
              :value="draft.botModeratorRoleId"
              disabled
            >
              Currently unavailable
            </option>
            <option
              v-for="role in roles"
              :key="role.id"
              :value="role.id"
              :disabled="role.managed"
            >
              {{ role.name }}
            </option>
          </select>
        </label>
        <label
          >Schedule refresh
          <select v-model="draft.scheduleMode">
            <option value="disabled">Disabled</option>
            <option value="timed_refresh">Timed refresh</option>
            <option value="run_detection">Run detection</option>
          </select>
        </label>
        <label
          >Schedule format
          <select v-model="draft.scheduleFormat">
            <option value="plain">Plain</option>
            <option value="expanded">Expanded</option>
            <option value="interactive">Interactive</option>
          </select>
        </label>
        <label
          >Refresh frequency
          <select
            v-model.number="draft.scheduleRefreshIntervalDays"
            :disabled="draft.scheduleMode !== 'timed_refresh'"
          >
            <option v-for="day in 7" :key="day" :value="day">
              {{ day === 1 ? "Daily" : day === 7 ? "Weekly" : `Every ${day} days` }}
            </option>
          </select>
        </label>
        <label class="checkbox-row"
          ><input v-model="draft.syncDiscordNamesToFf14" type="checkbox" /> Sync eligible
          member nicknames</label
        >
        <div class="button-row settings-actions">
          <button
            type="button"
            class="inline-button"
            :disabled="saving"
            @click="draft = null"
          >
            Cancel
          </button>
          <button
            type="submit"
            class="primary-button"
            :disabled="!changed.length || saving || loading"
          >
            Review changes
          </button>
        </div>
      </form>
      <dl v-else-if="snapshot" class="settings-summary">
        <div v-for="row in settings" :key="row.key">
          <dt>{{ row.label }}</dt>
          <dd>{{ display(row, snapshot.settings) }}</dd>
        </div>
      </dl>
    </section>
    <section
      v-if="mode === 'settings' && snapshot?.overrides.length"
      class="workspace-band"
    >
      <div class="panel-heading">
        <div>
          <h3>Activity template overrides</h3>
          <p>Managed in FullParty</p>
        </div>
      </div>
      <dl class="settings-summary">
        <div v-for="entry in snapshot.overrides" :key="entry.activityId">
          <dt>
            {{ entry.activityName }} <small>#{{ entry.activityId }}</small>
          </dt>
          <dd>
            {{
              roles.find((role) => role.id === entry.roleId)?.name ??
              `Unavailable role (${entry.roleId})`
            }}
          </dd>
        </div>
      </dl>
    </section>
    <div v-if="mode === 'permissions'" class="button-row">
      <button type="button" class="inline-button" :disabled="loading" @click="load(true)">
        <RefreshCw :size="15" /> Refresh permissions
      </button>
      <span v-if="response?.observedAt && response.live" class="supporting-text"
        >Checked {{ formatDateTime(response.observedAt) }}</span
      >
    </div>
    <template v-if="mode === 'permissions' && snapshot">
      <section class="workspace-band">
        <div class="panel-heading">
          <h3 class="heading-with-icon"><ShieldCheck :size="17" /> Automation checks</h3>
        </div>
        <ul class="finding-list permission-findings">
          <li v-for="check in snapshot.checks" :key="check.name">
            <span
              class="status-chip"
              :class="
                check.status === 'ready'
                  ? 'healthy'
                  : check.status === 'blocked'
                    ? 'unhealthy'
                    : ''
              "
              >{{ humanizeKey(check.status) }}</span
            >
            <div>
              <strong>{{ check.name }}</strong>
              <p>{{ check.detail }}</p>
            </div>
          </li>
        </ul>
      </section>
      <section class="workspace-band">
        <div class="panel-heading"><h3>Channels and roles</h3></div>
        <label class="resource-search"
          >Filter resources
          <input
            v-model="permissionSearch"
            type="search"
            maxlength="80"
            placeholder="Channel or role name"
        /></label>
        <details open class="inline-disclosure">
          <summary>Channels ({{ permissions.channels.length }})</summary>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th scope="col">Channel</th>
                  <th scope="col">View</th>
                  <th scope="col">Send</th>
                  <th scope="col">Embed</th>
                  <th scope="col">History</th>
                  <th scope="col">Copy overwrites</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="channel in permissions.channels" :key="channel.id">
                  <th scope="row">#{{ channel.name }}</th>
                  <td>{{ channel.viewable ? "Yes" : "No" }}</td>
                  <td>{{ channel.sendable ? "Yes" : "No" }}</td>
                  <td>{{ channel.canEmbed ? "Yes" : "No" }}</td>
                  <td>{{ channel.readHistory ? "Yes" : "No" }}</td>
                  <td>{{ channel.canCopyOverwrites ? "Yes" : "No" }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </details>
        <details class="inline-disclosure">
          <summary>Roles ({{ permissions.roles.length }})</summary>
          <dl class="settings-summary">
            <div v-for="role in permissions.roles" :key="role.id">
              <dt>
                <span class="role-swatch" :style="{ backgroundColor: role.color }"></span
                >{{ role.name }}
              </dt>
              <dd>
                {{
                  role.assignable
                    ? "Manageable"
                    : role.managed
                      ? "Discord-managed"
                      : "Not manageable"
                }}
              </dd>
            </div>
          </dl>
        </details>
      </section>
    </template>
    <dialog
      ref="dialog"
      class="confirm-dialog"
      aria-labelledby="guild-save-title"
      @cancel="saving && $event.preventDefault()"
    >
      <h2 id="guild-save-title">Apply guild settings?</h2>
      <dl v-if="snapshot && draft" class="settings-summary review-settings">
        <div v-for="row in changed" :key="row.key">
          <dt>{{ row.label }}</dt>
          <dd>
            <del>{{ display(row, snapshot.settings) }}</del> → {{ display(row, draft) }}
          </dd>
        </div>
      </dl>
      <p v-if="error" role="alert" class="error-message">{{ error }}</p>
      <div class="button-row">
        <button
          type="button"
          class="inline-button"
          :disabled="saving"
          @click="dialog?.close()"
        >
          Back
        </button>
        <button type="button" class="primary-button" :disabled="saving" @click="save">
          Apply settings
        </button>
      </div>
    </dialog>
  </div>
</template>
