// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Notion-Import ohne Token: HTML-Export plus Beschreibung der Datenbanken. Gegen den erfundenen Workspace aus
// fixtures/notion-real-export.ts; der Vergleich mit dem Weg über das Token läuft an fixtures/hybrid-world.ts.
import { describe, expect, it } from "vitest";
import {
  addProperty, addRow, deleteProperty, DESCRIPTION_FINDING, renameProperty, setPropertyVisible, setValue, HybridNotionImport, MemoryAssetSink, MemoryHybridState, MemoryPersistence, NotionClient, OFFLINE_FINDING, WorkspaceStore, chartPoints, convertNotionFormula, hybridPending, notionExportDatabases, QueryEngine,
  offlineNotionSource, openNotionExport, parseNotionDescription, plainText, storeHybridTarget, writeZip, type Block, type JSONValue,
} from "../src/index.js";
import { notionPropertyID } from "../src/interop/notion-api/mapper.js";
import { columnLine, columnURL, dbNamed, describeWorld, dsOf, jsonl, lineFor, optionURL, rowNamed, schemaOf, view, viewOf, where, type DLine } from "./fixtures/notion-description.js";
import { dashed, htmlExport, labWorld, nestedZip, type RWorld } from "./fixtures/notion-real-export.js";
import { IDS, smallWorld, type World } from "./fixtures/hybrid-world.js";

type Files = Record<string, Uint8Array>;
type Obj = { [k: string]: JSONValue };
const F = OFFLINE_FINDING, D = DESCRIPTION_FINDING;
const OPTIONS = { exportOnly: false, exportSkewHours: -1e6, templates: false };

function target() {
  const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
  return { store, state: new MemoryHybridState() };
}
async function run(zip: Uint8Array, text: string, to = target()) {
  const index = openNotionExport(zip);
  const src = await offlineNotionSource(index, parseNotionDescription(text));
  const client = new NotionClient("offline", src.transport, { requestsPerSecond: 0, sleep: async () => {} });
  const report = await new HybridNotionImport(client, index, storeHybridTarget(to.store, to.state), new MemoryAssetSink(), OPTIONS).run("full");
  const found = (kind: string) => src.findings.kinds.find((k) => k.kind === kind)?.details ?? [];
  return { ...to, src, report, found };
}
const lab = (change: { world?: (w: RWorld) => void; lines?: (l: DLine[], w: RWorld) => void; files?: (f: Files, w: RWorld) => void; folderIDs?: boolean } = {}) => {
  const w = labWorld();
  change.world?.(w);
  const lines = describeWorld(w);
  change.lines?.(lines, w);
  const files = htmlExport(w, { folderIDs: change.folderIDs ?? true, viewCSV: true });
  change.files?.(files, w);
  return run(nestedZip(files), jsonl(lines)).then((r) => ({ w, ...r }));
};

const alive = (b: Block) => b.deletedAt === undefined && b.trashedAt === undefined;
const kids = (s: WorkspaceStore, parent: string) => s.children(parent).map((id) => s.blocks.get(id)!).filter(alive);
const titles = (s: WorkspaceStore, parent: string) => kids(s, parent).map((b) => plainText(b.text));
const prop = (s: WorkspaceStore, ds: string, name: string) => s.databases.get(ds)!.properties.find((p) => p.name === name)!;
const value = (s: WorkspaceStore, ds: string, row: string, name: string) => s.blocks.get(row)?.values?.[prop(s, ds, name).id];
const linked = (w: RWorld, name: string) => { for (const p of w.pages.values()) for (const b of p.body) if (b.t === "linked" && b.view === name) return b.id; throw new Error(name); };
const remove = (f: Files, part: string) => { for (const k of Object.keys(f)) if (k.includes(part)) delete f[k]; };

describe("Import aus Export und Beschreibung", () => {
  for (const folderIDs of [true, false]) {
    it(`baut den ganzen Workspace mit Notions Kennungen auf (Ordner ${folderIDs ? "mit" : "ohne"} ID)`, async () => {
      const { w, store: s, src, report, found } = await lab({ folderIDs });
      expect(report.remaining).toBe(0);
      expect(src.stats).toMatchObject({ pages: 5, rows: 20, databases: 7, linkedDatabases: 3, sources: 7, undescribed: [], notExported: [] });
      // Oben steht nur, was in Notion oben steht: keine losen oder doppelten Seiten.
      expect(kids(s, "w").map((b) => b.id).sort()).toEqual(w.roots.map(dashed).sort());
      const pages = [...s.blocks.values()].filter((b) => alive(b) && b.type === "page");
      expect(pages.map((b) => b.id).sort()).toEqual([...w.pages.keys(), ...[...w.dbs.values()].flatMap((d) => d.rows.map((r) => r.id))].map(dashed).sort());
      for (const d of w.dbs.values()) {
        const db = s.databases.get(dsOf(d.id))!;
        expect(db.blockID).toBe(dashed(d.id));
        expect(kids(s, "d:" + db.id).map((b) => b.id), d.title).toEqual(d.rows.map((r) => dashed(r.id)));
        expect([...s.views.values()].filter((v) => v.blockID === db.blockID && !v.deletedAt).map((v) => v.id)).toEqual([viewOf(d.id)]);
      }
      // Eine Datenbank auf einer Zeilenseite liegt dort, nicht lose oben.
      const alpha = rowNamed(dbNamed(w, "Projects"), "Alpha");
      expect(s.blocks.get(dashed(dbNamed(w, "Milestones").id))).toMatchObject({ type: "databaseInline", parent: "b:" + alpha });
      for (const name of ["Active projects", "Open tasks", "Projects"]) {
        const id = dashed(linked(w, name));
        expect(s.blocks.get(id)?.type).toBe("databaseInline");
        expect([...s.views.values()].filter((v) => v.blockID === id).map((v) => [v.id, v.name])).toEqual([[viewOf(id), name]]);
      }
      expect(found(F.rowNoFile)).toEqual([]);
      // Keine Anfrage lief ins Leere, die nicht so gemeint ist.
      expect(report.state.deviations).toEqual([]);
    });
  }

  it("übernimmt Typen, Farben, Gruppen und Werte", async () => {
    const { w, store: s, found } = await lab();
    const P = dsOf(dbNamed(w, "Projects").id), T = dsOf(dbNamed(w, "Tasks").id), alpha = rowNamed(dbNamed(w, "Projects"), "Alpha");
    const status = prop(s, P, "Status");
    expect(status.options!.map((o) => [o.name, o.color])).toEqual([["Not started", "gray"], ["In progress", "blue"], ["Done", "green"]]);
    expect(status.statusGroups!.map((g) => [g.name, g.optionIDs.map((id) => status.options!.find((o) => o.id === id)!.name)])).toEqual([["To-do", ["Not started"]], ["In progress", ["In progress"]], ["Complete", ["Done"]]]);
    expect(prop(s, P, "Tags").options!.map((o) => [o.name, o.color])).toEqual([["lab", "pink"], ["urgent", "red"], ["grant", "yellow"]]);
    expect(value(s, P, alpha, "Status")).toEqual({ status: { _0: status.options![1]!.id } });
    expect(value(s, P, alpha, "Budget")).toEqual({ number: { _0: 1200 } });
    expect(prop(s, P, "Budget").numberFormat).toBe("dollar");
    expect(value(s, P, alpha, "Owner")).toEqual({ person: { _0: ["Elija Friedrich", "Ada Lovelace"] } });
    expect(value(s, P, alpha, "Website")).toEqual({ url: { _0: "https://example.org/alpha" } });
    expect(value(s, P, alpha, "Contact")).toEqual({ email: { _0: "alpha@example.org" } });
    expect(value(s, P, alpha, "Timeline")).toMatchObject({ date: { _0: { day: "2026-01-05", endDay: "2026-01-09", includeTime: false } } });
    expect(value(s, T, rowNamed(dbNamed(w, "Tasks"), "Buy reagents"), "Due")).toMatchObject({ date: { _0: { includeTime: true } } });
    expect(JSON.stringify(value(s, P, alpha, "Protocol"))).toMatch(/protocol\.pdf.*asset|asset.*protocol\.pdf/);
    expect(value(s, P, rowNamed(dbNamed(w, "Projects"), "Gamma"), "Done")).toEqual({ checkbox: { _0: true } });
    // Formel und Rollup ohne Ausdruck: der exportierte Wert bleibt, und der Bericht nennt sie.
    expect(prop(s, P, "Score")).toMatchObject({ type: "number", description: expect.stringContaining("imported as values") });
    expect(value(s, P, alpha, "Score")).toEqual({ number: { _0: 42 } });
    expect(found(F.computed)).toEqual(["Projects / Task count (rollup, kept as number)", "Projects / Score (formula, kept as number)"]);
  });

  it("Formeln: Text bleibt Text, gemischte Werte auch; Prozent und Währung behalten ihr Format", async () => {
    const { w, store: s } = await lab({ world: (x) => {
      const d = dbNamed(x, "Projects");
      d.props.push({ name: "Share", type: "formula" }, { name: "Mixed", type: "rollup" });
      d.rows[0]!.values.Share = "25%"; d.rows[1]!.values.Share = "100%";
      d.rows[0]!.values.Mixed = "12"; d.rows[1]!.values.Mixed = "3 of 4";
    } });
    const P = dsOf(dbNamed(w, "Projects").id), alpha = rowNamed(dbNamed(w, "Projects"), "Alpha");
    expect(prop(s, P, "Share")).toMatchObject({ type: "number", numberFormat: "percent" });
    expect(value(s, P, alpha, "Share")).toEqual({ number: { _0: 0.25 } });
    expect(prop(s, P, "Mixed").type).toBe("text");
    expect(plainText((value(s, P, rowNamed(dbNamed(w, "Projects"), "Beta"), "Mixed") as { text: { _0: Block["text"] } }).text._0)).toBe("3 of 4");
  });
});

