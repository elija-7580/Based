// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import {
  cellText, titleOf, HybridNotionImport, ImportFiles, importNotionItems, MemoryHybridState, MemoryPersistence, NotionClient,
  openNotionExport, plainText, planWorkspaceExport, QueryEngine, rowsOf, setValue, pv, storeHybridTarget,
  topLevelPages, WorkspaceStore, writeExportZip,
} from "../src/index.js";
import { IDS, uid } from "./fixtures/hybrid-world.js";
import { exitWorld } from "./fixtures/notion-exit.js";

function setup(large: boolean) {
  const world = exitWorld(large);
  const persistence = new MemoryPersistence();
  const open = () => new WorkspaceStore({ persistence, node: "import" });
  const state = new MemoryHybridState();
  const run = (store: WorkspaceStore, day: number) => {
    const client = new NotionClient("fixture", world.transport(), { requestsPerSecond: 0 });
    const full = day === 5;
    return new HybridNotionImport(client, full ? openNotionExport(world.zip()) : undefined,
      storeHybridTarget(store, state), undefined, { clock: () => new Date(Date.UTC(2026, 10, day)) }).run(full ? "full" : "delta");
  };
  return { open, run, world };
}

function checkRelations(store: WorkspaceStore, total = "17") {
  const tasks = store.databases.get(IDS.TASKS_DS)!;
  const people = store.databases.get(IDS.PEOPLE_DS)!;
  const first = store.blocks.get(IDS.T1)!;
  const owner = tasks.properties.find(p => p.name === "Owner")!;
  const inverse = people.properties.find(p => p.name === "Tasks")!;
  const next = tasks.properties.find(p => p.name === "Next")!;
  expect.soft(owner.relation).toEqual({ databaseID: people.id, syncedPropertyID: inverse.id });
  expect.soft(inverse.relation).toEqual({ databaseID: tasks.id, syncedPropertyID: owner.id });
  expect.soft(next.relation?.databaseID).toBe(tasks.id);
  expect.soft(first.values![owner.id]).toEqual({ relation: { _0: [IDS.ADA] } });
  expect.soft(first.values![next.id]).toEqual({ relation: { _0: [IDS.T2] } });
  expect.soft(store.blocks.get(IDS.ADA)!.values![inverse.id]).toEqual({ relation: { _0: [IDS.T1] } });
  const column = tasks.properties.find(p => p.name === "Total")!;
  expect.soft(column.type).toBe("rollup");
  expect.soft(cellText(store, new QueryEngine(store).value(first, column, tasks))).toBe(total);
}

it("loads 3,006 pages and 280 rows across 25 databases, then exports and reads the archive", async () => {
  const { open, run, world } = setup(true);
  const store = open();
  const { state, remaining } = await run(store, 5);
  expect.soft(remaining).toBe(0);
  expect.soft(state.totals).toMatchObject({ pages: 3006, rows: 280, databases: 25 });
  expect.soft(state.done.fromZip).toBe(world.pages.size);
  expect.soft([...world.pages.keys()].every(id => store.blocks.has(id))).toBe(true);
  expect.soft(state.warnings.join("\n")).toContain("Formula imported as values only");
  expect.soft(state.warnings.join("\n")).toContain("(" + IDS.TASKS_DS + ") / Initials");
  expect.soft(state.warnings.join("\n")).toContain("Button actions ignored");
  expect.soft(state.warnings.join("\n")).toContain("Comments are not imported");
  checkRelations(store);
  const loaded = open();
  checkRelations(loaded);
  const db = loaded.databases.get(IDS.TASKS_DS)!;
  const properties = Object.fromEntries(db.properties.map(p => [p.name, p.type]));
  expect.soft(properties).toMatchObject({
    Name: "title", Done: "checkbox", Details: "text", Phase: "select", Tags: "multiSelect", State: "status",
    Interval: "date", Hours: "number", Editor: "person", Brief: "files", Web: "url", Mail: "email", Tel: "phone",
    Double: "formula", Initials: "text", Created: "createdTime", Changed: "lastEditedTime", Creator: "createdBy",
    Changer: "lastEditedBy", Key: "uniqueID", Submit: "button",
  });
  const first = loaded.blocks.get(IDS.T1)!;
  const col = (name: string) => db.properties.find(p => p.name === name)!;
  expect.soft(first.values![col("Interval").id]).toMatchObject({ date: { _0: { includeTime: true, end: expect.any(Number) } } });
  expect.soft(first.values![col("Key").id]).toEqual({ uniqueID: { _0: 91 } });
  expect.soft(JSON.stringify(first.values![col("Brief").id])).toContain("https://example.org/document.pdf");
  expect.soft(first).toMatchObject({ notionFormulaValues: { [col("Double").id]: { number: 12 }, [col("Initials").id]: { string: "Ada" } } });
  const q = new QueryEngine(loaded);
  expect.soft(cellText(loaded, q.value(first, col("Double"), db))).toBe("12");
  expect.soft(cellText(loaded, q.value(first, col("Initials"), db))).toBe("Ada");
  const home = loaded.blocks.get(IDS.HOME)!;
  expect.soft(home.props?.icon).toBeDefined();
  expect.soft(home.props?.cover).toBeDefined();
  const children = (id: string) => loaded.children("b:" + id).map(k => loaded.blocks.get(k)!);
  expect.soft(children(home.id).map(b => b.type)).toEqual(expect.arrayContaining(["toggle", "callout", "columnList", "embed", "databaseInline"]));
  expect.soft(children(IDS.NOTES).some(b => b.props?.databaseID === db.id && b.id !== db.blockID)).toBe(true);
  expect.soft(children(home.id).some(b => plainText(b.text).includes("Shared excerpt"))).toBe(true);
  const plan = planWorkspaceExport(loaded, topLevelPages(loaded), "markdown");
  expect.soft(plan.files.filter(f => f.path.endsWith(".csv"))).toHaveLength(25);
  expect.soft(plan.files.some(f => f.path.endsWith(".md") && f.contents.includes("Customer review 101"))).toBe(true);
  const { zip } = writeExportZip(plan, () => undefined);
  const dst = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "restore" });
  importNotionItems(dst, [{ files: new ImportFiles([["Backup.zip", zip]]), path: "Backup.zip" }]);
  const dbs = [...dst.databases.values()];
  expect.soft(dbs).toHaveLength(25);
  for (const source of world.databases.values()) {
    const target = dbs.find(d => titleOf(dst, d.blockID) === source.title)!;
    const titles = rowsOf(dst, target.id).map(r => plainText(r.text)).sort();
    expect.soft(titles).toEqual(source.rows.map(id => world.pages.get(id)!.title).sort());
  }
  const restored = dbs.find(d => titleOf(dst, d.blockID) === "Tasks")!;
  const row = rowsOf(dst, restored.id).find(r => plainText(r.text) === "Write docs")!;
  const read = new QueryEngine(dst);
  const show = (name: string) => cellText(dst, read.value(row, restored.properties.find(p => p.name === name)!, restored));
  expect.soft(show("Details")).toBe("Köln, Mai");
  expect.soft(show("Double")).toBe("12");
  expect.soft(show("Total")).toBe("17");
  expect.soft(dst.children("b:" + row.id).some(id => plainText(dst.blocks.get(id)!.text) === "Row body")).toBe(true);
  expect.soft(dbs.reduce((n, d) => n + rowsOf(dst, d.id).length, 0)).toBe(280);
  expect.soft([...dst.blocks.values()].some(b => plainText(b.text).includes("Customer review 101"))).toBe(true);
}, 120_000);

