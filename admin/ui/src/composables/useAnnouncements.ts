import { computed, onBeforeUnmount, ref, watch } from "vue";
import type { AnnouncementOverview } from "../../../src/shared/contracts.js";
import { AdminApiError, type AdminApiClient } from "../api/adminApiClient.js";
import { useAnnouncementDraft } from "./useAnnouncementDraft.js";

type AnnouncementApi = Pick<
  AdminApiClient,
  | "getAnnouncements"
  | "renderAnnouncement"
  | "previewAnnouncement"
  | "broadcastAnnouncement"
>;
type SendRequest = { messageJson: string; requestId: string };
type BroadcastRequest = SendRequest & { targetsRevision: string };
type Confirmation = { messageJson: string; targetsRevision: string; count: number };

export function useAnnouncements(
  api: AnnouncementApi,
  hasSession: () => boolean,
  onUnauthorized: () => void,
) {
  const draft = useAnnouncementDraft(api, hasSession, onUnauthorized);
  const { parsedAnnouncement, currentMessage } = draft;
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
    if (readRequest || !hasSession()) return false;
    const controller = new AbortController();
    readRequest = controller;
    isAnnouncementLoading.value = true;
    try {
      const response = await api.getAnnouncements(controller.signal);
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
    const messageJson = parsedAnnouncement.value.messageJson ?? (await currentMessage());
    if (
      !messageJson ||
      messageJson !== parsedAnnouncement.value.messageJson ||
      !hasSession() ||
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
      await api.previewAnnouncement(body, controller.signal);
      if (controller.signal.aborted) return;
      pendingPreviews.delete(messageJson);
      announcementPreviewRetry.value = null;
      announcementNotice.value = "Preview sent to the configured bot owner's DMs.";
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
    // Review may wait for a live destination snapshot, but must never pick up a newer draft.
    const messageJson = parsedAnnouncement.value.messageJson ?? (await currentMessage());
    if (
      !messageJson ||
      messageJson !== parsedAnnouncement.value.messageJson ||
      announcementAction.value ||
      announcementAlreadySent.value
    )
      return;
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
      !hasSession() ||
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
      const response = await api.broadcastAnnouncement(body, controller.signal);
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
    draft.clearDraft();
    announcementOverview.value = null;
    announcementError.value = "";
    announcementNotice.value = "";
    announcementConfirmation.value = null;
    announcementPreviewRetry.value = null;
    acceptedBroadcasts.value.clear();
    pendingPreviews.clear();
    pendingBroadcasts.clear();
  }

  watch(draft.draftKey, () => {
    announcementConfirmation.value = null;
    announcementPreviewRetry.value = null;
  });
  onBeforeUnmount(clear);
  return {
    ...draft,
    announcementOverview,
    announcementError,
    announcementNotice,
    isAnnouncementLoading,
    announcementAction,
    announcementConfirmation,
    announcementPreviewRetry,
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
