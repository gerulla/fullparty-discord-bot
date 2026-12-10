<script setup lang="ts">
import { ChevronRight, Search } from "@lucide/vue";
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import type { TemplateTarget, TemplateTrigger } from "../../../src/shared/contracts.js";
import ScopeEditor from "../components/templates/TemplateEditorView.vue";
import { useDashboardContext } from "../composables/dashboardContext.js";

const { api, activeSection, activeDetail, navigate } = useDashboardContext();
const targets = ref<TemplateTarget[]>([]);
const triggers = ref<TemplateTrigger[]>([]);
const query = ref("");
const loading = ref(true);
const failure = ref("");
const controller = new AbortController();
const search = computed(() => query.value.trim().toLowerCase());
const targetByKey = computed(
  () => new Map(targets.value.map((target) => [target.key, target])),
);

const notificationRows = computed(() =>
  targets.value.filter(
    (target) =>
      target.section === "notifications" &&
      [target.title, target.variant, target.description].some((value) =>
        value.toLowerCase().includes(search.value),
      ),
  ),
);
const triggerRows = computed(() =>
  triggers.value.filter(
    (trigger) =>
      trigger.event !== "discord.notification.delivery" &&
      (trigger.event.toLowerCase().includes(search.value) ||
        trigger.description.toLowerCase().includes(search.value) ||
        trigger.outputs.some((key) =>
          targetByKey.value.get(key)?.title.toLowerCase().includes(search.value),
        )),
  ),
);
const subtitle = computed(() =>
  activeSection.value === "notifications"
    ? "Personal notification outputs"
    : "FullParty webhook triggers",
);

async function load(): Promise<void> {
  loading.value = true;
  failure.value = "";
  try {
    const { data } = await api.getTemplateCatalogue(controller.signal);
    targets.value = data.targets;
    triggers.value = data.triggers;
  } catch (error) {
    if (!controller.signal.aborted)
      failure.value =
        error instanceof Error ? error.message : "The message catalogue is unavailable.";
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void load();
});
onBeforeUnmount(() => controller.abort());
</script>

<template>
  <ScopeEditor
    v-if="activeDetail"
    :key="activeDetail"
    :target-key="activeDetail"
    :section="activeSection"
  />
  <section v-else class="section-grid">
    <header class="template-list-head">
      <div>
        <h2>{{ subtitle }}</h2>
        <p>
          {{
            activeSection === "notifications"
              ? `${String(notificationRows.length)} outputs`
              : `${String(triggerRows.length)} triggers`
          }}
        </p>
      </div>
      <label class="icon-field"
        ><Search :size="16" /><input
          v-model="query"
          type="search"
          aria-label="Filter message catalog"
          placeholder="Search catalogue"
      /></label>
    </header>
    <p v-if="failure" class="error-message" role="alert">{{ failure }}</p>
    <p v-else-if="loading" class="loading-line" role="status">
      Loading message catalogue...
    </p>
    <div v-else-if="activeSection === 'notifications'" class="panel template-catalogue">
      <p v-if="!notificationRows.length" class="empty-state">
        No matching notifications.
      </p>
      <button
        v-for="target in notificationRows"
        :key="target.key"
        class="catalogue-row"
        type="button"
        @click="navigate('notifications', target.key)"
      >
        <span
          ><strong>{{ target.title }}</strong
          ><small class="mono">{{ target.variant }}</small></span
        >
        <span class="catalogue-description">{{ target.description }}</span>
        <ChevronRight :size="16" aria-hidden="true" />
      </button>
    </div>
    <div v-else class="panel template-catalogue">
      <p v-if="!triggerRows.length" class="empty-state">No matching webhooks.</p>
      <details v-for="trigger in triggerRows" :key="trigger.event" class="trigger-row">
        <summary>
          <strong class="mono">{{ trigger.event }}</strong>
          <span class="status-chip">{{
            trigger.outputs.length
              ? `${String(trigger.outputs.length)} output${trigger.outputs.length === 1 ? "" : "s"}`
              : "No Discord message"
          }}</span>
        </summary>
        <p class="supporting-text">{{ trigger.description }}</p>
        <div v-if="trigger.outputs.length" class="trigger-outputs">
          <button
            v-for="key in trigger.outputs"
            :key="key"
            class="catalogue-row"
            type="button"
            @click="navigate('webhooks', key)"
          >
            <span
              ><strong>{{ targetByKey.get(key)?.title ?? key }}</strong
              ><small>{{ targetByKey.get(key)?.destination }}</small></span
            >
            <ChevronRight :size="16" aria-hidden="true" />
          </button>
        </div>
      </details>
    </div>
  </section>
</template>
