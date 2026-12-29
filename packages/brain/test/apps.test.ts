// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// App-Baukasten: anlegen, ändern, der gewählten Zeile folgen, löschen und zurückholen. Eine App besitzt keine Daten.
import { MemoryPersistence, QueryEngine, WorkspaceStore, addRow, buildOutline, canonicalStringify, createPage, dbops, ensureWorkspaceTasks, libraryItems, pv, setValue, subtree } from "@based/core";
import { describe, expect, it } from "vitest";
import { appContact, appDatabases, appsRequest, changeApp, followRelation, followScope, listApps, type AppEdit, type AppInfo, type AppsOverview } from "../src/app-builder/index.js";
import { WorkspaceTools } from "../src/tools.js";
import { COMPANIES_DB_ID, P, PEOPLE_DB_ID, addEntry, createCompany, createContact, listPipelines } from "../src/crm/index.js";

const fresh = () => new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
const app = (store: WorkspaceStore, id: string) => listApps(store).find((a) => a.id === id)!;
const edit = (store: WorkspaceStore, id: string, ...edits: AppEdit[]): AppInfo => { changeApp(store, { op: "edit", id, edits }); return app(store, id); };
const linked = (store: WorkspaceStore, id: string) => store.children("b:" + id);
const viewOf = (store: WorkspaceStore, blockID: string | undefined) => dbops.viewsForBlock(store, blockID!)[0]!;

describe("Fertige Apps", () => {
  it("Sales setzt auf die vorhandenen Firmen, Personen und Deals auf und legt nur eine Pipeline an, wenn es keine gibt", () => {
    const store = fresh();
    const { id } = changeApp(store, { op: "create", preset: "sales" });
    const a = app(store, id);
    expect(a.name).toBe("Sales");
    expect(a.pages.map((p) => p.name)).toEqual(["Companies", "People", "Pipeline", "Numbers", "New lead"]);
    expect(a.pages[0]!.list?.databaseID).toBe(COMPANIES_DB_ID);
    expect(a.pages[1]!.list?.databaseID).toBe(PEOPLE_DB_ID);
    expect(listPipelines(store)).toHaveLength(1);
    const [board, sum, form] = [a.pages[2]!.blocks[0]!, a.pages[3]!.blocks[1]!, a.pages[4]!.blocks[0]!].map((b) => viewOf(store, b.viewBlockID));
    expect(board).toMatchObject({ type: "board", groupBy: { propertyID: P.stage } });
    expect(sum).toMatchObject({ type: "chart", chart: { aggregate: "sum", yPropertyID: P.revenue } });
    expect(form!.type).toBe("form");
    changeApp(store, { op: "create", preset: "sales" });
    expect(listPipelines(store), "die zweite nimmt dieselbe Pipeline").toHaveLength(1);
  });

  it("Team legt drei verbundene Datenbanken auf einer Seite an, die ohne die App bleiben", () => {
    const store = fresh();
    const { id } = changeApp(store, { op: "create", preset: "team" });
    const a = app(store, id), list = a.pages[0]!.list!.databaseID;
    for (const b of a.pages[0]!.blocks.filter((x) => x.kind === "database")) expect(followRelation(store.databases.get(b.databaseID!), b, list)?.name).toBe("Person");
    changeApp(store, { op: "remove", id });
    expect((appsRequest(store, { op: "list" }) as AppsOverview).deleted.map((x) => x.id)).toEqual([id]);
    expect(appsRequest(store, { op: "deleteForever", id })).toBe(true);
    expect(store.blocks.has(id)).toBe(false);
    expect(linked(store, id)).toEqual([]);
    expect(libraryItems(store).filter((x) => x.kind === "database").map((x) => x.title).sort()).toEqual(["Check-ins", "Team members", "Time off"]);
  });

  it("steht weder im Seitenbaum noch doppelt in der Library", () => {
    const store = fresh();
    changeApp(store, { op: "create", preset: "sales" });
    expect(libraryItems(store)).toEqual([]);
    expect(Object.keys(buildOutline(store).nodes)).toEqual([]);
  });
});