describe("Relationen", () => {
  const rel = (s: WorkspaceStore, ds: string, row: string, name: string) => (value(s, ds, row, name) as { relation?: { _0: string[] } } | undefined)?.relation?._0 ?? [];

  it("zeigen in beide Richtungen auf Zeilen; Gegenspalten nur, wo die Werte es belegen", async () => {
    const { w, store: s, found } = await lab();
    const p = dbNamed(w, "Projects"), t = dbNamed(w, "Tasks"), P = dsOf(p.id), T = dsOf(t.id);
    expect(rel(s, P, rowNamed(p, "Alpha"), "Tasks")).toEqual(["Buy reagents", "Compare suppliers", "Place order"].map((x) => rowNamed(t, x)));
    expect(rel(s, T, rowNamed(t, "Buy reagents"), "Project")).toEqual([rowNamed(p, "Alpha")]);
    expect(prop(s, P, "Tasks").relation).toEqual({ databaseID: T, syncedPropertyID: prop(s, T, "Project").id });
    expect(prop(s, T, "Project").relation).toEqual({ databaseID: P, syncedPropertyID: prop(s, P, "Tasks").id });
    // Auf sich selbst: Ober- und Unteraufgaben sind zwei Seiten derselben Relation.
    expect(prop(s, T, "Parent task").relation).toEqual({ databaseID: T, syncedPropertyID: prop(s, T, "Sub-tasks").id });
    // Lead experiment ↔ Project stimmen nicht überein: getrennt gelassen und gemeldet.
    expect(prop(s, P, "Lead experiment").relation?.syncedPropertyID).toBeUndefined();
    expect(found(F.relationPair)).toEqual(["Projects / Lead experiment", "Experiments / Project"]);
  });

  /** `propertyUrl` in `state.schema`: die Gegenspalte in der Zielquelle, ihre Kennung base64url. */
  const paired = (l: DLine[], w: RWorld, a: [string, string, string], b: [string, string, string]) => {
    for (const [[db, name], [otherDB, , otherID]] of [[a, b], [b, a]] as const) for (const line of l) if (line.dataSources[0]!.url === "collection://" + dsOf(dbNamed(w, db).id)) schemaOf(line, name).propertyUrl = columnURL(dsOf(dbNamed(w, otherDB).id), otherID);
  };

  it("propertyUrl nennt die Gegenspalte: beide Seiten bekommen so Notions Kennung, auch ohne übereinstimmende Werte", async () => {
    const { w, store: s, found } = await lab({ lines: (l, x) => {
      paired(l, x, ["Projects", "Tasks", "G<q@"], ["Tasks", "Project", "L{oI"]);
      paired(l, x, ["Tasks", "Parent task", "a%:b"], ["Tasks", "Sub-tasks", "c?=d"]);
      paired(l, x, ["Projects", "Lead experiment", "le;d"], ["Experiments", "Project", "ex|p"]);
    } });
    const [P, T, E] = ["Projects", "Tasks", "Experiments"].map((n) => dsOf(dbNamed(w, n).id)) as [string, string, string];
    // Dieselbe Rechnung wie mit Token: dort heißt die Spalte URL-kodiert.
    for (const [ds, name, raw] of [[P, "Tasks", "G<q@"], [T, "Project", "L{oI"], [T, "Parent task", "a%:b"], [T, "Sub-tasks", "c?=d"], [P, "Lead experiment", "le;d"], [E, "Project", "ex|p"]] as const) {
      expect(prop(s, ds, name).id, name).toBe(notionPropertyID(ds, encodeURIComponent(raw)));
    }
    expect(prop(s, P, "Lead experiment").relation).toEqual({ databaseID: E, syncedPropertyID: prop(s, E, "Project").id });
    expect(prop(s, T, "Parent task").relation).toEqual({ databaseID: T, syncedPropertyID: prop(s, T, "Sub-tasks").id });
    expect(found(F.relationPair)).toEqual([]);
  });

  it("mehrere Relationen zwischen denselben Quellen: die eigene Kennung einer Spalte entscheidet, sonst bleibt es offen", async () => {
    const world = (x: RWorld) => {
      dbNamed(x, "Projects").props.push({ name: "Archive", type: "relation", target: dbNamed(x, "Milestones").id }, { name: "Next", type: "relation", target: dbNamed(x, "Milestones").id });
      dbNamed(x, "Milestones").props.push({ name: "Past of", type: "relation", target: dbNamed(x, "Projects").id }, { name: "Next of", type: "relation", target: dbNamed(x, "Projects").id });
    };
    const lines = (l: DLine[], x: RWorld) => { paired(l, x, ["Projects", "Archive", "arch"], ["Milestones", "Past of", "past"]); paired(l, x, ["Projects", "Next", "next"], ["Milestones", "Next of", "nxof"]); };
    const open = await lab({ world, lines });
    const P = dsOf(dbNamed(open.w, "Projects").id), M = dsOf(dbNamed(open.w, "Milestones").id);
    expect(prop(open.store, P, "Archive").relation?.syncedPropertyID).toBeUndefined();
    expect(open.found(F.relationPair)).toEqual(expect.arrayContaining(["Projects / Archive", "Projects / Next", "Milestones / Past of"]));
    // Eine einzige Einzelabfrage legt das eine Paar fest, und damit das andere.
    const { store: s, found } = await lab({ world, lines: (l, x) => { lines(l, x); l.push(columnLine(P, "past", { type: "relation", name: "x" }), columnLine(M, "past", { type: "relation", name: "Past of", dataSourceUrl: "collection://" + P })); } });
    expect(prop(s, P, "Archive").relation).toEqual({ databaseID: M, syncedPropertyID: notionPropertyID(M, "past") });
    expect(prop(s, M, "Next of").relation).toEqual({ databaseID: P, syncedPropertyID: notionPropertyID(P, "next") });
    expect(found(F.relationPair)).not.toContain("Projects / Next");
    expect(found(D.columnLine)).toEqual(["Projects / x: no such column in the schema"]);
  });

  it("zu einer Datenbank, die der Export nicht enthält: die Namen bleiben als Text, und es steht im Bericht", async () => {
    const { w, store: s, found } = await lab({ files: (f) => remove(f, "Experiments ") });
    const j = dbNamed(w, "Lab Journal"), J = dsOf(j.id);
    expect(plainText((value(s, J, rowNamed(j, "Tuesday"), "Experiment") as { text: { _0: Block["text"] } }).text._0)).toBe("PCR run 1, Control");
    expect(found(F.relationTarget)).toEqual(expect.arrayContaining(["Lab Journal / Experiment", "Projects / Lead experiment"]));
    expect(found(F.notExported)).toHaveLength(1);
  });
});

