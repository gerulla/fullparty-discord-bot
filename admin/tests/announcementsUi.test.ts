import { afterEach, describe, expect, it, vi } from "vitest";
import { createRenderer, nextTick } from "vue";
import type { AnnouncementOverview, AnnouncementBatch } from "../src/shared/contracts.js";
import { AdminApiClient, AdminApiError } from "../ui/src/api/adminApiClient.js";
import { useAnnouncements } from "../ui/src/composables/useAnnouncements.js";

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Expected test value to exist.");
  return value;
}

const overview: AnnouncementOverview = {
  previewRecipientId: "owner",
  targetsRevision: "revision-one",
  targets: [
    {
      guildId: "guild-one",
      guildName: "Raiders",
      channelId: "bot-log",
      status: "ready",
      detail: null,
    },
    {
      guildId: "guild-two",
      guildName: "Unconfigured",
      channelId: null,
      status: "skipped",
      detail: "No Bot Log Channel configured.",
    },
  ],
  batches: [],
};
const batch: AnnouncementBatch = {
  id: "batch-one",
  createdAt: "2026-10-10T12:00:00.000Z",
  status: "queued",
  deliveries: [{ ...required(overview.targets[0]), status: "queued", messageId: null }],
};

// Mount the composable in Vue's real lifecycle without a browser or Discord connection.
const renderer = createRenderer<object, object>({
  createElement: () => ({}),
  createText: () => ({}),
  createComment: () => ({}),
  insert: () => undefined,
  remove: () => undefined,
  setText: () => undefined,
  setElementText: () => undefined,
  patchProp: () => undefined,
  parentNode: () => null,
  nextSibling: () => null,
});
const unmounts: (() => void)[] = [];
function setup() {
  const api = {
    getAnnouncements: vi
      .fn<AdminApiClient["getAnnouncements"]>()
      .mockImplementation(() => Promise.resolve({ data: structuredClone(overview) })),
    previewAnnouncement: vi
      .fn<AdminApiClient["previewAnnouncement"]>()
      .mockResolvedValue({ data: { messageId: "preview-one", discordUserId: "owner" } }),
    broadcastAnnouncement: vi
      .fn<AdminApiClient["broadcastAnnouncement"]>()
      .mockResolvedValue({ data: structuredClone(batch) }),
  };
  const unauthorized = vi.fn();
  let state!: ReturnType<typeof useAnnouncements>;
  const app = renderer.createApp({
    setup() {
      state = useAnnouncements(api, () => "admin-token", unauthorized);
      return () => null;
    },
  });
  app.mount({});
  unmounts.push(() => {
    app.unmount();
  });
  state.announcementJson.value = '{"content":"Hello"}';
  return { api, state, unauthorized, app };
}

afterEach(() => {
  unmounts.splice(0).forEach((unmount) => {
    unmount();
  });
  vi.useRealTimers();
});

