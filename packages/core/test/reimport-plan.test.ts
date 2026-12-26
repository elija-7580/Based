// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abgleich alter Notion-Import → neuer Import (interop/reimport-plan). Alle Daten sind erfunden.
import { describe, expect, it } from "vitest";
import { ImportFiles, importNotionItems, MemoryAssetSink, MemoryPersistence, planReimport, WorkspaceStore, type PlanEntry, type PlanWorkspace, type ReimportPlan, type WireRecord } from "../src/index.js";
import { htmlExport, labWorld, markdownExport, nestedZip } from "./fixtures/notion-real-export.js";
import { expectWithinBudget } from "./perf-budget.js";

const REF = 978_307_200_000;
const START = Date.parse("2026-01-10T10:00:00Z"), END = Date.parse("2026-01-10T10:15:00Z");
const IMPORT = START + 60_000, LATER = END + 3 * 86_400_000;
const swift = (ms: number) => (ms - REF) / 1000;
const window = { start: START, end: END };
type Extra = { props?: Record<string, unknown>; values?: Record<string, unknown>; made?: number; at?: number; stamp?: number; [k: string]: unknown };

class Space {
  records: WireRecord[] = [];
  deletions: { kind: string; id: string; at?: number }[] = [];
  private n = 0;
  constructor(readonly tag: string, private time: number) {}
  private put(kind: string, data: Record<string, unknown>) { this.records.push({ kind, data } as unknown as WireRecord); }
  block(type: string, parent: string, text: unknown, x: Extra = {}): string {
    const { made = this.time, at = made, stamp = at, id, ...rest } = x;
    const key = (id as string | undefined) ?? `${this.tag}-${++this.n}`;
    this.put("block", { id: key, type, parent, sk: String(++this.n).padStart(8, "0"), text, createdAt: swift(made), updatedAt: swift(at), stamp: { millis: stamp, counter: 0, node: this.tag }, ...rest });
    return key;
  }
  page(title: string, parent = "w", lines: string[] = [], x: Extra = {}): string {
    const id = this.block("page", parent, title, x);
    for (const l of lines) this.block("text", "b:" + id, l);
    return id;
  }
  database(title: string, columns: Record<string, string>, parent = "w", x: Extra & { options?: string[] } = {}): string {
    const { options, ...rest } = x;
    const id = `${this.tag}-db${++this.n}`;
    const block = this.block("databasePage", parent, undefined, { ...rest, props: { databaseID: id } });
    const properties = [{ id: "title", name: "Name", type: "title" }, ...Object.entries(columns).map(([name, type]) => ({ id: `${id}-${name}`, name, type, ...(options ? { options: options.map((o) => ({ id: `${id}-${o}`, name: o, color: "gray" })) } : {}) }))];
    const at = swift(rest.at ?? this.time);
    this.put("database", { id, blockID: block, title, properties, createdAt: swift(this.time), updatedAt: at, stamp: { millis: rest.at ?? this.time, counter: 0, node: "n" } });
    return id;
  }
  view(databaseID: string, name: string, made: number) {
    this.put("view", { id: `${this.tag}-v${++this.n}`, databaseID, blockID: "x", name, type: "board", sortKey: "a", createdAt: swift(made), updatedAt: swift(made), stamp: { millis: made, counter: 0, node: "n" } });
  }
  workspace(x: Record<string, unknown>) { this.put("workspace", { id: "w", name: "Test", favorites: [], createdAt: 0, updatedAt: 0, stamp: { millis: 0, counter: 0, node: "n" }, ...x }); }
  get input(): PlanWorkspace { return { records: this.records, deletions: this.deletions }; }
}
const text = (s: string) => ({ text: { _0: s } });
const setup = () => ({ old: new Space("old", IMPORT), fresh: new Space("new", LATER + 86_400_000) });
const plan = (s: { old: Space; fresh: Space }) => planReimport({ old: s.old.input, fresh: s.fresh.input, window });
const entry = (p: ReimportPlan, id: string): PlanEntry => p.entries.find((e) => e.id === id)!;
const LINES = ["Pack the blue tent and four pegs", "Ask Mira about the ferry timetable", "Water, bread, apples, two torches"];

