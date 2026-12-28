// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Zwei Geräte ändern dieselbe Zelle mit mehreren Einträgen oder denselben Termin (merge-concurrent.ts) und die beiden
// Seiten einer two-way-Relation danach (relations.ts, `agreeRelations`).
import { describe, expect, it } from "vitest";
import { addRow, agreeRelations, canonicalStringify, createDatabase, mergeConcurrentBlock, relationsBetween, WorkspaceStore, type WireRecord } from "../src/index.js";

const stamp = (n: number) => ({ millis: n, counter: 0, node: "n" });
const row = (value: unknown, at: number): WireRecord => ({ kind: "block", data: { id: "r", type: "page", parent: "d:x", sk: "a", createdAt: 0, updatedAt: at, stamp: stamp(at), ...(value === undefined ? {} : { values: { p: value, q: { number: { _0: 1 } } } }) } }) as unknown as WireRecord;
const valueOf = (r: WireRecord | undefined) => ((r?.data as unknown as { values?: Record<string, unknown> }).values ?? {}).p;
/** Beide Richtungen ergeben dasselbe. `later`: die spätere Seite. */
function merged(base: unknown, ours: unknown, theirs: unknown, single = false, later: "ours" | "theirs" = "theirs") {
  const b = row(base, 1), o = row(ours, later === "ours" ? 3 : 2), t = row(theirs, later === "ours" ? 2 : 3), one = () => single;
  const x = mergeConcurrentBlock(b, o, t, one), y = mergeConcurrentBlock(b, t, o, one);
  expect(canonicalStringify(x)).toBe(canonicalStringify(y));
  return valueOf(x);
}
const of = (kind: string) => (...ids: unknown[]) => ({ [kind]: { _0: ids } });

describe("Zellen mit mehreren Einträgen", () => {
  for (const kind of ["multiSelect", "person", "relation"]) {
    const v = of(kind);
    it(`${kind}: beide fügen hinzu, eine Seite entfernt`, () => {
      expect(merged(undefined, v("a"), v("b"))).toEqual(v("a", "b"));
      expect(merged(v("x"), v("x", "a"), v("x", "b"))).toEqual(v("x", "a", "b"));
      expect(merged(v("x", "y"), v("y", "a"), v("x", "y", "b"))).toEqual(v("y", "a", "b"));
      expect(merged(v("x", "y"), v("y"), v("x"))).toEqual(v());
    });
    it(`${kind}: eine Seite leert die Zelle`, () => {
      const b = { ...row(v("x"), 1) }, o = row(undefined, 2), t = row(v("x", "a"), 3);
      expect(valueOf(mergeConcurrentBlock(b, o, t))).toEqual(v("a"));
      expect(valueOf(mergeConcurrentBlock(b, t, o))).toEqual(v("a"));
    });
  }
  it("dieselben Einträge auf beiden Seiten stehen einmal da", () => {
    expect(merged(undefined, of("person")("a", "b"), of("person")("b", "a"))).toEqual(of("person")("b", "a"));
  });
  it("Dateien: nach Kennung, sonst Link oder Name; umbenannt und eine weitere dazu", () => {
    const files = of("files"), a = { name: "contract.txt", asset: { id: "A" } }, b = { name: "invoice.txt", asset: { id: "B" } }, l = { name: "Seite", url: "https://example.org" };
    expect(merged(undefined, files(a), files(b))).toEqual(files(a, b));
    expect(merged(files(a), files({ ...a, name: "Vertrag.txt" }), files(a, l))).toEqual(files({ ...a, name: "Vertrag.txt" }, l));
    expect(merged(files(a, l), files(l), files(a, l, b))).toEqual(files(l, b));
    // Zweimal dieselbe Datei in einer Zelle bleibt zweimal
    expect(merged(files(a, a), files(a, a, b), files(a, a, l))).toEqual(files(a, a, b, l));
  });
  it("„Limit to 1 page“, einfache Auswahl und fremde Formen: die spätere ganz", () => {
    expect(merged(undefined, of("relation")("a"), of("relation")("b"), true)).toEqual(of("relation")("b"));
    expect(merged(undefined, of("relation")("a"), of("relation")("b"), true, "ours")).toEqual(of("relation")("a"));
    expect(merged(undefined, { select: { _0: "a" } }, { select: { _0: "b" } })).toEqual({ select: { _0: "b" } });
    expect(merged(undefined, of("multiSelect")("a"), { text: { _0: "b" } })).toEqual({ text: { _0: "b" } });
    expect(merged(undefined, of("multiSelect")({ neu: 1 }), of("multiSelect")("b"))).toEqual(of("multiSelect")("b"));
  });
});

