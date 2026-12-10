<script setup lang="ts">
import { RefreshCw, Search, UsersRound } from "@lucide/vue";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import type {
  AdminGuildRecord,
  GuildMemberDirectory,
  GuildProfile,
} from "../../../../src/shared/contracts.js";
import { useDashboardContext } from "../../composables/dashboardContext.js";
import {
  capitalize,
  formatDateTime,
  formatNullableNumber,
  formatNumber,
} from "../../lib/formatters.js";
import DirectoryAvatar from "../DirectoryAvatar.vue";
import PaginationControls from "../PaginationControls.vue";

const props = defineProps<{ profile: GuildProfile; guild: AdminGuildRecord }>();
const emit = defineEmits<{ changed: [] }>();
const { api, describeError, refreshVersion, system } = useDashboardContext();
const main = new AbortController();
const directory = ref<GuildMemberDirectory | null>(null);
const q = ref("");
const population = ref<"all" | "people" | "bots">("all");
const page = ref(1);
const error = ref("");
const loading = ref(false);
const directoryNotice = ref("");
const cacheBusy = ref(false);
const cacheReport = ref("");
const live = computed(
  () => props.profile.presence === "active" && system.value?.bot.state === "online",
);
let poll: ReturnType<typeof setTimeout> | undefined;
let request: AbortController | undefined;
let debounce: ReturnType<typeof setTimeout> | undefined;

function accept(data: GuildMemberDirectory): void {
  directory.value = data;
  clearTimeout(poll);
  if (data.state === "queued" || data.state === "loading") {
    poll = setTimeout(() => {
      void read();
    }, 1_000);
  }
}

async function load(): Promise<void> {
  if (loading.value || !live.value) return;
  q.value = "";
  population.value = "all";
  page.value = 1;
  loading.value = true;
  error.value = "";
  directoryNotice.value = "";
  try {
    const { data } = await api.startGuildLookup(props.profile.id, main.signal, true);
    if (!main.signal.aborted) {
      accept(data);
      if (data.retryAt && data.state !== "queued" && data.state !== "loading") {
        directoryNotice.value = `You can refresh again after ${formatDateTime(data.retryAt)}.`;
      }
    }
  } catch (issue) {
    if (!main.signal.aborted) error.value = describeError(issue);
  } finally {
    loading.value = false;
  }
}

async function read(): Promise<void> {
  if (!directory.value) return;
  request?.abort();
  clearTimeout(poll);
  const active = new AbortController();
  request = active;
  loading.value = true;
  error.value = "";
  try {
    const params = new URLSearchParams({
      q: q.value.trim(),
      population: population.value,
      page: String(page.value),
    });
    const { data } = await api.getGuildMembers(props.profile.id, params, active.signal);
    if (!active.signal.aborted) accept(data);
  } catch (issue) {
    if (!active.signal.aborted) error.value = describeError(issue);
  } finally {
    if (!active.signal.aborted) loading.value = false;
  }
}

async function refreshCache(): Promise<void> {
  if (cacheBusy.value || !live.value || !props.profile.linkedAt) return;
  cacheBusy.value = true;
  cacheReport.value = "";
  try {
    const { data } = await api.refreshGuildCache(props.profile.id, main.signal);
    if (main.signal.aborted) return;
    cacheReport.value = data.alreadyQueued
      ? "A cache refresh is already queued."
      : "Cache refresh queued.";
    emit("changed");
  } catch (issue) {
    if (!main.signal.aborted) cacheReport.value = describeError(issue);
  } finally {
    cacheBusy.value = false;
  }
}

watch([q, population], () => {
  clearTimeout(debounce);
  page.value = 1;
  debounce = setTimeout(() => {
    void read();
  }, 250);
});
watch(refreshVersion, () => {
  void read();
});
onBeforeUnmount(() => {
  main.abort();
  request?.abort();
  clearTimeout(poll);
  clearTimeout(debounce);
});
</script>

