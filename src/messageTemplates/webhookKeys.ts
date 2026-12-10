export const hookOutput = {
  connect: "webhook:discord.user_app.installed",
  disconnect: "webhook:discord.user_app.disconnected",
  login: "webhook:user.discord_login",
  report: "webhook:discord.admin.report",
  reminderStart: "webhook:discord.guild.run_reminder:start",
  reminderRoles: "webhook:discord.guild.run_reminder:roles",
  reminderNicknames: "webhook:discord.guild.run_reminder:nicknames",
  participant: "webhook:discord.guild.run_participant_sync",
  completed: "webhook:discord.guild.run_completed",
  cancelled: "webhook:discord.guild.run_cancelled",
  schedulePlain: "webhook:discord.guild.runs_changed:plain",
  scheduleExpanded: "webhook:discord.guild.runs_changed:expanded",
  scheduleWarning: "webhook:discord.guild.runs_changed:warning",
} as const;

export const scheduleTemplateKeys = [
  hookOutput.schedulePlain,
  hookOutput.scheduleExpanded,
  hookOutput.scheduleWarning,
] as const;