describe("announcement composer", () => {
  it("requires a reviewed destination snapshot before broadcasting", async () => {
    const { api, state } = setup();
    await state.confirmAnnouncementBroadcast();
    expect(api.broadcastAnnouncement).not.toHaveBeenCalled();
    await state.prepareAnnouncementBroadcast();
    expect(state.announcementConfirmation.value).toMatchObject({
      count: 1,
      targetsRevision: "revision-one",
    });
    expect(state.announcementSkippedCount.value).toBe(1);
    expect(api.broadcastAnnouncement).not.toHaveBeenCalled();
    await state.confirmAnnouncementBroadcast();
    expect(api.broadcastAnnouncement).toHaveBeenCalledTimes(1);
    expect(required(api.broadcastAnnouncement.mock.calls[0])[0]).toBe("admin-token");
    expect(required(api.broadcastAnnouncement.mock.calls[0])[1]).toMatchObject({
      messageJson: '{"content":"Hello"}',
      targetsRevision: "revision-one",
    });
    expect(required(api.broadcastAnnouncement.mock.calls[0])[1].requestId).toMatch(
      /^[a-f\d-]{36}$/,
    );
    expect(state.announcementAlreadySent.value).toBe(true);
    await state.prepareAnnouncementBroadcast();
    await state.confirmAnnouncementBroadcast();
    expect(api.broadcastAnnouncement).toHaveBeenCalledTimes(1);
  });

  it("cancels confirmation when JSON or the server destinations change", async () => {
    const { api, state } = setup();
    await state.prepareAnnouncementBroadcast();
    state.announcementJson.value = '{"content":"Changed"}';
    await nextTick();
    expect(state.announcementConfirmation.value).toBeNull();
    await state.prepareAnnouncementBroadcast();
    api.getAnnouncements.mockResolvedValueOnce({
      data: { ...overview, targetsRevision: "revision-two" },
    });
    await state.refreshAnnouncements();
    expect(state.announcementConfirmation.value).toBeNull();
    await state.confirmAnnouncementBroadcast();
    expect(api.broadcastAnnouncement).not.toHaveBeenCalled();
  });

  it("waits for an in-flight destination refresh and allows cancelling without sending", async () => {
    const { api, state } = setup();
    let resolve!: (value: { data: AnnouncementOverview }) => void;
    api.getAnnouncements.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const refresh = state.refreshAnnouncements();
    const prepare = state.prepareAnnouncementBroadcast();
    expect(api.getAnnouncements).toHaveBeenCalledTimes(1);
    resolve({ data: overview });
    await Promise.all([refresh, prepare]);
    expect(state.announcementConfirmation.value?.count).toBe(1);
    state.cancelAnnouncementBroadcast();
    await state.confirmAnnouncementBroadcast();
    expect(api.broadcastAnnouncement).not.toHaveBeenCalled();
  });

  it("reuses a broadcast request after a lost acknowledgement, including its original snapshot", async () => {
    const { api, state } = setup();
    api.broadcastAnnouncement.mockRejectedValueOnce(
      new AdminApiError("Lost response", 0, "network_error"),
    );
    await state.prepareAnnouncementBroadcast();
    await state.confirmAnnouncementBroadcast();
    const first = required(api.broadcastAnnouncement.mock.calls[0])[1];
    api.getAnnouncements.mockResolvedValue({
      data: { ...overview, targetsRevision: "revision-two" },
    });
    await state.prepareAnnouncementBroadcast();
    await state.confirmAnnouncementBroadcast();
    expect(required(api.broadcastAnnouncement.mock.calls[1])[1]).toEqual(first);
  });

  it("retains an uncertain request when switching to another draft and back", async () => {
    const { api, state } = setup();
    api.broadcastAnnouncement.mockRejectedValue(
      new AdminApiError("Lost response", 0, "network_error"),
    );
    state.announcementJson.value = '{"content":"Hello","flags":0}';
    await state.prepareAnnouncementBroadcast();
    await state.confirmAnnouncementBroadcast();
    const first = required(api.broadcastAnnouncement.mock.calls[0])[1];
    state.announcementJson.value = '{"content":"Different"}';
    await state.prepareAnnouncementBroadcast();
    await state.confirmAnnouncementBroadcast();
    state.announcementJson.value = '```json\n{ "flags": 0, "content": "Hello" }\n```';
    await state.prepareAnnouncementBroadcast();
    await state.confirmAnnouncementBroadcast();
    expect(required(api.broadcastAnnouncement.mock.calls[2])[1]).toEqual(first);
  });

  it("requires fresh confirmation after a definitive changed-target rejection", async () => {
    const { api, state } = setup();
    api.broadcastAnnouncement.mockRejectedValueOnce(
      new AdminApiError("Review destinations", 409, "announcement_targets_changed"),
    );
    await state.prepareAnnouncementBroadcast();
    await state.confirmAnnouncementBroadcast();
    expect(state.announcementConfirmation.value).toBeNull();
    await state.prepareAnnouncementBroadcast();
    await state.confirmAnnouncementBroadcast();
    expect(required(api.broadcastAnnouncement.mock.calls[1])[1].requestId).not.toBe(
      required(api.broadcastAnnouncement.mock.calls[0])[1].requestId,
    );
  });

  it("retries a lost preview acknowledgement without creating a new delivery", async () => {
    const { api, state } = setup();
    await state.refreshAnnouncements();
    api.previewAnnouncement.mockRejectedValueOnce(
      new AdminApiError("Lost response", 0, "network_error"),
    );
    await state.sendAnnouncementPreview();
    await state.sendAnnouncementPreview();
    expect(required(api.previewAnnouncement.mock.calls[1])[1]).toEqual(
      required(api.previewAnnouncement.mock.calls[0])[1],
    );
    expect(state.announcementNotice.value).toContain("Preview sent");
    await state.sendAnnouncementPreview();
    expect(required(api.previewAnnouncement.mock.calls[2])[1].requestId).not.toBe(
      required(api.previewAnnouncement.mock.calls[0])[1].requestId,
    );
  });

  it("requires an explicit new-preview action for a terminal uncertain delivery", async () => {
    const { api, state } = setup();
    await state.refreshAnnouncements();
    api.previewAnnouncement.mockRejectedValueOnce(
      new AdminApiError("Check your DMs", 502, "announcement_preview_unknown"),
    );
    await state.sendAnnouncementPreview();
    expect(state.announcementPreviewRetry.value).toBe("unknown");
    expect(api.previewAnnouncement).toHaveBeenCalledTimes(1);
    await state.startNewAnnouncementPreview();
    expect(required(api.previewAnnouncement.mock.calls[1])[1].requestId).not.toBe(
      required(api.previewAnnouncement.mock.calls[0])[1].requestId,
    );
  });

  it("does not preview without an owner or broadcast without eligible servers", async () => {
    const { api, state } = setup();
    api.getAnnouncements.mockResolvedValue({
      data: { ...overview, previewRecipientId: null, targets: [] },
    });
    await state.refreshAnnouncements();
    await state.sendAnnouncementPreview();
    await state.prepareAnnouncementBroadcast();
    await state.confirmAnnouncementBroadcast();
    expect(api.previewAnnouncement).not.toHaveBeenCalled();
    expect(api.broadcastAnnouncement).not.toHaveBeenCalled();
  });

  it("stops polling on navigation and ignores a read finishing after logout", async () => {
    vi.useFakeTimers();
    const { api, state } = setup();
    state.setActive(true);
    await vi.advanceTimersByTimeAsync(3_001);
    expect(api.getAnnouncements).toHaveBeenCalledTimes(2);
    state.setActive(false);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(api.getAnnouncements).toHaveBeenCalledTimes(2);
    let resolve!: (value: { data: AnnouncementOverview }) => void;
    api.getAnnouncements.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const read = state.refreshAnnouncements();
    const signal = required(api.getAnnouncements.mock.lastCall)[1];
    state.clear();
    expect(signal?.aborted).toBe(true);
    resolve({ data: overview });
    await read;
    expect(state.announcementOverview.value).toBeNull();
    expect(state.announcementJson.value).toBe("");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cleans up a pending send on logout without displaying its late result", async () => {
    const { api, state } = setup();
    await state.refreshAnnouncements();
    let resolve!: (value: { data: { messageId: string; discordUserId: string } }) => void;
    api.previewAnnouncement.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const send = state.sendAnnouncementPreview();
    state.clear();
    expect(required(api.previewAnnouncement.mock.lastCall)[2]?.aborted).toBe(true);
    resolve({ data: { messageId: "late", discordUserId: "owner" } });
    await send;
    expect(state.announcementNotice.value).toBe("");
    expect(state.announcementAction.value).toBeNull();
  });

  it("logs out on authentication failure", async () => {
    const { api, state, unauthorized } = setup();
    api.getAnnouncements.mockRejectedValueOnce(
      new AdminApiError("Expired", 401, "unauthorized"),
    );
    await state.refreshAnnouncements();
    expect(unauthorized).toHaveBeenCalledOnce();
  });
});

