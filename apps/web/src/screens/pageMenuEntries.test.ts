// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it, vi } from "vitest";
import { pageMenuEntries } from "./PageView.js";

type Content = Parameters<typeof pageMenuEntries>[0];
const format = { font: "default", smallText: false, fullWidth: false, locked: false } as unknown as NonNullable<Content["options"]>["format"];
const entries = (options: Partial<NonNullable<Content["options"]>>, set = vi.fn()) => ({
  set, list: pageMenuEntries({ onHistory: () => {}, options: { format, isDatabase: false, set, ...options } }) as { label?: string; checked?: boolean; run?: () => void }[],
});

it("the system page menu offers “Show on Home” for a database with due rows", () => {
  const { list, set } = entries({ isDatabase: true, onHome: true });
  const entry = list.find((e) => e.label === "Show on Home")!;
  expect(entry.checked).toBe(true);
  entry.run!();
  expect(set).toHaveBeenCalledWith({ hideOnHome: true });
  expect(entries({}).list.some((e) => e.label === "Show on Home")).toBe(false);
});

it("the system page menu offers “Full width” everywhere but on a board", () => {
  const { list, set } = entries({});
  list.find((e) => e.label === "Full width")!.run!();
  expect(set).toHaveBeenCalledWith({ fullWidth: true });
  expect(entries({ isDatabase: true, isBoard: true }).list.some((e) => e.label === "Full width")).toBe(false);
});

// #682: Am Telefon gibt es für den Namen einer Datenbank kein Feld im Kopf.
it("the system page menu renames a database", () => {
  const rename = vi.fn(), none = () => {};
  const actions = { jobs: [], run: none, copyLink: none, exportPage: none, find: none };
  const named = (more: object) => pageMenuEntries({ onHistory: none, actions: { ...actions, ...more } }) as { label?: string; run?: () => void }[];
  named({ rename }).find((e) => e.label === "Rename…")!.run!();
  expect(rename).toHaveBeenCalledOnce();
  expect(named({}).some((e) => e.label === "Rename…")).toBe(false);
});