describe("Ändern", () => {
  const setup = () => {
    const store = fresh();
    const { id } = changeApp(store, { op: "create", name: "  My   app " });
    return { store, id, page: app(store, id).pages[0]!.id };
  };

  it("Seiten und Bausteine anlegen, ordnen, verschieben, entfernen; jeder Aufruf ist ein Undo-Schritt", () => {
    const { store, id, page } = setup();
    expect(app(store, id).name).toBe("My app");
    let a = edit(store, id, { do: "page", pageID: page, name: "Clients", list: "companies" }, { do: "addBlock", pageID: page, kind: "mail" }, { do: "addBlock", pageID: page, kind: "database", databaseID: "people", view: "list", at: 0, width: "full" });
    expect(a.pages[0]).toMatchObject({ name: "Clients", list: { databaseID: COMPANIES_DB_ID } });
    expect(a.pages[0]!.blocks.map((b) => b.kind)).toEqual(["database", "mail"]);
    const db = a.pages[0]!.blocks[0]!;
    a = edit(store, id, { do: "addPage", name: "Second" });
    a = edit(store, id, { do: "moveBlock", blockID: db.id, pageID: a.pages[1]!.id, to: 0 }, { do: "movePage", pageID: a.pages[1]!.id, to: 0 });
    expect(a.pages.map((p) => [p.name, p.blocks.map((b) => b.kind)])).toEqual([["Second", ["database"]], ["Clients", ["mail"]]]);
    store.undo();
    expect(app(store, id).pages.map((p) => p.name)).toEqual(["Clients", "Second"]);
    expect(app(store, id).pages[0]!.blocks).toHaveLength(2);
  });

  it("ein entfernter Baustein nimmt nur seine Ansicht mit, Undo holt beides zurück", () => {
    const { store, id, page } = setup();
    let a = edit(store, id, { do: "addBlock", pageID: page, kind: "database", databaseID: "companies" });
    const b = a.pages[0]!.blocks[0]!, v = viewOf(store, b.viewBlockID).id;
    a = edit(store, id, { do: "removeBlock", blockID: b.id });
    expect(a.pages[0]!.blocks).toEqual([]);
    expect(store.blocks.has(b.viewBlockID!)).toBe(false);
    expect(store.views.has(v)).toBe(false);
    expect(store.databases.has(COMPANIES_DB_ID)).toBe(true);
    store.undo();
    expect(app(store, id).pages[0]!.blocks[0]).toEqual(b);
    expect(store.views.has(v)).toBe(true);
  });

  it("andere Datenbank oder andere Darstellung: neue Ansicht, die alte ist weg", () => {
    const { store, id, page } = setup();
    const first = edit(store, id, { do: "addBlock", pageID: page, kind: "database", databaseID: "companies", view: "list" }).pages[0]!.blocks[0]!;
    const next = edit(store, id, { do: "block", blockID: first.id, databaseID: "people", title: "Contacts" }).pages[0]!.blocks[0]!;
    expect(next).toMatchObject({ id: first.id, title: "Contacts", databaseID: PEOPLE_DB_ID });
    expect(viewOf(store, next.viewBlockID).type).toBe("list");
    expect(linked(store, id)).toEqual([next.viewBlockID]);
    expect(viewOf(store, edit(store, id, { do: "block", blockID: first.id, view: "gallery" }).pages[0]!.blocks[0]!.viewBlockID).type).toBe("gallery");
  });

  it("Unsinn wird abgelehnt und ändert nichts", () => {
    const { store, id, page } = setup();
    const before = canonicalStringify(store.blocks.get(id)!);
    const bad: AppEdit[] = [
      { do: "addBlock", pageID: page, kind: "weather" }, { do: "addBlock", pageID: page, kind: "database" }, { do: "addBlock", pageID: page, kind: "database", databaseID: "nope" },
      { do: "addBlock", pageID: page, kind: "database", databaseID: "people", view: "calendar3" }, { do: "addBlock", pageID: "x", kind: "mail" }, { do: "rename", name: "  " }, { do: "icon", icon: "rocket" },
      { do: "removeBlock", blockID: "x" },
    ];
    for (const e of bad) expect(() => edit(store, id, { do: "addBlock", pageID: page, kind: "mail" }, e), JSON.stringify(e)).toThrow();
    expect(canonicalStringify(store.blocks.get(id)!)).toBe(before);
    expect(linked(store, id)).toEqual([]);
  });

  it("was eine neuere App dazugeschrieben hat, bleibt beim Ändern stehen", () => {
    const { store, id, page } = setup();
    store.transact("newer", (tx) => tx.update(id, (b) => {
      const d = (b.props as unknown as { app: { theme?: string; pages: { hue?: number; blocks: unknown[] }[] } }).app;
      d.theme = "x"; d.pages[0]!.hue = 3; d.pages[0]!.blocks.push({ id: "n1", kind: "weather", city: "Graz" });
    }));
    edit(store, id, { do: "page", pageID: page, name: "Renamed" });
    expect((store.blocks.get(id)!.props as unknown as { app: unknown }).app).toMatchObject({ theme: "x", pages: [{ hue: 3, name: "Renamed", blocks: [{ id: "n1", kind: "weather", city: "Graz" }] }] });
  });

  it("Duplizieren kopiert die Ansichten mit ihren Einstellungen; beide Apps sind danach unabhängig", () => {
    const store = fresh();
    const { id } = changeApp(store, { op: "create", preset: "sales" });
    const { id: copy } = changeApp(store, { op: "duplicate", id });
    const [a, b] = [app(store, id), app(store, copy)];
    expect(b.name).toBe("Sales copy");
    expect(b.pages.map((p) => p.name)).toEqual(a.pages.map((p) => p.name));
    const [va, vb] = [a, b].map((x) => viewOf(store, x.pages[2]!.blocks[0]!.viewBlockID));
    expect(vb).toMatchObject({ type: "board", groupBy: va!.groupBy });
    expect(vb!.id).not.toBe(va!.id);
    expect(new Set(linked(store, copy)).size).toBe(linked(store, id).length);
    edit(store, copy, { do: "removePage", pageID: b.pages[2]!.id });
    expect(store.views.has(va!.id)).toBe(true);
  });

  it("ordnen, löschen, zurückholen", () => {
    const store = fresh();
    const [a, b, c] = ["A", "B", "C"].map((name) => changeApp(store, { op: "create", name }).id);
    changeApp(store, { op: "move", id: c!, before: a! });
    expect(listApps(store).map((x) => x.name)).toEqual(["C", "A", "B"]);
    changeApp(store, { op: "remove", id: a! });
    expect(() => edit(store, a!, { do: "rename", name: "x" })).toThrow("no longer exists");
    changeApp(store, { op: "restore", id: a! });
    expect(listApps(store).map((x) => x.name)).toEqual(["C", "A", "B"]);
    changeApp(store, { op: "move", id: c! });
    expect(listApps(store).map((x) => x.id)).toEqual([a, b, c]);
  });
});

