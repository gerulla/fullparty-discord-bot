<script setup lang="ts">
import { ArrowLeft } from "@lucide/vue";
import { computed, watch, ref } from "vue";
import { useDashboardContext } from "../../composables/dashboardContext.js";
import {
  capitalize,
  formatDateTime,
  formatNullableNumber,
} from "../../lib/formatters.js";
import DirectoryAvatar from "../DirectoryAvatar.vue";
import ActivityLink from "../activity/ActivityLink.vue";
import GuildActivityView from "./GuildActivityView.vue";
import GuildMemberPanel from "./GuildMemberPanel.vue";
import GuildResourcePanel from "./GuildResourcePanel.vue";

const props = defineProps<{ guildId: string }>();
const { api, activeSearch, describeError, refreshVersion, navigate, setQuery, system } =
  useDashboardContext();
const detail = ref<Awaited<ReturnType<typeof api.getGuildWorkspace>>["data"] | null>(
  null,
);
const loading = ref(true);
const error = ref("");
const localRefresh = ref(0);
const online = computed(() => system.value?.bot.state === "online");
const sections = [
  { key: "overview", label: "Overview" },
  { key: "activity", label: "Activity" },
  { key: "automation", label: "Automation" },
  { key: "settings", label: "Settings" },
  { key: "members", label: "Members" },
  { key: "permissions", label: "Permissions" },
] as const;
type Section = (typeof sections)[number]["key"];
const tab = computed<Section>(() => {
  const key = new URLSearchParams(activeSearch.value).get("tab");
  return sections.find((section) => section.key === key)?.key ?? "overview";
});
function change(event: MouseEvent, key: Section): void {
  if (
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.altKey ||
    event.button !== 0
  )
    return;
  event.preventDefault();
  setQuery(new URLSearchParams(key === "overview" ? "" : { tab: key }));
}
watch(
  [refreshVersion, localRefresh],
  (_, __, onCleanup) => {
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    loading.value = true;
    error.value = "";
    void api
      .getGuildWorkspace(props.guildId, controller.signal)
      .then(({ data }) => {
        if (!controller.signal.aborted) detail.value = data;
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
  <section class="guild-workspace" aria-label="Server detail" :aria-busy="loading">
    <button type="button" class="text-button back-button" @click="navigate('servers')">
      <ArrowLeft :size="16" /> All servers
    </button>
    <p v-if="error" class="error-message" role="alert">{{ error }}</p>
    <p v-if="!detail && loading" class="loading-line" role="status">Loading server...</p>
    <template v-if="detail">
      <header class="guild-detail-header">
        <DirectoryAvatar
          :name="detail.profile.name"
          :url="detail.profile.iconUrl"
          size="large"
        />
        <div class="guild-detail-name">
          <div class="guild-title-row">
            <h2>{{ detail.profile.name ?? detail.profile.id }}</h2>
            <span class="status-chip" :class="detail.profile.health">{{
              capitalize(detail.profile.health)
            }}</span>
          </div>
          <p v-if="detail.profile.description">{{ detail.profile.description }}</p>
          <div class="guild-header-meta">
            <span>{{
              detail.profile.presence === "active"
                ? "In server"
                : capitalize(detail.profile.presence)
            }}</span>
            <span class="mono">{{ detail.profile.id }}</span>
            <span v-if="detail.profile.linkedAt"
              >FullParty: {{ detail.profile.groupSlug ?? "Linked" }}</span
            >
            <span v-else>Not linked to FullParty</span>
          </div>
        </div>
      </header>
      <nav class="section-tabs" aria-label="Server sections">
        <a
          v-for="section in sections"
          :key="section.key"
          :href="`/admin/servers/${guildId}${section.key === 'overview' ? '' : `?tab=${section.key}`}`"
          :aria-current="tab === section.key ? 'page' : undefined"
          @click="change($event, section.key)"
          >{{ section.label }}</a
        >
      </nav>
      <div v-if="tab === 'overview'" class="detail-body">
        <dl class="guild-facts">
          <div>
            <dt>Discord members</dt>
            <dd>{{ formatNullableNumber(detail.profile.discordMemberCount) }}</dd>
          </div>
          <div>
            <dt>Roles</dt>
            <dd>{{ formatNullableNumber(detail.profile.roleCount) }}</dd>
          </div>
          <div>
            <dt>Channels</dt>
            <dd>{{ formatNullableNumber(detail.profile.channelCount) }}</dd>
          </div>
          <div>
            <dt>Last observed</dt>
            <dd>{{ formatDateTime(detail.profile.observedAt) }}</dd>
          </div>
          <div v-if="detail.profile.departureAt">
            <dt>Departed</dt>
            <dd>{{ formatDateTime(detail.profile.departureAt) }}</dd>
          </div>
        </dl>
        <div v-if="detail.profile.presence === 'departed'" class="detail-band">
          Historical server record. Live actions are unavailable.
        </div>
        <div v-else-if="!online" class="detail-band">
          Showing the last stored server snapshot.
        </div>
        <section class="workspace-band">
          <div class="panel-heading">
            <h3>Health findings</h3>
            <ActivityLink
              class="text-button"
              kind="failures"
              :filters="{ guild: guildId }"
              >Server failures</ActivityLink
            >
          </div>
          <p v-if="!detail.dashboard.health.issues.length" class="workspace-empty">
            No health findings in the last 24 hours.
          </p>
          <ul v-else class="finding-list">
            <li v-for="issue in detail.dashboard.health.issues" :key="issue.key">
              <span class="status-chip" :class="issue.status">{{
                capitalize(issue.status)
              }}</span>
              <span>{{ issue.reason }}</span>
              <small v-if="issue.occurredAt">{{
                formatDateTime(issue.occurredAt)
              }}</small>
            </li>
          </ul>
        </section>
        <GuildActivityView :dashboard="detail.dashboard" mode="summary" />
      </div>
      <GuildActivityView
        v-else-if="tab === 'activity' || tab === 'automation'"
        :dashboard="detail.dashboard"
        :mode="tab"
      />
      <GuildMemberPanel
        v-else-if="tab === 'members'"
        :profile="detail.profile"
        :guild="detail.dashboard.guild"
        @changed="localRefresh += 1"
      />
      <GuildResourcePanel
        v-else
        :guild-id="guildId"
        :mode="tab"
        @changed="localRefresh += 1"
      />
    </template>
  </section>
</template>