const HOUR = 3_600_000, MON = Date.UTC(2027, 0, 4, 9), occurrence = { title: "Team", startMs: MON, endMs: MON + HOUR, allDay: false, zone: "UTC", taskID: "", location: "", notes: "", url: "", free: false };
const series = { ...occurrence, v: 1, revision: "r0", recurrence: { frequency: "weekly", weekdays: [1] } };
const calendar = (data: Record<string, unknown>, at: number): WireRecord => ({ kind: "block", data: { id: "e", type: "calendarEvent", parent: "w", sk: "a", text: data.title, createdAt: 0, updatedAt: at, stamp: stamp(at), props: { calendarEvent: data } } }) as unknown as WireRecord;
function events(ours: Record<string, unknown>, theirs: Record<string, unknown>, base: Record<string, unknown> = series) {
  const b = calendar(base, 1), o = calendar({ ...base, revision: "r1", ...ours }, 2), t = calendar({ ...base, revision: "r2", ...theirs }, 3);
  const x = mergeConcurrentBlock(b, o, t)!, y = mergeConcurrentBlock(b, t, o)!;
  expect(canonicalStringify(x)).toBe(canonicalStringify(y));
  const data = x.data as unknown as { text: string; props: { calendarEvent: Record<string, unknown> } };
  expect(data.text).toBe(data.props.calendarEvent.title);
  return data.props.calendarEvent;
}