describe("Folgen", () => {
  it("Deals der gewählten Firma; neue Verbindung über die Relation", () => {
    const store = fresh();
    const { id } = changeApp(store, { op: "create", preset: "sales" });
    const acme = createCompany(store, { name: "Acme" }).id, globex = createCompany(store, { name: "Globex" }).id;
    const pipeline = listPipelines(store)[0]!.id;
    addEntry(store, pipeline, acme); addEntry(store, pipeline, globex);
    const page = app(store, id).pages[0]!, deals = page.blocks[1]!;
    const rel = followRelation(store.databases.get(deals.databaseID!), deals, page.list!.databaseID)!;
    const view = { ...viewOf(store, deals.viewBlockID), filter: followScope(rel.id, acme) };
    expect(new QueryEngine(store).run(view).rows).toHaveLength(1);
  });

  it("Adressen: die der Person, bei einer Firma die ihrer Personen", () => {
    const store = fresh();
    const jane = createContact(store, { name: "Jane", email: "Jane@acme.com" }).id;
    createContact(store, { name: "Omar", email: "omar@acme.com" });
    const acme = [...store.blocks.values()].find((b) => b.parent === "d:" + COMPANIES_DB_ID)!.id;
    expect(appContact(store, jane).emails).toEqual(["jane@acme.com"]);
    expect(appContact(store, acme).emails.sort()).toEqual(["jane@acme.com", "omar@acme.com"]);
    expect(appContact(store, createPage(store, {}))).toEqual({ emails: [], names: [] });
  });

  it("Datenbanken zur Wahl nennen ihre Relationen", () => {
    const store = fresh();
    changeApp(store, { op: "create", preset: "sales" });
    expect(appDatabases(store).map((d) => d.title)).toEqual(["Companies", "Deals", "People"]);
    expect(appDatabases(store)[1]!.relations).toMatchObject([{ databaseID: COMPANIES_DB_ID }]);
    expect(subtree(store, app(store, listApps(store)[0]!.id).id).length).toBeGreaterThan(5);
  });
});

