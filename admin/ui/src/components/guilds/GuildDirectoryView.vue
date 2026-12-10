<script setup lang="ts">
import { ChevronRight, RefreshCw, Search } from "@lucide/vue";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import type { GuildDirectoryQuery } from "../../../../src/shared/contracts.js";
import { guildDirectoryQuerySchema } from "../../../../src/shared/schemas.js";
import { useDashboardContext } from "../../composables/dashboardContext.js";
import {
  capitalize,
  formatDateTime,
  formatNullableNumber,
  formatNumber,
} from "../../lib/formatters.js";
import DirectoryAvatar from "../DirectoryAvatar.vue";
import PaginationControls from "../PaginationControls.vue";

const {
  api,
  activeSearch,
  describeError,
  setQuery,
  navigate,
  refreshVersion,
  refreshDashboard,
  system,
  refreshGuildMemberCache,
  isMemberCacheRefreshing,
  memberCacheRefreshMessage,
} = useDashboardContext();
const search = computed(() => {
  const parsed = guildDirectoryQuerySchema.safeParse(
    Object.fromEntries(new URLSearchParams(activeSearch.value)),
  );
  return parsed.success ? parsed.data : guildDirectoryQuerySchema.parse({});
});
const searchInput = ref("");
const view = ref<Awaited<ReturnType<typeof api.getGuildDirectory>>["data"] | null>(null);
const loading = ref(true);
const error = ref("");
const inventoryError = ref("");
const inventoryNotice = ref("");
const inventoryBusy = ref(false);
const localRefresh = ref(0);
const life = new AbortController();
const hasFilters = computed(
  () =>
    Boolean(search.value.q) ||
    search.value.presence !== "current" ||
    search.value.linked !== "all" ||
    search.value.health !== "all",
);

async function reloadInventory(): Promise<void> {
  if (inventoryBusy.value) return;
  inventoryBusy.value = true;
  inventoryError.value = "";
  inventoryNotice.value = "";
  try {
    const { data } = await api.refreshGuildInventory(life.signal);
    if (life.signal.aborted) return;
    inventoryNotice.value = `${formatNumber(data.total)} ${data.total === 1 ? "server" : "servers"} confirmed by Discord · ${formatDateTime(data.observedAt)}`;
    localRefresh.value += 1;
    void refreshDashboard();
  } catch (issue) {
    if (!life.signal.aborted) inventoryError.value = describeError(issue);
  } finally {
    inventoryBusy.value = false;
  }
}
onBeforeUnmount(() => life.abort());

function update(patch: Partial<GuildDirectoryQuery>, replace = false): void {
  const values = { ...search.value, ...patch };
  const defaults = guildDirectoryQuerySchema.parse({});
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values) as [
    keyof GuildDirectoryQuery,
    string | number,
  ][])
    if (value !== defaults[key]) params.set(key, String(value));
  setQuery(params, replace);
}

function selectFilter(
  key: "presence" | "linked" | "health" | "sort",
  event: Event,
): void {
  if (!(event.target instanceof HTMLSelectElement)) return;
  const parsed = guildDirectoryQuerySchema.safeParse({ [key]: event.target.value });
  if (parsed.success) update({ [key]: parsed.data[key], page: 1 });
}

function selectGuild(event: MouseEvent, id: string): void {
  if (
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.altKey ||
    event.button !== 0
  )
    return;
  event.preventDefault();
  navigate("servers", id);
}

watch(
  search,
  (query) => {
    searchInput.value = query.q;
  },
  { immediate: true },
);
watch(searchInput, (value, _, onCleanup) => {
  if (value === search.value.q) return;
  const timer = setTimeout(() => update({ q: value.trim(), page: 1 }, true), 250);
  onCleanup(() => clearTimeout(timer));
});
watch(
  [search, refreshVersion, localRefresh],
  ([query], _, onCleanup) => {
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    loading.value = true;
    error.value = "";
    const params = new URLSearchParams({
      ...query,
      page: String(query.page),
    });
    void api
      .getGuildDirectory(params, controller.signal)
      .then(({ data }) => {
        if (!controller.signal.aborted) view.value = data;
      })
      .catch((issue: unknown) => {
        if (!controller.signal.aborted) error.value = describeError(issue);
      })
      .finally(() => {
        if (!controller.signal.aborted) loading.value = false;
      });
  },
  { immediate: true },
);
</script>