describe("Ansichten", () => {
  const setViews = (l: DLine[], id: string, views: Obj[]) => { lineFor(l, id).views = views; };

  it("Filter, Sortierung, sichtbare Spalten und Breiten einer verknüpften Datenbank", async () => {
    const { w, store: s, found } = await lab({ lines: (l, x) => {
      const p = dbNamed(x, "Projects"), id = linked(x, "Active projects");
      setViews(l, id, [view(id, p, 0, {
        name: "Active", icon: "icons/run_gray", displayProperties: ["Name", "Timeline"], columnWidths: { Name: 188 },
        simpleFilters: [
          { id: "a", filter: where("Tags", "multi_select", "enum_contains", "exact", "lab") },
          { id: "b", filter: where("Status", "status", "status_is", "is_group", "In progress") },
          { id: "c", filter: where("Timeline", "date", "date_is_relative_to", "relative", "surrounding", { unit: "week" }) },
        ],
        sorts: [{ property: "Timeline", direction: "descending" }],
      })]);
    } });
    const P = dsOf(dbNamed(w, "Projects").id), v = s.views.get(viewOf(linked(w, "Active projects")))!;
    expect(v.properties!.filter((p) => p.visible).map((p) => [s.databases.get(P)!.properties.find((x) => x.id === p.id)!.name, p.width])).toEqual([["Name", 188], ["Timeline", undefined]]);
    expect(v.sorts).toEqual([{ propertyID: prop(s, P, "Timeline").id, ascending: false }]);
    const json = JSON.stringify(v.filter);
    for (const x of [prop(s, P, "Tags").options![0]!.id, prop(s, P, "Status").options![1]!.id, prop(s, P, "Timeline").id]) expect(json).toContain(x);
    expect(found(D.filter)).toEqual([]);
  });

  it("Tafel und Diagramm; was Based nicht kennt, steht im Bericht statt still zu fehlen", async () => {
    const { w, store: s, found } = await lab({ lines: (l, x) => {
      const p = dbNamed(x, "Projects");
      setViews(l, p.id, [
        view(p.id, p, 0, { name: "Board", type: "board", groupBy: { property: "Status", propertyType: "status" }, somethingNew: { a: 1 } }),
        view(p.id, p, 1, { name: "Costs", type: "chart", advancedFilter: { type: "group", operator: "and", filters: [where("Tags", "multi_select", "enum_does_not_contain", "exact", "grant"), where("Name", "title", "string_does_not_contain", "exact", "x")] },
          chartConfig: { type: "line", placeHolderType: "column", chartFormat: { colorTheme: "red", height: "medium", numberFormatOverride: "euro", numberPrecisionOverride: "precision_0", smoothLine: true },
            dataConfig: { type: "groups_reducer", groupBy: { property: "Timeline", propertyType: "date", groupBy: "month", sort: { type: "ascending" } },
              aggregationConfig: { aggregation: { aggregator: "sum", property: "Budget" }, seriesFormat: { displayType: "line" } }, stackOptions: { groupBy: { property: "Tags", propertyType: "multi_select", sort: { type: "manual" } } } } } }),
        view(p.id, p, 2, { name: "Plain board", type: "board" }),
      ]);
    } });
    const p = dbNamed(w, "Projects"), P = dsOf(p.id);
    expect(s.views.get(viewOf(p.id, 0))).toMatchObject({ type: "board", groupBy: { propertyID: prop(s, P, "Status").id } });
    const chart = s.views.get(viewOf(p.id, 1))!;
    expect(chart.type).toBe("chart");
    expect(JSON.stringify(chart.chart)).toContain(prop(s, P, "Budget").id);
    expect(JSON.stringify(chart.chart)).toContain("sum");
    expect(JSON.stringify(chart.filter)).toContain(prop(s, P, "Tags").options![2]!.id);
    expect(found(D.unknownKey)).toEqual(["view[board].somethingNew"]);
    expect(found(D.notCarried)).toEqual(expect.arrayContaining(["chart numberFormatOverride", "chart “Costs” (chart) split into series by “Tags”"]));
    // Drei Felder für eine Einstellung ohne Platz in Based: die Glättung der Linie.
    expect(found(D.notCarried)).toEqual(expect.arrayContaining(["chart smoothLine", "chart numberPrecisionOverride"]));
    expect(found(D.viewDefault).join()).toContain("Plain board");
  });

  it("eine unlesbare Bedingung macht die Ansicht nie enger, auch in „oder“", async () => {
    const lost = where("Tags", "multi_select", "enum_sounds_like", "exact", "lab"), good = where("Done", "checkbox", "checkbox_is", "exact", false);
    const { w, store: s, found } = await lab({ lines: (l, x) => {
      const p = dbNamed(x, "Projects");
      setViews(l, p.id, [view(p.id, p, 0, { advancedFilter: { type: "group", operator: "or", filters: [good, lost] } }), view(p.id, p, 1, { advancedFilter: { type: "group", operator: "and", filters: [good, lost] } })]);
    } });
    const p = dbNamed(w, "Projects"), P = dsOf(p.id);
    expect(JSON.stringify(s.views.get(viewOf(p.id, 0))!.filter ?? null)).not.toContain(prop(s, P, "Done").id);
    expect(JSON.stringify(s.views.get(viewOf(p.id, 1))!.filter)).toContain(prop(s, P, "Done").id);
    expect(found(D.filter)).toEqual([expect.stringMatching(/enum_sounds_like, unknown operator \(2×\)$/)]);
  });
});

