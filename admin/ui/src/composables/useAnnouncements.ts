import { computed, onBeforeUnmount, ref, watch } from "vue";
import type { AnnouncementOverview } from "../../../src/shared/contracts.js";
import { AdminApiError, type AdminApiClient } from "../api/adminApiClient.js";

type AnnouncementApi = Pick<
  AdminApiClient,
  "getAnnouncements" | "previewAnnouncement" | "broadcastAnnouncement"
>;
type SendRequest = { messageJson: string; requestId: string };
type BroadcastRequest = SendRequest & { targetsRevision: string };
type Confirmation = { messageJson: string; targetsRevision: string; count: number };

export function useAnnouncements(
  api: AnnouncementApi,
  getToken: () => string,
  onUnauthorized: () => void,
) {
  const announcementJson = ref("");
  const announcementOverview = ref<AnnouncementOverview | null>(null);
  const announcementError = ref("");
  const announcementNotice = ref("");
  const isAnnouncementLoading = ref(false);
  const announcementAction = ref<"preview" | "broadcast" | null>(null);
  const announcementConfirmation = ref<Confirmation | null>(null);
  const announcementPreviewRetry = ref<"failed" | "unknown" | null>(null);
  const acceptedBroadcasts = ref(new Set<string>());
  const pendingPreviews = new Map<string, SendRequest>();
  const pendingBroadcasts = new Map<string, BroadcastRequest>();
  let readRequest: AbortController | undefined;
  let refreshPending: Promise<boolean> | undefined;
  let writeRequest: AbortController | undefined;
  let active = false;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const parsedAnnouncement = computed(() => {
    if (!announcementJson.value.trim()) return { messageJson: null, error: "" };
    if (new TextEncoder().encode(announcementJson.value).byteLength > 64 * 1024) {
      return { messageJson: null, error: "The message JSON must be 64 KiB or smaller." };
    }
    try {
      const source = announcementJson.value
        .trim()
        .replace(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i, "$1");
      const value: unknown = JSON.parse(source);
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return { messageJson: null, error: "Paste a Discord message JSON object." };
      }
      // JSON whitespace and property order do not create a new send operation.
      return {
        messageJson: JSON.stringify(value, (_key, entry: unknown) => {
          if (entry === null || typeof entry !== "object" || Array.isArray(entry))
            return entry;
          return Object.fromEntries(
            Object.entries(entry).sort(([left], [right]) => left.localeCompare(right)),
          );
        }),
        error: "",
      };
    } catch (error) {
      return {
        messageJson: null,
        error: error instanceof Error ? error.message : "Invalid JSON.",
      };
    }
  });
  const announcementReadyCount = computed(
    () =>
      announcementOverview.value?.targets.filter((target) => target.status === "ready")
        .length ?? 0,
  );
  const announcementSkippedCount = computed(
    () =>
      (announcementOverview.value?.targets.length ?? 0) - announcementReadyCount.value,
  );
  const announcementAlreadySent = computed(() => {
    const json = parsedAnnouncement.value.messageJson;
    return json !== null && acceptedBroadcasts.value.has(json);
  });

  function handleError(error: unknown): void {
    if (error instanceof AdminApiError && error.status === 401) {
      onUnauthorized();
      return;
    }
    announcementError.value =
      error instanceof Error ? error.message : "Unable to send the announcement.";
  }

  function refreshAnnouncements(): Promise<boolean> {
    if (refreshPending) return refreshPending;
    const request = readAnnouncements();
    refreshPending = request;
    void request.finally(() => {
      if (refreshPending === request) refreshPending = undefined;
    });
    return request;
  }

  async function readAnnouncements(): Promise<boolean> {
    if (readRequest || !getToken()) return false;
    const controller = new AbortController();
    readRequest = controller;
    isAnnouncementLoading.value = true;
    try {
      const response = await api.getAnnouncements(getToken(), controller.signal);
      if (controller.signal.aborted) return false;
      announcementOverview.value = response.data;
      const confirmation = announcementConfirmation.value;
      if (
        confirmation &&
        confirmation.targetsRevision !== response.data.targetsRevision
      ) {
        announcementConfirmation.value = null;
        announcementNotice.value =
          "The server list changed. Review the destinations before sending.";
      }
      return true;
    } catch (error) {
      if (!controller.signal.aborted) handleError(error);
      return false;
    } finally {
      if (readRequest === controller) {
        readRequest = undefined;
        isAnnouncementLoading.value = false;
      }
    }
  }

  async function sendAnnouncementPreview(): Promise<void> {
    const messageJson = parsedAnnouncement.value.messageJson;
    if (
      !messageJson ||
      !getToken() ||
      announcementAction.value ||
      !announcementOverview.value?.previewRecipientId
    )
      return;
    announcementError.value = "";
    announcementNotice.value = "";
    announcementAction.value = "preview";
    const controller = new AbortController();
    writeRequest = controller;
    const body = pendingPreviews.get(messageJson) ?? {
      messageJson,
      requestId: crypto.randomUUID(),
    };
    pendingPreviews.set(messageJson, body);
    try {
      await api.previewAnnouncement(getToken(), body, controller.signal);
      if (controller.signal.aborted) return;
      pendingPreviews.delete(messageJson);
      announcementPreviewRetry.value = null;
      announcementNotice.value = "Preview sent to your Discord DMs.";
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof AdminApiError) {
        if (error.code === "announcement_preview_failed")
          announcementPreviewRetry.value = "failed";
        if (error.code === "announcement_preview_unknown")
          announcementPreviewRetry.value = "unknown";
      }
      handleError(error);
    } finally {
      if (writeRequest === controller) {
        writeRequest = undefined;
        announcementAction.value = null;
      }
    }
  }

  async function startNewAnnouncementPreview(): Promise<void> {
    const messageJson = parsedAnnouncement.value.messageJson;
    if (!messageJson || !announcementPreviewRetry.value || announcementAction.value)
      return;
    pendingPreviews.delete(messageJson);
    announcementPreviewRetry.value = null;
    await sendAnnouncementPreview();
  }

  async function prepareAnnouncementBroadcast(): Promise<void> {
    const messageJson = parsedAnnouncement.value.messageJson;
    if (!messageJson || announcementAction.value || announcementAlreadySent.value) return;
    announcementError.value = "";
    announcementNotice.value = "";
    if (!(await refreshAnnouncements())) return;
    if (parsedAnnouncement.value.messageJson !== messageJson) return;
    const overview = announcementOverview.value;
    if (!overview || announcementReadyCount.value === 0) return;
    announcementConfirmation.value = {
      messageJson,
      targetsRevision: overview.targetsRevision,
      count: announcementReadyCount.value,
    };
  }

  async function confirmAnnouncementBroadcast(): Promise<void> {
    const confirmation = announcementConfirmation.value;
    if (
      !confirmation ||
      !getToken() ||
      announcementAction.value ||
      announcementAlreadySent.value
    )
      return;
    if (confirmation.messageJson !== parsedAnnouncement.value.messageJson) {
      announcementConfirmation.value = null;
      return;
    }
    announcementError.value = "";
    announcementNotice.value = "";
    announcementAction.value = "broadcast";
    const controller = new AbortController();
    writeRequest = controller;
    // A lost response must retry the same operation, including its original snapshot.
    const body = pendingBroadcasts.get(confirmation.messageJson) ?? {
      messageJson: confirmation.messageJson,
      targetsRevision: confirmation.targetsRevision,
      requestId: crypto.randomUUID(),
    };
    pendingBroadcasts.set(body.messageJson, body);
    try {
      const response = await api.broadcastAnnouncement(
        getToken(),
        body,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      acceptedBroadcasts.value.add(body.messageJson);
      pendingBroadcasts.delete(body.messageJson);
      announcementConfirmation.value = null;
      const overview = announcementOverview.value;
      if (overview)
        overview.batches = [
          response.data,
          ...overview.batches.filter((batch) => batch.id !== response.data.id),
        ];
      announcementNotice.value =
        "Announcement queued for server channels. Delivery progress is shown below.";
      await refreshAnnouncements();
    } catch (error) {
      if (controller.signal.aborted) return;
      if (
        error instanceof AdminApiError &&
        [
          "announcement_targets_changed",
          "announcement_no_targets",
          "announcement_request_conflict",
        ].includes(error.code)
      ) {
        pendingBroadcasts.delete(body.messageJson);
        announcementConfirmation.value = null;
        await refreshAnnouncements();
      }
      handleError(error);
    } finally {
      if (writeRequest === controller) {
        writeRequest = undefined;
        announcementAction.value = null;
      }
    }
  }

  function cancelAnnouncementBroadcast(): void {
    if (!announcementAction.value) announcementConfirmation.value = null;
  }

  async function poll(currentGeneration: number): Promise<void> {
    await refreshAnnouncements();
    if (active && currentGeneration === generation)
      timer = setTimeout(() => {
        void poll(currentGeneration);
      }, 3_000);
  }

  function stop(): void {
    active = false;
    generation++;
    clearTimeout(timer);
    timer = undefined;
    readRequest?.abort();
    readRequest = undefined;
    refreshPending = undefined;
    isAnnouncementLoading.value = false;
  }

  function setActive(value: boolean): void {
    if (!value) {
      stop();
      return;
    }
    if (!active) {
      active = true;
      void poll(generation);
    }
  }

  function clear(): void {
    stop();
    writeRequest?.abort();
    writeRequest = undefined;
    announcementAction.value = null;
    announcementJson.value = "";
    announcementOverview.value = null;
    announcementError.value = "";
    announcementNotice.value = "";
    announcementConfirmation.value = null;
    announcementPreviewRetry.value = null;
    acceptedBroadcasts.value.clear();
    pendingPreviews.clear();
    pendingBroadcasts.clear();
  }

  watch(announcementJson, () => {
    announcementConfirmation.value = null;
    announcementPreviewRetry.value = null;
  });
  onBeforeUnmount(clear);
  return {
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
    setActive,
    clear,
  };
}
