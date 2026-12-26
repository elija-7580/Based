// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it, vi } from "vitest";
import type { SystemListProps, SystemQuestion } from "@based/database-ui";
import { nativeRows } from "./nativeScreens.js";
import { nativeViews } from "./nativeViews.js";

const none = () => undefined;
const base: SystemListProps = { noun: ["page", "pages"], layout: "form", views: [], tools: [], groups: [], more: false, count: 1, locked: false, sortable: false, searching: false, note: undefined, entry: 0, onView: none, onSearch: none, onOpen: none, onCheck: none, onToggle: none, onAdd: none, onMove: none, onMore: none, onCell: none };
const options = (n: number) => Array.from({ length: n }, (_, i) => ({ id: "o" + i, label: "Option " + i, on: i === 1 }));
const ask = (q: Partial<SystemQuestion> & { type: string }) => {
  const form = { title: "Survey", questions: [{ id: "q", label: "Question", required: true, ...q }], responses: 1, submitted: 0, onSet: none, onSubmit: () => true, onAgain: none };
  return nativeViews({ ...base, form }, nativeRows()).model.form!.questions[0]!;
};

describe("Fragen eines Formulars als Felder von iOS", () => {
  it("wenige Antworten stehen als Zeilen da, viele in einem Menü, mehrere wählbare immer als Zeilen", () => {
    expect(ask({ type: "select", choices: options(3) })).toMatchObject({ required: true, options: { choices: options(3) }, items: [] });
    expect(ask({ type: "select", choices: options(9) }).items[0]).toMatchObject({ kind: "pick", value: "o1", choices: expect.arrayContaining([{ id: "", label: "Choose an option" }]) });
    expect(ask({ type: "multiSelect", choices: options(9) }).options).toMatchObject({ many: true });
  });
  it("jede Art bekommt ihr Feld und ihre Tastatur", () => {
    expect(ask({ type: "email", text: "" }).items[0]).toMatchObject({ kind: "text", keys: "email" });
    expect(ask({ type: "text", text: "" }).items[0]).toMatchObject({ kind: "text", long: true });
    expect(ask({ type: "checkbox", on: true }).items[0]).toMatchObject({ kind: "toggle", on: true });
    expect(ask({ type: "date", text: "" }).items[0]).toMatchObject({ kind: "date", none: "Choose a day" });
    expect(ask({ type: "place", parts: [{ id: "name", label: "Name", text: "" }, { id: "lat", label: "Latitude", text: "", hint: "48.2082" }] }).items.map((i) => i.id)).toEqual(["q\nname", "q\nlat"]);
  });
});

it("Ein Widget nennt, wie viele Zeilen seine ganze Ansicht hat", () => {
  const onWidget = vi.fn();
  const { model, on } = nativeViews({ ...base, layout: "dashboard", dashboard: { onWidget, widgets: [
    { id: "w", title: "Open", type: "list", opens: true, count: 1200, rows: [{ id: "r", title: "One", commands: [] }] },
    { id: "gone", title: "Widget", type: "", opens: false, note: "This widget's view was deleted." },
  ] } }, nativeRows());
  expect(model.dashboard!.widgets).toEqual([
    { id: "w", title: "Open", symbol: "list.bullet", rows: [{ id: "r", title: "One" }], open: true, more: "Show all 1,200" },
    { id: "gone", title: "Widget", note: "This widget's view was deleted." },
  ]);
  (on["widget"] as (id: string) => void)("w");
  expect(onWidget).toHaveBeenCalledWith("w");
});
