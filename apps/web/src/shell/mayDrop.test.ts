// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { mayDrop, type SidebarRow } from "./sidebarModel.js";

type Outline = NonNullable<Parameters<typeof mayDrop>[0]>;
const outline = { nodes: { view: { kind: "page" }, seen: { kind: "page", parent: "view" }, edit: { kind: "page" }, own: { kind: "page", parent: "edit" } } } as unknown as Outline;
const row = (id: string): SidebarRow => ({ kind: "page", key: "k/" + id, id, depth: 0, hasChildren: false, expanded: false, database: false });
const guest = (id: string) => id === "edit" || id === "own";

it("wer eine Seite nur ansehen darf, verschiebt sie nicht und legt nichts hinein", () => {
  expect(mayDrop(outline, "seen", row("edit"), "inside", guest)).toBe(false);
  expect(mayDrop(outline, "own", row("view"), "inside", guest)).toBe(false);
  expect(mayDrop(outline, "own", row("seen"), "before", guest)).toBe(false);
  expect(mayDrop(outline, "own", row("edit"), "inside", guest)).toBe(true);
  expect(mayDrop(outline, "seen", row("edit"), "inside", () => true)).toBe(true);
});
it("eine Kennung, die dieser Workspace nicht kennt, wird nicht angenommen", () => {
  expect(mayDrop(outline, "elsewhere", row("edit"), "inside", () => true)).toBe(false);
  expect(mayDrop(undefined, "own", row("edit"), "inside", () => true)).toBe(false);
});
