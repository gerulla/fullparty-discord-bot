<script setup lang="ts">
import {
  Activity,
  ChevronRight,
  ClipboardList,
  Layers3,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  MessageSquare,
  PanelTop,
  RefreshCw,
  Server,
  SlidersHorizontal,
  Terminal,
  TriangleAlert,
  UsersRound,
  Webhook,
  Workflow,
} from "@lucide/vue";
import { computed, defineAsyncComponent, ref, watch } from "vue";
import { provideDashboard } from "./composables/dashboardContext.js";
import { useDashboard } from "./composables/useDashboard.js";
import { botStateLabel } from "./lib/system.js";
import LoginPage from "./pages/LoginPage.vue";
const TemplatesPage = defineAsyncComponent(() => import("./pages/TemplatesPage.vue"));
const ActivityPage = defineAsyncComponent(() => import("./pages/ActivityPage.vue"));

const groups = [
  {
    label: "Operations",
    pages: [
      {
        key: "overview",
        label: "Overview",
        icon: LayoutDashboard,
        component: defineAsyncComponent(() => import("./pages/OverviewPage.vue")),
      },
      {
        key: "servers",
        label: "Servers",
        icon: Server,
        component: defineAsyncComponent(() => import("./pages/ServersPage.vue")),
      },
      {
        key: "events",
        label: "Events",
        icon: Activity,
        component: ActivityPage,
      },
      {
        key: "messaging",
        label: "Messaging",
        icon: MessageSquare,
        component: ActivityPage,
      },
      {
        key: "automation",
        label: "Automation",
        icon: Workflow,
        component: ActivityPage,
      },
      {
        key: "failures",
        label: "Failures",
        icon: TriangleAlert,
        component: ActivityPage,
      },
      {
        key: "console",
        label: "Console",
        icon: Terminal,
        component: defineAsyncComponent(() => import("./pages/LogPage.vue")),
      },
    ],
  },
  {
    label: "Publishing",
    pages: [
      {
        key: "notifications",
        label: "Notifications",
        icon: PanelTop,
        component: TemplatesPage,
      },
      { key: "webhooks", label: "Webhooks", icon: Webhook, component: TemplatesPage },
      {
        key: "announcements",
        label: "Announcements",
        icon: Megaphone,
        component: defineAsyncComponent(() => import("./pages/AnnouncementsPage.vue")),
      },
    ],
  },
  {
    label: "Administration",
    pages: [
      {
        key: "configuration",
        label: "Configuration",
        icon: SlidersHorizontal,
        component: defineAsyncComponent(() => import("./pages/ConfigurationPage.vue")),
      },
      {
        key: "system",
        label: "System",
        icon: Activity,
        component: defineAsyncComponent(() => import("./pages/SystemPage.vue")),
      },
      {
        key: "accounts",
        label: "Accounts",
        icon: UsersRound,
        component: defineAsyncComponent(() => import("./pages/AccountsPage.vue")),
        rootOnly: true,
      },
      {
        key: "audit",
        label: "Audit log",
        icon: ClipboardList,
        component: defineAsyncComponent(() => import("./pages/AuditPage.vue")),
      },
    ],
  },
];

const state = useDashboard();
provideDashboard(state);
const {
  account,
  activeSection,
  dashboard,
  errorMessage,
  isLoading,
  isLoggedIn,
  logout,
  navigate,
  refreshDashboard,
  refreshSystem,
  refreshVersion,
  restoringSession,
  system,
  systemError,
} = state;
const mobileOpen = ref(false);
const visibleGroups = computed(() =>
  groups.map((group) => ({
    ...group,
    pages: group.pages.filter((page) => !page.rootOnly || account.value?.role === "root"),
  })),
);
const activeGroup = computed(() =>
  visibleGroups.value.find((group) =>
    group.pages.some((page) => page.key === activeSection.value),
  ),
);
const activePage = computed(() =>
  activeGroup.value?.pages.find((page) => page.key === activeSection.value),
);
const needsMetrics = computed(() => activeSection.value === "overview");
const runtimeState = computed(() =>
  systemError.value ? "unknown" : (system.value?.bot.state ?? "unknown"),
);
const href = (section: string) =>
  section === "overview" ? "/admin/" : `/admin/${section}`;

function openPage(event: MouseEvent, section: string): void {
  if (
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.altKey ||
    event.button !== 0
  )
    return;
  event.preventDefault();
  navigate(section);
}

async function refresh(): Promise<void> {
  refreshVersion.value += 1;
  await Promise.all([refreshDashboard(), refreshSystem()]);
}