describe("Zuordnung", () => {
  it("unverändert und gleicher Titel mit gleichem Inhalt → ersetzbar, auch wenn der alte Baum abgeflacht ist", () => {
    const s = setup();
    const a = s.old.page("Camping trip", "w", LINES);
    const top = s.fresh.page("Travel");
    const b = s.fresh.page("Camping trip", "b:" + top, LINES);
    expect(entry(plan(s), a)).toMatchObject({ action: "replaceable", change: "unchanged", match: { id: b, confidence: "sure", coverage: 1, path: "Travel" } });
  });

  it("leere Zeile und lose Zeilenseite gehören zur selben neuen Zeile", () => {
    const s = setup();
    const od = s.old.database("Reading list", { Status: "text", Author: "text" });
    const row = s.old.block("page", "d:" + od, "The Glass Harbour", { values: { [`${od}-Status`]: text("Done"), [`${od}-Author`]: text("I. Vale") } });
    const loose = s.old.page("The Glass Harbour", "w", ["Status: Done", "Author: I. Vale", ...LINES]);
    const nd = s.fresh.database("Reading list", { Status: "select", Author: "text" }, "w", { options: ["Done", "Open"] });
    const want = s.fresh.block("page", "d:" + nd, "The Glass Harbour", { values: { [`${nd}-Status`]: { select: { _0: `${nd}-Done` } }, [`${nd}-Author`]: text("I. Vale") } });
    for (const l of LINES) s.fresh.block("text", "b:" + want, l);
    const p = plan(s);
    expect(entry(p, row)).toMatchObject({ kind: "row", action: "replaceable", match: { id: want, values: 1 }, pairedWith: [loose] });
    expect(entry(p, loose)).toMatchObject({ kind: "page", action: "replaceable", match: { id: want, values: 1, coverage: 1 }, pairedWith: [row] });
    expect(p.freshOnly).toEqual([]);
  });

  it("im Dateinamen gekürzter Titel findet die Zeile, wenn Inhalt oder Werte passen", () => {
    const s = setup();
    const a = s.old.page("A long title about the garden shed and", "w", LINES);
    const nd = s.fresh.database("Notes", {});
    const b = s.fresh.block("page", "d:" + nd, "A long title about the garden shed and its new roof");
    for (const l of LINES) s.fresh.block("text", "b:" + b, l);
    expect(entry(plan(s), a)).toMatchObject({ action: "replaceable", match: { id: b, confidence: "sure", reasons: expect.arrayContaining(["titlePrefix"]) } });
  });

  it("in Notion umbenannt: über den Inhalt gefunden, bei wenig Text nur als Vorschlag", () => {
    const s = setup();
    const long = Array.from({ length: 12 }, (_, i) => `Paragraph ${i} explains step ${i * 7} of the invented recipe in detail`);
    const a = s.old.page("Old name", "w", long), short = s.old.page("Short old", "w", LINES);
    const b = s.fresh.page("Completely different", "w", long);
    s.fresh.page("Short new", "w", LINES);
    const p = plan(s);
    expect(entry(p, a)).toMatchObject({ action: "replaceable", match: { id: b, reasons: ["content"] } });
    expect(entry(p, short)).toMatchObject({ action: "decide", why: "uncertainMatch", match: { confidence: "likely" } });
  });

  it("gleiche Titel: Inhalt entscheidet, sonst bleibt es mehrdeutig und wird nie geraten", () => {
    const s = setup();
    const a1 = s.old.page("Notes", "w", LINES), a2 = s.old.page("Notes", "w", ["Quarterly numbers for the bakery", "Flour is up nine percent"]);
    const e1 = s.old.page("Ideas"), e2 = s.old.page("Ideas");
    const b2 = s.fresh.page("Notes", "w", ["Quarterly numbers for the bakery", "Flour is up nine percent"]), b1 = s.fresh.page("Notes", "w", LINES);
    s.fresh.page("Ideas"); s.fresh.page("Ideas");
    const p = plan(s);
    expect(entry(p, a1).match.id).toBe(b1);
    expect(entry(p, a2).match.id).toBe(b2);
    for (const e of [e1, e2]) {
      expect(entry(p, e)).toMatchObject({ action: "decide", why: "ambiguousMatch", match: { confidence: "ambiguous", candidateCount: 2 } });
      expect(entry(p, e).match.id).toBeUndefined();
      expect(entry(p, e).group).toBe(entry(p, e1).group);
    }
  });

  it("zwei alte Seiten, eine neue: keine bekommt sie, wenn beide gleich gut passen", () => {
    const s = setup();
    const a = s.old.page("Copy", "w", LINES), b = s.old.page("Copy", "w", LINES);
    s.fresh.page("Copy", "w", LINES);
    const p = plan(s);
    expect([a, b].map((x) => entry(p, x).action)).toEqual(["decide", "decide"]);
  });

  it("geänderte Werte belegen nicht, welche von zwei gleichnamigen Zeilen gemeint ist", () => {
    const s = setup();
    const od = s.old.database("Shifts", { Status: "text" }), nd = s.fresh.database("Shifts", { Status: "text" });
    const row = (sp: Space, d: string, v: string, x: Extra = {}) => sp.block("page", "d:" + d, "Evening", { values: { [`${d}-Status`]: text(v) }, ...x });
    // War „Open“, in Based auf „Done“ gestellt; die zweite Zeile fehlt im alten Stand.
    const a = row(s.old, od, "Done", { at: LATER });
    row(s.fresh, nd, "Open"); row(s.fresh, nd, "Done");
    expect(entry(plan(s), a)).toMatchObject({ action: "decide", match: { confidence: "likely" } });
  });

  it("gleicher Titel, aber anderer Inhalt: nicht ersetzbar", () => {
    const s = setup();
    const a = s.old.page("Plan", "w", LINES);
    s.fresh.page("Plan", "w", ["Nothing of this was in the earlier page", "It talks about violins instead"]);
    expect(entry(plan(s), a)).toMatchObject({ action: "decide", match: { confidence: "likely", reasons: expect.arrayContaining(["lowOverlap"]) } });
  });

  it("gleiche Titel unter verschiedenen Eltern löst der zugeordnete Elternteil", () => {
    const s = setup();
    const olds = ["Kitchen", "Garden"].map((t) => s.old.page("Tasks", "b:" + s.old.page(t, "w", [t + " needs a new coat of paint this year"])));
    const news = ["Garden", "Kitchen"].map((t) => s.fresh.page("Tasks", "b:" + s.fresh.page(t, "w", [t + " needs a new coat of paint this year"]))).reverse();
    const p = plan(s);
    expect(olds.map((o) => entry(p, o).match.id)).toEqual(news);
    expect(olds.map((o) => entry(p, o).action)).toEqual(["replaceable", "replaceable"]);
  });

  it("überlebende Notion-ID im Titel und in Links", () => {
    const s = setup();
    const id = "0123456789abcdef0123456789abcdef", uuid = "01234567-89ab-cdef-0123-456789abcdef";
    const a = s.old.page(`Totally other ${id}`);
    s.fresh.page("Renamed since", "w", [], { id: uuid });
    const other = "fedcba98-7654-3210-fedc-ba9876543210";
    const l = s.old.page("Linked page", "w", ["Some words that are not in either version"]);
    s.old.block("text", "b:" + s.old.page("Index"), [{ t: "Linked page", m: { link: "https://www.notion.so/Linked-page-fedcba9876543210fedcba9876543210" } }]);
    s.fresh.page("Linked page"); s.fresh.page("Linked page", "w", [], { id: other });
    const p = plan(s);
    expect(entry(p, a).match).toMatchObject({ id: uuid, confidence: "sure", reasons: ["notionID"] });
    expect(entry(p, l)).toMatchObject({ action: "decide", match: { id: other, confidence: "likely" } });
  });

  it("umbenannte Datenbank wird an ihren Zeilen erkannt, fehlende Zeilen bleiben", () => {
    const s = setup();
    const od = s.old.database("Untitled", { Place: "text" }), nd = s.fresh.database("Birds", { Place: "text" });
    const names = ["Wren", "Siskin", "Dunlin", "Avocet", "Hoopoe", "Smew"];
    const rows = names.map((n) => s.old.block("page", "d:" + od, n));
    for (const n of names.slice(0, 5)) s.fresh.block("page", "d:" + nd, n);
    const p = plan(s);
    expect(p.entries.find((e) => e.kind === "database")).toMatchObject({ action: "replaceable", match: { title: "Birds", confidence: "sure" }, holds: [rows[5]] });
    expect(rows.map((r) => entry(p, r).action)).toEqual([...Array(5).fill("replaceable"), "keep"]);
    expect(entry(p, rows[5]!)).toMatchObject({ why: "noMatch", freshParent: p.entries.find((e) => e.kind === "database")!.match.id });
  });

  it("neue Seite noch ohne geladenen Inhalt: entscheiden, nicht ersetzen", () => {
    const s = setup();
    const a = s.old.page("Later");
    s.fresh.page("Later", "w", [], { importPending: "api" });
    const p = plan(s);
    expect(entry(p, a)).toMatchObject({ action: "decide", why: "freshContentPending" });
    expect(p.warnings).toContainEqual({ code: "freshPending", count: 1 });
  });
});

