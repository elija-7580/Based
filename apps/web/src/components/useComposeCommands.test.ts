// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it, vi } from "vitest";
import type { PaletteCommand } from "./NewPalette.js";
import { composeCommandHits, homeCommands } from "./useComposeCommands.js";

const run = vi.fn();
const create: PaletteCommand[] = [
  { id: "page", title: "New page", icon: "page", keywords: "document", run },
  { id: "import", title: "Import…", icon: "library", run },
  { id: "new-task", title: "New task", icon: "check", run },
  { id: "template-tasks", title: "Tasks template", icon: "check", run },
];
const commands = homeCommands(create, [{ id: "s1", name: "Weekly review" }, { id: "s2", name: "Old one", enabled: false }]);
const titles = (text: string) => composeCommandHits(text, commands).map((c) => c.title);

it("starts with what people create most and ends with the enabled skills", () => {
  expect(titles("/")).toEqual(["New page", "New task", "Import…", "Tasks template", "Weekly review"]);
});

it("finds a command with or without “new”, and prefers it to a template of the same name", () => {
  expect(titles("/ta")).toEqual(["New task", "Tasks template"]);
  expect(titles("/new pa")).toEqual(["New page"]);
});

it("leaves ordinary text alone", () => {
  for (const text of ["", "Look at a/b", " /page", "/ page", "/usr/local", "/page\nmore"]) expect(titles(text)).toEqual([]);
});

it("turns a skill into the beginning of the request instead of running something", () => {
  expect(composeCommandHits("/weekly", commands)[0]).toMatchObject({ kind: "Skill", insert: "Use the skill “Weekly review”: " });
});
