<script setup lang="ts">
import { Power, Radio } from "@lucide/vue";
import { ref } from "vue";
import { useDashboardContext } from "../composables/dashboardContext.js";
import { formatDateTime } from "../lib/formatters.js";
import { botStateLabel } from "../lib/system.js";

const { account, api, system, systemError, refreshSystem } = useDashboardContext();
const dialog = ref<HTMLDialogElement | null>(null);
const isRestarting = ref(false);
const actionError = ref("");
let requestId: string | undefined;

async function restart(): Promise<void> {
  if (isRestarting.value) return;
  isRestarting.value = true;
  actionError.value = "";
  requestId ??= crypto.randomUUID();
  try {
    const response = await api.restartBot(requestId);
    system.value = response.data;
    requestId = undefined;
    dialog.value?.close();
    await refreshSystem();
  } catch (error) {
    actionError.value =
      error instanceof Error ? error.message : "The restart request failed.";
  } finally {
    isRestarting.value = false;
  }
}
</script>

<template>
  <div class="section-grid">
    <p v-if="systemError" class="error-message" role="alert">{{ systemError }}</p>
    <p v-if="!system" class="empty-state">No system snapshot is available.</p>
    <template v-else>
      <section class="panel runtime-panel">
        <div class="panel-heading">
          <div class="heading-with-icon">
            <Radio :size="20" />
            <h2>Discord bot</h2>
          </div>
          <span
            class="runtime-pill"
            :data-state="systemError ? 'unknown' : system.bot.state"
            ><i aria-hidden="true"></i
            >{{ botStateLabel(systemError ? "unknown" : system.bot.state) }}</span
          >
        </div>
        <dl class="compact-details detail-band">
          <div>
            <dt>Version</dt>
            <dd class="mono">{{ system.bot.version ?? "Unknown" }}</dd>
          </div>
          <div>
            <dt>Release revision</dt>
            <dd class="mono" :title="system.bot.revision ?? undefined">
              {{ system.bot.revision?.slice(0, 12) ?? "Unknown" }}
            </dd>
          </div>
          <div>
            <dt>Process started</dt>
            <dd>{{ formatDateTime(system.bot.startedAt) }}</dd>
          </div>
          <div>
            <dt>Last observed</dt>
            <dd>{{ formatDateTime(system.bot.lastSeenAt) }}</dd>
          </div>
        </dl>
        <p v-if="system.bot.detail" class="supporting-text">{{ system.bot.detail }}</p>
      </section>
      <section class="panel">
        <div class="panel-heading">
          <h2>Dashboard service</h2>
          <span class="runtime-pill" data-state="online"
            ><i aria-hidden="true"></i>Online</span
          >
        </div>
        <dl class="compact-details detail-band">
          <div>
            <dt>Version</dt>
            <dd class="mono">{{ system.dashboard.version }}</dd>
          </div>
          <div>
            <dt>Release revision</dt>
            <dd class="mono" :title="system.dashboard.revision ?? undefined">
              {{ system.dashboard.revision?.slice(0, 12) ?? "Unknown" }}
            </dd>
          </div>
          <div>
            <dt>Process started</dt>
            <dd>{{ formatDateTime(system.dashboard.startedAt) }}</dd>
          </div>
        </dl>
      </section>
      <section class="panel">
        <div class="panel-heading">
          <h2>Bot restart</h2>
          <button
            v-if="account?.role === 'root' && system.restartEnabled"
            class="inline-button"
            type="button"
            :disabled="system.restart?.state === 'pending'"
            @click="dialog?.showModal()"
          >
            <Power :size="16" /> Restart bot
          </button>
        </div>
        <div v-if="system.restart" class="detail-band">
          <dl class="compact-details">
            <div>
              <dt>Last restart</dt>
              <dd>{{ formatDateTime(system.restart.requestedAt) }}</dd>
            </div>
            <div>
              <dt>Result</dt>
              <dd class="capitalize">{{ system.restart.state }}</dd>
            </div>
            <div>
              <dt>Finished</dt>
              <dd>{{ formatDateTime(system.restart.finishedAt) }}</dd>
            </div>
          </dl>
          <p v-if="system.restart.reason" class="supporting-text">
            {{ system.restart.reason }}
          </p>
        </div>
        <p v-else class="empty-state">No restart requests recorded.</p>
        <p v-if="!system.restartEnabled" class="supporting-text">
          Restart is unavailable on this host.
        </p>
      </section>
    </template>
    <dialog
      ref="dialog"
      class="confirm-dialog"
      @cancel.prevent="!isRestarting && dialog?.close()"
    >
      <h2>Restart the Discord bot?</h2>
      <p class="supporting-text">
        Discord actions will be briefly unavailable. The dashboard will stay online.
      </p>
      <p v-if="actionError" class="error-message" role="alert">{{ actionError }}</p>
      <div class="button-row">
        <button
          class="inline-button"
          type="button"
          :disabled="isRestarting"
          @click="dialog?.close()"
        >
          Cancel
        </button>
        <button
          class="primary-button"
          type="button"
          :disabled="isRestarting"
          @click="restart"
        >
          <Power :size="16" /> Restart bot
        </button>
      </div>
    </dialog>
  </div>
</template>