describe("Einzelabfragen der Spalten", () => {
  const AMOUNTS = 'prop("Tasks").map(current.prop("Estimate")).sum() * 2 - prop("Budget")';
  const inProjects = (w: RWorld) => dsOf(dbNamed(w, "Projects").id);
  const number = (s: WorkspaceStore, ds: string, row: string, name: string) => new QueryEngine(s).value(s.blocks.get(row)!, prop(s, ds, name), s.databases.get(ds)!);

  it("zwei Relationen aufsummiert, wie Notion den Ausdruck schreibt", () => {
    const expression = 'prop("Incomes").map(current.prop("Amount")).sum() - prop("Expenses").map(current.prop("Amount")).sum()';
    expect(convertNotionFormula(expression, new Map())).toBe(expression);
  });

  it("eine Formel rechnet Based selbst; der Wert aus Notion bleibt daneben stehen", async () => {
    const { w, store: s, found } = await lab({ lines: (l, x) => l.push(columnLine(inProjects(x), "S{gb", { type: "formula", name: "Score", formula: AMOUNTS, resultType: "number", number_format: "euro", description: "Effort against budget" })) });
    const P = inProjects(w), alpha = rowNamed(dbNamed(w, "Projects"), "Alpha");
    expect(prop(s, P, "Score")).toEqual({ id: notionPropertyID(P, "S%7Bgb"), name: "Score", type: "formula", formula: AMOUNTS, numberFormat: "euro", description: "Effort against budget" });
    // (2.5 + 1 + 0.5) · 2 − 1200
    expect(number(s, P, alpha, "Score")).toEqual({ t: "number", v: -1192 });
    expect(value(s, P, alpha, "Score")).toBeUndefined();
    expect(s.blocks.get(alpha)).toMatchObject({ notionFormulaValues: { [notionPropertyID(P, "S%7Bgb")]: { type: "number", number: 42 } } });
    expect(found(F.computed)).toEqual(["Projects / Task count (rollup, kept as number)"]);
    expect(found(F.formula)).toEqual([]);
  });

  it("style() und die Unterscheidung nach dem Ergebnis: ein Filter auf eine lebende Formel wirkt", async () => {
    const { w, store: s, found } = await lab({ lines: (l, x) => {
      const p = dbNamed(x, "Projects");
      l.push(columnLine(inProjects(x), "S{gb", { type: "formula", name: "Score", formula: 'if(prop("Done"), style("done", "b", "green"), "open")', resultType: "text" }));
      lineFor(l, p.id).views = [view(p.id, p, 0, { advancedFilter: where("Score", "formula", "string_is", "exact", "done") })];
    } });
    const p = dbNamed(w, "Projects"), v = s.views.get(viewOf(p.id))!;
    expect(prop(s, dsOf(p.id), "Score").type).toBe("formula");
    expect(found(D.filter)).toEqual([]);
    expect(new QueryEngine(s).run(v).rows.map((r) => r.id)).toEqual([rowNamed(p, "Gamma")]);
  });

  it.each([
    ["eine Funktion, die Based nicht kennt", 'notionOnly(prop("Budget"))', /unknown function or syntax$/],
    ["eine Spalte, die es nicht gibt", 'prop("Gone") + 1', /“Gone” is missing or only text here$/],
    ["eine Spalte der verbundenen Seite, die es nicht gibt", 'prop("Tasks").map(current.prop("Gone")).sum()', /“Gone” of a related page/],
  ])("%s: der Wert bleibt, der Ausdruck steht in der Beschreibung und im Bericht", async (_n, formula, why) => {
    const { w, store: s, found } = await lab({ lines: (l, x) => l.push(columnLine(inProjects(x), "S{gb", { type: "formula", name: "Score", formula, resultType: "number" })) });
    const P = inProjects(w);
    expect(prop(s, P, "Score")).toMatchObject({ type: "number", description: `Formula in Notion: ${formula} — imported as values.` });
    expect(value(s, P, rowNamed(dbNamed(w, "Projects"), "Alpha"), "Score")).toEqual({ number: { _0: 42 } });
    expect(found(F.formula)).toEqual([expect.stringMatching(why)]);
  });

  it("eine Formel über eine Relation, deren Ziel im Export fehlt, bleibt ein fester Wert", async () => {
    const { w, store: s, found } = await lab({ files: (f) => remove(f, "Experiments "), lines: (l, x) => l.push(columnLine(inProjects(x), "S{gb", { type: "formula", name: "Score", formula: 'prop("Lead experiment").length()', resultType: "number" })) });
    expect(prop(s, inProjects(w), "Score").type).toBe("number");
    expect(found(F.formula)).toHaveLength(1);
  });

  it("Optionen tragen Notions Kennungen, in Werten, Filtern und Statusgruppen; ohne Farbe gilt die Vorgabe", async () => {
    const uuid = "0f0e0d0c-0000-4000-8000-00000000000a";
    const { w, store: s } = await lab({ lines: (l, x) => {
      const P = inProjects(x), option = (prop: string, name: string, id: string) => ({ name, url: optionURL(P, prop, id) });
      for (const line of l) if (line.title === "Projects") for (const o of schemaOf(line, "Tags").options as Obj[]) if (o.name === "lab") delete o.color;
      l.push(columnLine(P, "tg@s", { type: "multi_select", name: "Tags", options: [option("tg@s", "lab", "ou@_"), option("tg@s", "urgent", uuid)] }),
        columnLine(P, "st:1", { type: "status", name: "Status", groups: { to_do: [], in_progress: [option("st:1", "In progress", "pr%g")], complete: [] } }));
      const p = dbNamed(x, "Projects");
      lineFor(l, p.id).views = [view(p.id, p, 0, { advancedFilter: where("Status", "status", "status_is", "is_option", "In progress") })];
    } });
    const P = inProjects(w), alpha = rowNamed(dbNamed(w, "Projects"), "Alpha"), tags = prop(s, P, "Tags"), status = prop(s, P, "Status");
    expect(tags.id).toBe(notionPropertyID(P, "tg%40s"));
    expect(tags.options!.slice(0, 2)).toEqual([{ id: "ou@_", name: "lab", color: "default" }, { id: uuid, name: "urgent", color: "red" }]);
    expect(value(s, P, alpha, "Tags")).toEqual({ multiSelect: { _0: ["ou@_", uuid] } });
    expect(value(s, P, alpha, "Status")).toEqual({ status: { _0: "pr%g" } });
    expect(status.statusGroups!.find((g) => g.name === "In progress")!.optionIDs).toEqual(["pr%g"]);
    expect(JSON.stringify(s.views.get(viewOf(dbNamed(w, "Projects").id))!.filter)).toContain('"pr%g"');
  });

  it("ein Rollup kommt als Wert; was an ihm unbekannt ist, steht im Bericht", async () => {
    const { w, store: s, found } = await lab({ lines: (l, x) => l.push(columnLine(inProjects(x), "ro;l", { type: "rollup", name: "Task count", rollupThing: "x" })) });
    const P = inProjects(w);
    expect(prop(s, P, "Task count")).toMatchObject({ id: notionPropertyID(P, "ro%3Bl"), type: "number" });
    expect(value(s, P, rowNamed(dbNamed(w, "Projects"), "Alpha"), "Task count")).toEqual({ number: { _0: 3 } });
    expect(found(D.unknownKey)).toEqual(["property[rollup].rollupThing"]);
  });

  it("technische Schlüssel sind still, Formate und Beschreibung gelten, eine Schaltfläche wird einmal genannt", async () => {
    const { w, store: s, found, report } = await lab({ lines: (l) => {
      for (const line of l) if (line.title === "Projects") {
        const state = line.dataSources[0]!.state as Obj;
        state.notAvailableInQuerySql = ["Files"];
        Object.assign(schemaOf(line, "Budget"), { readOnly: true, querySqlColumns: ["Budget"], codeUrl: "x", number_format: "euro", description: "Planned" });
        Object.assign(schemaOf(line, "Timeline"), { date_format: "DD/MM/YYYY" });
        (state.schema as Obj)["Start"] = { name: "Start", type: "button" };
      }
    } });
    const P = inProjects(w);
    expect(found(D.unknownKey)).toEqual([]);
    expect(prop(s, P, "Budget")).toMatchObject({ numberFormat: "euro", description: "Planned" });
    expect(prop(s, P, "Timeline").dateFormat).toBe("DD/MM/YYYY");
    expect(prop(s, P, "Start").type).toBe("button");
    expect(JSON.stringify(report.state.warnings).match(/Button actions ignored/g)).toHaveLength(1);
  });

  it("kaputte Zeilen werden mit Nummer abgelehnt", () => {
    const line = (o: Obj) => JSON.stringify({ kind: "property", ...o }), ds = "d5000000-0000-4000-8000-000000000001", other = "d5000000-0000-4000-8000-000000000002";
    const d = parseNotionDescription([line({ url: "Secret", schema: { name: "Secret" } }), line({ url: columnURL(ds, "abcd"), dataSourceUrl: "collection://" + other, schema: { name: "Secret" } }), line({ url: columnURL(ds, "abcd") })].join("\n"));
    expect(d.errors).toEqual(["Line 1: \"url\" is not the address of a column (collectionProperty://…)", "Line 2: \"url\" and \"dataSourceUrl\" name different data sources", "Line 3: \"schema\" with a \"name\" is missing"]);
  });
});

