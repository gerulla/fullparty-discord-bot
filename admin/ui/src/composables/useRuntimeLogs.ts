import { onBeforeUnmount, ref } from "vue";
import type { ConsoleEntry } from "../../../src/shared/contracts.js";
import { AdminApiError, type AdminApiClient } from "../api/adminApiClient.js";

type Filters = { q: string; level: string; guild: string; from: string; through: string };
const maxVisible = 250;

export function useRuntimeLogs(
  api: AdminApiClient,
  hasSession: () => boolean,
  onUnauthorized: () => void,
) {
  const runtimeLogs = ref<ConsoleEntry[]>([]);
  const retentionDays = ref(30);
  const isLogLoading = ref(false);
  const logErrorMessage = ref("");
  const logMode = ref<"live" | "paused" | "history">("live");
  const logMissed = ref(false);
  const olderCursor = ref<string | null>(null);
  const filters = ref<Filters>({ q: "", level: "", guild: "", from: "", through: "" });
  let head: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active = false;
  let generation = 0;
  let request: AbortController | undefined;

  async function read(mode: "first" | "latest" | "older"): Promise<void> {
    if (request || !hasSession() || (mode === "older" && !olderCursor.value)) return;
    const controller = new AbortController();
    request = controller;
    isLogLoading.value = mode !== "latest";
    logErrorMessage.value = "";
    const params = new URLSearchParams({ limit: String(maxVisible) });
    for (const [key, value] of Object.entries(filters.value)) {
      if (value.trim()) params.set(key, value.trim());
    }
    if (mode === "older" && olderCursor.value) params.set("before", olderCursor.value);
    if (mode === "latest" && head) params.set("after", head);
    try {
      const { data } = await api.getConsole(params, controller.signal);
      if (controller.signal.aborted) return;
      retentionDays.value = data.retentionDays;
      if (mode === "older") {
        runtimeLogs.value = data.entries;
        olderCursor.value = data.older;
      } else {
        const delta = mode === "latest" && head !== null;
        if (delta && data.missed) {
          runtimeLogs.value = data.entries;
          olderCursor.value = data.older;
          logMissed.value = true;
        } else if (delta) {
          const known = new Set(data.entries.map((entry) => entry.id));
          const merged = [
            ...data.entries,
            ...runtimeLogs.value.filter((entry) => !known.has(entry.id)),
          ];
          runtimeLogs.value = merged.slice(0, maxVisible);
          if (merged.length > maxVisible)
            olderCursor.value = runtimeLogs.value.at(-1)?.id ?? olderCursor.value;
        } else {
          runtimeLogs.value = data.entries;
          olderCursor.value = data.older;
          logMissed.value = false;
        }
        head = data.head;
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof AdminApiError && error.status === 401) onUnauthorized();
      else
        logErrorMessage.value =
          error instanceof Error ? error.message : "The console is unavailable.";
    } finally {
      if (request === controller) {
        request = undefined;
        isLogLoading.value = false;
      }
    }
  }

  async function poll(current: number, mode: "first" | "latest"): Promise<void> {
    await read(mode);
    if (active && current === generation && logMode.value === "live") {
      timer = setTimeout(
        () => {
          void poll(current, "latest");
        },
        logErrorMessage.value ? 5_000 : 2_500,
      );
    }
  }

  function cancel(): void {
    generation++;
    clearTimeout(timer);
    request?.abort();
    request = undefined;
    isLogLoading.value = false;
  }

  function setActive(value: boolean): void {
    if (active === value) return;
    active = value;
    cancel();
    if (active) resumeLogs();
  }

  function resumeLogs(): void {
    cancel();
    logMode.value = "live";
    if (active) void poll(generation, "first");
  }

  function pauseLogs(): void {
    cancel();
    logMode.value = "paused";
  }

  function browseOlderLogs(): void {
    if (!olderCursor.value || isLogLoading.value) return;
    cancel();
    logMode.value = "history";
    void read("older");
  }

  function applyLogFilters(next: Filters): void {
    filters.value = { ...next };
    if (logMode.value === "live") resumeLogs();
    else {
      cancel();
      logMode.value = "history";
      void read("first");
    }
  }

  function clear(): void {
    active = false;
    cancel();
    runtimeLogs.value = [];
    head = null;
    olderCursor.value = null;
    logErrorMessage.value = "";
    logMissed.value = false;
    filters.value = { q: "", level: "", guild: "", from: "", through: "" };
  }

  onBeforeUnmount(clear);
  return {
    runtimeLogs,
    retentionDays,
    isLogLoading,
    logErrorMessage,
    logMode,
    logMissed,
    olderCursor,
    logFilters: filters,
    applyLogFilters,
    browseOlderLogs,
    pauseLogs,
    resumeLogs,
    setActive,
    clear,
  };
}