describe("Änderungen in Based", () => {
  const pair = (old: (s: Space, page: string) => void, fresh: (s: Space, page: string) => void = () => {}, x: Extra = {}) => {
    const s = setup();
    const a = s.old.page("Camping trip", "w", LINES, x), b = s.fresh.page("Camping trip", "w", LINES);
    old(s.old, a); fresh(s.fresh, b);
    return { ...s, a, b, run: () => entry(plan(s), a) };
  };

  it("in Based angelegt: bleibt, auch unter einer ersetzten Seite", () => {
    const s = setup();
    const a = s.old.page("Camping trip", "w", LINES), own = s.old.page("My own list", "b:" + a, ["Only here"], { made: LATER });
    const b = s.fresh.page("Camping trip", "w", LINES);
    const p = plan(s);
    expect(entry(p, own)).toMatchObject({ action: "keep", change: "created", freshParent: b });
    expect(entry(p, a).holds).toEqual([own]);
  });

  it("neuer und geänderter Text wird mit altem und neuem Stand aufgeführt", () => {
    const { run } = pair((s, p) => { s.block("text", "b:" + p, "Bring the red map", { made: LATER }); s.block("text", "b:" + p, "Leave on Friday at seven", { at: LATER }); },
      (s, p) => { s.block("text", "b:" + p, "Leave on Friday at six"); });
    const e = run();
    expect(e).toMatchObject({ action: "carryOver", change: "text" });
    expect(e.items).toMatchObject([{ kind: "added", old: "Bring the red map" }, { kind: "edited", old: "Leave on Friday at seven", fresh: "Leave on Friday at six" }]);
  });

  it("nur Häkchen", () => {
    const { run } = pair((s, p) => { s.block("todo", "b:" + p, "Book ferry", { props: { checked: true }, at: LATER }); }, (s, p) => { s.block("todo", "b:" + p, "Book ferry", { props: { checked: false } }); });
    expect(run()).toMatchObject({ action: "carryOver", change: "todo", items: [{ kind: "todo", old: "[x] Book ferry", fresh: "[ ] Book ferry" }] });
  });

  it("angefasst, aber gleich der neuen Fassung → unverändert", () => {
    const { run } = pair((s, p) => { s.block("todo", "b:" + p, "Book ferry", { props: { checked: true }, at: LATER }); }, (s, p) => { s.block("todo", "b:" + p, "Book ferry", { props: { checked: true } }); }, { at: LATER });
    expect(run()).toMatchObject({ action: "replaceable", change: "unchanged" });
  });

  it("eine in Based verdoppelte Zeile gilt nicht als schon vorhanden", () => {
    const { run } = pair((s, p) => { s.block("text", "b:" + p, LINES[0], { made: LATER }); });
    expect(run().items).toMatchObject([{ kind: "added", old: LINES[0] }]);
  });

  it("Eigenschaftswerte: Textspalten werden mit dem neuen Typ gelesen, echte Unterschiede genannt", () => {
    const s = setup();
    const od = s.old.database("Shop", { Price: "text", Due: "text", Status: "text", Link: "text" }), nd = s.fresh.database("Shop", { Price: "number", Due: "date", Status: "select", Link: "relation" }, "w", { options: ["Open", "Done"] });
    const target = s.fresh.page("Paint store");
    const values = (status: string) => ({ [`${od}-Price`]: text("1,200"), [`${od}-Due`]: text("November 3, 2026"), [`${od}-Status`]: text(status), [`${od}-Link`]: text("Paint store (../x/Paint%20store%200123456789abcdef0123456789abcdef.md)") });
    const same = s.old.block("page", "d:" + od, "Ladder", { values: values("Open"), at: LATER }), other = s.old.block("page", "d:" + od, "Brush", { values: values("Done"), at: LATER });
    for (const t of ["Ladder", "Brush"]) s.fresh.block("page", "d:" + nd, t, { values: { [`${nd}-Price`]: { number: { _0: 1200 } }, [`${nd}-Due`]: { date: { _0: { start: swift(Date.parse("2026-11-03T00:00:00Z")), includeTime: false, day: "2026-11-03" } } }, [`${nd}-Status`]: { select: { _0: `${nd}-Open` } }, [`${nd}-Link`]: { relation: { _0: [target] } } } });
    const p = plan(s);
    expect(entry(p, same)).toMatchObject({ action: "replaceable", change: "unchanged", match: { values: 1 } });
    expect(entry(p, other)).toMatchObject({ action: "carryOver", change: "values", items: [{ kind: "value", name: "Status", old: "Done", fresh: "Open" }] });
  });

  it("Wert in Based leer, neue Fassung gefüllt: unklar → entscheiden", () => {
    const s = setup();
    const od = s.old.database("Shop", { Note: "text" }), nd = s.fresh.database("Shop", { Note: "text" });
    const a = s.old.block("page", "d:" + od, "Ladder", { at: LATER });
    s.fresh.block("page", "d:" + nd, "Ladder", { values: { [`${nd}-Note`]: text("wooden") } });
    expect(entry(plan(s), a)).toMatchObject({ action: "decide", change: "unclear", why: "unclearChange", uncertain: [{ kind: "value", name: "Note", old: "", fresh: "wooden" }] });
  });

  it("Sammeländerung: ein abweichender Text ist dann unklar, kein sicherer Beleg", () => {
    const s = setup();
    const ids = Array.from({ length: 40 }, (_, i) => {
      const words = [`Unique sentence number ${i} about topic ${i * 3}`, `Another one for page ${i} with word${i}`];
      const id = s.old.page(`Page ${i}`, "w", words, { at: LATER });
      s.old.block("text", "b:" + id, i === 0 ? "Old wording here" : "Same wording here", { at: LATER });
      s.fresh.page(`Page ${i}`, "w", [...words, "Same wording here"]);
      return id;
    });
    const p = plan(s);
    expect(p.bulkEdits).toMatchObject([{ entries: 40 }]);
    expect(entry(p, ids[0]!)).toMatchObject({ action: "decide", change: "unclear", bulkOnly: true });
    expect(entry(p, ids[1]!)).toMatchObject({ action: "replaceable", bulkOnly: true });
  });

  it("Titel, Kommentar, Favorit und eigene Ansicht werden übernommen, nicht übersehen", () => {
    const s = setup();
    const long = Array.from({ length: 12 }, (_, i) => `Paragraph ${i} explains step ${i * 7} of the invented recipe in detail`);
    const a = s.old.page("My better name", "w", long, { at: LATER }), c = s.old.page("Camping trip", "w", LINES), f = s.old.page("Starred", "w", ["A single starred sentence lives here"]);
    s.old.block("pageComment", "w", undefined, { made: LATER, props: { pageComment: { v: 1, pageID: c, author: "owner", name: "O", body: "Check this" } } });
    s.old.workspace({ favorites: [f] });
    const d = s.old.database("Shop", { Note: "text" });
    s.old.view(d, "My board", LATER);
    s.fresh.page("Name from Notion", "w", long); s.fresh.page("Camping trip", "w", LINES); s.fresh.page("Starred", "w", ["A single starred sentence lives here"]); s.fresh.database("Shop", { Note: "text" });
    const p = plan(s);
    expect(entry(p, a)).toMatchObject({ action: "carryOver", change: "text", items: [{ kind: "title", old: "My better name", fresh: "Name from Notion" }] });
    expect(entry(p, c)).toMatchObject({ action: "carryOver", change: "attached", items: [{ kind: "comment", old: "Check this" }] });
    expect(entry(p, f)).toMatchObject({ action: "carryOver", change: "attached", items: [{ kind: "favorite" }] });
    expect(p.entries.find((e) => e.kind === "database")).toMatchObject({ action: "carryOver", change: "structure", items: [{ kind: "view", name: "My board" }] });
  });

  it("Löschung zur selben Zeit wie eine Änderung der Seite: fehlender Text ist unklar", () => {
    const x = pair((s) => { s.deletions.push({ kind: "block", id: "gone", at: LATER + 1000 }); }, (s, p) => { s.block("text", "b:" + p, "This line was removed in Based"); }, { at: LATER });
    expect(x.run()).toMatchObject({ action: "decide", uncertain: [{ kind: "emptied" }] });
  });

  it("in Based gelöscht: wird nicht stillschweigend wieder angelegt", () => {
    const s = setup();
    const a = s.old.page("Gone", "w", LINES, { trashedAt: swift(LATER), at: LATER });
    s.fresh.page("Gone", "w", LINES);
    expect(entry(plan(s), a)).toMatchObject({ action: "decide", why: "trashedInBased", trashed: true, match: { candidateCount: 1 } });
  });

  it("Verweise aus Bleibendem auf Ersetztes werden gemeldet", () => {
    const s = setup();
    const a = s.old.page("Camping trip", "w", LINES), b = s.fresh.page("Camping trip", "w", LINES);
    const own = s.old.page("Mine", "w", [], { made: LATER });
    const link = s.old.block("text", "b:" + own, [{ t: "Camping trip", mention: { page: { _0: a } } }], { made: LATER });
    expect(plan(s).linkRemaps).toEqual([{ from: own, block: link, old: a, fresh: b }]);
  });
});