describe("Gruppen, Kalender und Filter", () => {
  const one = (name: string, o: (w: RWorld) => Obj, lines?: (l: DLine[], w: RWorld) => void) => lab({ lines: (l, x) => { const d = dbNamed(x, name); lineFor(l, d.id).views = [view(d.id, d, 0, o(x))]; lines?.(l, x); } })
    .then((r) => { const d = dbNamed(r.w, name), ds = dsOf(d.id); return { ...r, ds, view: r.store.views.get(viewOf(d.id))!, db: r.store.databases.get(ds)! }; });
  const option = (s: WorkspaceStore, ds: string, p: string, name: string) => prop(s, ds, p).options!.find((o) => o.name === name)!.id;

  it("Reihenfolge, verborgene und leere Gruppen; null ist die Gruppe ohne Wert", async () => {
    const { store: s, ds, view: v, found } = await one("Projects", () => ({ name: "", type: "board", icon: "icons/inbox_gray",
      groupBy: { property: "Status", propertyType: "status", groupBy: "option", hideEmptyGroups: true, groupOrder: [null, "Done", "In progress", "Gone"], hiddenGroups: [null, "Not started"], sort: { type: "manual" } } }));
    expect(v.name).toBe("Board");
    expect(v.groupBy).toEqual({ propertyID: prop(s, ds, "Status").id, hideEmptyGroups: true, groupOrder: ["", option(s, ds, "Status", "Done"), option(s, ds, "Status", "In progress")], hiddenGroups: ["", option(s, ds, "Status", "Not started")] });
    expect(found(D.groups)).toEqual(["“” (board): position of group “Gone”"]);
  });

  it("nach Statusgruppen: Based gruppiert nach Optionen, in der Reihenfolge der Gruppen, verborgene ganz", async () => {
    const { store: s, ds, view: v, found } = await one("Projects", () => ({ type: "board", groupBy: { property: "Status", propertyType: "status", groupBy: "group", groupOrder: ["Complete", "To-do"], hiddenGroups: ["In progress"], sort: { type: "manual" } } }));
    expect(v.groupBy).toMatchObject({ groupOrder: [option(s, ds, "Status", "Done"), option(s, ds, "Status", "Not started")], hiddenGroups: [option(s, ds, "Status", "In progress")] });
    expect(found(D.viewDefault).join()).toContain("grouped by status group in Notion");
  });

  it("Gruppen einer Relation nennt Notion als Adressen, Based führt sie unter dem Titel – doppelte Titel nicht", async () => {
    const url = (w: RWorld, t: string) => "https://app.notion.com/p/" + rowNamed(dbNamed(w, "Projects"), t).replaceAll("-", "");
    const { store: s, db, view: v, found } = await one("Tasks", (w) => ({ type: "table", groupBy: { property: "Project", propertyType: "relation", groupOrder: [url(w, "Beta"), url(w, "Alpha")], hiddenGroups: [url(w, "Delta, with comma: and “quotes”")], sort: { type: "manual" } } }));
    expect(v.groupBy).toMatchObject({ groupOrder: ["Beta"], hiddenGroups: ["Delta, with comma: and “quotes”"] });
    expect(found(D.groups)).toHaveLength(1);
    const e = new QueryEngine(s), p = db.properties.find((x) => x.id === v.groupBy!.propertyID)!;
    expect(e.group(e.run(v).rows, v.groupBy!, p, db).map((g) => g.title)).toEqual(["Beta", "Alpha"]);
  });

  it("Kalender nach der genannten Spalte, ohne Vermutung im Bericht", async () => {
    const { store: s, ds, view: v, found } = await one("Projects", () => ({ type: "calendar", name: "", calendarBy: "Created" }));
    expect(v).toMatchObject({ type: "calendar", name: "Calendar", datePropertyID: prop(s, ds, "Created").id });
    expect(found(D.viewDefault)).toEqual([]);
    expect(found(D.unknownKey)).toEqual([]);
  });

  it("mehrere Statusgruppen in einem Filter, dazu Chips: alles zusammen mit „und“", async () => {
    const p = await one("Projects", () => ({
      advancedFilter: { type: "group", operator: "or", filters: [{ type: "property", property: "Status", propertyType: "status", operator: "status_is", value: [{ type: "is_group", value: "To-do" }, { type: "is_group", value: "In progress" }] }, where("Done", "checkbox", "checkbox_is", "exact", true)] },
      simpleFilters: [{ id: "c", filter: where("Tags", "multi_select", "enum_contains", "exact", "lab") }],
    }));
    const rows = new QueryEngine(p.store).run(p.view).rows.map((r) => plainText(r.text));
    // Beta hat „lab“ nicht, die übrigen ohne Tags auch nicht.
    expect(rows.sort()).toEqual(["Alpha", "Delta, with comma: and “quotes”", "Gamma"]);
    expect(p.found(D.filter)).toEqual([]);
  });

  it("„heute“ und „in einer Woche“ bleiben relativ und schließen den Grenztag ein", async () => {
    const day = (iso: string) => (Date.parse(iso) - Date.UTC(2001, 0, 1)) / 1000 + new Date(iso).getTimezoneOffset() * 60 + 12 * 3600;
    const due = async (value: string, now: string) => {
      const p = await one("Tasks", () => ({ advancedFilter: where("Due", "date", "date_is_on_or_before", "relative", value) }));
      expect(JSON.stringify(p.view.filter)).toContain('"relative"');
      expect(p.found(D.filter)).toEqual([]);
      return new QueryEngine(p.store, { now: day(now) }).run(p.view).rows.map((r) => plainText(r.text));
    };
    // Fällig am 6., 6., 7. Januar und am 1. Februar.
    expect(await due("today", "2026-01-06T00:00:00Z")).toEqual(["Buy reagents", "Compare suppliers"]);
    expect(await due("one_week_from_now", "2025-12-30T00:00:00Z")).toEqual(["Buy reagents", "Compare suppliers"]);
    expect(await due("one_week_from_now", "2025-12-31T00:00:00Z")).toEqual(["Buy reagents", "Compare suppliers", "Place order"]);
  });

  it("Diagramm: Quartale kommen an, ein Zahlenformat gleich dem der Spalte ist kein Verlust", async () => {
    const { store: s, db, view: v, found } = await one("Projects", () => ({ type: "chart", chartConfig: { type: "column", chartFormat: { numberFormatOverride: "dollar", smoothLine: false },
      dataConfig: { type: "groups_reducer", groupBy: { property: "Timeline", propertyType: "date", groupBy: "quarter" }, aggregationConfig: { aggregation: { aggregator: "sum", property: "Budget" }, seriesFormat: { displayType: "column" } } } } }));
    expect(v.chart).toMatchObject({ kind: "bar", dateBucket: "quarter", aggregate: "sum" });
    expect(chartPoints(new QueryEngine(s), kids(s, "d:" + db.id), db, v.chart!).map((x) => x.label)).toContain("Q1 2026");
    expect(found(D.notCarried).filter((x) => x.startsWith("chart"))).toEqual([]);
    expect(found(D.viewDefault)).toEqual([]);
  });
});

describe("Was fehlt, wird gemeldet und nicht verloren", () => {
  it("fehlende Zeilen der Beschreibung: eigene Datenbank aus dem Export, Verweis als schlichte Tabelle", async () => {
    const { w, store: s, src, found } = await lab({ lines: (l, x) => {
      const gone = [dbNamed(x, "Milestones").id, linked(x, "Active projects")].map(dashed);
      l.splice(0, l.length, ...l.filter((y) => !gone.includes(y.id)));
    } });
    const m = dbNamed(w, "Milestones"), id = dashed(linked(w, "Active projects"));
    expect(src.stats.undescribed.sort()).toEqual([dashed(m.id), id].sort());
    const db = [...s.databases.values()].find((d) => d.blockID === dashed(m.id))!;
    expect(db.properties.map((p) => [p.name, p.type]).sort()).toEqual([["Name", "title"], ["Reached", "checkbox"], ["When", "date"]]);
    expect(kids(s, "d:" + db.id).map((b) => b.id)).toEqual(m.rows.map((r) => dashed(r.id)));
    expect([...s.views.values()].filter((v) => v.blockID === id)).toMatchObject([{ type: "table", databaseID: dsOf(dbNamed(w, "Projects").id) }]);
    expect(found(F.noLine)).toHaveLength(1);
    expect(found(F.noLineLinked)).toHaveLength(1);
  });

  it("ganz ohne Beschreibung kommen trotzdem alle Seiten und Zeilen", async () => {
    const w = labWorld();
    const { store: s, src } = await run(nestedZip(htmlExport(w, { folderIDs: true, viewCSV: true })), "");
    expect(src.stats).toMatchObject({ pages: 5, rows: 20 });
    expect(kids(s, "w").map((b) => b.id).sort()).toEqual(w.roots.map(dashed).sort());
  });

  it("eine beschriebene Datenbank ohne Export und eine Quelle ohne Schema", async () => {
    const { src, found } = await lab({ lines: (l) => l.push({ kind: "database", id: "aaaaaaaa-0000-4000-8000-000000000001", title: "Elsewhere", inline: false, dataSources: [], views: [] }) });
    expect(src.stats.notExported).toEqual(["aaaaaaaa-0000-4000-8000-000000000001"]);
    expect(found(F.notExported)).toEqual(["Elsewhere"]);
  });

  it("eine leere Zeile ohne eigene Datei bleibt eine Zeile mit ihren Werten", async () => {
    const { w, store: s, found, report } = await lab({ files: (f, x) => { const id = dbNamed(x, "Tasks").rows.find((r) => r.title === "Compare suppliers")!.id; for (const k of Object.keys(f)) if (k.includes(id) && k.endsWith(".html")) delete f[k]; } });
    const t = dbNamed(w, "Tasks"), T = dsOf(t.id), id = rowNamed(t, "Compare suppliers");
    expect(titles(s, "d:" + T)).toEqual(t.rows.map((r) => r.title));
    expect(value(s, T, id, "Estimate")).toEqual({ number: { _0: 1 } });
    expect(value(s, T, id, "Project")).toEqual({ relation: { _0: [rowNamed(dbNamed(w, "Projects"), "Alpha")] } });
    expect(found(F.rowNoFile)).toEqual(["Tasks / Compare suppliers"]);
    expect(report.remaining).toBe(0);
    expect(hybridPending(s)).toEqual([]);
  });

  it("eine Zeile, die nur die CSV-Datei kennt, wird angelegt", async () => {
    const { w, store: s, found } = await lab({ files: (f, x) => {
      const t = dbNamed(x, "Tasks");
      for (const k of Object.keys(f)) if (k.includes(t.id) && k.endsWith("_all.csv")) f[k] = new TextEncoder().encode(new TextDecoder().decode(f[k]) + "Call the courier,,,,Low,,,3\n");
    } });
    const T = dsOf(dbNamed(w, "Tasks").id);
    expect(titles(s, "d:" + T)).toContain("Call the courier");
    const row = kids(s, "d:" + T).find((b) => plainText(b.text) === "Call the courier")!;
    expect(value(s, T, row.id, "Estimate")).toEqual({ number: { _0: 3 } });
    expect(value(s, T, row.id, "Priority")).toEqual({ select: { _0: prop(s, T, "Priority").options!.find((o) => o.name === "Low")!.id } });
    expect(found(F.rowCSV)).toEqual(["Tasks / Call the courier"]);
  });

  it("Vorlagenseiten einer Datenbank erscheinen nicht als lose Seiten", async () => {
    const id = "abcdef00-0000-4000-8000-000000000001", bare = id.replaceAll("-", "");
    const { store: s, found } = await lab({
      lines: (l) => { for (const x of l) if (x.title === "Projects") (x.dataSources[0]!.state as Obj).page_templates = [{ name: "New", url: "https://app.notion.com/p/" + bare }]; },
      files: (f) => { f[`New project ${bare}.html`] = new TextEncoder().encode(`<html><body><article id="${id}" class="page sans"><header><h1 class="page-title">New project</h1></header><div class="page-body"><p>Template text</p></div></article></body></html>`); },
    });
    expect(s.blocks.has(id)).toBe(false);
    expect(found(F.template)).toEqual(["New project"]);
  });

  it("eine Option, die nur der Export kennt, kommt mit ihrer Farbe dazu", async () => {
    const { w, store: s, found } = await lab({ lines: (l) => { for (const x of l) if (x.title === "Projects") { const o = schemaOf(x, "Tags"); o.options = (o.options as Obj[]).filter((y) => y.name !== "urgent"); } } });
    expect(prop(s, dsOf(dbNamed(w, "Projects").id), "Tags").options!.find((o) => o.name === "urgent")?.color).toBe("red");
    expect(found(F.option)).toEqual(["Projects / Tags: urgent"]);
  });
});