describe("announcement API client", () => {
  it("sends the JSON request with authentication and validates the receipt", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ data: batch }, { status: 202 }));
    const api = new AdminApiClient(fetcher);
    const body = {
      messageJson: '{"content":"Hello"}',
      requestId: "request-id",
      targetsRevision: "revision-one",
    };
    await expect(api.broadcastAnnouncement("admin-token", body)).resolves.toEqual({
      data: batch,
    });
    expect(fetcher).toHaveBeenCalledWith(
      "/admin/api/announcements/broadcast",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify(body),
        redirect: "error",
        headers: {
          accept: "application/json",
          authorization: "Bearer admin-token",
          "content-type": "application/json",
        },
      }),
    );
  });

  it("preserves safe server error codes and bounded explanations", async () => {
    const api = new AdminApiClient(() =>
      Promise.resolve(
        Response.json(
          { error: "announcement_targets_changed", message: "x".repeat(2_000) },
          { status: 409 },
        ),
      ),
    );
    await expect(
      api.broadcastAnnouncement("admin-token", {
        messageJson: "{}",
        requestId: "id",
        targetsRevision: "revision",
      }),
    ).rejects.toMatchObject({
      code: "announcement_targets_changed",
      status: 409,
      message: "x".repeat(1_000),
    });
  });
});
