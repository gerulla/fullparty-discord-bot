import type { TemplateBlock, TemplateLeaf } from "../../../../src/shared/contracts.js";

export const leafKinds = [
  { value: "text", label: "Text" },
  { value: "section", label: "Text with thumbnail" },
  { value: "image", label: "Image" },
  { value: "links", label: "Link buttons" },
  { value: "separator", label: "Divider" },
  { value: "list", label: "Repeating list" },
] as const;

export const blockKinds = [
  ...leafKinds,
  { value: "card", label: "Container" },
  { value: "controls", label: "Bot controls and links" },
] as const;
export type LeafKind = TemplateLeaf["type"];

export function newLeaf(kind: LeafKind): TemplateLeaf {
  switch (kind) {
    case "text":
      return { type: kind, text: "" };
    case "separator":
      return { type: kind, large: false };
    case "section":
      return { type: kind, text: "", thumbnail: "", alt: "" };
    case "image":
      return { type: kind, url: "", alt: "" };
    case "links":
      return { type: kind, links: [{ label: "", url: "" }] };
    case "list":
      return { type: kind, field: "", line: "", limit: 6 };
  }
}

export function newBlock(kind: TemplateBlock["type"]): TemplateBlock {
  if (kind === "controls") return { type: kind, links: [] };
  return kind === "card"
    ? { type: kind, color: 0x734dc7, blocks: [{ type: "text", text: "" }] }
    : newLeaf(kind);
}

export function move(items: TemplateBlock[], index: number, direction: -1 | 1): void {
  const next = index + direction;
  const current = items[index];
  const other = items[next];
  if (current === undefined || other === undefined) return;
  // Both elements already belong to this list; nested lists never acquire a container.
  items[index] = other;
  items[next] = current;
}
