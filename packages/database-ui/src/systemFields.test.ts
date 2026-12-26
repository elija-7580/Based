// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eigenschaften einer Zeile für die iPhone-App (layouts/SystemFields.tsx): was dasteht, womit es sich ändert, was gespeichert wird.
import { describe, expect, it } from "vitest";
import { MemoryPersistence, pv, QueryEngine, valueCase, WorkspaceStore, type Block, type Database, type PropertySchema, type WireRecord } from "@based/core";
import { dateField, describeField, findInField, pickField } from "./layouts/SystemFields.js";
import { fromInputValue, storedDate, toInputValue } from "./logic/values.js";

const stamp = { millis: 1, counter: 0, node: "x" }, base = { createdAt: 0, updatedAt: 0, stamp };
const many = Array.from({ length: 21 }, (_, i) => ({ id: "o" + i, name: "Option " + i, color: "gray" }));
const properties: PropertySchema[] = [
  { id: "title", name: "Name", type: "title" },
  { id: "st", name: "Status", type: "status", options: [{ id: "a", name: "Todo", color: "gray" }, { id: "b", name: "Done", color: "green" }] },
  { id: "big", name: "Stage", type: "select", options: many },
  { id: "tags", name: "Tags", type: "multiSelect", options: [{ id: "x", name: "Home", color: "blue" }, { id: "y", name: "Work", color: "red" }] },
  { id: "share", name: "Share", type: "number", numberFormat: "percent" },
  { id: "ok", name: "Paid", type: "checkbox" },
  { id: "due", name: "Due", type: "date" },
  { id: "who", name: "Owner", type: "person" },
  { id: "rel", name: "Project", type: "relation", relation: { databaseID: "db2" } },
  { id: "url", name: "Site", type: "url" },
  { id: "tel", name: "Phone", type: "phone" },
  { id: "made", name: "Created", type: "createdTime" },
  { id: "f", name: "Files", type: "files" },
];
const db: Database = { id: "db", blockID: "blk", title: "T", properties, ...base };
const other: Database = { id: "db2", blockID: "blk2", title: "Projects", properties: [{ id: "title", name: "Name", type: "title" }], ...base };
const row = (id: string, parent: string, values: Record<string, unknown> = {}): Block => ({ id, type: "page", parent: "d:" + parent, sk: "a" + id, text: id, values: values as never, createdAt: 0, updatedAt: 0 });

function open(values: Record<string, unknown> = {}) {
  const records: WireRecord[] = [{ kind: "database", data: db }, { kind: "database", data: other }, { kind: "block", data: row("Rent", "db", values) }, { kind: "block", data: row("Garden", "db2") }, { kind: "block", data: row("Studio", "db2") }];
  const store = new WorkspaceStore({ persistence: new MemoryPersistence(records), node: "n" }), engine = new QueryEngine(store);
  const prop = (id: string) => store.databases.get("db")!.properties.find((p) => p.id === id)!, live = () => store.blocks.get("Rent")!;
  return { store, prop, live, field: (id: string, locked = false) => describeField(store, engine, store.databases.get("db")!, live(), prop(id), locked), value: (id: string) => valueCase(live().values?.[id])?.[1] };
}

