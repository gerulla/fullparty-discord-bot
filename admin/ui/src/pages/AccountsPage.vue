<script setup lang="ts">
import { Copy, UserPlus } from "@lucide/vue";
import { onMounted, ref } from "vue";
import type { AdminAccount } from "../../../src/shared/contracts.js";
import { useDashboardContext } from "../composables/dashboardContext.js";
import { formatDateTime } from "../lib/formatters.js";

const { api } = useDashboardContext();
const accounts = ref<AdminAccount[]>([]);
const username = ref("");
const enrollment = ref("");
const enrollmentFor = ref("");
const busy = ref(false);
const errorMessage = ref("");
const notice = ref("");
const dialog = ref<HTMLDialogElement | null>(null);
const selected = ref<{ id: string; name: string; action: "reset" | "disable" } | null>(
  null,
);

async function load(): Promise<void> {
  accounts.value = (await api.listAccounts()).data;
}

async function run(work: () => Promise<void>): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  errorMessage.value = "";
  try {
    await work();
  } catch (error) {
    errorMessage.value =
      error instanceof Error ? error.message : "Account change failed.";
  } finally {
    busy.value = false;
  }
}

async function invite(): Promise<void> {
  await run(async () => {
    const name = username.value.trim();
    enrollment.value = (await api.inviteStaff(name)).data.enrollment;
    enrollmentFor.value = name;
    notice.value = "";
    username.value = "";
    await load();
  });
}

function choose(account: AdminAccount, action: "reset" | "disable"): void {
  selected.value = { id: account.id, name: account.username, action };
  errorMessage.value = "";
  dialog.value?.showModal();
}

async function apply(): Promise<void> {
  const operation = selected.value;
  if (!operation) return;
  await run(async () => {
    if (operation.action === "reset") {
      enrollment.value = (await api.resetStaff(operation.id)).data.enrollment;
      enrollmentFor.value = operation.name;
      notice.value = "";
    } else {
      await api.disableStaff(operation.id);
      if (enrollmentFor.value === operation.name) enrollment.value = "";
    }
    dialog.value?.close();
    await load();
  });
}

async function copyCode(): Promise<void> {
  try {
    await navigator.clipboard.writeText(enrollment.value);
    notice.value = "Code copied.";
  } catch {
    notice.value = "Clipboard unavailable. Select the code to copy it.";
  }
}

onMounted(() => {
  void run(load);
});
</script>

<template>
  <div class="section-grid">
    <section class="panel">
      <div class="panel-heading"><h2>Create a staff account</h2></div>
      <form class="inline-form" @submit.prevent="invite">
        <label
          >Username
          <input
            v-model="username"
            required
            minlength="3"
            maxlength="64"
            autocomplete="off"
        /></label>
        <button class="primary-button" type="submit" :disabled="busy">
          <UserPlus :size="17" /> Create account
        </button>
      </form>
      <p v-if="errorMessage" class="error-message" role="alert">{{ errorMessage }}</p>
      <div v-if="enrollment" class="detail-band">
        <label
          >Single-use enrollment code for {{ enrollmentFor }}
          <input class="mono" :value="enrollment" readonly
        /></label>
        <button class="inline-button" type="button" @click="copyCode">
          <Copy :size="16" /> Copy
        </button>
        <p v-if="notice" class="supporting-text" role="status">{{ notice }}</p>
      </div>
    </section>
    <section class="panel">
      <div class="panel-heading"><h2>Dashboard accounts</h2></div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Username</th>
              <th>Access</th>
              <th>Status</th>
              <th>Created</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="account in accounts" :key="account.id">
              <th scope="row">{{ account.username }}</th>
              <td>{{ account.role === "root" ? "Root administrator" : "Staff" }}</td>
              <td class="capitalize">{{ account.state }}</td>
              <td>{{ formatDateTime(account.createdAt) }}</td>
              <td>
                <div v-if="account.role === 'staff'" class="button-row">
                  <button
                    class="text-button"
                    type="button"
                    :disabled="busy"
                    @click="choose(account, 'reset')"
                  >
                    Reset access
                  </button>
                  <button
                    class="text-button danger-text"
                    type="button"
                    :disabled="busy || account.state === 'disabled'"
                    @click="choose(account, 'disable')"
                  >
                    Disable
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="accounts.length === 0" class="empty-state">
        {{ busy ? "Loading accounts..." : "No accounts to show." }}
      </p>
    </section>
    <dialog
      ref="dialog"
      class="confirm-dialog"
      @cancel.prevent="!busy && dialog?.close()"
    >
      <h2>
        {{ selected?.action === "disable" ? "Disable" : "Reset access for" }}
        {{ selected?.name }}?
      </h2>
      <p class="supporting-text">
        All of this account's active sessions will be revoked.
      </p>
      <p v-if="errorMessage" class="error-message" role="alert">{{ errorMessage }}</p>
      <div class="button-row">
        <button
          class="inline-button"
          type="button"
          :disabled="busy"
          @click="dialog?.close()"
        >
          Cancel
        </button>
        <button class="primary-button" type="button" :disabled="busy" @click="apply">
          Confirm
        </button>
      </div>
    </dialog>
  </div>
</template>
