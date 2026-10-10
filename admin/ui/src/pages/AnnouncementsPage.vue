<script setup lang="ts">
import { computed } from "vue";
import type {
  AnnouncementBatch,
  AnnouncementDelivery,
} from "../../../src/shared/contracts.js";
import { useDashboardContext } from "../composables/dashboardContext.js";
import { formatDateTime, formatNumber, humanizeKey } from "../lib/formatters.js";
import updateDraft from "../templates/bot-update.json";

const {
  announcementJson,
  announcementOverview,
  announcementError,
  announcementNotice,
  isAnnouncementLoading,
  announcementAction,
  announcementConfirmation,
  announcementPreviewRetry,
  parsedAnnouncement,
  announcementReadyCount,
  announcementSkippedCount,
  announcementAlreadySent,
  refreshAnnouncements,
  sendAnnouncementPreview,
  startNewAnnouncementPreview,
  prepareAnnouncementBroadcast,
  confirmAnnouncementBroadcast,
  cancelAnnouncementBroadcast,
} = useDashboardContext();
const isBusy = computed(() => announcementAction.value !== null);
const canPreview = computed(
  () =>
    parsedAnnouncement.value.messageJson !== null &&
    Boolean(announcementOverview.value?.previewRecipientId) &&
    !announcementPreviewRetry.value &&
    !isBusy.value,
);
const canBroadcast = computed(
  () =>
    parsedAnnouncement.value.messageJson !== null &&
    announcementReadyCount.value > 0 &&
    !isBusy.value &&
    !isAnnouncementLoading.value &&
    !announcementAlreadySent.value,
);

function loadDraft(): void {
  announcementJson.value = JSON.stringify(updateDraft, null, 2);
}

function countLabel(count: number, singular: string): string {
  return `${formatNumber(count)} ${singular}${count === 1 ? "" : "s"}`;
}

function batchSummary(batch: AnnouncementBatch): string {
  const count = (status: AnnouncementDelivery["status"]) =>
    batch.deliveries.filter((delivery) => delivery.status === status).length;
  return `${formatNumber(count("sent"))} sent · ${formatNumber(count("failed"))} failed · ${formatNumber(count("skipped"))} skipped · ${formatNumber(count("unknown"))} need review · ${formatNumber(count("queued") + count("sending"))} pending`;
}

function statusClass(status: AnnouncementDelivery["status"]): string {
  if (status === "sent") return "healthy";
  if (status === "failed") return "error";
  if (status === "unknown") return "warn";
  return status === "skipped" ? "ignored" : "";
}
</script>

