import { execFile } from "node:child_process";
import { promisify } from "node:util";

export type BotSupervisor = {
  state: () => Promise<"running" | "stopped" | "starting" | "failed" | "unknown">;
  restart: () => Promise<void>;
};

const exec = promisify(execFile);
const unit = "fullparty-discord-bot.service";
const systemctl = "/usr/bin/systemctl";
const deploymentLock = "/opt/fullparty-bot-runtime/deployment.lock";

export class BotDeploymentInProgress extends Error {}

export class SystemdBotSupervisor implements BotSupervisor {
  public async state(): ReturnType<BotSupervisor["state"]> {
    try {
      const { stdout } = await exec(
        systemctl,
        ["show", "--property=ActiveState", "--value", unit],
        { timeout: 2_500 },
      );
      switch (stdout.trim()) {
        case "active":
          return "running";
        case "activating":
        case "reloading":
          return "starting";
        case "inactive":
          return "stopped";
        case "failed":
          return "failed";
        default:
          return "unknown";
      }
    } catch {
      return "unknown";
    }
  }

  public async restart(): Promise<void> {
    try {
      // The deploy runbook grants only this exact systemctl invocation.
      await exec(
        "/usr/bin/flock",
        [
          "--nonblock",
          "--conflict-exit-code",
          "75",
          deploymentLock,
          "/usr/bin/sudo",
          "-n",
          systemctl,
          "--no-block",
          "restart",
          unit,
        ],
        { timeout: 5_000 },
      );
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === 75)
        throw new BotDeploymentInProgress();
      throw error;
    }
  }
}
