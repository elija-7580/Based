// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Notion-Import ohne Token: HTML-Export plus Beschreibung der Datenbanken. Gegen den erfundenen Workspace aus
// fixtures/notion-real-export.ts; der Vergleich mit dem Weg über das Token läuft an fixtures/hybrid-world.ts.
import { describe, expect, it } from "vitest";
import {
  DESCRIPTION_FINDING, HybridNotionImport, MemoryAssetSink, MemoryHybridState, MemoryPersistence, NotionClient, OFFLINE_FINDING, WorkspaceStore, hybridPending, notionExportDatabases,
  offlineNotionSource, openNotionExport, parseNotionDescription, plainText, storeHybridTarget, writeZip, type Block, type JSONValue,
} from "../src/index.js";
import { dbNamed, describeWorld, dsOf, jsonl, lineFor, rowNamed, schemaOf, view, viewOf, where, type DLine } from "./fixtures/notion-description.js";
import { dashed, htmlExport, labWorld, nestedZip, type RWorld } from "./fixtures/notion-real-export.js";
import { IDS, smallWorld, type World } from "./fixtures/hybrid-world.js";

type Files = Record<string, Uint8Array>;
type Obj = { [k: string]: JSONValue };
const F = OFFLINE_FINDING, D = DESCRIPTION_FINDING;
const OPTIONS = { exportOnly: false, exportSkewHours: -1e6 };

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

  it("propertyUrl: eigene Kennungen werden übernommen, die der Gegenspalte verbindet das Paar", async () => {
    const own = await lab({ lines: (l, w) => {
      for (const line of l) for (const name of ["Tasks", "Budget"]) if (line.title === "Projects") schemaOf(line, name).propertyUrl = `collectionProperty://${dsOf(dbNamed(w, "Projects").id)}/${name === "Tasks" ? "ab%3Ac" : "bu%40g"}`;
    } });
    // notionPropertyID: dieselbe Rechnung wie beim Import mit Token.
    const token = await lab({ lines: (l, w) => {
      for (const line of l) if (line.title === "Tasks") schemaOf(line, "Project").propertyUrl = `collectionProperty://${dsOf(dbNamed(w, "Projects").id)}/ab%3Ac`;
    } });
    const P = dsOf(dbNamed(own.w, "Projects").id), T = dsOf(dbNamed(own.w, "Tasks").id);
    expect(prop(own.store, P, "Tasks").id).toBe(prop(token.store, P, "Tasks").id);
    expect(prop(token.store, T, "Project").relation).toEqual({ databaseID: P, syncedPropertyID: prop(token.store, P, "Tasks").id });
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
    expect(found(D.unconfirmed)).toHaveLength(1);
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

describe("Beschreibung prüfen", () => {
  it("nennt Zeile und Grund, ohne Inhalt preiszugeben", () => {
    const good = JSON.stringify(describeWorld(labWorld())[0]);
    const d = parseNotionDescription([good.slice(0, -20), "{}", JSON.stringify({ kind: "database", id: "Secret title" }), good].join("\n"));
    expect(d.errors).toEqual(["Line 1: not valid JSON (cut off?)", "Line 2: \"kind\" must be \"database\"", "Line 3: \"id\" is not a Notion ID"]);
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
      return [name, { name, type: q.type, propertyUrl: `collectionProperty://${d.ds}/${q.id}`, ...(q.relation ? { dataSourceUrl: "collection://" + q.relation.data_source_id } : {}) }];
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