it("rechecks the other schema and preserves local edits, conflicts and missing pages through two deltas", async () => {
  const { open, run, world } = setup(false);
  const store = open();
  await run(store, 5);
  const db = store.databases.get(IDS.TASKS_DS)!;
  const hours = db.properties.find(p => p.name === "Hours")!.id;
  setValue(store, IDS.T1, hours, pv("number", 9));
  const double = db.properties.find(p => p.name === "Double")!;
  const people = store.databases.get(IDS.PEOPLE_DS)!;
  setValue(store, IDS.ADA, people.properties.find(p => p.name === "Rate")!.id, pv("number", 21));
  store.setText(IDS.DEEP, "Local only");
  store.setText(IDS.SPEC, "Local heading");
  world.pages.get(IDS.BOB)!.shared = false;
  world.pages.get(IDS.NESTED)!.shared = false;
  for (const day of [6, 7]) {
    const edited = new Date(Date.UTC(2026, 10, day - 1, 12)).toISOString();
    const spec = world.pages.get(IDS.SPEC)!;
    spec.edited = edited;
    spec.title = "Notion heading " + day;
    const both = world.pages.get(IDS.T1)!;
    both.values!.Hours = { id: "hr", type: "number", number: day + 10 };
    both.edited = edited;
    both.body = [{ t: "p", id: uid(11, 40), text: "Remote replacement" }];
    const remote = world.pages.get(IDS.T2)!;
    remote.title = "Plan " + day;
    remote.edited = edited;
    const r = await run(store, day);
    expect.soft(r.state.deviations).toContainEqual(expect.objectContaining({ kind: "conflict", id: IDS.T1 }));
    expect.soft(store.blocks.get(IDS.T1)!.values![hours]).toEqual(pv("number", 9));
    expect.soft(plainText(store.blocks.get(store.children("b:" + IDS.T1)[0]!)!.text)).toBe("Row body");
    expect.soft(plainText(store.blocks.get(IDS.T2)!.text)).toBe(remote.title);
    expect.soft(plainText(store.blocks.get(IDS.DEEP)!.text)).toBe("Local only");
    expect.soft(store.blocks.get(IDS.NESTED)?.type).toBe("page");
    expect.soft(r.state.deviations).toContainEqual(expect.objectContaining({ kind: "conflict", id: IDS.SPEC }));
    expect.soft(plainText(store.blocks.get(IDS.SPEC)!.text)).toBe("Local heading");
    expect.soft(rowsOf(store, people.id).map(row => row.id).sort()).toEqual([IDS.ADA, IDS.BOB].sort());
    const loaded = open();
    const local = loaded.blocks.get(IDS.T1)!;
    expect.soft(cellText(loaded, new QueryEngine(loaded).value(local, double, loaded.databases.get(db.id)!))).toBe("18");
    expect.soft(local).toMatchObject({ notionFormulaValues: { [double.id]: { number: 12 } } });
    checkRelations(store, "21");
    checkRelations(loaded, "21");
  }
});
