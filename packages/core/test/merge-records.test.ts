// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { canonicalStringify, listedIDs, mergeConcurrentRecord, safeParseRecord, type WireRecord } from "../src/index.js";

const stamp = (millis: number, node = "n") => ({ millis, counter: 0, node });
const opt = (id: string, name = id, color = "gray") => ({ id, name, color });
const prop = (at: number, schema: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  ({ kind: "property", data: { id: "db/p", databaseID: "db", sk: "a", schema: { id: "p", name: "Tags", type: "multiSelect", ...schema }, stamp: stamp(at), ...extra } }) as unknown as WireRecord;
const db = (at: number, properties: unknown[], extra: Record<string, unknown> = {}) =>
  ({ kind: "database", data: { id: "db", blockID: "b", title: "T", properties, createdAt: 0, updatedAt: at, stamp: stamp(at), ...extra } }) as unknown as WireRecord;
const ws = (at: number, extra: Record<string, unknown>) =>
  ({ kind: "workspace", data: { id: "workspace", name: "W", favorites: [], createdAt: 0, updatedAt: at, stamp: stamp(at), ...extra } }) as unknown as WireRecord;

// Der Inhalt je nach Art; geprüft wird mit `toEqual`
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Data = any;
/** Von beiden Seiten aus dasselbe, und ein gültiger Record. */
function merge(base: WireRecord | undefined, x: WireRecord, y: WireRecord): Data {
  const r = mergeConcurrentRecord(base, x, y);
  expect(canonicalStringify(mergeConcurrentRecord(base, y, x))).toBe(canonicalStringify(r));
  expect(safeParseRecord(r).ok).toBe(true);
  return r!.data;
}
const names = (list: { name: string }[] | undefined) => list?.map((o) => o.name);

describe("Optionen einer Spalte", () => {
  const base = prop(1, { options: [opt("1"), opt("2")] });
  it("neue Optionen beider Seiten bleiben, der neue Spaltenname auch", () => {
    const r = merge(base, prop(3, { name: "Labels", options: [opt("1"), opt("2"), opt("a")] }), prop(2, { options: [opt("1"), opt("2"), opt("b1"), opt("b2")] }));
    expect(r.schema.name).toBe("Labels");
    expect(names(r.schema.options)).toEqual(["1", "2", "b1", "b2", "a"]);
    expect(r.stamp.millis).toBe(3);
  });
  it("gleicher Name auf beiden Seiten: beide Optionen behalten ihre ID", () => {
    expect(merge(base, prop(2, { options: [opt("1"), opt("2"), opt("a", "New")] }), prop(3, { options: [opt("1"), opt("2"), opt("b", "New")] })).schema.options.slice(2)).toEqual([opt("a", "New"), opt("b", "New")]);
  });
  it("entfernt zählt gegenüber dem gemeinsamen Stand; entfernt und zugleich geändert: was später war", () => {
    expect(names(merge(base, prop(2, { options: [opt("2")] }), prop(3, { options: [opt("1"), opt("2"), opt("b")] })).schema.options)).toEqual(["2", "b"]);
    expect(names(merge(base, prop(2, { options: [opt("2")] }), prop(3, { options: [opt("1", "One"), opt("2")] })).schema.options)).toEqual(["One", "2"]);
    expect(names(merge(base, prop(3, { options: [opt("2")] }), prop(2, { options: [opt("1", "One"), opt("2")] })).schema.options)).toEqual(["2"]);
  });
  it("eine Option je Feld, beim selben Feld die spätere Änderung", () => {
    const r = merge(base, prop(2, { options: [opt("1", "A", "red"), opt("2", "X")] }), prop(3, { options: [opt("1", "1", "blue"), opt("2", "Y")] }));
    expect(r.schema.options).toEqual([opt("1", "A", "blue"), opt("2", "Y")]);
  });
  it("wer umsortiert hat, bestimmt die Reihenfolge", () => {
    expect(names(merge(base, prop(2, { options: [opt("2"), opt("1")] }), prop(3, { options: [opt("1"), opt("2"), opt("b")] })).schema.options)).toEqual(["2", "b", "1"]);
  });
  it("letzte Option entfernt, Liste fehlt: Neues der anderen Seite bleibt", () => {
    expect(names(merge(prop(1, { options: [opt("1")] }), prop(3, {}), prop(2, { options: [opt("1"), opt("b")] })).schema.options)).toEqual(["b"]);
    expect(merge(prop(1, { options: [opt("1")] }), prop(3, {}), prop(2, { options: [] })).schema.options).toBeUndefined();
  });
  it("andere Art hier, neue Option dort: beides; zwei verschiedene Arten: die spätere ganz", () => {
    const one = merge(base, prop(3, { type: "select", options: [opt("1"), opt("2")] }), prop(2, { options: [opt("1"), opt("2"), opt("b")] }));
    expect([one.schema.type, names(one.schema.options)]).toEqual(["select", ["1", "2", "b"]]);
    expect(merge(base, prop(3, { type: "number" }), prop(2, { type: "select", options: [opt("1"), opt("b")] })).schema).toEqual({ id: "p", name: "Tags", type: "number" });
  });
  it("ohne gemeinsamen Stand (beide selbst angelegt): nichts gilt als entfernt", () => {
    expect(names(merge(undefined, prop(2, { options: [opt("1"), opt("a")] }), prop(3, { options: [opt("1"), opt("b")] })).schema.options)).toEqual(["1", "a", "b"]);
  });
  it("doppelte ID in der Liste: wie bisher die spätere Liste ganz", () => {
    expect(names(merge(base, prop(2, { options: [opt("1"), opt("a")] }), prop(3, { options: [opt("1"), opt("1", "x")] })).schema.options)).toEqual(["1", "x"]);
  });
  it("unbekannte Felder bleiben, auch „__proto__“", () => {
    const odd = prop(3, JSON.parse('{"options":[{"id":"1","name":"1","color":"gray","later":1}],"__proto__":{"x":1}}') as Record<string, unknown>);
    const r = merge(prop(1, { options: [opt("1")] }), odd, prop(2, { options: [opt("1"), opt("b")] }));
    expect(r.schema.options[0].later).toBe(1);
  });
});

describe("Statusgruppen", () => {
  const status = (at: number, options: string[], groups: Record<string, string[]>) =>
    prop(at, { type: "status", options: options.map((o) => opt(o)), statusGroups: Object.entries(groups).map(([id, optionIDs]) => ({ id, name: id, color: "gray", optionIDs })) });
  const base = status(1, ["1", "2", "3"], { todo: ["1"], doing: ["2"], done: ["3"] });
  const groups = (r: Data) => Object.fromEntries(r.schema.statusGroups.map((g: { id: string; optionIDs: string[] }) => [g.id, g.optionIDs]));
  it("neue Optionen beider Seiten stehen in ihrer Gruppe", () => {
    expect(groups(merge(base, status(2, ["1", "2", "3", "a"], { todo: ["1", "a"], doing: ["2"], done: ["3"] }), status(3, ["1", "2", "3", "b"], { todo: ["1", "b"], doing: ["2"], done: ["3"] }))))
      .toEqual({ todo: ["1", "a", "b"], doing: ["2"], done: ["3"] });
  });
  it("in zwei verschiedene Gruppen gezogen: nur die spätere", () => {
    expect(groups(merge(base, status(2, ["1", "2", "3"], { todo: [], doing: ["2", "1"], done: ["3"] }), status(3, ["1", "2", "3"], { todo: [], doing: ["2"], done: ["3", "1"] })))).toEqual({ todo: [], doing: ["2"], done: ["3", "1"] });
  });
  it("hier entfernt, dort in eine andere Gruppe gezogen: nirgends", () => {
    expect(groups(merge(base, status(2, ["2", "3"], { todo: [], doing: ["2"], done: ["3"] }), status(3, ["1", "2", "3"], { todo: [], doing: ["2", "1"], done: ["3"] })))).toEqual({ todo: [], doing: ["2"], done: ["3"] });
  });
  it("Option in eine Gruppe gezogen, die dort entfernt wurde: kommt in eine vorhandene", () => {
    expect(groups(merge(base, status(2, ["1", "2", "3"], { todo: [], doing: ["2", "1"], done: ["3"] }), status(3, ["1", "2", "3"], { todo: ["1"], done: ["3", "2"] })))).toEqual({ todo: ["1"], done: ["3", "2"] });
  });
});

it("altes Format: Spalten im Datenbank-Record je Spalte, Optionen je Option, Titel und Nummer", () => {
  const tags = (...o: string[]) => ({ id: "t", name: "Tags", type: "multiSelect", options: o.map((x) => opt(x)) });
  const r = merge(db(1, [tags("1")], { nextUniqueID: 4 }), db(2, [tags("1", "a"), { id: "n", name: "N", type: "number" }], { nextUniqueID: 9, title: "Neu" }), db(3, [{ ...tags("1", "b"), name: "Labels" }], { nextUniqueID: 6 }));
  expect(r.properties).toEqual([{ ...tags("1", "a", "b"), name: "Labels" }, { id: "n", name: "N", type: "number" }]);
  expect([r.title, r.nextUniqueID]).toEqual(["Neu", 9]);
  expect([...listedIDs(db(1, [tags("1")]))]).toEqual(["t", "t/1"]);
});

it("Workspace: Teamspaces, Favoriten, Name und Autoren", () => {
  const team = (id: string, name = id) => ({ id, name, createdAt: 0 });
  const base = ws(1, { favorites: ["p", "q"], teamspaces: [team("1")], authors: { x: { kind: "user", name: "X" } } });
  const r = merge(base, ws(2, { name: "Neu", favorites: ["q", "a"], teamspaces: [team("1", "Eins"), team("a")], authors: { x: { kind: "user", name: "X" }, y: { kind: "agent", name: "Y" } } }),
    ws(3, { favorites: ["p", "q", "b"], teamspaces: [team("1"), team("b")], authors: { x: { kind: "user", name: "X" }, z: { kind: "agent", name: "Z" } } }));
  expect([r.name, r.favorites, names(r.teamspaces), Object.keys(r.authors).sort()]).toEqual(["Neu", ["q", "a", "b"], ["Eins", "a", "b"], ["x", "y", "z"]]);
  // Erster Teamspace auf beiden Seiten: vorher gab es das Feld nicht
  expect(names(merge(ws(1, {}), ws(2, { teamspaces: [team("a")] }), ws(3, { teamspaces: [team("b")] })).teamspaces)).toEqual(["a", "b"]);
  expect(merge(ws(1, { favorites: ["p", "q"] }), ws(2, { favorites: ["p"] }), ws(3, { favorites: ["q"] })).favorites).toEqual([]);
});

it("Ansichten und ungleiche Arten: kein Ergebnis, der spätere Stand gilt", () => {
  expect(mergeConcurrentRecord(undefined, { kind: "view", data: {} } as never, { kind: "view", data: {} } as never)).toBeUndefined();
  expect(mergeConcurrentRecord(undefined, prop(1, {}), ws(1, {}))).toBeUndefined();
});
