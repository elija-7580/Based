// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was bei einem vollen Notion-Umzug verloren ging: verknüpfte Ansichten, Reiter, Links über app.notion.com, Filter mit
// mehreren Werten, Schnellfilter und mitlaufende Datumsgrenzen. Alle Daten sind erfunden.
import { describe, expect, it } from "vitest";
import {
  HybridNotionImport, MemoryHybridState, MemoryPersistence, NotionClient, NotionWorkspaceImport, WorkspaceStore, openNotionExport, storeHybridTarget, addView, isExportArchive, updateView, visiblePropertyIDs, writeZip,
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

/** Stand der Welt nach einem Lauf, eine Seite danach in Notion bearbeitet. */
const touch = (w: World, id: string, edited = "2026-10-30T08:00:00.000Z") => { w.pages.get(id)!.edited = edited; };
const linkedBody = (id: string, views: JSONValue[], db = IDS.TASKS) => ({ t: "linked" as const, id, db, views });
const condition = (propertyID: string, value: unknown) => ({ condition: { _0: expect.objectContaining({ propertyID, value }) as unknown } });
const options = (...v: string[]) => ({ options: { _0: v } });
const kindsOf = (r: { state: { deviations: { kind: string }[] } }) => r.state.deviations.map((d) => d.kind);

describe("Notion-Import: Platz und Besitz verknüpfter Datenbanken", () => {
  it("auf derselben Seite wie das Original: beide bleiben, was sie sind – auch bei gleichem Titel", async () => {
    const w = linkedWorld();
    const l = w.pages.get(IDS.OTHER)!.body.pop()!;
    w.pages.get(IDS.HOME)!.body.unshift(l);
    const { store, run } = setup(w);
    await run("full");
    const kids = store.children("b:" + IDS.HOME);
    expect(kids[0]).toBe(LINKED);
    expect(kids.indexOf(IDS.TASKS)).toBeGreaterThan(1);
    expect(viewsOf(store, LINKED).map((v) => v.name)).toEqual(["By state", "Soon"]);
    expect(viewsOf(store, IDS.TASKS).map((v) => v.name)).toEqual(["All", "Open"]);
  });

  it("ohne lesbare Ansichten nimmt sie dem Original auf derselben Seite den Platz nicht weg", async () => {
    const w = linkedWorld();
    const l = w.pages.get(IDS.OTHER)!.body.pop()!;
    w.pages.get(IDS.HOME)!.body.unshift(l);
    w.hidden.add(LINKED);
    w.viewsByLinkedContainer = false;
    (l as { views: JSONValue[] }).views = [];
    const { store, run } = setup(w);
    await run("full");
    const kids = store.children("b:" + IDS.HOME);
    expect(kids[0]).toBe(LINKED);
    expect(viewsOf(store, LINKED).map((v) => v.name)).toEqual(["Table"]);
    expect(kids.indexOf(IDS.TASKS)).toBeGreaterThan(1);
  });

  it("als einziger Inhalt einer Seite: die Seite ist keine Datenbank und bleibt nicht leer", async () => {
    const w = linkedWorld();
    const other = w.pages.get(IDS.NOTES)!;
    other.body = [w.pages.get(IDS.OTHER)!.body.pop()!];
    const { store, run } = setup(w);
    const r = await run("full");
    expect(store.children("b:" + IDS.NOTES)).toEqual([LINKED]);
    expect(viewsOf(store, LINKED)).toHaveLength(2);
    expect(r.state.done.viaApi).toBe(0);
    expect(r.state.deviations).toEqual([]);
  });

  it("sieht die Datei einer Seite wie eine ganzseitige Datenbank aus, holt sie die API statt sie zu leeren", async () => {
    const w = smallWorld();
    const { store, run } = setup(w);
    await run("full");
    touch(w, IDS.NOTES);
    // Tabelle ohne eigene ID: der Datei ist nicht anzusehen, ob sie die Seite selbst ist.
    w.pages.get(IDS.NOTES)!.zipBody = [{ t: "raw", id: uid(0xd, 20), type: "x", body: {}, html: '<div class="collection-content"><table class="collection-content"><tbody></tbody></table></div>' }];
    const r = await run("full");
    expect(kindsOf(r)).toEqual(["unreadable"]);
    expect(r.state.done.viaApi).toBe(1);
    expect(store.children("b:" + IDS.NOTES).map((id) => plain(store.blocks.get(id)!.text))).toEqual(["Notes body"]);
  });

  it("in Based verschoben: bleibt dort, mit den umgestellten Ansichten; die Zielseite gilt als geändert", async () => {
    const w = linkedWorld();
    const { store, run } = setup(w);
    await run("full");
    updateView(store, LIST, (v) => { v.name = "Mine"; });
    store.transact("Move", (tx) => tx.update(LINKED, (b) => { b.parent = "b:" + IDS.NOTES; }));
    touch(w, IDS.OTHER);
    touch(w, IDS.NOTES);
    const r = await run("full");
    expect(store.blocks.get(LINKED)!.parent).toBe("b:" + IDS.NOTES);
    expect(viewsOf(store, LINKED).map((v) => v.name)).toEqual(["By state", "Mine"]);
    expect([...store.blocks.values()].filter((b) => b.type === "databaseInline" && b.parent === "b:" + IDS.OTHER).map((b) => b.id)).toEqual([IDS.PEOPLE]);
    expect(r.state.deviations).toMatchObject([{ kind: "conflict", id: IDS.NOTES }]);
  });

  it("derselbe Container auf zwei Seiten (synchronisierter Block): jede Seite bekommt ihren, auch beim zweiten Lauf", async () => {
    const w = linkedWorld();
    const l = w.pages.get(IDS.OTHER)!.body.at(-1)!;
    w.pages.get(IDS.NOTES)!.body.push(l);
    const { store, run } = setup(w);
    await run("full");
    const inline = (page: string) => store.children("b:" + page).filter((id) => store.blocks.get(id)!.props?.databaseID === IDS.TASKS_DS);
    const check = () => {
      const a = inline(IDS.OTHER), b = inline(IDS.NOTES);
      expect([a.length, b.length]).toEqual([1, 1]);
      expect(a[0]).not.toBe(b[0]);
      for (const id of [a[0]!, b[0]!]) {
        expect(viewsOf(store, id).map((v) => [v.name, v.blockID])).toEqual([["By state", id], ["Soon", id]]);
      }
      return [a[0], b[0]];
    };
    const ids = check();
    touch(w, IDS.OTHER); touch(w, IDS.NOTES);
    await run("full");
    expect(check()).toEqual(ids);
  });

  it("mehrere Quellen in einem Container: eigene Blöcke vor der ersten ungenannten Unterseite", async () => {
    const w = linkedWorld();
    const people = { ...(view(uid(0x98, 3), "Persons", "table") as object), data_source_id: IDS.PEOPLE_DS } as JSONValue;
    const l = w.pages.get(IDS.OTHER)!.body.pop() as { views: JSONValue[] };
    l.views.push(people);
    // „Spec“ zeigt am Ende den Container; „Deep“ nennt der Inhalt nicht.
    w.pages.get(IDS.SPEC)!.body = [{ t: "p", id: uid(0xb, 10), text: "Spec body" }, l as never];
    const { store, run } = setup(w);
    await run("full");
    const kids = store.children("b:" + IDS.SPEC).map((id) => store.blocks.get(id)!);
    expect(kids.map((b) => b.props?.databaseID ?? plain(b.text))).toEqual(["Spec body", IDS.TASKS_DS, IDS.PEOPLE_DS, "Deep"]);
    expect(new Set(kids.map((b) => b.sk)).size).toBe(4);
  });

  it("reiner API-Import: ein verknüpfter Container wird nicht Besitzer einer fremden Quelle", async () => {
    const w = linkedWorld();
    const people = { ...(view(uid(0x98, 3), "Persons", "table") as object), data_source_id: IDS.PEOPLE_DS } as JSONValue;
    const l = w.pages.get(IDS.OTHER)!.body.pop() as { views: JSONValue[] };
    l.views.push(people);
    w.pages.get(IDS.HOME)!.body.unshift(l as never);
    const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
    await new NotionWorkspaceImport("secret_x", w.transport(), { client: { requestsPerSecond: 0, sleep: async () => {} } }).run([], store, undefined);
    expect(store.databases.get(IDS.TASKS_DS)!.blockID).toBe(IDS.TASKS);
    expect(store.databases.get(IDS.PEOPLE_DS)!.blockID).toBe(IDS.PEOPLE);
  });
});

describe("Notion-Import: Ansichten, die Notion nicht hergibt", () => {
  it("dauerhaft 5xx: Tabelle und Hinweis statt Abbruch; 401, Ausfall und Netzverlust halten weiter an", async () => {
    const w = linkedWorld();
    w.broken.add("views/" + BOARD); w.broken.add("views/" + LIST);
    const { store, run } = setup(w);
    const r = await run("full");
    expect(r.remaining).toBe(0);
    expect(viewsOf(store, LINKED).map((v) => v.name)).toEqual(["Table"]);
    expect(r.state.deviations).toMatchObject([{ kind: "linkedViews", id: IDS.OTHER, detail: "Tasks" }]);
    expect(r.state.warnings.join("\n")).toContain(LINKED);

    const down = linkedWorld(), s2 = setup(down);
    const transport = down.transport();
    for (const [answer, message] of [[() => ({ status: 401, headers: {}, body: new Uint8Array(0) }), /token/], [() => ({ status: 503, headers: {}, body: new Uint8Array(0) }), /503/], [() => { throw new TypeError("network down"); }, /network down/]] as const) {
      const client = new NotionClient("secret_x", { send: async (m, url, h, b) => (url.includes("database_id=" + LINKED) || (answer.toString().includes("503") && url.includes("users/me")) ? answer() : transport.send(m, url, h, b)) }, { requestsPerSecond: 0, sleep: async () => {} });
      await expect(new HybridNotionImport(client, openNotionExport(down.zip()), storeHybridTarget(s2.store), undefined, {}).run("full")).rejects.toThrow(message);
    }
  });

  it("beim erneuten Import: Block und Ansichten bleiben stehen, mit Hinweis – über ZIP und API", async () => {
    for (const viaApi of [false, true]) {
      const w = linkedWorld();
      const { store, run } = setup(w);
      await run("full");
      updateView(store, LIST, (v) => { v.name = "Mine"; });
      w.hidden.add(LINKED);
      const l = w.pages.get(IDS.OTHER)!.body.at(-1) as { views: JSONValue[] };
      l.views = [];
      w.pages.get(IDS.OTHER)!.body.unshift({ t: "p", id: uid(0xb, 90), text: "New" });
      touch(w, IDS.OTHER, viaApi ? "2026-11-02T08:00:00.000Z" : undefined);
      const r = await run("full");
      expect(kindsOf(r)).toEqual(viaApi ? ["editedAfterExport", "linkedViews"] : ["linkedViews"]);
      expect(viewsOf(store, LINKED).map((v) => v.name)).toEqual(["By state", "Mine"]);
      expect(store.children("b:" + IDS.OTHER).map((id) => plain(store.blocks.get(id)!.text) || id)).toEqual(["New", "Other body", IDS.PEOPLE, LINKED]);
    }
  });

  it("zeigt der Container eine andere Quelle, gehen die alten Ansichten", async () => {
    const w = linkedWorld();
    const { store, run } = setup(w);
    await run("full");
    const l = w.pages.get(IDS.OTHER)!.body.at(-1) as { views: JSONValue[]; db: string };
    l.db = IDS.PEOPLE;
    l.views = [{ ...(view(uid(0x98, 3), "Persons", "table") as object), data_source_id: IDS.PEOPLE_DS } as JSONValue];
    touch(w, IDS.OTHER);
    await run("full");
    expect(store.blocks.get(LINKED)!.props?.databaseID).toBe(IDS.PEOPLE_DS);
    expect(viewsOf(store, LINKED).map((v) => v.name)).toEqual(["Persons"]);
    expect([...store.views.values()].filter((v) => v.blockID === LINKED)).toHaveLength(1);
  });

  it("fragt höchstens drei Seiten zugleich nach ihren Ansichten", async () => {
    const w = linkedWorld();
    for (let i = 0; i < 12; i++) w.page(uid(1, 100 + i), `Hub ${i}`, { body: [{ t: "p", id: uid(0xb, 100 + i), text: "Hub" }, linkedBody(uid(0xc, 100 + i), [view(uid(0x98, 100 + i), "V", "table")])] });
    const { run } = setup(w);
    await run("full");
    // Drei Seiten aus dem ZIP; die Struktur davor fragt ebenfalls höchstens drei.
    expect(w.peakViews).toBe(3);
  });
});

describe("Notion-Import: Filter verknüpfter Ansichten", () => {
  const X = uid(0xa, 1), Y = uid(0xa, 2);
  const filtered = async (filter: JSONValue, o: { [k: string]: JSONValue } = {}, prepare?: (w: World) => void) => {
    const w = linkedWorld();
    const tasks = w.databases.get(IDS.TASKS)!;
    tasks.properties.Who = { id: "wh", name: "Who", type: "people", people: {} };
    tasks.properties.Next = { id: "nx", name: "Next", type: "formula", formula: { expression: "unknownFunction(1)" } };
    prepare?.(w);
    w.pages.get(IDS.OTHER)!.body.pop();
    w.pages.get(IDS.OTHER)!.body.push(linkedBody(LINKED, [view(LIST, "Filtered", "table", { filter, ...o })]));
    const { store, run } = setup(w);
    const r = await run("full");
    return { w, store, run, r, view: () => viewsOf(store, LINKED)[0]! };
  };
  const who = (v: JSONValue): JSONValue => ({ property: "Who", people: { contains: v } });
  const done: JSONValue = { property: "Done", checkbox: { equals: true } };
  const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

  it("Personen: nie enger als in Notion; was fehlt, steht mit dem Namen der Ansicht im Bericht", async () => {
    // „ich oder Elija“ wäre ohne „ich“ zu eng.
    const a = await filtered({ and: [who(["me", USER]), done] });
    expect(a.view().filter!.items).toEqual([condition(prop(a.store, "Done"), { bool: { _0: true } })]);
    expect(a.r.state.warnings.join("\n")).toMatch(/View “Filtered”: 1 filter condition couldn't/);
    // Eine „oder“-Gruppe mit unbekanntem Teil fällt ganz weg.
    const b = await filtered({ or: [done, who("me")] });
    expect(b.view().filter).toBeUndefined();
    expect(b.r.state.warnings.join("\n")).toMatch(/View “Filtered”: 2 filter conditions couldn't/);
    // Unbekannte ID: keine Bedingung, die auf nichts passt.
    expect((await filtered(who(Y))).view().filter).toBeUndefined();
    const c = await filtered({ or: [done, who(USER)] });
    expect(c.view().filter!.items).toEqual([condition(prop(c.store, "Done"), { bool: { _0: true } }), condition(prop(c.store, "Who"), options("Elija"))]);
  });

  it("Personen, die `GET /users` nicht nennt: der Name kommt aus den Zeilen", async () => {
    const guest = (w: World) => { w.pages.get(IDS.T1)!.values!.Who = { id: "wh", type: "people", people: [{ object: "user", id: X, name: "Guest G" }] }; };
    const a = await filtered(who(X), {}, guest);
    expect(a.view().filter!.items).toEqual([condition(prop(a.store, "Who"), options("Guest G"))]);
    // Auch in den eigenen Ansichten der Datenbank (Struktur).
    const b = await filtered(done, {}, (w) => { guest(w); (w.databases.get(IDS.TASKS)!.views[1] as { filter: JSONValue }).filter = who(X); });
    expect(viewsOf(b.store, IDS.TASKS)[1]!.filter!.items).toEqual([condition(prop(b.store, "Who"), options("Guest G"))]);
  });

  it("Datumsfilter auf Formeln kommen als Datum an", async () => {
    const a = await filtered({ property: "Next", formula: { date: { on_or_before: "2026-05-04" } } });
    expect(a.view().filter!.items).toMatchObject([{ condition: { _0: { op: "onOrBefore", value: { date: { _0: expect.any(Number) as number } } } } }]);
    const b = await filtered({ property: "Next", formula: { date: { before: "today" } } });
    expect(b.view().filter!.items).toMatchObject([{ condition: { _0: { op: "before", value: { relative: { _0: "today" } } } } }]);
  });

  it("Erstellt/Bearbeitet: die nötige Spalte kommt verborgen zur Quelle und übersteht einen neuen Lauf", async () => {
    const a = await filtered({ timestamp: "created_time", created_time: { past_week: {} } }, { sorts: [{ timestamp: "last_edited_time", direction: "descending" }] });
    const check = () => {
      const db = a.store.databases.get(IDS.TASKS_DS)!;
      const added = db.properties.filter((p) => p.type === "createdTime" || p.type === "lastEditedTime");
      expect(added.map((p) => p.name).sort()).toEqual(["Created time", "Last edited time"]);
      const v = a.view();
      expect(added.map((p) => p.id)).toEqual(expect.arrayContaining([v.sorts![0]!.propertyID, (v.filter!.items[0] as { condition: { _0: { propertyID: string } } }).condition._0.propertyID]));
      for (const x of a.store.views.values()) if (x.databaseID === IDS.TASKS_DS) for (const p of added) expect(visiblePropertyIDs(x, db)).not.toContain(p.id);
    };
    check();
    await a.run("full");
    check();
  });
});

describe("Notion-Import: Links und Zeiten", () => {
  it("Adressen ohne Ziel in Based bleiben unverändert; Dateien sind keine Seiten; Verweise nach draußen werden Links", async () => {
    const L = uid(0xd, 9), OUT = uid(0xd, 10), IN = uid(0xd, 11);
    const gone = uid(1, 77).replaceAll("-", ""), spec = IDS.SPEC.replaceAll("-", "");
    const urls = [
      `https://team.notion.site/Plan-${gone}?v=${gone}#${gone}`, `https://file.notion.so/f/f/${gone}/${spec}/report.pdf?id=${spec}`, `https://www.notion.so/image/x%3A${spec}?id=${spec}`,
      `https://www.notion.so/signed/${spec}`, `https://www.notion.so/team/Spec-${spec}?pvs=4#${gone}`,
    ];
    const expected = [...urls.slice(0, 4), `based://page/${IDS.SPEC}#${uid(1, 77)}`];
    const w = smallWorld();
    w.pages.get(IDS.NOTES)!.inZip = false;
    w.pages.get(IDS.NOTES)!.body = [
      { t: "raw", id: L, type: "paragraph", body: { rich_text: urls.map((u, i) => text(String(i), u)) } },
      { t: "raw", id: OUT, type: "link_to_page", body: { type: "page_id", page_id: uid(1, 77) } },
      { t: "raw", id: IN, type: "link_to_page", body: { type: "page_id", page_id: IDS.SPEC } },
    ];
    // Dasselbe aus dem Export.
    const ZL = uid(0xd, 12), ZOUT = uid(0xd, 13);
    w.pages.get(IDS.DEEP)!.body = [
      { t: "raw", id: ZL, type: "paragraph", body: {}, html: `<p id="${ZL}">${urls.map((u, i) => `<a href="${u}">${i}</a>`).join(" ")}</p>` },
      { t: "raw", id: ZOUT, type: "link_to_page", body: {}, html: `<figure id="${ZOUT}" class="link-to-page"><a href="${urls[0]!}">Old plan</a></figure>` },
    ];
    const { store, run } = setup(w);
    await run("full");
    type Runs = { t?: string; m?: { link?: string }; mention?: { page?: { _0: string } } }[];
    const at = (id: string) => (store.blocks.get(id)!.text as Runs);
    expect(at(L).map((r) => r.m?.link)).toEqual(expected);
    expect(at(ZL).filter((r) => r.t !== " ").map((r) => r.m?.link ?? (r.mention?.page ? "based://page/" + r.mention.page._0 : undefined))).toEqual(expected);
    expect(store.blocks.get(OUT)).toMatchObject({ type: "text", text: [{ t: "Notion page", m: { link: "https://www.notion.so/" + gone } }] });
    expect(store.blocks.get(IN)).toMatchObject({ type: "linkToPage", props: { linkTarget: IDS.SPEC } });
    const out = store.children("b:" + IDS.DEEP).map((id) => store.blocks.get(id)!).at(-1)!;
    expect(out).toMatchObject({ type: "text", text: [{ t: "Old plan", m: { link: urls[0] } }] });
    expect(JSON.stringify([...store.blocks.values()])).not.toContain("hybridHref");
  });

  it("reiner API-Import: Verweis auf eine Seite außerhalb wird ein Link zu Notion", async () => {
    const w = smallWorld(), OUT = uid(0xd, 10);
    w.pages.get(IDS.NOTES)!.body = [{ t: "raw", id: OUT, type: "link_to_page", body: { type: "page_id", page_id: uid(1, 77) } }];
    const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
    await new NotionWorkspaceImport("secret_x", w.transport(), { client: { requestsPerSecond: 0, sleep: async () => {} } }).run([], store, undefined);
    expect(store.blocks.get(OUT)).toMatchObject({ type: "text", text: [{ m: { link: "https://www.notion.so/" + uid(1, 77).replaceAll("-", "") } }] });
  });

  it("Blöcke aus dem Export tragen Notions Bearbeitungszeit der Seite, nicht die des Imports", async () => {
    const w = linkedWorld();
    const { store, run } = setup(w);
    await run("full");
    const edited = (Date.parse("2026-10-01T08:00:00.000Z") - 978_307_200_000) / 1000;
    for (const page of [IDS.HOME, IDS.SPEC, IDS.OTHER]) {
      for (const id of [page, ...store.descendants(page)]) {
        const b = store.blocks.get(id)!;
        expect([b.type, b.updatedAt]).toEqual([b.type, edited]);
        expect(b.createdAt).toBeLessThanOrEqual(b.updatedAt);
        // Für den Abgleich zählt der Stempel: er ist der des Schreibens.
        expect(b.stamp!.millis).toBeGreaterThan(Date.parse("2026-10-01T08:00:00.000Z"));
      }
    }
  });
});

describe("Notion-Export: Namen der inneren Archive", () => {
  it("erkennt auch „<Kennung>_Export-….zip“ und „<Kennung>_ExportBlock-….zip“ in einem Ordner, einen Anhang nicht", () => {
    for (const name of ["abc_Export-1234.zip", "0f3e-12ab_ExportBlock-99aa.zip", "Export-1234.zip", "ExportBlock-99aa-Part-2.zip"]) expect(isExportArchive("Download/" + name)).toBe(true);
    for (const name of ["archive.zip", "My_Export-1234.zip", "abc_Exports.zip", "Export-personal.zip", "backup-Part-1.zip"]) expect(isExportArchive("Home/" + name)).toBe(false);
  });
});
