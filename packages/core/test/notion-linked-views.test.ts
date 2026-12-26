// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was bei einem vollen Notion-Umzug verloren ging: verknüpfte Ansichten, Reiter, Links über app.notion.com, Filter mit
// mehreren Werten, Schnellfilter und mitlaufende Datumsgrenzen. Alle Daten sind erfunden.
import { describe, expect, it } from "vitest";
import {
  HybridNotionImport, MemoryHybridState, MemoryPersistence, NotionClient, NotionWorkspaceImport, WorkspaceStore, openNotionExport, storeHybridTarget, addView, updateView, writeZip,
} from "../src/index.js";
import type { Block, DatabaseView, HybridMode, JSONValue } from "../src/index.js";
import { IDS, smallWorld, uid, type World } from "./fixtures/hybrid-world.js";

const LINKED = uid(0xc, 1), BOARD = uid(0x98, 1), LIST = uid(0x98, 2);
const plain = (t: Block["text"]) => (typeof t === "string" ? t : (t ?? []).map((r) => r.t ?? "").join(""));
const text = (s: string, url?: string): JSONValue => ({ type: "text", plain_text: s, href: url ?? null, text: { content: s, link: url === undefined ? null : { url } }, annotations: {} });

const view = (id: string, name: string, type: string, o: { [k: string]: JSONValue } = {}): JSONValue => ({
  object: "view", id, name, type, data_source_id: IDS.TASKS_DS, parent: { type: "database_id", database_id: LINKED },
  created_time: "2026-02-01T09:00:00.000Z", last_edited_time: "2026-09-01T09:00:00.000Z", filter: null, sorts: [], configuration: { type, properties: [{ property_id: "title", visible: true }] }, ...o,
});

/** Aufgaben mit Status und Datum; „Other tree“ zeigt sie als verknüpfte Datenbank mit zwei eigenen Ansichten. */
function linkedWorld(): World {
  const w = smallWorld();
  const tasks = w.databases.get(IDS.TASKS)!;
  tasks.properties.State = { id: "st", name: "State", type: "status", status: {
    options: [{ id: "o1", name: "Idea", color: "gray" }, { id: "o2", name: "Doing", color: "blue" }, { id: "o3", name: "Review", color: "blue" }, { id: "o4", name: "Shipped", color: "green" }],
    groups: [{ id: "g1", name: "To-do", color: "gray", option_ids: ["o1"] }, { id: "g2", name: "In progress", color: "blue", option_ids: ["o2", "o3"] }, { id: "g3", name: "Complete", color: "green", option_ids: ["o4"] }],
  } };
  tasks.properties.Due = { id: "du", name: "Due", type: "date", date: {} };
  w.pages.get(IDS.OTHER)!.body.push({ t: "linked", id: LINKED, db: IDS.TASKS, views: [
    view(BOARD, "By state", "board", {
      filter: { property: "State", status: { equals: ["Idea", "In progress"] } },
      sorts: [{ property: "Name", direction: "descending" }],
      configuration: { type: "board", properties: [{ property_id: "title", visible: true }], group_by: { type: "status", property_id: "st", sort: { type: "descending" }, hide_empty_groups: true }, sub_group_by: { type: "relation", property_id: "ow" } },
    }),
    view(LIST, "Soon", "list", { filter: { property: "Due", date: { on_or_before: "one_week_from_now" } }, quick_filters: { dn: { checkbox: { equals: false } }, st: {} } }),
  ] });
  return w;
}

function setup(w: World) {
  const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
  const state = new MemoryHybridState();
  const run = (mode: HybridMode, zip = true) => new HybridNotionImport(new NotionClient("secret_x", w.transport(), { requestsPerSecond: 0, sleep: async () => {} }),
    zip ? openNotionExport(w.zip()) : undefined, storeHybridTarget(store, state), undefined, { clock: () => new Date("2026-11-05T10:00:00Z") }).run(mode);
  return { store, run };
}

