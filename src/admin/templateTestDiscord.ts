import { AdminHttpError } from "@fullparty/admin";
import {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  Routes,
  type Client,
} from "discord.js";
import { z } from "zod";
import { HttpError } from "../http/httpError.js";
import { getDiscordApiErrorCode } from "../lib/errors.js";
import { parseAnnouncementMessage } from "./announcementMessage.js";

const sent = z.object({ id: z.string().regex(/^[1-9][0-9]{16,19}$/u) });
const marker = "**TEST**";

export async function getTemplateTestChannels(
  client: Client,
  allowed: readonly string[],
) {
  const results = await Promise.all(
    allowed.map(async (id) => {
      try {
        const channel = await getEligibleChannel(client, id);
        return { id, name: channel.name, guildName: channel.guild.name };
      } catch {
        return null;
      }
    }),
  );
  return results.filter((channel) => channel !== null);
}

export async function sendTemplateTest(
  client: Client,
  allowed: readonly string[],
  destination: { kind: "dm" | "channel"; id: string },
  nonce: string,
  raw: string,
) {
  const message = markTemplateTest(raw);
  let channelId: string;
  try {
    if (destination.kind === "dm") {
      channelId = (await client.users.createDM(destination.id)).id;
    } else {
      if (!allowed.includes(destination.id))
        throw new AdminHttpError(
          403,
          "test_channel_not_allowed",
          "This channel is not configured for test sends.",
        );
      channelId = (await getEligibleChannel(client, destination.id)).id;
    }
  } catch (error) {
    if (error instanceof AdminHttpError) throw error;
    throw new AdminHttpError(
      400,
      "test_destination_unavailable",
      "Discord could not open this destination.",
    );
  }
  try {
    const result = await client.rest.post(Routes.channelMessages(channelId), {
      body: { ...message, nonce, enforce_nonce: true },
    });
    const parsed = sent.safeParse(result);
    if (parsed.success)
      return { status: "sent", messageId: parsed.data.id, detail: null };
  } catch (error) {
    const code = getDiscordApiErrorCode(error);
    if (code && ["50007", "50013", "50001", "50035", "10003"].includes(code)) {
      return {
        status: "failed",
        messageId: null,
        detail: `Discord rejected the test message (code ${code}).`,
      };
    }
  }
  return {
    status: "unknown",
    messageId: null,
    detail:
      "Discord did not confirm delivery. Check the destination before trying again.",
  };
}

export function markTemplateTest(raw: string): Record<string, unknown> {
  try {
    const safe = parseAnnouncementMessage(raw);
    const message =
      safe.flags === MessageFlags.IsComponentsV2
        ? {
            ...safe,
            components: [
              { type: 10, content: marker },
              ...(Array.isArray(safe.components) ? (safe.components as unknown[]) : []),
            ],
          }
        : {
            ...safe,
            content:
              typeof safe.content === "string" ? `${marker}\n${safe.content}` : marker,
          };
    return parseAnnouncementMessage(JSON.stringify(message));
  } catch (error) {
    if (error instanceof HttpError)
      throw new AdminHttpError(400, "test_preview_invalid", error.message);
    throw error;
  }
}

async function getEligibleChannel(client: Client, id: string) {
  const channel = await client.channels.fetch(id);
  if (
    !channel ||
    (channel.type !== ChannelType.GuildText &&
      channel.type !== ChannelType.GuildAnnouncement) ||
    !client.user ||
    !channel
      .permissionsFor(client.user)
      ?.has([
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.EmbedLinks,
      ])
  )
    throw new AdminHttpError(
      403,
      "test_channel_unavailable",
      "The bot cannot send a test message in this channel.",
    );
  return channel;
}
