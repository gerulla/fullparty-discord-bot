<script setup lang="ts">
import { useDashboardContext } from "../composables/dashboardContext.js";
import GuildDirectoryView from "../components/guilds/GuildDirectoryView.vue";
import GuildDetailView from "../components/guilds/GuildDetailView.vue";

const { activeDetail } = useDashboardContext();
</script>

<template>
  <GuildDetailView v-if="activeDetail" :key="activeDetail" :guild-id="activeDetail" />
  <GuildDirectoryView v-else />
</template>