describe("Zeilen, die nur die CSV-Datei kennt", () => {
  const text = (b: Uint8Array | undefined) => new TextDecoder().decode(b), bytes = (t: string) => new TextEncoder().encode(t);
  const change = (f: Files, part: string, end: string, to: (t: string) => string) => { for (const k of Object.keys(f)) if (k.includes(part) && k.endsWith(end)) f[k] = bytes(to(text(f[k]))); };
  const tasks = (s: WorkspaceStore, w: RWorld) => { const T = dsOf(dbNamed(w, "Tasks").id); return kids(s, "d:" + T).map((b) => [plainText(b.text), (value(s, T, b.id, "Estimate") as { number?: { _0: number } } | undefined)?.number?._0]); };

  it("gleicher Titel: die fehlende Zeile kommt dazu, nicht eine zweite Fassung der vorhandenen", async () => {
    const { w, store: s, found } = await lab({ files: (f, x) => change(f, dbNamed(x, "Tasks").id, "_all.csv", (t) => t.replace(/\nBuy reagents,/, "\nBuy reagents,,,,Low,,,77\nBuy reagents,")) });
    expect(tasks(s, w).filter(([t]) => t === "Buy reagents")).toEqual([["Buy reagents", 2.5], ["Buy reagents", 77]]);
    expect(found(F.rowCSV)).toEqual(["Tasks / Buy reagents"]);
  });

  it("gleicher Titel und nichts, was die Zeilen unterscheidet: keine fehlt, und der Bericht nennt beide", async () => {
    const { w, store: s, found } = await lab({ files: (f, x) => {
      const id = dbNamed(x, "Experiments").rows[1]!.id;
      for (const k of Object.keys(f)) if (k.endsWith(".html")) f[k] = bytes(text(f[k]).replace(new RegExp(`(<tr id="${dashed(id)}">).*?</tr>`, "g"), `$1<td class="cell-title">Western blot</td></tr>`));
      for (const k of Object.keys(f)) if (k.includes(id) && k.endsWith(".html")) delete f[k];
      change(f, dbNamed(x, "Experiments").id, "_all.csv", (t) => t + "Western blot,,Negative,\"March 1, 2026\",\n");
    } });
    expect(titles(s, "d:" + dsOf(dbNamed(w, "Experiments").id)).filter((t) => t === "Western blot")).toHaveLength(3);
    expect(found(F.rowCSV)).toHaveLength(1);
    expect(found(F.rowCSV)[0]).toMatch(/^Experiments \/ Western blot \(several rows have this title and nothing tells them apart: compare them\)/);
  });

  it("ähnliche Titel mit gleichen Werten: die Zeile mit Seite steht einmal da, die andere kommt dazu", async () => {
    const { w, store: s, found } = await lab({ files: (f, x) => change(f, dbNamed(x, "Tasks").id, "_all.csv", (t) => t.replace(/\nBuy reagents(,[^\n]*)/, "\nBuy reagents++$1\nBuy reagents$1")) });
    expect(tasks(s, w).filter(([t]) => String(t).startsWith("Buy reagents")).map(([t]) => t).sort()).toEqual(["Buy reagents", "Buy reagents++"]);
    expect(found(F.rowCSV)).toEqual(["Tasks / Buy reagents++"]);
  });

  it("eine Zeile der Tabelle ohne Kennung und eine aus der CSV-Datei fallen nicht zusammen", async () => {
    const { w, store: s } = await lab({ files: (f, x) => {
      const row = dbNamed(x, "Tasks").rows.find((r) => r.title === "Compare suppliers")!.id;
      for (const k of Object.keys(f)) if (k.includes(row)) delete f[k];
      for (const k of Object.keys(f)) if (k.endsWith(".html")) f[k] = bytes(text(f[k]).replaceAll(`<tr id="${dashed(row)}">`, "<tr>").replace(new RegExp(`<a href="[^"]*${row}\\.html">([^<]*)</a>`, "g"), "$1"));
      change(f, dbNamed(x, "Tasks").id, "_all.csv", (t) => t + "Compare suppliers,,,,Low,,,77\n");
    } });
    expect(tasks(s, w).filter(([t]) => t === "Compare suppliers")).toEqual([["Compare suppliers", 1], ["Compare suppliers", 77]]);
  });
});

describe("Seltene Formen im Export", () => {
  it("„#“ im Titel: die Seite behält Notions Kennung", async () => {
    const { w, store: s, src } = await lab({ world: (x) => { x.pages.get(x.roots[0]!)!.title = "C# Guide"; }, files: (f, x) => expect(Object.keys(f)).toContain(`C# Guide ${x.roots[0]!}.html`) });
    expect(src.stats.pages).toBe(5);
    expect(kids(s, "w").map((b) => b.id)).toContain(dashed(w.roots[0]!));
  });

  it("eine Spalte namens „__proto__“ und eine Verifizierung behalten ihren Wert", async () => {
    const { w, store: s } = await lab({
      world: (x) => { const d = dbNamed(x, "Projects"); d.props.push({ name: "__proto__", type: "text" }, { name: "Checked", type: "text" }); d.rows.forEach((r, i) => { r.values = Object.fromEntries([...Object.entries(r.values), ["__proto__", i === 0 ? "kept" : ""], ["Checked", i === 0 ? "Verified by Ada" : ""]]); }); },
      lines: (l, x) => { for (const y of l) for (const d of y.dataSources) if (d.url === "collection://" + dsOf(dbNamed(x, "Projects").id)) { const st = d.state as Obj; st.schema = Object.fromEntries([...Object.entries(st.schema as Obj), ["__proto__", { name: "__proto__", type: "text" }], ["Checked", { name: "Checked", type: "verification" }]]); } },
    });
    const P = dsOf(dbNamed(w, "Projects").id), alpha = rowNamed(dbNamed(w, "Projects"), "Alpha");
    const plain = (name: string) => plainText((value(s, P, alpha, name) as { text: { _0: Block["text"] } }).text._0);
    expect([plain("__proto__"), plain("Checked")]).toEqual(["kept", "Verified by Ada"]);
  });

  it("zwei Quellen in einer Datenbank: Zeilen, die in keiner Tabelle stehen, kommen nach ihren Spalten in die richtige", async () => {
    const other = "d5000000-0000-4000-8000-0000000000aa", row = "abcdef00000040008000000000000002";
    const { w, store: s } = await lab({
      lines: (l, x) => { const d = dbNamed(x, "Tasks"); lineFor(l, d.id).dataSources.push({ url: "collection://" + other, databaseUrl: "https://app.notion.com/p/" + d.id, state: { name: "Visits", schema: { Name: { name: "Name", type: "title" }, Place: { name: "Place", type: "text" }, Guests: { name: "Guests", type: "number" } } } }); },
      files: (f, x) => {
        const at = Object.keys(f).find((k) => k.includes(dbNamed(x, "Tasks").rows[0]!.id) && k.endsWith(".html"))!;
        f[at.slice(0, at.lastIndexOf("/")) + `/Zoo ${row}.html`] = new TextEncoder().encode(`<html><body><article id="${dashed(row)}" class="page sans"><header><h1 class="page-title">Zoo</h1><table class="properties"><tbody><tr class="property-row property-row-text"><th>Place</th><td>Cologne</td></tr><tr class="property-row property-row-number"><th>Guests</th><td>3</td></tr></tbody></table></header><div class="page-body"></div></article></body></html>`);
      },
    });
    expect(s.blocks.get(dashed(row))?.parent).toBe("d:" + other);
    expect(value(s, other, dashed(row), "Guests")).toEqual({ number: { _0: 3 } });
    expect(kids(s, "d:" + dsOf(dbNamed(w, "Tasks").id))).toHaveLength(5);
  });

  it("eine Datei mit Zusatz an der Adresse wird gefunden, ein eingebettetes Symbol gemeldet", async () => {
    const edit = (f: Files, from: string, to: string) => { let n = 0; for (const k of Object.keys(f)) if (k.endsWith(".html")) { const t = new TextDecoder().decode(f[k]); if (t.includes(from)) { n += 1; f[k] = new TextEncoder().encode(t.replaceAll(from, to)); } } expect(n).toBeGreaterThan(0); };
    const { w, store: s, found } = await lab({ files: (f) => { edit(f, 'protocol.pdf"', 'protocol.pdf?download=1#x"'); edit(f, '<div class="page-header-icon undefined"><span class="icon">🧪</span>', '<div class="page-header-icon undefined"><img class="icon" src="data:image/png;base64,AAAA"/>'); } });
    const p = dbNamed(w, "Projects");
    expect(JSON.stringify(value(s, dsOf(p.id), rowNamed(p, "Alpha"), "Protocol"))).toContain("asset");
    expect(found(F.file)).toEqual([]);
    expect(found(F.skipped)).toEqual([expect.stringMatching(/^An icon or cover embedded in .*Lab HQ/)]);
  });

  it("eine Ansicht als Adresse der Datenbank mit „?v=“ bleibt eine eigene Ansicht", () => {
    const db = "aaaaaaaa000040008000000000000001", v = (n: number) => `bbbbbbbb00004000800000000000000${n}`;
    const d = parseNotionDescription(JSON.stringify({ kind: "database", id: db, title: "X", dataSources: [{ url: "collection://" + dashed(v(9)), databaseUrl: "https://app.notion.com/p/" + db, state: { schema: { Name: { name: "Name", type: "title" } } } }],
      views: [1, 2].map((n) => ({ url: `https://app.notion.com/p/${db}?v=${v(n)}`, name: "V" + n, type: "table" })) }));
    expect(d.databases.get(dashed(db))!.views.map((x) => x.id)).toEqual([dashed(v(1)), dashed(v(2))]);
  });

  it("eine Datenbank mit Zeilen in einer Vorlagenseite geht nicht mit der Vorlage verloren und steht im Bericht", async () => {
    const { store: s, found } = await lab({
      world: (x) => { const d = x.dbs.get([...x.dbs.values()].find((y) => y.title === "Experiments" && y.rows.length === 0)!.id)!; d.rows.push({ id: "abcdef00000040008000000000000003", title: "Sample row", values: {}, body: [] }); },
      lines: (l, x) => { for (const y of l) if (y.title === "Projects") (y.dataSources[0]!.state as Obj).page_templates = [{ name: "T", url: "https://app.notion.com/p/" + x.roots[4]! }]; },
    });
    expect(found(F.template)).toEqual(["_Project Name_"]);
    const row = s.blocks.get("abcdef00-0000-4000-8000-000000000003")!, db = s.databases.get(row.parent.slice(2))!;
    expect(s.blocks.get(db.blockID)).toMatchObject({ parent: "w", type: "databasePage" });
    expect(found(F.noPlace)).toEqual([`“Experiments” (${db.blockID})`]);
  });
});

