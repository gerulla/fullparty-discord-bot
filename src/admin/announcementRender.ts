import { AdminAnnouncementError } from "@fullparty/admin";
import type { AnnouncementRenderRequest } from "@fullparty/admin/contracts";
import { HttpError } from "../http/httpError.js";
import {
  renderMessageTemplate,
  TemplateRenderError,
} from "../messageTemplates/renderer.js";
import { parseAnnouncementMessage } from "./announcementMessage.js";

export function renderAnnouncement(
  input: AnnouncementRenderRequest,
): Record<string, unknown> {
  try {
    if (input.mode === "source") return parseAnnouncementMessage(input.messageJson);
    if (
      input.definition.mode === "original" ||
      (input.definition.mode === "components" &&
        input.definition.blocks.some((block) => block.type === "controls"))
    ) {
      throw new TemplateRenderError(
        "Announcements can contain link buttons, not bot controls.",
      );
    }
    const message = renderMessageTemplate(input.definition, [], {}, {});
    return parseAnnouncementMessage(JSON.stringify(message));
  } catch (error) {
    if (error instanceof HttpError)
      throw new AdminAnnouncementError(error.statusCode, error.code, error.message);
    if (error instanceof TemplateRenderError)
      throw new AdminAnnouncementError(400, "invalid_announcement_layout", error.message);
    throw error;
  }
}
