<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { z } from "zod";
import { useDashboardContext } from "../composables/dashboardContext.js";
import { formatDateTime } from "../lib/formatters.js";

const auditEntry = z.object({
  id: z.number(),
  occurredAt: z.number(),
  actorId: z.string().nullable(),
  action: z.string(),
  target: z.string(),
  outcome: z.string(),
});
const { api, account } = useDashboardContext();
const entries = ref<z.infer<typeof auditEntry>[]>([]);
const labels = ref<Record<string, string>>({});
const error = ref("");
const loading = ref(false);
const controller = new AbortController();

async function load(): Promise<void> {
  loading.value = true;
  error.value = "";
  try {
    entries.value = (
      await api.request(
        "audit",
        z.object({ data: z.array(auditEntry) }),
        "GET",
        controller.signal,
      )
    ).data;
    if (account.value?.role === "root") {
      const { data } = await api.listAccounts(controller.signal);
      labels.value = Object.fromEntries(data.map((owner) => [owner.id, owner.username]));
    }
  } catch (failure) {
    if (!controller.signal.aborted)
      error.value =
        failure instanceof Error ? failure.message : "Audit history is unavailable.";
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
  <section class="panel">
    <div class="panel-heading"><h2>Recent administrative actions</h2></div>
    <p v-if="error" class="error-message" role="alert">{{ error }}</p>
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>Time</th>
            <th>Action</th>
            <th>Actor</th>
            <th>Target</th>
            <th>Result</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="entry in entries" :key="entry.id">
            <td>{{ formatDateTime(new Date(entry.occurredAt).toISOString()) }}</td>
            <th scope="row" class="mono">{{ entry.action }}</th>
            <td>
              {{
                entry.actorId
                  ? (labels[entry.actorId] ??
                    (entry.actorId === account?.id ? account.username : "Staff or root"))
                  : "Local operator"
              }}
            </td>
            <td class="mono">{{ labels[entry.target] ?? entry.target }}</td>
            <td class="capitalize">{{ entry.outcome }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="entries.length === 0" class="empty-state">
      {{ loading ? "Loading audit log..." : "No audit entries." }}
    </p>
  </section>
</template>