describe("Schutz", () => {
  it("falsches Zeitfenster und weitere Importe fallen auf", () => {
    const s = setup();
    for (let i = 0; i < 30; i++) s.old.page(`P ${i}`, "w", [], { made: LATER });
    expect(plan(s).warnings.map((w) => w.code)).toEqual(expect.arrayContaining(["windowMissesImport", "outsideBurst"]));
  });

  it("Kreise und verwaiste Blöcke brechen nichts ab und stehen im Ergebnis", () => {
    const s = setup();
    s.old.block("page", "b:B", "A", { id: "A" }); s.old.block("page", "b:A", "B", { id: "B" });
    s.old.block("text", "b:missing", "Written later without a page", { made: LATER });
    const p = plan(s);
    expect(p.entries.map((e) => e.id).sort()).toEqual(["A", "B"]);
    expect(p.orphanItems).toMatchObject([{ kind: "added", old: "Written later without a page" }]);
  });

  it("ändert die Eingabe nicht und liefert zweimal dasselbe", () => {
    const s = setup();
    const od = s.old.database("Shop", { Note: "text" });
    s.old.block("page", "d:" + od, "Ladder", { values: { [`${od}-Note`]: text("x") }, at: LATER });
    s.old.page("Camping trip", "w", LINES); s.fresh.page("Camping trip", "w", LINES);
    const before = JSON.stringify([s.old.records, s.fresh.records]);
    const first = plan(s);
    expect(plan(s)).toEqual(first);
    expect(JSON.stringify([s.old.records, s.fresh.records])).toBe(before);
  });
});

