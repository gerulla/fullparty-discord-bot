import type { TemplateField } from "@fullparty/admin/contracts";

export function templateField(
  key: string,
  label: string,
  kind: TemplateField["kind"],
  description: string,
  optional = true,
): TemplateField {
  return { key, label, kind, description, optional };
}

export function presentationField(
  name: string,
  label: string,
  kind: TemplateField["kind"],
  description: string,
): TemplateField {
  return templateField(`display.${name}`, label, kind, description);
}
