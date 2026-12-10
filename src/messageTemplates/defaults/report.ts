import type { MessageTemplate } from "@fullparty/admin/contracts";
import type { AdminReportData } from "../../dm/adminReport.js";
import type { TemplateVariables } from "../renderer.js";
import { presentationField } from "./field.js";

export const reportColors: Record<AdminReportData["severity"], number> = {
  info: 0x3b82f6,
  warning: 0xf59e0b,
  error: 0xd83c3e,
  critical: 0x991b1b,
};

export const reportDisplayFields = [
  presentationField(
    "report_title",
    "Report title as supplied",
    "formatted",
    "The integration report's title.",
  ),
  presentationField(
    "report_body",
    "Report body as supplied",
    "formatted",
    "The report's text and Discord formatting.",
  ),
  presentationField(
    "report_level",
    "Severity label",
    "formatted",
    "The severity formatted for the footer.",
  ),
  presentationField(
    "report_color",
    "Severity color",
    "number",
    "The embed accent color for the reported severity.",
  ),
  presentationField(
    "reported_at",
    "Report timestamp",
    "timestamp",
    "The time the bot accepted the report.",
  ),
];

export function reportLayout(): MessageTemplate {
  return {
    version: 1,
    mode: "classic",
    content: "",
    links: [],
    embed: {
      title: "{{ display.report_title }}",
      description: "{{ display.report_body }}",
      footer: "FullParty admin report • {{ display.report_level }}",
      colorFrom: "display.report_color",
      image: "",
      thumbnail: "",
      url: "{{ report.url }}",
      timestamp: "display.reported_at",
      fields: [],
    },
  };
}

export function reportDisplayValues(data: AdminReportData, now: Date): TemplateVariables {
  return {
    "display.report_title": data.title,
    "display.report_body": data.message,
    "display.report_level": data.severity.toUpperCase(),
    "display.report_color": reportColors[data.severity],
    "display.reported_at": now.toISOString(),
  };
}