const viewsOf = (store: WorkspaceStore, block: string) => (store.blocks.get(block)?.props?.viewIDs ?? []).map((id) => store.views.get(id)!);
const prop = (store: WorkspaceStore, name: string) => store.databases.get(IDS.TASKS_DS)!.properties.find((p) => p.name === name)!.id;

function expectLinked(store: WorkspaceStore) {
  const b = store.blocks.get(LINKED)!;
  expect(b).toMatchObject({ type: "databaseInline", parent: "b:" + IDS.OTHER, props: { databaseID: IDS.TASKS_DS } });
  const [board, list] = viewsOf(store, LINKED) as [DatabaseView, DatabaseView];
  expect([board.name, board.type, list.name, list.type]).toEqual(["By state", "board", "Soon", "list"]);
  expect(board.groupBy).toEqual({ propertyID: prop(store, "State"), hideEmptyGroups: true, groupOrder: ["", "o4", "o3", "o1", "o2"] });
  expect(board.swimlanePropertyID).toBe(prop(store, "Owner"));
  expect(board.sorts).toEqual([{ propertyID: "title", ascending: false }]);
  // „Idea“ ist eine Option, „In progress“ eine Statusgruppe.
  expect(board.filter!.items).toMatchObject([{ condition: { _0: { op: "equals", value: { options: { _0: ["o1", "o2", "o3"] } } } } }]);
  // Mitlaufende Grenze bleibt relativ; der leere Schnellfilter zählt nicht.
  expect(list.filter).toMatchObject({ combinator: "and", items: [
    { group: { _0: { combinator: "or", items: [
      { condition: { _0: { op: "before", value: { relative: { _0: "today" } } } } }, { condition: { _0: { op: "within", value: { relative: { _0: "nextWeek" } } } } },
    ] } } },
    { condition: { _0: { propertyID: prop(store, "Done"), op: "equals", value: { bool: { _0: false } } } } },
  ] });
  // Die Datenbank selbst behält ihre eigenen Ansichten und ihren Platz.
  expect(store.databases.get(IDS.TASKS_DS)!.blockID).toBe(IDS.TASKS);
  expect(viewsOf(store, IDS.TASKS).map((v) => v.name)).toEqual(["All", "Open"]);
}

describe("Notion-Import: verknüpfte Datenbanken", () => {
  it("aus dem Export: Ansichten mit Name, Layout, Filter, Sortierung und Gruppen", async () => {
    const { store, run } = setup(linkedWorld());
    const r = await run("full");
    expect(r.state.done.fromZip).toBe(10);
    expect(r.state.deviations).toEqual([]);
    expectLinked(store);
  });

  it("auch wenn die API den Container nur über die Datenquelle kennt", async () => {
    const w = linkedWorld();
    w.viewsByLinkedContainer = false;
    const { store, run } = setup(w);
    await run("full");
    expectLinked(store);
  });

  it("aus der API, wenn die Seite im Export fehlt", async () => {
    const w = linkedWorld();
    w.pages.get(IDS.OTHER)!.inZip = false;
    const { store, run } = setup(w);
    const r = await run("full");
    expect(r.state.deviations.map((d) => d.kind)).toEqual(["missingInZip"]);
    expectLinked(store);
  });

  it("reiner API-Import: kein Platzhalter statt der verknüpften Datenbank", async () => {
    const w = linkedWorld();
    const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
    const job = new NotionWorkspaceImport("secret_x", w.transport(), { client: { requestsPerSecond: 0, sleep: async () => {} } });
    const r = await job.run([], store, undefined);
    expect(r.warnings.filter((x) => x.startsWith("Database"))).toEqual([]);
    expectLinked(store);
  });

  it("erneuter Import: in Based geänderte und dort angelegte Ansichten bleiben, nichts doppelt", async () => {
    const w = linkedWorld();
    const { store, run } = setup(w);
    await run("full");
    updateView(store, LIST, (v) => { v.name = "Mine"; });
    const mine = addView(store, LINKED, "table", "My own")!;
    const count = store.views.size;
    const other = w.pages.get(IDS.OTHER)!;
    other.edited = "2026-10-30T08:00:00.000Z";
    await run("full");
    expect(viewsOf(store, LINKED).map((v) => v.name)).toEqual(["By state", "Mine", "My own"]);
    expect(store.views.get(mine)?.blockID).toBe(LINKED);
    expect(store.views.size).toBe(count);
  });
});

