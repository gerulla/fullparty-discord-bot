import type {
  HealthSnapshot,
  MemberCacheRefreshResult,
  RuntimeLogEntry,
  UserDmQueueSnapshot,
} from "../shared/contracts.js";
import type { AdminStore } from "../shared/telemetry.js";
import type { AdminAnnouncements } from "./announcementsApi.js";

export type AdminApiOptions = {
  announcements?: AdminAnnouncements | undefined;
  adminApiToken?: string | undefined;
  store?: AdminStore | undefined;
  createHealth(): Promise<HealthSnapshot>;
  refreshGuildRuntime(): Promise<void>;
  guildOverview?: () => { total: number; linked: number; unavailable: number };
  redactDiagnostics?: boolean;
  refreshMemberCache?: (() => Promise<MemberCacheRefreshResult>) | undefined;
  getUserDmQueues(): UserDmQueueSnapshot[];
  runtimeLogs?:
    | {
        getEntries(limit: number): RuntimeLogEntry[];
        getMaxLines(): number;
        getTotalBuffered(): number;
        getPersistenceInfo(): {
          directoryPath: string | null;
          enabled: boolean;
          retentionDays: number | null;
        };
      }
    | undefined;
};
