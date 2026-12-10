import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import type {
  AnnouncementRenderRequest,
  MessageTemplate,
} from "../../../src/shared/contracts.js";
import { AdminApiError, type AdminApiClient } from "../api/adminApiClient.js";

type ComponentsDraft = Extract<MessageTemplate, { mode: "components" }>;
type ClassicDraft = Extract<MessageTemplate, { mode: "classic" }>;
type ComposerMode = "components" | "classic" | "source";
const emptyComponents = (): ComponentsDraft => ({
  version: 1,
  mode: "components",
  blocks: [{ type: "text", text: "" }],
});
const emptyClassic = (): ClassicDraft => ({
  version: 1,
  mode: "classic",
  content: "",
  links: [],
});

export function useAnnouncementDraft(
  api: Pick<AdminApiClient, "renderAnnouncement">,
  hasSession: () => boolean,
  onUnauthorized: () => void,
) {
  const announcementMode = ref<ComposerMode>("components");
  const announcementJson = ref("");
  const announcementComponents = ref(emptyComponents());
  const announcementClassic = ref(emptyClassic());
  const announcementRenderBusy = ref(false);
  const rendered = shallowRef<{
    key: string;
    message: Record<string, unknown> | null;
    error: string;
  }>();
  let pending:
    | { key: string; controller: AbortController; request: Promise<void> }
    | undefined;
  let debounce: ReturnType<typeof setTimeout> | undefined;

  const input = computed<AnnouncementRenderRequest | null>(() => {
    if (announcementMode.value === "source") {
      const messageJson = announcementJson.value.trim();
      return messageJson ? { mode: "source", messageJson } : null;
    }
    const definition =
      announcementMode.value === "classic"
        ? announcementClassic.value
        : announcementComponents.value;
    if (
      definition.mode === "classic" &&
      !definition.content.trim() &&
      !definition.embed &&
      !definition.links.length
    )
      return null;
    if (
      definition.mode === "components" &&
      definition.blocks.length <= 1 &&
      (definition.blocks.length === 0 ||
        (definition.blocks[0]?.type === "text" &&
          !definition.blocks[0].text.trim() &&
          !definition.blocks[0].lines?.length))
    )
      return null;
    return { mode: "visual", definition };
  });
  const draftKey = computed(() => JSON.stringify(input.value));
  const parsedAnnouncement = computed(() => {
    const result = rendered.value;
    if (result?.key !== draftKey.value)
      return { message: null, messageJson: null, error: "" };
    return {
      message: result.message,
      messageJson: result.message ? JSON.stringify(result.message) : null,
      error: result.error,
    };
  });

  function cancel(): void {
    clearTimeout(debounce);
    debounce = undefined;
    pending?.controller.abort();
    pending = undefined;
    announcementRenderBusy.value = false;
  }

  async function currentMessage(): Promise<string | null> {
    const key = draftKey.value;
    const command = input.value;
    if (!command || !hasSession()) return null;
    if (rendered.value?.key === key && rendered.value.message)
      return parsedAnnouncement.value.messageJson;
    if (pending?.key !== key) {
      cancel();
      if (
        new TextEncoder().encode(key).byteLength > 95 * 1024 ||
        (command.mode === "source" &&
          new TextEncoder().encode(command.messageJson).byteLength > 64 * 1024)
      ) {
        rendered.value = {
          key,
          message: null,
          error: "This announcement exceeds the maximum draft size.",
        };
        return null;
      }
      const controller = new AbortController();
      announcementRenderBusy.value = true;
      const request = api
        .renderAnnouncement(command, controller.signal)
        .then(({ data }) => {
          if (!controller.signal.aborted && draftKey.value === key)
            rendered.value = { key, message: data, error: "" };
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted || draftKey.value !== key) return;
          if (error instanceof AdminApiError && error.status === 401) onUnauthorized();
          else
            rendered.value = {
              key,
              message: null,
              error:
                error instanceof Error ? error.message : "Unable to render the preview.",
            };
        })
        .finally(() => {
          if (pending?.controller === controller) {
            pending = undefined;
            announcementRenderBusy.value = false;
          }
        });
      pending = { key, controller, request };
    }
    await pending.request;
    return draftKey.value === key ? parsedAnnouncement.value.messageJson : null;
  }

  watch(draftKey, () => {
    if (pending?.key === draftKey.value) return;
    cancel();
    if (input.value) {
      announcementRenderBusy.value = true;
      debounce = setTimeout(() => {
        void currentMessage();
      }, 230);
    }
  });

  function clearDraft(): void {
    cancel();
    announcementMode.value = "components";
    announcementJson.value = "";
    announcementComponents.value = emptyComponents();
    announcementClassic.value = emptyClassic();
    rendered.value = undefined;
  }

  onBeforeUnmount(cancel);
  return {
    announcementMode,
    announcementJson,
    announcementClassic,
    announcementComponents,
    announcementRenderBusy,
    parsedAnnouncement,
    draftKey,
    currentMessage,
    clearDraft,
  };
}
