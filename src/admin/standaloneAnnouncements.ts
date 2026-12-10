import type { AdminAnnouncements } from "@fullparty/admin";
import {
  announcementBatchResponseSchema,
  announcementOverviewResponseSchema,
  announcementPreviewResponseSchema,
} from "@fullparty/admin/schemas";
import type { SqliteAnnouncementStore } from "./announcements/store.js";
import { renderAnnouncement } from "./announcementRender.js";
import { BotBridgeUnavailable, type BotBridgeClient } from "./botBridgeClient.js";

export function standaloneAnnouncements(
  bridge: BotBridgeClient,
  store: Pick<SqliteAnnouncementStore, "get" | "list">,
): AdminAnnouncements {
  return {
    async overview() {
      try {
        return await bridge.call(
          { action: "announcement-overview" },
          announcementOverviewResponseSchema.shape.data,
        );
      } catch (error) {
        if (!(error instanceof BotBridgeUnavailable)) throw error;
        return {
          targets: [],
          targetsRevision: "offline",
          batches: store.list(),
          previewRecipientId: null,
        };
      }
    },
    getBatch: (id) => store.get(id),
    render: renderAnnouncement,
    preview: (messageJson, requestId) =>
      bridge.call(
        { action: "announcement-preview", messageJson, requestId },
        announcementPreviewResponseSchema.shape.data,
      ),
    broadcast: (messageJson, requestId, targetsRevision) =>
      bridge.call(
        { action: "announcement-broadcast", messageJson, requestId, targetsRevision },
        announcementBatchResponseSchema.shape.data,
      ),
  };
}
