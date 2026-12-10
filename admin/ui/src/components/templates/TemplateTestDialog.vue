<script setup lang="ts">
import { Copy, Send } from "@lucide/vue";
import { computed, onBeforeUnmount, ref } from "vue";
import type {
  TemplateFixture,
  TemplateTestRequest,
} from "../../../../src/shared/contracts.js";
import { discordPairingCodeSchema } from "../../../../src/shared/schemas.js";
import { useDashboardContext } from "../../composables/dashboardContext.js";

const props = defineProps<{
  targetKey: string;
  version: number;
  fixture: TemplateFixture;
  source: TemplateTestRequest["source"];
}>();
const { api } = useDashboardContext();
const dialog = ref<HTMLDialogElement | null>(null);
type Targets = Awaited<ReturnType<typeof api.getTemplateTestTargets>>["data"];
type Pairing = Awaited<ReturnType<typeof api.beginDiscordPairing>>["data"];
const targets = ref<Targets | null>(null);
const pairing = ref<Pairing | null>(null);
const confirmCode = ref("");
const destination = ref("");
const error = ref("");
const notice = ref("");
const busy = ref(false);
const controller = new AbortController();
const requestId = ref<string | null>(null);
const unknownDelivery = ref(false);

const target = computed<TemplateTestRequest["destination"] | null>(() =>
  destination.value === "dm" && targets.value?.verifiedDiscordId
    ? { kind: "dm" }
    : targets.value?.channels.some((channel) => channel.id === destination.value)
      ? { kind: "channel", channelId: destination.value }
      : null,
);
const destinationLabel = computed(() => {
  if (target.value?.kind === "dm")
    return `My Discord DM (${targets.value?.verifiedDiscordId ?? ""})`;
  const channel = targets.value?.channels.find((entry) => entry.id === destination.value);
  return channel ? `${channel.guildName} / #${channel.name}` : "";
});

async function operation(task: () => Promise<void>): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  notice.value = "";
  try {
    await task();
  } catch (issue) {
    if (!controller.signal.aborted)
      error.value =
        issue instanceof Error ? issue.message : "The action could not be completed.";
  } finally {
    busy.value = false;
  }
}

async function load(): Promise<void> {
  await operation(async () => {
    targets.value = (await api.getTemplateTestTargets(controller.signal)).data;
  });
}

function open(): void {
  targets.value = null;
  destination.value = "";
  requestId.value = null;
  unknownDelivery.value = false;
  dialog.value?.showModal();
  void load();
}

async function begin(): Promise<void> {
  await operation(async () => {
    pairing.value = (await api.beginDiscordPairing(controller.signal)).data;
    confirmCode.value = "";
  });
}

async function copy(): Promise<void> {
  await operation(async () => {
    if (!pairing.value) return;
    await navigator.clipboard.writeText(`!dashboard link ${pairing.value.code}`);
    notice.value = "Pairing command copied.";
  });
}

async function confirmPairing(): Promise<void> {
  await operation(async () => {
    const result = await api.confirmDiscordPairing(
      confirmCode.value.trim(),
      controller.signal,
    );
    if (targets.value) targets.value.verifiedDiscordId = result.data.discordId;
    pairing.value = null;
    confirmCode.value = "";
    notice.value = "Discord account verified.";
  });
}

async function disconnect(): Promise<void> {
  await operation(async () => {
    await api.disconnectDiscord(controller.signal);
    if (targets.value) targets.value.verifiedDiscordId = null;
    destination.value = "";
    notice.value = "Discord account disconnected.";
  });
}

