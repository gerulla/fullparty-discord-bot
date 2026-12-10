import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type {
  AdminAccount,
  AdminSystemSnapshot,
  DashboardPayload,
} from "../../../src/shared/contracts.js";
import { AdminApiClient, AdminApiError } from "../api/adminApiClient.js";
import { formatNumber } from "../lib/formatters.js";
import { useAnnouncements } from "./useAnnouncements.js";
import { useDashboardMetrics } from "./useDashboardMetrics.js";
import { useRuntimeLogs } from "./useRuntimeLogs.js";

type AuthStep = "credentials" | "mfa" | "enrollment";

export function useDashboard(api = new AdminApiClient()) {
  const account = ref<AdminAccount | null>(null);
  const isLoggedIn = computed(() => account.value !== null);
  const authStep = ref<AuthStep>("credentials");
  const authBusy = ref(false);
  const restoringSession = ref(true);
  const authError = ref("");
  const authNotice = ref("");
  const isLoading = ref(false);
  const errorMessage = ref("");
  const dashboard = ref<DashboardPayload | null>(null);
  const system = ref<AdminSystemSnapshot | null>(null);
  const systemError = ref("");
  const activeSection = ref("overview");
  const activeDetail = ref("");
  const activeSearch = ref("");
  const refreshVersion = ref(0);
  const isMemberCacheRefreshing = ref(false);
  const memberCacheRefreshMessage = ref("");
  const metrics = useDashboardMetrics(dashboard);
  const logs = useRuntimeLogs(api, () => isLoggedIn.value, clearSession);
  const announcements = useAnnouncements(api, () => isLoggedIn.value, clearSession);
  let session = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let systemLoad: Promise<void> | undefined;

  function readPath(): void {
    activeSearch.value = window.location.search;
    const [section, detail] = window.location.pathname
      .slice("/admin".length)
      .split("/")
      .filter(Boolean);
    activeSection.value = section ?? "overview";
    try {
      activeDetail.value = detail ? decodeURIComponent(detail) : "";
    } catch {
      activeDetail.value = "";
    }
  }

  function navigate(section: string, guild?: string, search?: URLSearchParams): void {
    const path =
      section === "overview"
        ? "/admin/"
        : `/admin/${section}${guild ? `/${encodeURIComponent(guild)}` : ""}`;
    const query = search?.toString();
    const url = query ? `${path}?${query}` : path;
    if (`${window.location.pathname}${window.location.search}` !== url)
      window.history.pushState(null, "", url);
    readPath();
    window.scrollTo(0, 0);
  }

  function setQuery(search: URLSearchParams, replace = false): void {
    const query = search.toString();
    const url = query ? `${window.location.pathname}?${query}` : window.location.pathname;
    if (url === `${window.location.pathname}${window.location.search}`) return;
    if (replace) window.history.replaceState(null, "", url);
    else window.history.pushState(null, "", url);
    readPath();
  }

  function handleError(error: unknown): string {
    if (error instanceof AdminApiError && error.status === 401) clearSession();
    return error instanceof Error
      ? error.message
      : "The dashboard could not complete the request.";
  }

  async function authenticate(
    body:
      | { username: string; password: string }
      | { code: string }
      | { enrollment: string; password: string },
  ): Promise<void> {
    if (authBusy.value) return;
    authBusy.value = true;
    authError.value = "";
    authNotice.value = "";
    const signal = session.signal;
    try {
      if ("enrollment" in body) {
        await api.enroll(body, signal);
        changeAuthStep("credentials");
        authNotice.value = "Your staff account is ready. Sign in with your new password.";
        return;
      }
      const { data } =
        "code" in body
          ? await api.verifyCode(body.code, signal)
          : await api.signIn(body, signal);
      if (signal.aborted) return;
      if (data.status === "mfa_required") changeAuthStep("mfa");
      else setAccount(data.account);
    } catch (error) {
      if (!signal.aborted)
        authError.value = error instanceof Error ? error.message : "Sign-in failed.";
    } finally {
      if (!signal.aborted) authBusy.value = false;
    }
  }

  function changeAuthStep(next: AuthStep): void {
    authStep.value = next;
    authError.value = "";
    authNotice.value = "";
  }

  function setAccount(value: AdminAccount): void {
    account.value = value;
    void refreshDashboard();
    void pollSystem();
  }

  async function restore(): Promise<void> {
    const signal = session.signal;
    try {
      const { data } = await api.getSession(signal);
      if (!signal.aborted) setAccount(data);
    } catch (error) {
      if (!signal.aborted && !(error instanceof AdminApiError && error.status === 401))
        authError.value =
          error instanceof Error ? error.message : "Unable to check your session.";
    } finally {
      restoringSession.value = false;
    }
  }

  async function refreshDashboard(): Promise<void> {
    if (isLoading.value || !isLoggedIn.value) return;
    isLoading.value = true;
    errorMessage.value = "";
    const signal = session.signal;
    try {
      const response = await api.getDashboard(signal);
      if (!signal.aborted) dashboard.value = response.data;
    } catch (error) {
      if (!signal.aborted) errorMessage.value = handleError(error);
    } finally {
      if (!signal.aborted) isLoading.value = false;
    }
  }

  function refreshSystem(): Promise<void> {
    if (!isLoggedIn.value) return Promise.resolve();
    if (systemLoad) return systemLoad;
    const signal = session.signal;
    const work = (async () => {
      try {
        const { data } = await api.getSystem(signal);
        if (signal.aborted) return;
        const oldInstance = system.value?.bot.instanceId;
        system.value = data;
        systemError.value = "";
        if (data.bot.state === "online" && oldInstance !== data.bot.instanceId)
          void refreshDashboard();
      } catch (error) {
        if (!signal.aborted) systemError.value = handleError(error);
      }
    })();
    systemLoad = work;
    void work.finally(() => {
      if (systemLoad === work) systemLoad = undefined;
    });
    return work;
  }

  async function pollSystem(): Promise<void> {
    const signal = session.signal;
    await refreshSystem();
    if (isLoggedIn.value && !signal.aborted)
      timer = setTimeout(() => {
        void pollSystem();
      }, 4_000);
  }

  async function refreshGuildMemberCache(): Promise<void> {
    if (isMemberCacheRefreshing.value || !isLoggedIn.value) return;
    isMemberCacheRefreshing.value = true;
    memberCacheRefreshMessage.value = "";
    const signal = session.signal;
    try {
      const { data } = await api.refreshMemberCache(signal);
      if (signal.aborted) return;
      const obsolete =
        data.obsoleteUnavailableGuildCount ?? data.deletedUnavailableGuildCount;
      memberCacheRefreshMessage.value = [
        `Queued ${formatNumber(data.queuedGuildCount)} linked guild refresh job(s).`,
        data.skippedGuildCount > 0
          ? `${formatNumber(data.skippedGuildCount)} already queued or running.`
          : "",
        obsolete > 0
          ? `${formatNumber(obsolete)} unavailable cache row(s) marked obsolete.`
          : "",
      ]
        .filter(Boolean)
        .join(" ");
      await refreshDashboard();
    } catch (error) {
      if (!signal.aborted) memberCacheRefreshMessage.value = handleError(error);
    } finally {
      if (!signal.aborted) isMemberCacheRefreshing.value = false;
    }
  }

  function clearSession(): void {
    session.abort();
    session = new AbortController();
    clearTimeout(timer);
    logs.clear();
    announcements.clear();
    account.value = null;
    dashboard.value = null;
    system.value = null;
    systemLoad = undefined;
    isLoading.value = false;
    authBusy.value = false;
    isMemberCacheRefreshing.value = false;
    errorMessage.value = "";
    systemError.value = "";
    memberCacheRefreshMessage.value = "";
    changeAuthStep("credentials");
  }

  async function logout(): Promise<void> {
    try {
      await api.signOut();
      clearSession();
    } catch (error) {
      errorMessage.value = handleError(error);
    }
  }

  onMounted(() => {
    readPath();
    window.addEventListener("popstate", readPath);
    // Discard the credential used by versions before account-based sign-in.
    try {
      window.sessionStorage.removeItem("fullparty.adminApiToken");
    } catch {
      // Cookie-based sign-in also works when browser storage is disabled.
    }
    void restore();
  });
  onBeforeUnmount(() => {
    window.removeEventListener("popstate", readPath);
    clearSession();
  });
  watch([activeSection, isLoggedIn], () => {
    logs.setActive(activeSection.value === "console" && isLoggedIn.value);
    announcements.setActive(activeSection.value === "announcements" && isLoggedIn.value);
  });

  return {
    ...metrics,
    ...logs,
    ...announcements,
    api,
    account,
    isLoggedIn,
    authStep,
    authBusy,
    restoringSession,
    authError,
    authNotice,
    authenticate,
    changeAuthStep,
    logout,
    activeSection,
    activeDetail,
    activeSearch,
    refreshVersion,
    setQuery,
    describeError: handleError,
    navigate,
    dashboard,
    system,
    systemError,
    refreshSystem,
    isLoading,
    errorMessage,
    isMemberCacheRefreshing,
    memberCacheRefreshMessage,
    refreshDashboard,
    refreshGuildMemberCache,
  };
}