describe("Eigenschaften einer Zeile in der iPhone-App", () => {
  it("sagt je Art, womit sich ein Feld ändern lässt, und gesperrt nur, was drinsteht", () => {
    const { field } = open({ st: pv("status", "a"), ok: pv("checkbox", true) });
    expect(Object.fromEntries(properties.slice(1).map((p) => [p.id, field(p.id).edit]))).toEqual({ st: "pick", big: "find", tags: "find", share: "line", ok: "check", due: "date", who: "find", rel: "find", url: "line", tel: "line", made: undefined, f: "web" });
    expect(open({ tags: pv("multiSelect", ["y"]) }).field("tags").pills).toEqual([{ label: "Work", color: "red" }]);
    expect(field("st")).toMatchObject({ text: "Todo", state: "open", choices: [{ label: "Todo", on: true }, { label: "Done", on: false }] });
    expect(field("ok")).toMatchObject({ on: true });
    for (const p of properties.slice(1)) expect(field(p.id, true)).not.toHaveProperty("edit");
  });

  it("Prozent beginnt mit der Zahl, wie sie dasteht; Adressen lassen sich öffnen", () => {
    const { field } = open({ share: pv("number", 0.25), url: pv("url", "example.com/a"), tel: pv("phone", "+43 (0) 1 234") });
    expect(field("share")).toMatchObject({ source: "25" });
    expect(field("url").link).toBe("https://example.com/a");
    expect(field("tel").link).toBe("tel:+4301234");
  });

  it("nennt nur die Unteraufgaben des Trackers eine eigene Liste, kein Feld gleichen Namens (Astra Pro P6-028)", () => {
    const { store, live } = open(), engine = new QueryEngine(store);
    const own: PropertySchema = { id: "own", name: "Sub-tasks", type: "text" }, real: PropertySchema = { id: "sub", name: "Sub-tasks", type: "relation", relation: { databaseID: "db", syncedPropertyID: "up" } };
    const tracker: Database = { ...db, properties: [...properties, own, real] };
    expect([own, real].map((p) => describeField(store, engine, tracker, live(), p, false).listed)).toEqual([undefined, true]);
  });

  it("wählt an und ab", () => {
    const { store, prop, live, value } = open({ tags: pv("multiSelect", ["x"]) });
    const pick = (p: string, id: string) => pickField(store, live(), prop(p), id);
    pick("tags", "y"); expect(value("tags")).toEqual(["x", "y"]);
    pick("tags", "x"); pick("tags", "y"); expect(value("tags")).toBeUndefined();
    pick("st", "b"); expect(value("st")).toBe("b");
    pick("st", "b"); expect(value("st")).toBeUndefined();
    pick("rel", "Garden"); expect(value("rel")).toEqual(["Garden"]);
    pick("rel", "Garden"); expect(value("rel") ?? []).toEqual([]);
  });

  it("schreibt Datum, Uhrzeit und Ende; ein Ende vor dem Anfang rückt nach", () => {
    const { store, prop, live, field } = open();
    dateField(store, live(), prop("due"), { start: "2026-12-28" });
    expect(field("due").date).toEqual({ start: "2026-12-28" });
    dateField(store, live(), prop("due"), { start: "2026-12-28T09:30", end: "2026-12-27T10:00", time: true });
    expect(field("due").date).toEqual({ start: "2026-12-28T09:30", end: "2026-12-28T09:30", time: true });
    dateField(store, live(), prop("due"), { start: "soon" });
    expect(toInputValue(storedDate(live(), prop("due"))!.start, true)).toBe("2026-12-28T09:30");
    dateField(store, live(), prop("due"), { start: "2026-12-29" });
    expect(storedDate(live(), prop("due"))).toEqual({ start: fromInputValue("2026-12-29"), includeTime: false, day: "2026-12-29" });
    dateField(store, live(), prop("due"), undefined);
    expect(field("due").date).toBeUndefined();
  });

  it("findet Optionen, Personen und Seiten; Neues nur, wenn es das noch nicht gibt", async () => {
    const { store, prop, live } = open({ who: pv("person", ["Anna"]), rel: pv("relation", ["Studio"]) });
    const find = (p: string, q: string, from = {}) => findInField(store, store.databases.get("db")!, live(), prop(p), q, from);
    expect(await find("tags", "wo")).toEqual({ choices: [{ id: "y", label: "Work", on: false }], add: "wo" });
    expect(await find("tags", "WORK")).toEqual({ choices: [{ id: "y", label: "Work", on: false }] });
    const people = await find("who", "", { people: async () => ["Ben"], assignees: () => [{ value: "agent:1", name: "Scout", kind: "agent" }] });
    expect(people.choices.map((c) => [c.label, c.on])).toEqual([["Anna", true], ["Me", false], ["Scout", false], ["Ben", false]]);
    expect((await find("rel", "")).choices).toEqual([{ id: "Studio", label: "Studio", on: true }, { id: "Garden", label: "Garden", on: false }]);
    expect((await find("rel", "gar")).choices.map((c) => c.id)).toEqual(["Garden"]);
  });
});