describe("Werkzeuge für Agenten", () => {
  const setup = () => { const store = fresh(); const tools = new WorkspaceTools(store); return { store, tools, call: async (name: string, a: object = {}) => tools.call(name, a as never) }; };
  const ok = async (r: Promise<{ text: string; isError?: boolean | undefined }>) => { const x = await r; expect(x.isError, x.text).toBeFalsy(); return x.text; };

  it("lesen, anlegen, umbauen, löschen, zurückholen", async () => {
    const { store, call } = setup();
    expect(await ok(call("apps_list"))).toContain("No apps yet");
    const made = await ok(call("app_create", { name: "Recruiting", icon: "person", pages: [{ name: "Candidates", list: "people", blocks: [{ kind: "details" }, { kind: "database", database: "companies", view: "list" }, { kind: "mail" }] }, { name: "Intake", blocks: [{ kind: "form", database: "people", width: "full" }] }] }));
    const a = listApps(store)[0]!;
    expect(a.pages.map((p) => p.name)).toEqual(["Candidates", "Intake"]);
    expect(made).toContain("follows the list through “People”");
    const view = /view id: ([^)]+)\)/.exec(made)![1]!;
    await ok(call("update_view", { view_id: view, name: "Employers" }));
    expect(store.views.get(view)!.name).toBe("Employers");
    const [p1, p2] = a.pages;
    const changed = await ok(call("app_edit", { app: "recruiting", edits: [{ do: "rename", name: "Hiring" }, { do: "add_block", page: p2!.id, kind: "chart", database: "people", position: 0 }, { do: "update_block", block: p1!.blocks[2]!.id, title: "Emails", width: "full" }, { do: "remove_block", block: p1!.blocks[0]!.id }] }));
    expect(changed).toContain("App: Hiring");
    expect(listApps(store)[0]!.pages.map((p) => p.blocks.map((b) => b.title ?? b.kind))).toEqual([["database", "Emails"], ["database", "database"]]);
    await ok(call("undo_last"));
    expect(listApps(store)[0]!).toEqual({ ...a });
    await ok(call("app_delete", { app: "Recruiting" }));
    expect(await ok(call("apps_list"))).toContain("Deleted");
    await ok(call("app_delete", { app: a.id, restore: true }));
    expect(listApps(store).map((x) => x.id)).toEqual([a.id]);
  });

  it("Fehler sagen, was richtig wäre, und schreiben nichts", async () => {
    const { store, call } = setup();
    await ok(call("app_create", { preset: "sales" }));
    const before = canonicalStringify(store.blocks.get(listApps(store)[0]!.id)!);
    expect((await call("app_get", { app: "Sale" })).text).toContain("Did you mean Sales");
    const r = await call("app_edit", { app: "Sales", edits: [{ do: "rename", name: "X" }, { do: "remove_block", block: "nope" }] });
    expect(r).toMatchObject({ isError: true });
    expect(canonicalStringify(store.blocks.get(listApps(store)[0]!.id)!)).toBe(before);
    expect((await call("app_create", {})).isError).toBe(true);
  });
});

describe("Bausteine Aufgaben und Formular", () => {
  it("Aufgaben: ohne Auswahl der Tracker, mit Auswahl nur deren offene Aufgaben; Erledigtes fehlt", () => {
    const store = fresh();
    const t = ensureWorkspaceTasks(store)!;
    const status = store.databases.get(t.databaseID)!.properties.find((p) => p.type === "status")!;
    const a = addRow(store, t.databaseID, { title: "First" })!, b = addRow(store, t.databaseID, { title: "Second" })!, c = addRow(store, t.databaseID, { title: "Finished" })!;
    setValue(store, c, status.id, pv("status", status.statusGroups!.at(-1)!.optionIDs[0]!));
    const titles = (ids?: string[]) => (appsRequest(store, { op: "tasks", ...(ids ? { ids } : {}) }) as { title: string }[]).map((x) => x.title);
    expect(titles()).toEqual(["Second", "First"]);
    expect(titles([a, c, "gone"])).toEqual(["First"]);
    expect(titles([])).toEqual([]);
    expect(b).toBeTruthy();
  });

  it("Formular zeigt von Anfang an alle Felder, die ein Mensch ausfüllen kann", () => {
    const store = fresh();
    createCompany(store, { name: "Acme" });
    const id = (changeApp(store, { op: "create", name: "Lead" }) as { id: string }).id;
    const block = edit(store, id, { do: "addBlock", pageID: app(store, id).pages[0]!.id, kind: "database", databaseID: COMPANIES_DB_ID, view: "form" }).pages[0]!.blocks[0]!;
    const db = store.databases.get(COMPANIES_DB_ID)!;
    const shown = viewOf(store, block.viewBlockID).properties!.filter((p) => p.visible).map((p) => db.properties.find((x) => x.id === p.id)!);
    expect(shown.map((p) => p.type)).toContain("title");
    expect(shown.map((p) => p.id)).toEqual(expect.arrayContaining(db.properties.filter((p) => p.type === "url" || p.type === "text").map((p) => p.id)));
    expect(shown.some((p) => ["relation", "rollup", "formula", "createdTime"].includes(p.type) || p.id === "crmArchived")).toBe(false);
  });
});