watch(activeSection, () => {
  mobileOpen.value = false;
});
watch(activePage, (page) => {
  document.title = `${page?.label ?? "Operations"} | FullParty`;
});
</script>

<template>
  <main v-if="restoringSession" class="auth-shell" aria-busy="true">
    <span class="brand-lockup"><Layers3 :size="21" /> FullParty</span>
    <p class="loading-line" role="status">Checking session...</p>
  </main>
  <LoginPage v-else-if="!isLoggedIn" />

  <div v-else class="workspace-shell">
    <a class="skip-link" href="#workspace-main">Skip to content</a>
    <aside class="workspace-sidebar" :class="{ 'is-expanded': mobileOpen }">
      <div class="workspace-identity">
        <a class="brand-lockup" href="/admin/" @click="openPage($event, 'overview')">
          <span class="brand-icon"><Layers3 :size="19" :stroke-width="2.25" /></span>
          <span><strong>FullParty</strong><small>Bot operations</small></span>
        </a>
        <button
          class="tool-button mobile-toggle"
          type="button"
          aria-label="Toggle navigation"
          :aria-expanded="mobileOpen"
          aria-controls="workspace-nav"
          @click="mobileOpen = !mobileOpen"
        >
          <Menu :size="20" />
        </button>
      </div>
      <nav
        id="workspace-nav"
        class="workspace-nav"
        :class="{ 'is-open': mobileOpen }"
        aria-label="Dashboard"
      >
        <div v-for="group in visibleGroups" :key="group.label" class="nav-group">
          <p>{{ group.label }}</p>
          <a
            v-for="page in group.pages"
            :key="page.key"
            :href="href(page.key)"
            :aria-current="activeSection === page.key ? 'page' : undefined"
            @click="openPage($event, page.key)"
          >
            <component
              :is="page.icon"
              :size="17"
              :stroke-width="1.75"
              aria-hidden="true"
            />
            <span>{{ page.label }}</span>
          </a>
        </div>
      </nav>
      <div class="workspace-user">
        <span class="account-avatar" aria-hidden="true">{{
          account?.username.slice(0, 2).toUpperCase()
        }}</span>
        <span class="workspace-user-name"
          ><strong>{{ account?.username }}</strong
          ><small>{{
            account?.role === "root" ? "Root administrator" : "Staff"
          }}</small></span
        >
        <button
          class="tool-button"
          type="button"
          title="Sign out"
          aria-label="Sign out"
          @click="logout"
        >
          <LogOut :size="17" />
        </button>
      </div>
    </aside>

    <div class="workspace-body">
      <header class="workspace-top">
        <div class="breadcrumb">
          <span>{{ activeGroup?.label ?? "Operations" }}</span
          ><ChevronRight :size="14" aria-hidden="true" /><strong>{{
            activePage?.label ?? "Not found"
          }}</strong>
        </div>
        <div class="workspace-tools">
          <a
            href="/admin/system"
            class="runtime-pill"
            :data-state="runtimeState"
            @click="openPage($event, 'system')"
          >
            <i aria-hidden="true"></i>{{ botStateLabel(runtimeState) }}
          </a>
          <button
            class="tool-button"
            type="button"
            title="Refresh dashboard"
            aria-label="Refresh dashboard"
            :disabled="isLoading"
            @click="refresh"
          >
            <RefreshCw :size="17" />
          </button>
        </div>
      </header>
      <main id="workspace-main" class="workspace-main" tabindex="-1">
        <div class="page-heading">
          <h1>{{ activePage?.label ?? "Page not found" }}</h1>
          <span v-if="needsMetrics && dashboard?.health.timestamp" class="snapshot-time">
            Checked
            {{
              new Date(dashboard.health.timestamp).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })
            }}
          </span>
        </div>
        <p v-if="errorMessage" class="error-message" role="alert">{{ errorMessage }}</p>
        <div v-if="!activePage" class="empty-state">
          <a href="/admin/" @click="openPage($event, 'overview')">Return to Overview</a>
        </div>
        <p
          v-else-if="needsMetrics && !dashboard && isLoading"
          class="loading-line"
          role="status"
        >
          Loading telemetry...
        </p>
        <div v-else-if="needsMetrics && !dashboard" class="empty-state">
          No telemetry is available.
        </div>
        <component :is="activePage.component" v-else />
      </main>
      <footer class="workspace-footer">
        <span>FullParty Bot Operations</span>
        <span v-if="system"
          >Dashboard {{ system.dashboard.version }} <span aria-hidden="true">/</span> Bot
          {{ system.bot.version ?? "unknown" }}</span
        >
      </footer>
    </div>
  </div>
</template>
