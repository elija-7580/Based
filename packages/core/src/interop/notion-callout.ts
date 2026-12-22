// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { phosphorIcon, parsePhosphorIcon } from "../editor/icon-ref.js";
import { parseHTML } from "./html.js";
import type { Block } from "../model/records.js";
import type { WorkspaceStore } from "../store/store.js";

// Map known export assets to bundled glyphs. Never load a URL or interpret the tag as DOM.
const glyphs = new Map([
  ["calendar", "calendar"], ["microscope", "microscope"], ["checklist", "list-checks"],
  ["light-bulb", "lightbulb"], ["info", "info"], ["warning", "warning"],
  ["book", "book"], ["star", "star"], ["checkmark", "check"], ["document", "file-text"],
]);

export function notionCalloutPrefix(line: string) {
  const tag = /^<img\s[^<>]{1,2048}>/i.exec(line)?.[0];
  if (!tag) return;
  const image = parseHTML(tag).elements[0];
  if (image?.tag !== "img") return;
  const source = image.attr("src") ?? "";
  const file = /^https:\/\/(?:app|www)\.notion\.(?:com|so)\/icons\/([a-z0-9-]+)_([a-z]+)\.svg$/.exec(source);
  if (!file) return;
  const ref = parsePhosphorIcon("phosphor:" + (glyphs.get(file[1]!) ?? "lightbulb") + ":" + file[2]);
  if (!ref) return;
  const alt = image.attr("alt")?.trim();
  const rest = line.slice(tag.length).trimStart();
  return { icon: phosphorIcon(ref.name, ref.color), text: rest || (alt && alt !== source ? alt : "") };
}

// Older imports stored the entire tag as the callout title. Only offer conversion for
// standalone, unformatted tags and never overwrite a manually chosen icon.
export function importedCalloutIcon(block: Block) {
  if (block.type !== "callout" || block.props?.icon !== "💡" || typeof block.text !== "string") return;
  const prefix = notionCalloutPrefix(block.text.trim());
  return prefix?.text === "" ? prefix.icon : undefined;
}

export function convertCalloutIcon(store: WorkspaceStore, original: Block) {
  const current = store.blocks.get(original.id);
  if (!current || current.text !== original.text) return;
  const icon = importedCalloutIcon(current);
  if (!icon) return;
  store.transact("Convert imported icon", tx => tx.update(original.id, block => {
    block.props = { ...block.props, icon };
    delete block.text;
  }));
}