<template>
  <section class="section-grid announcements">
    <article class="panel announcement-composer">
      <div class="panel-heading">
        <div>
          <h2>Write an announcement</h2>
          <p>Paste a Discord message JSON, including Components V2 or embeds.</p>
        </div>
        <button class="inline-button" type="button" :disabled="isBusy" @click="loadDraft">
          Load update draft
        </button>
      </div>
      <label for="announcement-json">Message JSON</label>
      <textarea
        id="announcement-json"
        v-model="announcementJson"
        class="announcement-json"
        spellcheck="false"
        autocomplete="off"
        :disabled="isBusy"
        :aria-invalid="Boolean(parsedAnnouncement.error)"
        aria-describedby="announcement-json-help"
        placeholder='{"content": "Hello from FullParty!"}'
      ></textarea>
      <p id="announcement-json-help" class="helper-message">
        Preview goes only to the configured bot owner's DMs. The server announcement goes
        to server channels only; it never sends DMs to members. Mentions do not ping
        anyone.
      </p>
      <p v-if="parsedAnnouncement.error" class="error-message" role="alert">
        {{ parsedAnnouncement.error }}
      </p>
      <p v-if="announcementError" class="error-message" role="alert">
        {{ announcementError }}
      </p>
      <p v-if="announcementNotice" class="announcement-notice" role="status">
        {{ announcementNotice }}
      </p>
      <div v-if="announcementPreviewRetry" class="announcement-confirmation">
        <p v-if="announcementPreviewRetry === 'unknown'">
          Check your Discord DMs first. The previous preview may have arrived; sending a
          new preview could create another copy.
        </p>
        <p v-else>The previous preview was not delivered. You can start a new attempt.</p>
        <button
          class="inline-button"
          type="button"
          :disabled="isBusy"
          @click="startNewAnnouncementPreview"
        >
          Send a new preview
        </button>
      </div>
      <p v-if="announcementAlreadySent" class="helper-message">
        This message has already been queued during this session. Check its delivery
        results below.
      </p>
      <p
        v-if="announcementOverview && !announcementOverview.previewRecipientId"
        class="helper-message"
      >
        Preview is unavailable until the bot owner account is configured.
      </p>
      <div class="announcement-actions">
        <button
          class="inline-button"
          type="button"
          :disabled="!canPreview"
          @click="sendAnnouncementPreview"
        >
          {{
            announcementAction === "preview" ? "Sending preview…" : "Send preview to me"
          }}
        </button>
        <button
          class="inline-button announcement-primary"
          type="button"
          :disabled="!canBroadcast || Boolean(announcementConfirmation)"
          @click="prepareAnnouncementBroadcast"
        >
          Send to all servers
        </button>
      </div>
      <div
        v-if="announcementConfirmation"
        class="announcement-confirmation"
        role="region"
        aria-label="Confirm server announcement"
      >
        <h3>
          Send this message to
          {{ countLabel(announcementConfirmation.count, "server channel") }}?
        </h3>
        <p>
          Each eligible server receives one copy in the destination listed below.
          {{ countLabel(announcementSkippedCount, "server") }} will be skipped.
        </p>
        <div class="announcement-actions">
          <button
            class="inline-button announcement-primary"
            type="button"
            :disabled="isBusy"
            @click="confirmAnnouncementBroadcast"
          >
            {{
              announcementAction === "broadcast"
                ? "Queuing announcement…"
                : `Confirm send to ${countLabel(announcementConfirmation.count, "server")}`
            }}
          </button>
          <button
            class="inline-button"
            type="button"
            :disabled="isBusy"
            @click="cancelAnnouncementBroadcast"
          >
            Cancel
          </button>
        </div>
      </div>
    </article>

    <article class="panel">
      <div class="panel-heading">
        <div>
          <h2>Server destinations</h2>
          <p>
            Bot Log Channels · {{ formatNumber(announcementReadyCount) }} ready ·
            {{ formatNumber(announcementSkippedCount) }} skipped
          </p>
        </div>
        <button
          class="inline-button"
          type="button"
          :disabled="isAnnouncementLoading || isBusy"
          @click="refreshAnnouncements"
        >
          {{ isAnnouncementLoading ? "Checking…" : "Refresh destinations" }}
        </button>
      </div>
      <p v-if="!announcementOverview" class="empty-state">
        {{
          isAnnouncementLoading
            ? "Loading server destinations…"
            : "Server destinations could not be loaded."
        }}
      </p>
      <p v-else-if="announcementOverview.targets.length === 0" class="empty-state">
        The bot is not connected to any servers.
      </p>
      <details v-else class="announcement-destinations">
        <summary>
          Review
          {{ countLabel(announcementOverview.targets.length, "server destination") }}
        </summary>
        <div class="announcement-target-list">
          <article
            v-for="target in announcementOverview.targets"
            :key="target.guildId"
            class="recent-row"
          >
            <div class="announcement-row-heading">
              <strong>{{ target.guildName }}</strong>
              <span
                class="status-chip"
                :class="target.status === 'ready' ? 'healthy' : 'ignored'"
                >{{ humanizeKey(target.status) }}</span
              >
            </div>
            <span v-if="target.channelId"
              >Channel:
              <a
                :href="`https://discord.com/channels/${target.guildId}/${target.channelId}`"
                target="_blank"
                rel="noopener noreferrer"
                >{{ target.channelId }}</a
              ></span
            >
            <span v-if="target.detail">{{ target.detail }}</span>
          </article>
        </div>
      </details>
    </article>

    <article class="panel">
      <div class="panel-heading">
        <div>
          <h2>Delivery history</h2>
          <p>
            Progress is refreshed while this page is open. Announcements continue sending
            if you leave.
          </p>
        </div>
      </div>
      <p v-if="!announcementOverview?.batches.length" class="empty-state">
        No server announcements yet.
      </p>
      <div v-else class="recent-list">
        <details
          v-for="batch in announcementOverview.batches"
          :key="batch.id"
          class="announcement-batch"
        >
          <summary>
            <span
              ><strong>{{ formatDateTime(batch.createdAt) }}</strong
              ><small>{{ batchSummary(batch) }}</small></span
            >
            <span class="status-chip">{{ humanizeKey(batch.status) }}</span>
          </summary>
          <div class="announcement-target-list">
            <article
              v-for="delivery in batch.deliveries"
              :key="delivery.guildId"
              class="recent-row"
            >
              <div class="announcement-row-heading">
                <strong>{{ delivery.guildName }}</strong>
                <span class="status-chip" :class="statusClass(delivery.status)">{{
                  delivery.status === "unknown"
                    ? "Needs review"
                    : humanizeKey(delivery.status)
                }}</span>
              </div>
              <span v-if="delivery.detail">{{ delivery.detail }}</span>
              <span v-if="delivery.status === 'unknown'"
                >Check this server's channel before sending again; Discord may have
                received the message.</span
              >
              <a
                v-if="delivery.messageId && delivery.channelId"
                :href="`https://discord.com/channels/${delivery.guildId}/${delivery.channelId}/${delivery.messageId}`"
                target="_blank"
                rel="noopener noreferrer"
                >Open sent message</a
              >
            </article>
          </div>
        </details>
      </div>
    </article>
  </section>
