// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import type { SystemListProps, SystemQuestion } from "@based/database-ui";
import { nativeRows } from "./nativeScreens.js";
import { afterTick, settleTicks } from "./nativeTicks.js";
import { nativeViews } from "./nativeViews.js";

const none = () => undefined;
const base: SystemListProps = { noun: ["page", "pages"], layout: "form", views: [], tools: [], groups: [], more: false, count: 1, locked: false, sortable: false, searching: false, note: undefined, entry: 0, onView: none, onSearch: none, onOpen: none, onCheck: none, onToggle: none, onAdd: () => false, onMove: none, onMore: none, onCell: none };
const options = (n: number) => Array.from({ length: n }, (_, i) => ({ id: "o" + i, label: "Option " + i, on: i === 1 }));
const ask = (q: Partial<SystemQuestion> & { type: string }) => {
  const form = { title: "Survey", questions: [{ id: "q", label: "Question", required: true, ...q }], responses: 1, submitted: 0, refused: 0, onSet: none, onSubmit: () => true, onAgain: none };
  return nativeViews({ ...base, form }, nativeRows()).model.form!.questions[0]!;
};

it("Ein abgeschicktes Formular nimmt keine Antwort mehr an (Astra Pro P6-012)", () => {
  const onSet = vi.fn(), form = { title: "Survey", questions: [], responses: 1, submitted: 0, refused: 0, onSet, onSubmit: () => true, onAgain: none };
  const set = (submitted: number) => (nativeViews({ ...base, form: { ...form, submitted } }, nativeRows()).on as { set(id: string, value: string): void }).set("q", "a");
  set(1);
  expect(onSet).not.toHaveBeenCalled();
  set(0);
  expect(onSet).toHaveBeenCalledExactlyOnceWith("q", "a", undefined);
});

it("Ein Formular sagt, zu welchem Versuch seine Fehler gehören, und geht nur einmal ab (Astra Pro P6-015, P6-016)", () => {
  const onSubmit = vi.fn(() => true), form = { title: "Survey", questions: [], responses: 1, submitted: 0, refused: 0, onSet: none, onSubmit, onAgain: none };
  const drawn = (submitted: number, refused: number) => nativeViews({ ...base, form: { ...form, submitted, refused } }, nativeRows());
  expect([0, 2].map((n) => drawn(0, n).model.form!.tries)).toEqual([undefined, 2]);
  const press = (submitted: number) => (drawn(submitted, 0).on as { press(id: string): unknown }).press("submit");
  expect([press(0), press(1)]).toEqual([true, true]);
  expect(onSubmit).toHaveBeenCalledTimes(1);
});

describe("Ein Haken", () => {
  it("gilt nach einem Augenblick, und zwar der Zeile, die beim Tipp dastand", () => {
    vi.useFakeTimers();
    const run = vi.fn(), rows = nativeRows();
    rows.row({ id: "r", title: "Task", lead: { check: true } }, none, [{ id: "swipe", label: "Later", run: none }, { id: "done", label: "Complete", leaves: true, run }]);
    rows.row({ id: "plain", title: "Mail" }, none, [{ id: "archive", label: "Archive", leaves: true, run }]);
    rows.on.check("r");
    rows.on.check("plain");
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(400);
    expect(run).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
  it("schließt ab, auch wenn davor etwas anderes die Zeile verschwinden lässt (P1-002)", () => {
    vi.useFakeTimers();
    const run = vi.fn(), archive = vi.fn(), rows = nativeRows();
    rows.row({ id: "r", title: "Task", lead: { check: true } }, none, [{ id: "archive", label: "Archive", leaves: true, run: archive }, { id: "done", label: "Complete", leaves: true, run }]);
    rows.on.check("r");
    vi.advanceTimersByTime(400);
    expect([run, archive].map((f) => f.mock.calls.length)).toEqual([1, 0]);
    vi.useRealTimers();
  });
  it("und ein Wischen gleich danach erledigen die Zeile einmal (P1-003)", () => {
    vi.useFakeTimers();
    const run = vi.fn(), later = vi.fn(), task = () => { const rows = nativeRows(); rows.row({ id: "r", title: "Task", lead: { check: true } }, none, [{ id: "later", label: "Later", run: later }, { id: "done", label: "Complete", leaves: true, run }]); return rows; };
    task().on.check("r");
    vi.advanceTimersByTime(100);
    // Inzwischen wurde neu gezeichnet: neue Zeilen, dieselbe Kennung.
    const rows = task();
    rows.on.action("r", "done");
    rows.on.action("r", "later");
    vi.advanceTimersByTime(400);
    expect([run, later].map((f) => f.mock.calls.length)).toEqual([1, 1]);
    rows.on.action("r", "done");
    expect(run).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
  it("gilt sofort, wenn jemand weitertippt, und nur einmal", () => {
    vi.useFakeTimers();
    const run = vi.fn();
    afterTick(run);
    settleTicks();
    expect(run).toHaveBeenCalledTimes(1);
    settleTicks();
    vi.advanceTimersByTime(400);
    expect(run).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
  it("wartet nicht, wenn die App verschwindet, und gilt nur einmal", () => {
    vi.useFakeTimers();
    const run = vi.fn();
    afterTick(run);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(run).toHaveBeenCalledTimes(1);
    document.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(400);
    expect(run).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});

describe("Fragen eines Formulars als Felder von iOS", () => {
  it("wenige Antworten stehen als Zeilen da, viele in einem Menü, mehrere wählbare immer als Zeilen", () => {
    expect(ask({ type: "select", choices: options(3) })).toMatchObject({ required: true, options: { choices: options(3) }, items: [] });
    expect(ask({ type: "select", choices: options(9) }).items[0]).toMatchObject({ kind: "pick", value: "o1", choices: expect.arrayContaining([{ id: "", label: "Choose an option" }]) });
    expect(ask({ type: "multiSelect", choices: options(9) }).options).toMatchObject({ many: true });
  });
  it("eine Auswahl ohne Antworten sagt, was zu tun ist", () => {
    const empty = ask({ type: "status", choices: [] });
    expect(empty.options).toBeUndefined();
    expect(empty.items).toMatchObject([{ kind: "info", value: expect.stringContaining("Add options") }]);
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

it("Ein Formular einer inzwischen gesperrten Datenbank nimmt nichts mehr an (B5-012)", () => {
  const onSet = vi.fn(), onSubmit = vi.fn(() => true), form = { title: "Survey", questions: [], responses: 1, submitted: 0, refused: 0, onSet, onSubmit, onAgain: none };
  const on = nativeViews({ ...base, locked: true, form }, nativeRows()).on as { set(id: string, value: string): void; press(id: string): unknown };
  on.set("q", "a");
  expect(on.press("submit")).toBe(false);
  expect([onSet, onSubmit].map((f) => f.mock.calls.length)).toEqual([0, 0]);
});