describe("Termine", () => {
  it("verschiedene Tage einer Serie, abgesagt und geändert", () => {
    const cafe = { ...occurrence, location: "Café" }, r = events({ exceptions: { "2027-01-04": null } }, { exceptions: { "2027-01-11": cafe } });
    expect(r.exceptions).toEqual({ "2027-01-04": null, "2027-01-11": cafe });
    expect(["r0", "r1", "r2"]).not.toContain(r.revision);
  });
  it("Titel hier, Zeit dort, ein Tag dort", () => {
    const r = events({ title: "Standup" }, { startMs: MON + HOUR, endMs: MON + 2 * HOUR, exceptions: { "2027-01-04": null } });
    expect(r).toMatchObject({ title: "Standup", startMs: MON + HOUR, endMs: MON + 2 * HOUR, exceptions: { "2027-01-04": null } });
  });
  it("beide denselben Tag: je Feld; abgesagt gegen geändert: das Spätere", () => {
    const day = (x: object) => ({ exceptions: { "2027-01-04": { ...occurrence, ...x } } });
    expect(events(day({ location: "Café" }), day({ title: "Mit Anna" }), { ...series, ...day({}) }).exceptions).toEqual(day({ location: "Café", title: "Mit Anna" }).exceptions);
    expect(events({ exceptions: { "2027-01-04": null } }, day({ title: "Mit Anna" })).exceptions).toEqual(day({ title: "Mit Anna" }).exceptions);
  });
  it("beide denselben Tag, den vorher niemand einzeln geändert hatte: verschoben hier, Ort oder Notiz dort", () => {
    const WEEK = 168 * HOUR, on = (x: object) => ({ exceptions: { "2027-01-11": { ...occurrence, startMs: MON + WEEK, endMs: MON + WEEK + HOUR, ...x } } });
    const moved = { startMs: MON + WEEK + 5 * HOUR, endMs: MON + WEEK + 6 * HOUR };
    expect(events(on(moved), on({ location: "Room 4" })).exceptions).toEqual(on({ ...moved, location: "Room 4" }).exceptions);
    expect(events(on({ location: "Room 4", notes: "Akte" }), on(moved)).exceptions).toEqual(on({ ...moved, location: "Room 4", notes: "Akte" }).exceptions);
    expect(events(on({ location: "A" }), on({ location: "B", title: "Neu" })).exceptions).toEqual(on({ location: "B", title: "Neu" }).exceptions);
    // Ältere Einträge ohne die leeren Felder
    const { location: _l, notes: _n, ...short } = series;
    expect(events(on({ location: "Room 4" }), on(moved), short).exceptions).toEqual(on({ ...moved, location: "Room 4" }).exceptions);
    // Die Umstellung der Uhr: 9 Uhr bleibt 9 Uhr
    const zone = "Europe/Vienna", at = (day: number, h: number) => ({ zone, startMs: Date.UTC(2027, 2, day, h), endMs: Date.UTC(2027, 2, day, h + 1) });
    const summer = (x: object) => ({ exceptions: { "2027-03-29": { ...occurrence, ...at(29, 7), ...x } } });
    expect(events(summer(at(29, 13)), summer({ notes: "Akte" }), { ...series, ...at(22, 8) }).exceptions).toEqual(summer({ ...at(29, 13), notes: "Akte" }).exceptions);
    // Ganztägig
    const all = { ...occurrence, allDay: true, day: "2027-01-11", endDay: "2027-01-12" }, days = (x: object) => ({ exceptions: { "2027-01-11": { ...all, ...x } } });
    const two = { day: "2027-01-11", endDay: "2027-01-13" };
    expect(events(days(two), days({ notes: "Akte" }), { ...series, allDay: true, day: "2027-01-04", endDay: "2027-01-05" }).exceptions).toEqual(days({ ...two, notes: "Akte" }).exceptions);
  });
  it("beide verschieben: Beginn, Ende und Tage gehören zusammen", () => {
    const allDay = { allDay: true, startMs: Date.UTC(2027, 0, 4), endMs: Date.UTC(2027, 0, 5), day: "2027-01-04", endDay: "2027-01-05" };
    expect(events({ startMs: MON - HOUR }, allDay)).toMatchObject(allDay);
    const timed = events(allDay, { endMs: MON + 3 * HOUR });
    expect(timed).toMatchObject({ startMs: MON, endMs: MON + 3 * HOUR, allDay: false });
    expect(timed).not.toHaveProperty("day");
  });
  it("verschoben hier, Wiederholung geändert dort: Passt es nicht zusammen, gilt beides vom Späteren", () => {
    const tuesday = { startMs: MON + 24 * HOUR, endMs: MON + 25 * HOUR, recurrence: { frequency: "weekly", weekdays: [2] } };
    expect(events(tuesday, { recurrence: { frequency: "weekly", weekdays: [1, 3] } })).toMatchObject({ startMs: MON, recurrence: { weekdays: [1, 3] } });
    const plain = { ...series, recurrence: { frequency: "daily" } };
    expect(events({ startMs: MON + 480 * HOUR, endMs: MON + 481 * HOUR }, { recurrence: { frequency: "daily", until: "2027-01-10" } }, plain)).toMatchObject({ startMs: MON, recurrence: { until: "2027-01-10" } });
    expect(events({ startMs: MON + HOUR, endMs: MON + 2 * HOUR }, { recurrence: { frequency: "daily", until: "2027-01-10" } }, plain)).toMatchObject({ startMs: MON + HOUR, recurrence: { until: "2027-01-10" } });
  });
  it("steckt eine Seite schon in der anderen, behält diese ihre Revision", () => {
    const both = { title: "Standup", exceptions: { "2027-01-04": null } };
    expect(events({ title: "Standup" }, both)).toEqual({ ...series, ...both, revision: "r2" });
  });
  it("ein Termin einer späteren Version bleibt ganz", () => {
    expect(events({ title: "Standup" }, { v: 2, location: "Café" })).toMatchObject({ v: 2, title: "Team", location: "Café" });
  });
});

