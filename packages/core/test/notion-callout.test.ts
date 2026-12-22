// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { blockCommands, convertCalloutIcon, createPage, importedCalloutIcon, MarkdownImporter, MemoryPersistence, phosphorIcon, WorkspaceStore } from "../src/index.js";

const image = (name: string) => {
  const url = "https://app.notion.com/icons/" + name + "_gray.svg";
  return '<img src="' + url + '" alt="' + url + '" width="40px" />';
};
const parse = (markup: string) => new MarkdownImporter().parse("<aside>\n" + markup + "\n</aside>")[0]!;

it.each([["calendar", "calendar"], ["microscope", "microscope"], ["checklist", "list-checks"]])("imports %s locally and preserves titles and children", (name, glyph) => {
  const result = parse(image(name) + " **Plan**\n\n- Research");
  expect(result.props.icon).toBe(phosphorIcon(glyph));
  expect(result.text).toMatchObject([{ t: "Plan", m: { b: true } }]);
  expect(result.children[0]?.text[0]?.t).toBe("Research");
  expect(parse(image(name)).text).toEqual([]);
});

it("keeps unrelated text and existing emoji intact and respects the closing line", () => {
  const tag = '<img src="https://example.org/icons/calendar_gray.svg" />';
  expect(parse(tag).text.map(r => r.t).join("")).toBe(tag);
  expect(parse("⚠️ Note").props.icon).toBe("⚠️");
  const imported = new MarkdownImporter().parse("<aside>\n" + image("calendar") + "\nDue today</aside>")[0]!;
  expect(imported.children[0]?.text[0]?.t).toBe("Due today");
});

it("converts old icon-only titles on demand, keeps children, undoes and ignores stale actions", () => {
  const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
  const page = createPage(store, { title: "EcoCoat" });
  const id = blockCommands.insertBlock(store, { inside: page }, "callout", { text: image("calendar"), props: { icon: "💡" } })!.blockId;
  const kid = blockCommands.insertBlock(store, { inside: id }, "text", { text: "Data" })!.blockId;
  const original = store.blocks.get(id)!;
  expect(importedCalloutIcon(original)).toBe(phosphorIcon("calendar"));
  expect(importedCalloutIcon({ ...original, text: image("calendar") + " Notes" })).toBeUndefined();
  expect(importedCalloutIcon({ ...original, props: { icon: "⭐" } })).toBeUndefined();
  convertCalloutIcon(store, original);
  expect(store.blocks.get(id)?.text).toBeUndefined();
  expect(store.blocks.get(id)?.props?.icon).toBe(phosphorIcon("calendar"));
  expect(store.blocks.get(kid)?.parent).toBe("b:" + id);
  store.undo();
  expect(store.blocks.get(id)?.text).toBe(image("calendar"));
  blockCommands.setBlockText(store, id, "Changed");
  convertCalloutIcon(store, original);
  expect(store.blocks.get(id)?.text).toBe("Changed");
});
