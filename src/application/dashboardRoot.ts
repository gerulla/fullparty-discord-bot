import { AdminAccessStore, hashAdminPassword } from "@fullparty/admin";
import { z } from "zod";
import { openAdminAccessDatabase } from "../admin/dashboardConfig.js";

async function readPassword(): Promise<string> {
  if (process.stdin.isTTY)
    throw new Error("Provide the root password through a non-echoing stdin source.");
  let input = "";
  for await (const chunk of process.stdin.setEncoding("utf8")) {
    input += String(chunk);
    if (input.length > 512) throw new Error("Root password input is too long.");
  }
  const password = input.replace(/\r?\n$/u, "");
  if (password.length < 14 || password.length > 256 || /[\r\n]/u.test(password)) {
    throw new Error("Root password must be a single line of 14 to 256 characters.");
  }
  return password;
}

try {
  const action = z.enum(["provision", "recover"]).parse(process.argv[2]);
  const discordId = z
    .string()
    .regex(/^[1-9][0-9]{16,19}$/u)
    .parse(process.env.ADMIN_ROOT_DISCORD_USER_ID);
  const username = z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9_.-]{2,63}$/u)
    .parse(process.env.ADMIN_ROOT_USERNAME ?? "root");
  const password = await hashAdminPassword(await readPassword());
  const database = openAdminAccessDatabase(
    process.env.ADMIN_ACCESS_DATABASE_PATH ?? "data/admin/access.sqlite",
  );
  try {
    const accounts = new AdminAccessStore(database);
    if (action === "provision") {
      accounts.provisionRoot(username, password, discordId, Date.now());
    } else if (!accounts.recoverRoot(password, discordId, Date.now())) {
      throw new Error("No root account was found.");
    }
    console.log("Dashboard root credentials updated.");
  } finally {
    database.close();
  }
} catch {
  console.error(
    "Root provisioning/recovery failed. Check the command, local database, Discord ID, and password requirements.",
  );
  process.exitCode = 1;
}
