export type PendingAnnouncement = {
  batchId: string;
  guildId: string;
  channelId: string;
  nonce: string;
  payload: Record<string, unknown>;
};

export type StoredPreview = {
  request_id: string;
  discord_user_id: string;
  payload_json: string;
  nonce: string;
  status: "sending" | "sent" | "failed" | "unknown";
  message_id: string | null;
};