</template>

<style scoped>
.announcement-composer {
  display: grid;
  gap: 14px;
}
.announcement-composer .panel-heading {
  margin: 0;
}
.announcement-json {
  width: 100%;
  min-height: 340px;
  max-height: 70vh;
  resize: vertical;
  border: 1px solid rgba(196, 181, 253, 0.24);
  border-radius: 8px;
  background: #07050d;
  color: #e9e4f7;
  padding: 14px;
  font:
    0.84rem/1.6 Consolas,
    "Liberation Mono",
    monospace;
  tab-size: 2;
}
.announcement-json:focus {
  outline: 2px solid #a78bfa;
  outline-offset: 2px;
}
.announcement-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.announcement-primary {
  background: #8b5cf6;
}
.announcement-notice,
.announcement-confirmation {
  margin: 0;
  border: 1px solid rgba(196, 181, 253, 0.28);
  border-radius: 8px;
  background: rgba(139, 92, 246, 0.12);
  padding: 14px;
  line-height: 1.5;
}
.announcement-confirmation h3 {
  margin: 0;
  font-size: 1rem;
}
.announcement-confirmation p {
  color: #d8d2e8;
}
.announcements .error-message {
  margin: 0;
}
.announcements a {
  color: #c4b5fd;
  overflow-wrap: anywhere;
}
.announcement-destinations summary {
  cursor: pointer;
  color: #d8d2e8;
  font-weight: 650;
}
.announcement-target-list {
  display: grid;
  gap: 10px;
  max-height: 400px;
  overflow: auto;
  margin-top: 14px;
}
.announcement-row-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.announcement-batch {
  border: 1px solid rgba(196, 181, 253, 0.14);
  border-radius: 8px;
  padding: 14px;
}
.announcement-batch summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  cursor: pointer;
}
.announcement-batch summary > span:first-child {
  display: grid;
  gap: 7px;
}
.announcement-batch small {
  color: #bdb6ce;
}
@media (max-width: 560px) {
  .announcement-row-heading,
  .announcement-batch summary {
    align-items: start;
    flex-direction: column;
  }
}
</style>
