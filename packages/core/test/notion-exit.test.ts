// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import {
  cellText, HybridNotionImport, ImportFiles, importNotionItems, MemoryHybridState, MemoryPersistence, NotionClient,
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

function checkRelations(store: WorkspaceStore) {
  const tasks = store.databases.get(IDS.TASKS_DS)!;
  const people = store.databases.get(IDS.PEOPLE_DS)!;
  const first = store.blocks.get(IDS.T1)!;
  const owner = tasks.properties.find(p => p.name === "Owner")!;
  const inverse = people.properties.find(p => p.name === "Tasks")!;
  const next = tasks.properties.find(p => p.name === "Next")!;
  expect(owner.relation).toEqual({ databaseID: people.id, syncedPropertyID: inverse.id });
  expect(inverse.relation).toEqual({ databaseID: tasks.id, syncedPropertyID: owner.id });
  expect(next.relation?.databaseID).toBe(tasks.id);
  expect(first.values![owner.id]).toEqual({ relation: { _0: [IDS.ADA] } });
  expect(first.values![next.id]).toEqual({ relation: { _0: [IDS.T2] } });
  expect(store.blocks.get(IDS.ADA)!.values![inverse.id]).toEqual({ relation: { _0: [IDS.T1] } });
  const column = tasks.properties.find(p => p.name === "Total")!;
  expect(column.type).toBe("rollup");
  expect(cellText(store, new QueryEngine(store).value(first, column, tasks))).toBe("17");
}

it("loads 3,006 pages and 280 rows across 25 databases, then exports and reads the archive", async () => {
  const { open, run, world } = setup(true);
  const store = open();
  const { state, remaining } = await run(store, 5);
  expect(remaining).toBe(0);
  expect(state.totals).toMatchObject({ pages: 3006, rows: 280, databases: 25 });
  expect(state.done.fromZip).toBe(world.pages.size);
  expect([...world.pages.keys()].every(id => store.blocks.has(id))).toBe(true);
  expect(state.warnings.join("\n")).toContain("Formula imported as values only");
  expect(state.warnings.join("\n")).toContain("Button actions ignored");
  expect(state.warnings.join("\n")).toContain("Comments and template");
  checkRelations(store);
  const loaded = open();
  checkRelations(loaded);
  const db = loaded.databases.get(IDS.TASKS_DS)!;
  const properties = Object.fromEntries(db.properties.map(p => [p.name, p.type]));
  expect(properties).toMatchObject({
    Name: "title", Done: "checkbox", Details: "text", Phase: "select", Tags: "multiSelect", State: "status",
    Interval: "date", Hours: "number", Editor: "person", Brief: "files", Web: "url", Mail: "email", Tel: "phone",
    Double: "formula", Initials: "text", Created: "createdTime", Changed: "lastEditedTime", Creator: "createdBy",
    Changer: "lastEditedBy", Key: "uniqueID", Submit: "button",
  });
  const first = loaded.blocks.get(IDS.T1)!;
  const col = (name: string) => db.properties.find(p => p.name === name)!;
  expect(first.values![col("Interval").id]).toMatchObject({ date: { _0: { includeTime: true, end: expect.any(Number) } } });
  expect(first.values![col("Key").id]).toEqual({ uniqueID: { _0: 91 } });
  expect(JSON.stringify(first.values![col("Brief").id])).toContain("https://example.org/document.pdf");
  expect(first).toMatchObject({ notionFormulaValues: { [col("Double").id]: { number: 12 }, [col("Initials").id]: { string: "Ada" } } });
  const q = new QueryEngine(loaded);
  expect(cellText(loaded, q.value(first, col("Double"), db))).toBe("12");
  expect(cellText(loaded, q.value(first, col("Initials"), db))).toBe("Ada");
  const home = loaded.blocks.get(IDS.HOME)!;
  expect(home.props?.icon).toBeDefined();
  expect(home.props?.cover).toBeDefined();
  const children = (id: string) => loaded.children("b:" + id).map(k => loaded.blocks.get(k)!);
  expect(children(home.id).map(b => b.type)).toEqual(expect.arrayContaining(["toggle", "callout", "columnList", "embed", "databaseInline"]));
  expect(children(IDS.NOTES).some(b => b.props?.databaseID === db.id && b.id !== db.blockID)).toBe(true);
  const plan = planWorkspaceExport(loaded, topLevelPages(loaded), "markdown");
  expect(plan.files.filter(f => f.path.endsWith(".csv"))).toHaveLength(25);
  expect(plan.files.some(f => f.path.endsWith(".md") && f.contents.includes("Customer review 101"))).toBe(true);
  const { zip } = writeExportZip(plan, () => undefined);
  const dst = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "restore" });
  importNotionItems(dst, [{ files: new ImportFiles([["Backup.zip", zip]]), path: "Backup.zip" }]);
  const dbs = [...dst.databases.values()];
  expect(dbs).toHaveLength(25);
  expect(dbs.reduce((n, d) => n + rowsOf(dst, d.id).length, 0)).toBe(280);
  expect([...dst.blocks.values()].some(b => plainText(b.text).includes("Customer review 101"))).toBe(true);
}, 120_000);

it("rechecks the other schema and preserves local edits, conflicts and missing pages through two deltas", async () => {
  const { open, run, world } = setup(false);
  const store = open();
  await run(store, 5);
  const db = store.databases.get(IDS.TASKS_DS)!;
  const hours = db.properties.find(p => p.name === "Hours")!.id;
  setValue(store, IDS.T1, hours, pv("number", 9));
  store.setText(IDS.DEEP, "Local only");
  world.pages.get(IDS.NESTED)!.shared = false;
  for (const day of [6, 7]) {
    const edited = new Date(Date.UTC(2026, 10, day - 1, 12)).toISOString();
    const both = world.pages.get(IDS.T1)!;
    both.values!.Hours = { id: "hr", type: "number", number: day + 10 };
    both.edited = edited;
    both.body = [{ t: "p", id: uid(11, 40), text: "Remote replacement" }];
    const remote = world.pages.get(IDS.T2)!;
    remote.title = "Plan " + day;
    remote.edited = edited;
    const r = await run(store, day);
    expect(r.state.deviations).toContainEqual(expect.objectContaining({ kind: "conflict", id: IDS.T1 }));
    expect(store.blocks.get(IDS.T1)!.values![hours]).toEqual(pv("number", 9));
    expect(plainText(store.blocks.get(store.children("b:" + IDS.T1)[0]!)!.text)).toBe("Row body");
    expect(plainText(store.blocks.get(IDS.T2)!.text)).toBe(remote.title);
    expect(plainText(store.blocks.get(IDS.DEEP)!.text)).toBe("Local only");
    expect(store.blocks.get(IDS.NESTED)?.type).toBe("page");
    checkRelations(store);
    checkRelations(open());
  }
});
