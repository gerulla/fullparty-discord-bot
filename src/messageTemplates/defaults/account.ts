import { getDiscordAppInstallUrl } from "../../fullparty/discordAppInstall.js";
import type { TemplateVariables } from "../renderer.js";
import { presentationField } from "./field.js";
import {
  buttonSection,
  card,
  components,
  divider,
  image,
  link,
  links,
  text,
} from "./layout.js";

const footer = "-# FullParty - Automated Message";
export const loginFields = [
  presentationField(
    "login_install",
    "Discord app setup link",
    "url",
    "The approved install URL, or FullParty's setup redirect.",
  ),
  presentationField(
    "login_settings",
    "FullParty settings link",
    "url",
    "The supplied or default account settings page.",
  ),
];

export const connectionFields = [
  presentationField(
    "standard_welcome",
    "Standard welcome selected",
    "boolean",
    "True when no welcome text was supplied.",
  ),
  presentationField(
    "welcome",
    "Custom FullParty welcome",
    "formatted",
    "The welcome text supplied by FullParty.",
  ),
  presentationField(
    "login_settings",
    "FullParty settings link",
    "url",
    "The supplied or default account settings page.",
  ),
];
export const disconnectionFields = [
  presentationField(
    "feedback",
    "Feedback button URL",
    "url",
    "The feedback page, when supplied.",
  ),
  presentationField(
    "guide",
    "Disconnect guide",
    "url",
    "An optional image of Discord's authorization settings.",
  ),
];

export function connectionLayout() {
  return components(
    [
      text(
        "## Thank You for Connecting Your Discord Account!\nYou're all set to use our services and receive the notifications you need!",
        undefined,
        "display.standard_welcome",
      ),
      text("{{ display.welcome }}", undefined, "display.welcome"),
      divider(),
      buttonSection(
        "You can customize which DMs you receive from us by opening your FullParty account settings and disabling the notifications you don't need.",
        "Account Settings",
        "display.login_settings",
      ),
      divider(),
      text(
        "### Discord Integrations Available to You\nUse `/help` to see the commands available to you. These help you manage applications, view runs and group information without leaving Discord.",
      ),
      divider(),
      text(
        "You can disconnect the FullParty app at any time from your FullParty account settings.",
      ),
      text(footer),
    ],
    false,
  );
}

export function disconnectionLayout() {
  return components(
    [
      text("## FullParty Bot Has Been Disconnected from Your Account."),
      buttonSection(
        "We're sad to see you go! If our services were unsatisfactory, we'd appreciate your feedback on how we can improve.",
        "Leave Feedback",
        "display.feedback",
      ),
      divider(false),
      text(
        "### Further Action\nTo fully remove the app from Discord, open **Discord Settings** > **Authorized Apps** and deauthorize `FullParty`.",
      ),
      image("display.guide"),
      text(footer),
    ],
    false,
  );
}

export function accountDisplayValues(
  input: Record<string, unknown>,
  base: string,
): TemplateVariables {
  const welcome =
    typeof input.welcome_message === "string"
      ? input.welcome_message.trim().slice(0, 2000)
      : "";
  return {
    ...loginVariables(input.discord_app_install_url, input.account_settings_url, base),
    "display.standard_welcome": !welcome,
    "display.welcome": welcome || undefined,
    "display.feedback": effectiveAccountLink(input.feedback_url, base),
    "display.guide": effectiveAccountLink(input.disconnect_guide_image_url, base, 2048),
  };
}

export function loginLayout() {
  return components(
    [
      text(
        "## Welcome to FullParty\nYou've signed in with Discord. Finish connecting the FullParty app to receive run updates, reminders and access your FullParty account through Discord interactions.",
      ),
      card(6547341, [
        text(
          [
            "### Automated Setup",
            "1. Select **Finish Discord Setup** below and sign in to FullParty if needed.",
            "2. Follow the Discord prompts to authorize the FullParty bot for your account.",
            "3. You should receive a confirmation message if the setup was successful.",
          ].join("\n"),
        ),
        links(link("Finish Discord Setup", "display.login_install")),
      ]),
      card(15243106, [
        text("### Manual Setup"),
        text(
          [
            "1. Open your FullParty account settings.",
            "2. Scroll to **Discord App** under **Notifications**.",
            "3. Select **Generate Link Token** and copy the token.",
            "4. In a DM with this bot, use `/link token:<code>` to finish the setup.",
            "5. You should receive a confirmation message if the setup was successful.",
          ].join("\n"),
        ),
        links(link("Account Settings", "display.login_settings")),
      ]),
      text(footer),
    ],
    false,
  );
}

export function effectiveAccountLink(
  value: unknown,
  baseUrl: string,
  maxLength = 512,
): string | undefined {
  if (typeof value !== "string" || !value.trim()) return;
  try {
    const url = new URL(value.trim(), baseUrl);
    if (
      ["https:", "http:"].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      url.href.length <= maxLength
    )
      return url.href;
  } catch {
    // Omit malformed optional links, as the original delivery does.
  }
}

export function loginVariables(
  install: unknown,
  settings: unknown,
  baseUrl: string,
): TemplateVariables {
  return {
    "display.login_install":
      effectiveAccountLink(install, baseUrl) ??
      effectiveAccountLink(getDiscordAppInstallUrl(baseUrl), baseUrl),
    "display.login_settings":
      effectiveAccountLink(settings, baseUrl) ??
      effectiveAccountLink("/settings", baseUrl),
  };
}