describe("Erneuter Import mit einer anderen Beschreibung", () => {
  const again = async (first: (l: DLine[], w: RWorld) => void, edit: (s: WorkspaceStore, w: RWorld) => void, second: (l: DLine[], w: RWorld) => void) => {
    const w = labWorld(), zip = nestedZip(htmlExport(w, { folderIDs: true, viewCSV: true }));
    const text = (f: typeof first) => { const l = describeWorld(w); f(l, w); return jsonl(l); };
    const one = await run(zip, text(first));
    edit(one.store, w);
    await run(zip, text(second), { store: one.store, state: new MemoryHybridState() });
    return { w, s: one.store };
  };
  const columns = (l: DLine[], w: RWorld) => {
    const P = dsOf(dbNamed(w, "Projects").id), option = (name: string, id: string) => ({ name, url: optionURL(P, "tg@s", id) });
    l.push(columnLine(P, "bdgt", { type: "number", name: "Budget" }), columnLine(P, "webs", { type: "url", name: "Website" }), columnLine(P, "phon", { type: "phone_number", name: "Phone" }),
      columnLine(P, "tg@s", { type: "multi_select", name: "Tags", options: [option("lab", "o1"), option("urgent", "o2"), option("grant", "o3")] }));
  };
  const none = () => {};

  it.each([["erst ohne, dann mit Einzelabfragen", none, columns], ["erst mit, dann ohne", columns, none]] as const)("%s: Geändertes zieht auf die neuen Kennungen um, nichts steht doppelt da", async (_n, a, b) => {
    const { w, s } = await again(a, (st, x) => {
      const P = dsOf(dbNamed(x, "Projects").id), alpha = rowNamed(dbNamed(x, "Projects"), "Alpha");
      setValue(st, alpha, prop(st, P, "Budget").id, { number: { _0: 5 } });
      renameProperty(st, P, prop(st, P, "Website").id, "Homepage");
      deleteProperty(st, P, prop(st, P, "Phone").id);
      setPropertyVisible(st, viewOf(dbNamed(x, "Projects").id), prop(st, P, "Tags").id, false);
    }, b);
    const fresh = await run(nestedZip(htmlExport(w, { folderIDs: true, viewCSV: true })), (() => { const l = describeWorld(w); b(l, w); return jsonl(l); })());
    const P = dsOf(dbNamed(w, "Projects").id), alpha = rowNamed(dbNamed(w, "Projects"), "Alpha"), db = s.databases.get(P)!;
    expect(db.properties.map((p) => p.name)).toEqual(fresh.store.databases.get(P)!.properties.map((p) => (p.name === "Website" ? "Homepage" : p.name)).filter((n) => n !== "Phone"));
    for (const [mine, theirs] of [["Budget", "Budget"], ["Homepage", "Website"], ["Tags", "Tags"]] as const) expect(prop(s, P, mine).id).toBe(prop(fresh.store, P, theirs).id);
    expect(value(s, P, alpha, "Budget")).toEqual({ number: { _0: 5 } });
    expect(value(s, P, alpha, "Tags")).toEqual(value(fresh.store, P, alpha, "Tags"));
    expect(s.views.get(viewOf(dbNamed(w, "Projects").id))!.properties!.find((p) => p.id === prop(s, P, "Tags").id)!.visible).toBe(false);
  });

  it("dieselbe Spalte, erst ohne, dann mit Kennungen der Optionen: geänderte Zeilen ziehen mit", async () => {
    const bare = (l: DLine[], x: RWorld) => { columns(l, x); for (const c of (l.at(-1)!.schema as Obj).options as Obj[]) delete c.url; };
    const { w, s } = await again(bare, (st, x) => {
      const P = dsOf(dbNamed(x, "Projects").id), tags = prop(st, P, "Tags"), id = (n: string) => tags.options!.find((o) => o.name === n)!.id;
      setValue(st, rowNamed(dbNamed(x, "Projects"), "Beta"), tags.id, { multiSelect: { _0: [id("urgent"), id("lab")] } });
    }, columns);
    const P = dsOf(dbNamed(w, "Projects").id);
    expect(prop(s, P, "Tags").options!.map((o) => o.id)).toEqual(["o1", "o2", "o3"]);
    expect(value(s, P, rowNamed(dbNamed(w, "Projects"), "Beta"), "Tags")).toEqual({ multiSelect: { _0: ["o2", "o1"] } });
  });

  it("eine Datenbank, die beim ersten Mal nicht beschrieben war, wird dieselbe, samt eigener Zeile und Spalte", async () => {
    const { w, s } = await again((l, x) => { l.splice(0, l.length, ...l.filter((y) => y.id !== dashed(dbNamed(x, "Milestones").id))); }, (st, x) => {
      const block = dashed(dbNamed(x, "Milestones").id), D1 = st.blocks.get(block)!.props!.databaseID!;
      expect(D1).not.toBe(dsOf(dbNamed(x, "Milestones").id));
      addRow(st, D1, { title: "Mine" });
      deleteProperty(st, D1, prop(st, D1, "When").id);
      addProperty(st, D1, "Own", "text");
    }, none);
    const m = dbNamed(w, "Milestones"), M = dsOf(m.id);
    expect(s.blocks.get(dashed(m.id))!.props!.databaseID).toBe(M);
    expect([...s.databases.values()].filter((d) => d.blockID === dashed(m.id))).toHaveLength(1);
    expect(titles(s, "d:" + M).sort()).toEqual(["Baseline", "Mine", "Report"]);
    expect(s.databases.get(M)!.properties.map((p) => p.name).sort()).toEqual(["Name", "Own", "Reached"]);
  });
});

