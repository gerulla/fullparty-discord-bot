import { sendBotLogMessage } from "./messages.js";
import { captureTracePayload } from "../admin/captureTracePayload.js";
import { syncRunReminderNicknames } from "./nicknameSync.js";
import { buildGuildRunAutomationStartedMessage } from "./presentation/common.js";
import type {
  RoleAssignmentResult,
  RoleCleanupResult,
  RunReminderResult,
} from "./results.js";
import { assignUpcomingRaiderRole } from "./roleAssignment.js";
import { deleteRunRole } from "./roleCleanup.js";
import { syncRunParticipant } from "./runParticipantSync.js";
import type {
  GuildRunParticipantSyncData,
  RunParticipantSyncResult,
} from "./runParticipantSyncTypes.js";
import type { GuildRunCompletedData, GuildRunReminderData } from "./runReminderTypes.js";
import { presentTemplate } from "../messageTemplates/presentation.js";
import { guildRunVariables, hookOutput } from "../messageTemplates/webhooks.js";
import {
  recordCleanupAutomationTelemetry,
  recordRoleAssignmentAutomationTelemetry,
  recordRunReminderAutomationTelemetry,
} from "./telemetry.js";
import type {
  GuildAutomationProcessorOptions,
  RoleAssignmentProcessorOptions,
} from "./types.js";

export class GuildAutomationService {
  public constructor(private readonly dependencies: GuildAutomationProcessorOptions) {}

  public async syncParticipant(
    data: GuildRunParticipantSyncData,
  ): Promise<RunParticipantSyncResult> {
    captureTracePayload(
      this.dependencies.context,
      "automation_input",
      "run_participant_sync",
      data,
    );
    const result = await syncRunParticipant(this.dependencies, data);
    captureTracePayload(
      this.dependencies.context,
      "automation_result",
      "run_participant_sync",
      result,
    );
    return result;
  }

  public async remind(data: GuildRunReminderData): Promise<RunReminderResult> {
    const options = this.dependencies;
    captureTracePayload(options.context, "automation_input", "run_reminder", data);
    const settings = await options.context.guildSettings.get(data.discord_guild_id);
    const result = {
      ...(await assignUpcomingRaiderRole(options, data, settings)),
      ...(await syncRunReminderNicknames(options, data, settings)),
    };

    recordRunReminderAutomationTelemetry(options, data, result);
    captureTracePayload(options.context, "automation_result", "run_reminder", result);

    return result;
  }

  public async notifyStarted(data: GuildRunReminderData): Promise<void> {
    const options = this.dependencies;
    const settings = await options.context.guildSettings.get(data.discord_guild_id);

    await sendBotLogMessage(
      options,
      settings.botLogChannelId,
      presentTemplate(
        options.context,
        hookOutput.reminderStart,
        buildGuildRunAutomationStartedMessage(data),
        guildRunVariables(data),
      ),
      {
        discordGuildId: data.discord_guild_id,
        messageType: "guild_run_automation_started",
      },
    );
  }

  public async assignRole(
    data: GuildRunReminderData,
    processorOptions: RoleAssignmentProcessorOptions = {},
  ): Promise<RoleAssignmentResult> {
    const options = this.dependencies;
    captureTracePayload(options.context, "automation_input", "run_role_assignment", data);
    const settings = await options.context.guildSettings.get(data.discord_guild_id);
    const result = await assignUpcomingRaiderRole(
      options,
      data,
      settings,
      processorOptions,
    );

    recordRoleAssignmentAutomationTelemetry(options, data, result);
    captureTracePayload(
      options.context,
      "automation_result",
      "run_role_assignment",
      result,
    );

    return result;
  }

  public async complete(data: GuildRunCompletedData): Promise<RoleCleanupResult> {
    const options = this.dependencies;
    captureTracePayload(options.context, "automation_input", "run_role_cleanup", data);
    const settings = await options.context.guildSettings.get(data.discord_guild_id);
    const result = await deleteRunRole(options, data, settings);

    recordCleanupAutomationTelemetry(options, data, result);
    captureTracePayload(options.context, "automation_result", "run_role_cleanup", result);

    return result;
  }
}