describe("Notion-Import: Reiter und Links", () => {
  const T = uid(0xd, 1), T1 = uid(0xd, 2), T2 = uid(0xd, 3), L = uid(0xd, 9);

  it("Reiter werden Toggles mit vollem Inhalt; Links auf Notion-Seiten führen zur Based-Seite, unbekannte zu Notion", async () => {
    const w = smallWorld();
    const gone = uid(1, 77);
    w.pages.get(IDS.NOTES)!.inZip = false;
    w.pages.get(IDS.NOTES)!.body = [
      { t: "raw", id: T, type: "tab", body: {}, children: [
        { t: "raw", id: T1, type: "paragraph", body: { rich_text: [text("Plan")], icon: { type: "emoji", emoji: "📌" } }, children: [{ t: "p", id: uid(0xd, 4), text: "First tab" }] },
        { t: "raw", id: T2, type: "paragraph", body: { rich_text: [text("Log")], icon: null }, children: [{ t: "p", id: uid(0xd, 5), text: "Second tab" }] },
      ] },
      { t: "raw", id: L, type: "paragraph", body: { rich_text: [
        text("a", `https://app.notion.com/p/${IDS.SPEC.replaceAll("-", "")}`), text("b", `/${IDS.DEEP.replaceAll("-", "")}`),
        text("c", `https://www.notion.so/${gone.replaceAll("-", "")}`), text("d", "https://example.com/notion.so/x"),
      ] } },
    ];
    const { store, run } = setup(w);
    await run("full");
    expect(store.children("b:" + IDS.NOTES).map((id) => { const b = store.blocks.get(id)!; return `${b.type}:${plain(b.text)}`; })).toEqual(["toggle:📌 Plan", "toggle:Log", "text:abcd"]);
    expect(store.children("b:" + T1).map((id) => plain(store.blocks.get(id)!.text))).toEqual(["First tab"]);
    expect(store.children("b:" + T2).map((id) => plain(store.blocks.get(id)!.text))).toEqual(["Second tab"]);
    const links = (store.blocks.get(L)!.text as { m?: { link?: string } }[]).map((r) => r.m?.link);
    expect(links).toEqual(["based://page/" + IDS.SPEC, "based://page/" + IDS.DEEP, "https://www.notion.so/" + gone.replaceAll("-", ""), "https://example.com/notion.so/x"]);
  });
});

describe("Notion-Export: angehängte ZIP-Dateien", () => {
  it("bleiben Anhang der Seite; ihr Inhalt wird nicht zu fremden Seiten", () => {
    const enc = new TextEncoder();
    const w = smallWorld();
    const inner = writeZip([{ path: "Saved site 99999999999999999999999999999999.html", data: enc.encode("<html><body>Not a page</body></html>") }]);
    const home = w.files().find((f) => f.path.startsWith("Home ") && !f.path.includes("/"))!.path.replace(/\.html$/, "");
    const attachment = { path: `Export/${home}/archive.zip`, data: inner };
    const part = writeZip([...w.files().map((f) => ({ path: "Export/" + f.path, data: f.data })), attachment], w.exportedAt);
    // Notion packt den Export selbst noch einmal ein: diese Ebene wird geöffnet, der Anhang nicht.
    const index = openNotionExport(writeZip([{ path: "Export-1234-Part-1.zip", data: part }], w.exportedAt));
    expect([...index.ids].sort()).toEqual([...openNotionExport(w.zip()).ids].sort());
    expect(index.files.isFile(attachment.path)).toBe(true);
  });
});