describe("Beschreibung prüfen", () => {
  it("nennt Zeile und Grund, ohne Inhalt preiszugeben", () => {
    const good = JSON.stringify(describeWorld(labWorld())[0]);
    const d = parseNotionDescription([good.slice(0, -20), "{}", JSON.stringify({ kind: "database", id: "Secret title" }), good].join("\n"));
    expect(d.errors).toEqual(["Line 1: not valid JSON (cut off?)", "Line 2: \"kind\" must be \"database\" or \"property\"", "Line 3: \"id\" is not a Notion ID"]);
    expect(d.databases.size).toBe(1);
    expect(parseNotionDescription("\n").errors).toEqual(["The description is empty"]);
  });

  it("--list-databases: jede Datenbank im Export, auch die verknüpften", async () => {
    const w = labWorld();
    const got = await notionExportDatabases(openNotionExport(nestedZip(htmlExport(w, { folderIDs: true, viewCSV: true }))));
    expect([...got.own, ...got.linked, ...got.blocks].sort()).toEqual([...w.dbs.keys(), linked(w, "Active projects"), linked(w, "Open tasks"), linked(w, "Projects")].map(dashed).sort());
  });
});

describe("Gegenüber dem Import mit Token", () => {
  /** Beschreibung aus der Welt, die auch die API spielt: dieselben Kennungen für Container, Quellen und Ansichten. */
  const describeAPI = (w: World) => jsonl([...w.databases.values()].map((d): JSONValue => ({
    kind: "database", id: d.id, title: d.title, inline: d.inline,
    dataSources: [{ url: "collection://" + d.ds, databaseUrl: "https://app.notion.com/p/" + d.id.replaceAll("-", ""), state: { name: d.title, url: "collection://" + d.ds, schema: Object.fromEntries(Object.entries(d.properties).map(([name, p]) => {
      const q = p as { id: string; type: string; relation?: { data_source_id: string } };
      return [name, { name, type: q.type, propertyUrl: columnURL(d.ds, decodeURIComponent(q.id)), ...(q.relation ? { dataSourceUrl: "collection://" + q.relation.data_source_id } : {}) }];
    })) } }],
    views: d.views.map((v) => { const x = v as { id: string; name: string; type: string }; return { url: "view://" + x.id, dataSourceUrl: "collection://" + d.ds, name: x.name, type: x.type, displayProperties: ["Name"] }; }),
  })));
  const zipOf = (w: World) => writeZip(w.files().map((f) => ({ path: "Export/" + f.path, data: f.data })), w.exportedAt);
  const shape = (s: WorkspaceStore) => ({
    blocks: [...s.blocks.values()].filter(alive).map((b) => `${b.type} ${b.id} ${b.parent} ${plainText(b.text)}`).sort(),
    databases: [...s.databases.values()].map((d) => `${d.id} ${d.blockID} ${plainText(d.title)} ${d.properties.map((p) => p.id + p.type).sort().join()}`).sort(),
    views: [...s.views.values()].filter((v) => !v.deletedAt).map((v) => `${v.id} ${v.blockID} ${v.databaseID} ${v.type}`).sort(),
  });

  it("gleiche Seiten, Zeilen, Datenbanken, Spalten und Ansichten; ein späterer Lauf mit Token verdoppelt nichts", async () => {
    const w = smallWorld();
    const offline = await run(zipOf(w), describeAPI(w));
    const token = target();
    const withToken = (to: ReturnType<typeof target>) => new HybridNotionImport(new NotionClient("secret_x", w.transport(), { requestsPerSecond: 0, sleep: async () => {} }), openNotionExport(zipOf(w)), storeHybridTarget(to.store, to.state), undefined).run("full");
    await withToken(token);
    expect(shape(offline.store)).toEqual(shape(token.store));
    await withToken({ store: offline.store, state: new MemoryHybridState() });
    expect(shape(offline.store)).toEqual(shape(token.store));
    // Die Relation, die dieser Export nicht nennt, kam mit dem Token dazu.
    expect(value(offline.store, IDS.TASKS_DS, IDS.T1, "Owner")).toEqual({ relation: { _0: [IDS.ADA] } });
  });

  it("Kennungen aus den Einzelabfragen sind dieselben wie mit Token", async () => {
    const w = smallWorld();
    const lines = describeAPI(w).trim().split("\n").map((l) => JSON.parse(l) as DLine);
    const columns = [...w.databases.values()].flatMap((d) => Object.entries(d.properties).map(([name, p]) => {
      const q = p as { id: string; type: string; relation?: { data_source_id: string } };
      return columnLine(d.ds, decodeURIComponent(q.id), { name, type: q.type, ...(q.relation ? { dataSourceUrl: "collection://" + q.relation.data_source_id } : {}) });
    }));
    for (const l of lines) for (const d of l.dataSources) for (const c of Object.values((d.state as Obj).schema as Obj)) delete (c as Obj).propertyUrl;
    const offline = await run(zipOf(w), jsonl([...lines, ...columns])), token = target();
    await new HybridNotionImport(new NotionClient("secret_x", w.transport(), { requestsPerSecond: 0, sleep: async () => {} }), openNotionExport(zipOf(w)), storeHybridTarget(token.store, token.state), undefined).run("full");
    expect(shape(offline.store)).toEqual(shape(token.store));
  });

  it("ohne propertyUrl tragen Spalten eigene Kennungen; der spätere Lauf mit Token ersetzt sie", async () => {
    const w = smallWorld();
    const offline = await run(zipOf(w), describeAPI(w).replace(/"propertyUrl":"[^"]*",?/g, "").replaceAll(",}", "}"));
    const before = prop(offline.store, IDS.TASKS_DS, "Done").id;
    await new HybridNotionImport(new NotionClient("secret_x", w.transport(), { requestsPerSecond: 0, sleep: async () => {} }), openNotionExport(zipOf(w)), storeHybridTarget(offline.store, new MemoryHybridState()), undefined).run("full");
    const names = offline.store.databases.get(IDS.TASKS_DS)!.properties.map((p) => p.name);
    expect(names.sort()).toEqual(["Done", "Name", "Owner"]);
    expect(prop(offline.store, IDS.TASKS_DS, "Done").id).not.toBe(before);
    expect(value(offline.store, IDS.TASKS_DS, IDS.T1, "Done")).toEqual({ checkbox: { _0: true } });
  });
});

describe("Heutiger Aufbau des Exports (GitHub #622)", () => {
  it("ganzseitige Datenbank ohne gezeigte Zeile: Seiten aus dem Ordner und Zeilen aus der CSV gehören zu ihr, die Ansicht darüber ist verknüpft", async () => {
    const id = (n: number) => n.toString(16).padStart(32, "b"), enc = new TextEncoder();
    const page = (n: number, title: string, body: string, props = "") => enc.encode(`<html><body><article id="${dashed(id(n))}" class="page sans"><header><h1 class="page-title">${title}</h1>${props}</header><div class="page-body">${body}</div></article></body></html>`);
    const table = (rows: string) => `<div class="collection-content-wrapper"><table class="collection-content"><thead><tr><th>Name</th><th>Bed</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    const row = (n: number, title: string) => `<tr id="${dashed(id(n))}"><td class="cell-title"><a href="Home/Plants/${title} ${id(n)}.html">${title}</a></td><td>North</td></tr>`;
    const props = `<table class="properties"><tbody><tr class="property-row property-row-text"><th>Bed</th><td>North</td></tr></tbody></table>`;
    const zip = nestedZip({
      [`Home ${id(1)}.html`]: page(1, "Home", `<figure class="link-to-page"><a href="Home/Plants%20${id(2)}.html">Plants</a></figure><div id="${dashed(id(9))}" class="collection-content"><h4 class="collection-title">North only</h4>${table(row(3, "Fern #1"))}</div>`),
      [`Home/Plants ${id(2)}.html`]: page(2, "Plants", `${table("")}<br/><br/>`),
      [`Home/Plants ${id(2)}.csv`]: enc.encode("Name,Bed\nFern #1,North\nMoss,North\nIvy,South\n"),
      [`Home/Plants/Fern #1 ${id(3)}.html`]: page(3, "Fern #1", "<p>Shade</p>", props),
      [`Home/Plants/Moss ${id(4)}.html`]: page(4, "Moss", "<p>Wet</p>", props),
    });
    const other = id(30);
    const { store: s, src, found } = await run(zip, JSON.stringify({ kind: "database", id: dashed(other), dataSources: [{ url: `collection://${dashed(other)}`, databaseUrl: `https://app.notion.com/p/${other}`, state: { name: "Elsewhere", schema: {} } }], views: [] }));
    expect(src.stats).toMatchObject({ rows: 3, linkedDatabases: 1 });
    const plants = [...s.databases.values()].filter((d) => plainText(d.title) === "Plants");
    expect(plants).toHaveLength(1);
    expect(titles(s, "d:" + plants[0]!.id).sort()).toEqual(["Fern #1", "Ivy", "Moss"]);
    expect(found(F.rowCSV)).toEqual(["Plants / Ivy"]);
  });
});