async function send(): Promise<void> {
  await operation(async () => {
    if (!target.value || !targets.value?.online) return;
    requestId.value ??= crypto.randomUUID();
    const result = await api
      .sendTemplateTest(
        props.targetKey,
        {
          requestId: requestId.value,
          version: props.version,
          fixture: props.fixture,
          source: props.source,
          destination: target.value,
          confirm: true,
        },
        controller.signal,
      )
      .catch((issue: unknown) => {
        // Reusing the request ID allows a receipt lookup without sending twice.
        error.value =
          issue instanceof Error ? issue.message : "The delivery response was lost.";
        return null;
      });
    if (!result) return;
    if (result.data.status === "sending") {
      notice.value = "Discord has not confirmed the test yet.";
      return;
    }
    if (result.data.status === "sent") {
      notice.value = "Test sent.";
      return;
    }
    if (result.data.status === "unknown") unknownDelivery.value = true;
    else requestId.value = null;
    error.value = result.data.detail ?? "Test delivery was not confirmed.";
  });
}

onBeforeUnmount(() => controller.abort());
defineExpose({ open });
</script>

<template>
  <dialog
    ref="dialog"
    class="confirm-dialog template-test-dialog"
    aria-labelledby="template-test-title"
    @cancel="busy && $event.preventDefault()"
  >
    <h2 id="template-test-title">Send a Discord test</h2>
    <p>
      The selected example will be marked TEST. No live recipients or queues are used.
    </p>
    <p v-if="error" role="alert" class="error-message">{{ error }}</p>
    <p v-if="notice" role="status" class="muted">{{ notice }}</p>
    <p v-if="busy && !targets" role="status" class="muted">
      Checking test destinations...
    </p>
    <p v-else-if="targets && !targets.online" class="muted">
      The bot is offline. Tests are not queued.
    </p>
    <template v-if="targets">
      <label class="studio-control">
        <span>Destination</span>
        <select v-model="destination" :disabled="busy || Boolean(requestId)">
          <option value="" disabled>Choose a test destination</option>
          <option v-if="targets.verifiedDiscordId" value="dm">My Discord DM</option>
          <option
            v-for="channel in targets.channels"
            :key="channel.id"
            :value="channel.id"
          >
            {{ channel.guildName }} / #{{ channel.name }}
          </option>
        </select>
      </label>
      <p v-if="destinationLabel" class="muted">{{ destinationLabel }}</p>
      <div v-if="targets.accountRole === 'staff'" class="pairing-controls">
        <button
          v-if="targets.verifiedDiscordId"
          type="button"
          class="text-button"
          :disabled="busy || Boolean(requestId)"
          @click="disconnect"
        >
          Disconnect verified Discord
        </button>
        <template v-else>
          <button
            type="button"
            class="inline-button"
            :disabled="busy || !targets.online"
            @click="begin"
          >
            {{ pairing ? "Get a new pairing code" : "Verify my Discord for test DMs" }}
          </button>
          <template v-if="pairing">
            <label class="studio-control">
              <span>Send this command in a Discord DM to FullParty</span>
              <input :value="`!dashboard link ${pairing.code}`" readonly />
            </label>
            <button type="button" class="text-button" :disabled="busy" @click="copy">
              <Copy :size="14" /> Copy command
            </button>
            <form class="pairing-controls" @submit.prevent="confirmPairing">
              <label class="studio-control">
                <span>Code from the bot DM</span>
                <input
                  v-model="confirmCode"
                  autocomplete="one-time-code"
                  maxlength="24"
                />
              </label>
              <button
                type="submit"
                class="inline-button"
                :disabled="
                  busy || !discordPairingCodeSchema.safeParse(confirmCode.trim()).success
                "
              >
                Verify Discord
              </button>
            </form>
          </template>
        </template>
      </div>
    </template>
    <div class="button-row">
      <button
        type="button"
        class="inline-button"
        :disabled="busy"
        @click="dialog?.close()"
      >
        Close
      </button>
      <button
        type="button"
        class="primary-button"
        :disabled="
          busy ||
          !target ||
          !targets?.online ||
          unknownDelivery ||
          notice === 'Test sent.'
        "
        @click="send"
      >
        <Send :size="15" />
        {{
          notice === "Test sent."
            ? "Sent"
            : requestId
              ? "Check delivery"
              : "Confirm test send"
        }}
      </button>
    </div>
  </dialog>
</template>
