import type {
  MessageTemplate,
  TemplateBlock,
  TemplateLeaf,
  TemplateLine,
  TemplateLink,
} from "@fullparty/admin/contracts";

export const variable = (key: string) => `{{ ${key} }}`;

export function text(copy: string, lines?: TemplateLine[], when?: string): TemplateLeaf {
  return {
    type: "text",
    text: copy,
    ...(lines ? { lines } : {}),
    ...(when ? { when } : {}),
  };
}

export function line(copy: string, when?: string, blankBefore = false): TemplateLine {
  return {
    text: copy,
    ...(when ? { when } : {}),
    ...(blankBefore ? { blankBefore } : {}),
  };
}

export function divider(large = true, when?: string, visible = true): TemplateLeaf {
  return {
    type: "separator",
    large,
    ...(visible ? {} : { divider: false }),
    ...(when ? { when } : {}),
  };
}

export function image(field: string): TemplateLeaf {
  return { type: "image", url: variable(field), alt: "" };
}

export function section(
  copy: string,
  thumbnail: string,
  lines?: TemplateLine[],
  when?: string,
): Extract<TemplateLeaf, { type: "section" }> {
  return {
    type: "section",
    text: copy,
    thumbnail: variable(thumbnail),
    alt: "",
    ...(lines ? { lines } : {}),
    ...(when ? { when } : {}),
  };
}

export function buttonSection(copy: string, label: string, field: string): TemplateLeaf {
  return {
    type: "section",
    text: copy,
    thumbnail: "",
    alt: "",
    button: link(label, field),
  };
}

export function link(label: string, field: string, when?: string): TemplateLink {
  return { label, url: variable(field), ...(when ? { when } : {}) };
}

export function links(...items: TemplateLink[]): TemplateLeaf {
  return { type: "links", links: items };
}

export function botControls(...items: TemplateLink[]): TemplateBlock {
  return { type: "controls", links: items };
}

export function card(
  color: number,
  blocks: TemplateLeaf[],
  when?: string,
): Extract<TemplateBlock, { type: "card" }> {
  return { type: "card", color, blocks, ...(when ? { when } : {}) };
}

export function components(blocks: TemplateBlock[], fitText = true): MessageTemplate {
  return { version: 1, mode: "components", blocks, ...(fitText ? { fitText } : {}) };
}