describe("Beide Seiten einer Relation", () => {
  function tables(limit: { task?: boolean; project?: boolean } = {}) {
    const s = new WorkspaceStore({ node: "AAAAAAAA" }), tasks = createDatabase(s, { parent: "w", title: "Aufgaben" }).databaseID, projects = createDatabase(s, { parent: "w", title: "Projekte" }).databaseID;
    s.transact("Relation", (tx) => {
      for (const [db, other, id, back, one] of [[tasks, projects, "project", "tasks", limit.task], [projects, tasks, "tasks", "project", limit.project]] as const) {
        const d = structuredClone(s.databases.get(db)!);
        d.properties.push({ id, name: id, type: "relation", relation: { databaseID: other, syncedPropertyID: back, ...(one ? { limitOne: true } : {}) } } as never);
        tx.put({ kind: "database", data: d });
      }
    });
    const [t1, t2] = [addRow(s, tasks)!, addRow(s, tasks)!], [alpha, beta] = [addRow(s, projects)!, addRow(s, projects)!];
    const put = (id: string, p: string, ...ids: string[]) => s.transact("Set", (tx) => tx.setCell(id, p, { relation: { _0: ids } } as never));
    const get = (id: string, p: string) => (s.blocks.get(id)?.values?.[p] as { relation?: { _0: string[] } } | undefined)?.relation?._0 ?? [];
    return { s, t1, t2, alpha, beta, put, get };
  }
  it("ohne Grenze kommt die fehlende Seite dazu, danach ist nichts mehr zu tun", () => {
    const t = tables();
    t.put(t.alpha, "tasks", t.t1, t.t2);
    t.put(t.t1, "project", t.beta);
    expect(agreeRelations(t.s, [t.alpha, t.t1]).sort()).toEqual([t.t1, t.t2, t.beta].sort());
    expect(t.get(t.t1, "project")).toEqual([t.beta, t.alpha]);
    expect(t.get(t.beta, "tasks")).toEqual([t.t1]);
    expect(agreeRelations(t.s, [t.alpha, t.beta, t.t1, t.t2])).toEqual([]);
  });
  it("zeigt die Aufgabe nur auf ein Projekt, verliert das andere sie", () => {
    const t = tables({ task: true });
    t.put(t.t1, "project", t.beta);
    t.put(t.alpha, "tasks", t.t1);
    t.put(t.beta, "tasks", t.t1);
    agreeRelations(t.s, [t.alpha, t.beta, t.t1]);
    expect([t.get(t.alpha, "tasks"), t.get(t.beta, "tasks"), t.get(t.t1, "project")]).toEqual([[], [t.t1], [t.beta]]);
  });
  it("eins zu eins: Wen die Gegenseite nicht nennt, der verliert den Verweis", () => {
    const t = tables({ task: true, project: true });
    t.put(t.t1, "project", t.alpha);
    t.put(t.t2, "project", t.alpha);
    t.put(t.alpha, "tasks", t.t2);
    agreeRelations(t.s, [t.t1, t.t2, t.alpha]);
    expect([t.get(t.t1, "project"), t.get(t.t2, "project"), t.get(t.alpha, "tasks")]).toEqual([[], [t.alpha], [t.t2]]);
  });
  it("Verweise auf fehlende Zeilen bleiben stehen; nur Unterschiede werden angesehen", () => {
    const t = tables();
    t.put(t.t1, "project", "weg");
    expect(agreeRelations(t.s, [t.t1, "weg"])).toEqual([]);
    const at = (...ids: string[]) => row(of("relation")(...ids), 1);
    expect(relationsBetween(at("a", "b"), at("a", "b", "c"), at("a")).sort()).toEqual(["b", "c"]);
    const both = (p: string[], q: string[]) => { const r = at(...p); Object.assign((r.data as unknown as { values: object }).values, { q: of("relation")(...q) }); return r; };
    expect(relationsBetween(both(["a"], ["a"]), both(["a"], []))).toEqual(["a"]);
  });
});