// Dieselbe erfundene Notion-Welt, alt als „Markdown & CSV“, neu als HTML, beide durch den echten Import. Danach
// bekommt die alte Seite den Schaden von damals: frische IDs, kein Fingerabdruck, Zeileninhalt lose ganz oben.
describe("Durch den echten Import", () => {
  const load = (zip: Uint8Array, at: number) => {
    const s = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t", now: () => swift(at) });
    importNotionItems(s, [{ files: new ImportFiles([["export.zip", zip]]), path: "export.zip" }], { assets: new MemoryAssetSink(), now: () => swift(at) });
    return s.exportRecords();
  };
  type Loose = { id: string; parent: string; type: string; text?: unknown; values?: Record<string, Record<string, { _0: unknown }>>; [k: string]: unknown };
  const world = (touchedAt?: number) => {
    const w = labWorld(), style = { folderIDs: false, viewCSV: true };
    const fresh = load(nestedZip(htmlExport(w, style)), LATER);
    const before = load(nestedZip(markdownExport(w, style)), IMPORT);
    const truth = new Map<string, string>();
    let json = JSON.stringify(before);
    before.forEach((r, i) => {
      if (r.kind === "property" || r.kind === "workspace") return;
      const id = `FRESH-${i}-X`;
      truth.set(id, r.data.id);
      json = json.replaceAll(r.data.id, id);
    });
    const old = JSON.parse(json) as { kind: string; data: Loose }[];
    const columns = new Map<string, { name: string; options?: { id: string; name: string }[] }>();
    for (const r of old) for (const p of [...((r.data.properties as { id: string; name: string }[] | undefined) ?? []), ...(r.kind === "property" ? [r.data.schema as { id: string; name: string }] : [])]) columns.set(p.id, p);
    for (const { kind, data } of [...old]) {
      delete data.importFingerprint;
      if (kind !== "workspace") data.stamp = { millis: IMPORT, counter: 0, node: "t" };
      if (kind !== "block" || data.type !== "page" || !data.parent.startsWith("d:")) continue;
      const kids = old.filter((x) => x.kind === "block" && x.data.parent === "b:" + data.id);
      if (kids.length === 0) continue;
      const id = "LOOSE-" + data.id;
      truth.set(id, truth.get(data.id)!);
      const { values, ...page } = data;
      old.push({ kind, data: { ...page, id, parent: "w" } });
      Object.entries(values ?? {}).forEach(([k, v], i) => {
        const x = Object.values(v)[0]!._0, c = columns.get(k)!;
        if (typeof x !== "object") old.push({ kind, data: { ...page, id: `${id}-${i}`, type: "text", parent: "b:" + id, sk: `!${i}`, text: `${c.name}: ${c.options?.find((o) => o.id === x)?.name ?? (typeof x === "boolean" ? (x ? "Yes" : "No") : String(x))}` } });
      });
      for (const k of kids) k.data.parent = "b:" + id;
    }
    if (touchedAt !== undefined) for (const { kind, data } of old) if (kind === "block") data.updatedAt = swift(touchedAt);
    return { truth, plan: planReimport({ old: { records: old as unknown as WireRecord[], deletions: [] }, fresh: { records: fresh }, window }) };
  };

  it("Seiten, Zeilen, lose Zeilenseiten und Datenbanken finden ihr Gegenstück", () => {
    const { truth, plan: p } = world();
    expect(p.entries.length).toBeGreaterThan(40);
    expect(p.entries.filter((e) => e.match.id !== truth.get(e.id) || e.action !== "replaceable").map((e) => [e.kind, e.title, e.action, e.why])).toEqual([]);
  });

  it("eine Sammeländerung über alles erfindet keine Änderungen", () => {
    const { plan: p } = world(LATER);
    expect(p.entries.flatMap((e) => [...e.items, ...e.uncertain])).toEqual([]);
    // Nur die beiden gleichnamigen Zeilen bleiben offen: geändert, und außer ihren Werten spricht nichts für eine von beiden.
    expect(p.entries.filter((e) => e.action !== "replaceable").map((e) => [e.kind, e.title, e.why])).toEqual([["row", "Alpha", "uncertainMatch"], ["row", "Alpha", "uncertainMatch"]]);
  });
});