<template>
  <section class="guild-workspace" aria-label="Server directory">
    <div class="button-row">
      <button
        class="inline-button"
        type="button"
        :disabled="inventoryBusy"
        @click="reloadInventory"
      >
        <RefreshCw :size="15" />
        {{ inventoryBusy ? "Refreshing servers…" : "Refresh server list" }}
      </button>
      <span v-if="inventoryNotice" class="supporting-text" role="status">{{
        inventoryNotice
      }}</span>
    </div>
    <p v-if="inventoryError" class="error-message" role="alert">{{ inventoryError }}</p>
    <div class="directory-toolbar">
      <label class="directory-search">
        <span>Search servers</span>
        <span class="search-input"
          ><Search :size="16" /><input
            v-model="searchInput"
            type="search"
            maxlength="80"
            placeholder="Name, group or ID"
        /></span>
      </label>
      <label
        >Membership
        <select :value="search.presence" @change="selectFilter('presence', $event)">
          <option value="current">Current servers</option>
          <option value="departed">Departed</option>
          <option value="all">All records</option>
        </select>
      </label>
      <label
        >FullParty
        <select :value="search.linked" @change="selectFilter('linked', $event)">
          <option value="all">Any link state</option>
          <option value="linked">Linked</option>
          <option value="unlinked">Not linked</option>
        </select>
      </label>
      <label
        >Health
        <select :value="search.health" @change="selectFilter('health', $event)">
          <option value="all">Any health</option>
          <option value="healthy">Healthy</option>
          <option value="degraded">Degraded</option>
          <option value="unhealthy">Unhealthy</option>
          <option value="unknown">Unknown</option>
        </select>
      </label>
      <label
        >Sort by
        <select :value="search.sort" @change="selectFilter('sort', $event)">
          <option value="name">Name</option>
          <option value="members">Most members</option>
          <option value="health">Health</option>
          <option value="recent">Last seen</option>
        </select>
      </label>
    </div>
    <p v-if="error" class="error-message" role="alert">{{ error }}</p>
    <section class="directory-list" aria-label="Servers" :aria-busy="loading">
      <div class="directory-column-head directory-row">
        <span>Server</span><span>Health</span><span>Members</span
        ><span>Last observed</span><span></span>
      </div>
      <p v-if="!view && loading" class="directory-placeholder" role="status">
        Loading servers...
      </p>
      <p v-else-if="view?.guilds.length === 0" class="directory-placeholder">
        {{
          hasFilters
            ? "No servers match these filters."
            : system?.bot.state === "online"
              ? "No current servers have been observed."
              : "No current servers are stored. Refresh the list once the bot is online."
        }}
      </p>
      <ul v-if="view?.guilds.length">
        <li v-for="guild in view.guilds" :key="guild.id">
          <a
            class="directory-row directory-link"
            :href="`/admin/servers/${guild.id}`"
            @click="selectGuild($event, guild.id)"
          >
            <span class="directory-identity">
              <DirectoryAvatar :name="guild.name" :url="guild.iconUrl" />
              <span
                ><strong>{{ guild.name ?? guild.id }}</strong>
                <small>{{
                  guild.presence === "departed"
                    ? "Departed"
                    : guild.presence === "unavailable"
                      ? "Unavailable"
                      : guild.linkedAt
                        ? (guild.groupSlug ?? "Linked to FullParty")
                        : "Not linked"
                }}</small>
              </span>
            </span>
            <span
              ><span class="status-chip" :class="guild.health">{{
                capitalize(guild.health)
              }}</span></span
            >
            <span class="directory-count">{{
              formatNullableNumber(guild.discordMemberCount)
            }}</span>
            <span class="directory-time">{{ formatDateTime(guild.observedAt) }}</span>
            <ChevronRight :size="17" class="directory-chevron" />
          </a>
        </li>
      </ul>
      <PaginationControls
        v-if="view"
        :page="view.page"
        :page-size="view.pageSize"
        :total="view.total"
        :loading="loading"
        @page="update({ page: $event })"
      />
    </section>
    <div class="button-row">
      <button
        type="button"
        class="inline-button"
        :disabled="isMemberCacheRefreshing"
        @click="refreshGuildMemberCache"
      >
        <RefreshCw :size="15" /> Refresh linked member caches
      </button>
      <span v-if="memberCacheRefreshMessage" class="supporting-text" role="status">{{
        memberCacheRefreshMessage
      }}</span>
    </div>
  </section>
</template>