<template>
  <div class="detail-body">
    <section class="workspace-band">
      <div class="panel-heading">
        <h3>Membership and cache</h3>
        <button
          v-if="profile.linkedAt"
          class="inline-button"
          type="button"
          :disabled="!live || cacheBusy"
          @click="refreshCache"
        >
          <RefreshCw :size="15" /> Refresh cache
        </button>
      </div>
      <dl class="guild-facts">
        <div>
          <dt>Discord members, including bots</dt>
          <dd>{{ formatNullableNumber(profile.discordMemberCount) }}</dd>
        </div>
        <div>
          <dt>Cached non-bot members</dt>
          <dd>{{ formatNullableNumber(guild.cachedMemberCount) }}</dd>
        </div>
        <div>
          <dt>Cache state</dt>
          <dd>
            {{
              !profile.linkedAt
                ? "Not used"
                : capitalize(guild.refreshStatus ?? "missing")
            }}
          </dd>
        </div>
        <div>
          <dt>Last full refresh</dt>
          <dd>{{ formatDateTime(guild.lastFullRefreshAt) }}</dd>
        </div>
        <div>
          <dt>Next refresh eligible</dt>
          <dd>{{ formatDateTime(guild.nextRefreshAfter) }}</dd>
        </div>
      </dl>
      <p v-if="guild.lastError && profile.linkedAt" class="supporting-text">
        {{ guild.lastError }}
      </p>
      <p v-if="cacheReport" class="supporting-text" role="status">{{ cacheReport }}</p>
    </section>
    <section
      class="workspace-band"
      aria-label="On-demand member directory"
      :aria-busy="loading"
    >
      <div class="panel-heading">
        <div>
          <h3>Member directory</h3>
          <p v-if="directory?.capturedAt">
            Snapshot {{ formatDateTime(directory.capturedAt) }} ·
            {{ formatNumber(directory.indexed) }} loaded
          </p>
        </div>
        <button
          class="inline-button"
          type="button"
          :disabled="
            !live ||
            loading ||
            directory?.state === 'queued' ||
            directory?.state === 'loading'
          "
          @click="load"
        >
          <UsersRound :size="16" />
          {{ directory?.capturedAt ? "Refresh member list" : "Load member directory" }}
        </button>
      </div>
      <p v-if="!live && !directory?.detail" class="workspace-empty">
        Member lookup is unavailable until the bot is online and the server is available.
      </p>
      <p v-else-if="!directory" class="workspace-empty">No member directory loaded.</p>
      <p v-if="error" class="error-message" role="alert">{{ error }}</p>
      <p v-if="directoryNotice" class="supporting-text" role="status">
        {{ directoryNotice }}
      </p>
      <p v-if="directory?.detail" class="detail-band" role="status">
        {{ directory.detail }}
      </p>
      <p
        v-if="directory?.state === 'queued' || directory?.state === 'loading'"
        class="workspace-empty"
        role="status"
      >
        {{
          directory.state === "queued"
            ? "Waiting for a lookup slot."
            : `Loading members: ${formatNumber(directory.indexed)} of about ${formatNullableNumber(directory.expected)}.`
        }}
      </p>
      <p v-else-if="directory?.state === 'idle'" class="workspace-empty">
        The directory snapshot expired. Load it again to search.
      </p>
      <template v-if="directory?.capturedAt">
        <div class="member-search">
          <label
            ><span>Find a member</span
            ><span class="search-input"
              ><Search :size="16" /><input
                v-model="q"
                type="search"
                maxlength="80"
                placeholder="Name, ID or role" /></span
          ></label>
          <label
            ><span>Population</span
            ><select v-model="population">
              <option value="all">Everyone</option>
              <option value="people">People</option>
              <option value="bots">Bots</option>
            </select></label
          >
        </div>
        <div class="directory-list">
          <p v-if="!directory.rows.length" class="directory-placeholder">
            No members match these filters.
          </p>
          <ul v-else class="member-list">
            <li v-for="member in directory.rows" :key="member.id" class="member-row">
              <span class="directory-identity">
                <DirectoryAvatar :name="member.displayName" :url="member.avatarUrl" />
                <span
                  ><strong>{{ member.displayName }}</strong
                  ><small>@{{ member.username }}</small></span
                >
              </span>
              <span class="member-roles"
                ><span v-if="member.bot" class="status-chip">Bot</span
                ><span v-for="role in member.roles" :key="role" class="member-role">{{
                  role
                }}</span
                ><span v-if="member.additionalRoles"
                  >+{{ member.additionalRoles }}</span
                ></span
              >
            </li>
          </ul>
          <PaginationControls
            :page="directory.page"
            :page-size="directory.pageSize"
            :total="directory.matched"
            :loading="loading"
            @page="
              page = $event;
              read();
            "
          />
        </div>
      </template>
    </section>
  </div>
</template>