describe("Größe", () => {
  it("20.000 Einträge, 125.000 Blöcke, mit tausenden gleichen Titeln", { timeout: 240_000 }, () => {
    const s = setup();
    const word = (n: number) => "w" + ((n * 2_654_435_761) % 9973).toString(36);
    const body = (i: number, n: number) => Array.from({ length: n }, (_, k) => Array.from({ length: 12 }, (_, j) => word(i * 131 + k * 17 + j * 3)).join(" "));
    const title = (i: number) => (i % 7 === 0 ? "Daily note" : i % 11 === 0 ? "" : `Entry ${i} ${word(i)}`);
    const dbs = Array.from({ length: 30 }, (_, i) => [s.old.database(`Table ${i}`, { Status: "text", No: "text" }), s.fresh.database(`Table ${i}`, { Status: "text", No: "number" })] as const);
    const truth = new Map<string, string>();
    for (let i = 0; i < 15_000; i++) {
      const [od, nd] = dbs[i % 30]!;
      const o = s.old.block("page", "d:" + od, title(i), { values: { [`${od}-Status`]: text(i % 2 ? "Open" : "Done"), [`${od}-No`]: text(String(i)) } });
      const n = s.fresh.block("page", "d:" + nd, title(i), { values: { [`${nd}-Status`]: text(i % 2 ? "Open" : "Done"), [`${nd}-No`]: { number: { _0: i } } } });
      truth.set(o, n);
      if (i >= 4500) continue;
      const lines = body(i, 20);
      truth.set(s.old.page(title(i), "w", lines, i % 50 === 0 ? { at: LATER + i * 60_000 } : {}), n);
      for (const l of lines) s.fresh.block("text", "b:" + n, l);
    }
    for (let i = 0; i < 700; i++) { const l = body(50_000 + i, 25); truth.set(s.old.page(`Topic ${i % 350}`, "w", l), s.fresh.page(`Topic ${i % 350}`, "w", l)); }
    expect(s.old.records.length).toBeGreaterThan(125_000);
    let p!: ReimportPlan;
    expectWithinBudget("Abgleichplan", { plan: 60_000 }, () => { const t = performance.now(); p = plan(s); return { plan: performance.now() - t }; }, 1);
    // Kein Eintrag darf beim falschen Gegenstück landen, auch nicht als Vermutung.
    expect(p.entries.filter((e) => e.kind !== "database" && e.match.id !== undefined && e.match.id !== truth.get(e.id))).toEqual([]);
    expect(p.entries).toHaveLength(15_000 + 4500 + 700 + 30);
    expect(p.counts.confidence.sure).toBeGreaterThan(19_000);
  });
});
