// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Befunde der zweiten Durchsicht des Notion-Imports; die Nummer steht im Titel. Leitsatz: unvollständig Gelesenes gilt nie
// als vollständig, und ein Filter zeigt nie still weniger als in Notion. Alle Daten sind erfunden.
import { describe, expect, it } from "vitest";
import {
  addRow, HybridNotionImport, ImportBuilder, MemoryHybridState, MemoryPersistence, NotionClient, NotionWorkspaceImport, QueryEngine, WorkspaceStore, addView, commitImport,
  chartPoints, commitHybridStructure, convertNotionFormula, emptySnapshot, hybridStructureToWire, mapNotionSnapshot, openNotionExport, planHybridStructure, storeHybridTarget, titleOf, updateView,
} from "../src/index.js";
import type { Block, DatabaseView, HybridMode, JSONValue, NotionSnapshot, NotionTransport } from "../src/index.js";
import { IDS, smallWorld, uid, type World } from "./fixtures/hybrid-world.js";

type J = { [k: string]: JSONValue };
const enc = new TextEncoder();
const plain = (t: Block["text"]) => (typeof t === "string" ? t : (t ?? []).map((r) => r.t ?? "").join(""));
const rich = (s: string): JSONValue => [{ type: "text", plain_text: s, href: null, text: { content: s }, annotations: {} }];
const nap = { requestsPerSecond: 0, sleep: async () => {} };
const newStore = () => new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });

/** Antworten der Welt gezielt ersetzen: `change` bekommt die echte Antwort und gibt eine andere (Zahl: Status, Text: roher Körper). */
type Change = (path: string, q: URLSearchParams, answer: J, body: J, method: string) => JSONValue | undefined;
function wrap(w: World, change: Change): NotionTransport {
  const inner = w.transport();
  return { send: async (method, url, headers, body) => {
    const r = await inner.send(method, url, headers, body);
    const u = new URL(url);
    const next = change(u.pathname.replace("/v1/", ""), u.searchParams, JSON.parse(new TextDecoder().decode(r.body)) as J, JSON.parse(body ?? "{}") as J, method);
    if (next === undefined) return r;
    if (typeof next === "number") return { status: next, headers: {}, body: enc.encode(JSON.stringify({ message: "no", code: next === 403 ? "restricted_resource" : "object_not_found" })) };
    return { status: 200, headers: {}, body: enc.encode(typeof next === "string" ? next : JSON.stringify(next)) };
  } };
}
function setup(w: World) {
  const store = newStore(), state = new MemoryHybridState();
  const run = (mode: HybridMode, change: Change = () => undefined) => new HybridNotionImport(new NotionClient("secret_x", wrap(w, change), nap), openNotionExport(w.zip()),
    storeHybridTarget(store, state), undefined, { clock: () => new Date("2026-11-05T10:00:00Z") }).run(mode);
  return { store, run };
}
const apiImport = async (w: World, change: Change = () => undefined, targets: string[] = [], store = newStore()) => {
  const report = await new NotionWorkspaceImport("secret_x", wrap(w, change), { client: nap }).run(targets, store, undefined);
  return { store, report };
};
const touch = (w: World, id: string, edited = "2026-10-30T08:00:00.000Z") => { w.pages.get(id)!.edited = edited; };
const viewsOf = (store: WorkspaceStore, block: string) => (store.blocks.get(block)?.props?.viewIDs ?? []).map((id) => store.views.get(id)!);
const kindsOf = (r: { state: { deviations: { kind: string }[] } }) => r.state.deviations.map((d) => d.kind);
const texts = (store: WorkspaceStore, parent: string) => store.children("b:" + parent).map((id) => plain(store.blocks.get(id)!.text));

const LINKED = uid(0xc, 1);
const view = (n: number, name: string, ds: string | null, o: J = {}): JSONValue => ({
  object: "view", id: uid(0x98, n), name, type: "table", ...(ds === null ? {} : { data_source_id: ds }), parent: { type: "database_id", database_id: LINKED },
  created_time: "2026-02-01T09:00:00.000Z", last_edited_time: "2026-09-01T09:00:00.000Z", filter: null, sorts: [], configuration: { type: "table", properties: [{ property_id: "title", visible: true }] }, ...o,
});
const dashboard = (n: number, name: string, ds: string | null, widgets: number[], o: J = {}) =>
  view(n, name, ds, { type: "dashboard", configuration: { type: "dashboard", rows: [{ id: "r1", widgets: widgets.map((x) => ({ id: "w" + x, view_id: uid(0x98, x), width: 6 })) }] }, ...o });
const withLinked = (views: JSONValue[], page: string = IDS.OTHER) => {
  const w = smallWorld();
  w.pages.get(page)!.body.push({ t: "linked", id: LINKED, db: IDS.TASKS, views });
  return w;
};

describe("Notion-Durchsicht: Antworten, die nicht vollständig sind", () => {
  const client = (...answers: (JSONValue)[]) => {
    let n = 0;
    return new NotionClient("x", { send: async () => { const a = answers[Math.min(n++, answers.length - 1)]!; if (n > 50) throw new Error("loops"); return { status: 200, headers: {}, body: enc.encode(typeof a === "string" ? a : JSON.stringify(a)) }; } }, nap);
  };
  it("7: abgeschnittenes JSON und fehlende Pflichtfelder sind Fehler, keine leeren Ergebnisse", async () => {
    await expect(client('{"results":[{"id":"a"').paginateGet("users")).rejects.toThrow(/unreadable/);
    await expect(client("").paginatePost("search")).rejects.toThrow(/unreadable/);
    await expect(client({ object: "list" }).paginateGet("users")).rejects.toThrow(/unreadable/);
    // Einmal kaputt, dann gut: wiederholt.
    expect(await client('{"resul', { results: [1], has_more: false }).paginateGet("users")).toEqual([1]);
    const w = smallWorld();
    await expect(setup(w).run("full", (p) => (p === `data_sources/${IDS.TASKS_DS}/query` ? '{"results":[' : undefined))).rejects.toThrow(/unreadable/);
    await expect(setup(w).run("full", (p) => (p === `databases/${IDS.TASKS}` ? {} : undefined))).rejects.toThrow(/unreadable/);
  });
  it("8: fehlende, leere und wiederholte Cursor beenden die Liste nicht still und laufen nicht im Kreis", async () => {
    for (const cursor of [null, "", undefined]) {
      const a: J = { results: [1], has_more: true, ...(cursor === undefined ? {} : { next_cursor: cursor }) };
      await expect(client(a).paginateGet("users")).rejects.toThrow(/cursor/);
      await expect(client(a).paginatePost("search")).rejects.toThrow(/cursor/);
      await expect(client({ ...a, id: "q" }).viewOrder("v")).rejects.toThrow(/cursor/);
    }
    await expect(client({ results: [1], has_more: true, next_cursor: "same" }).paginatePost("search")).rejects.toThrow(/cursor/);
  });
  it("7/8: Notion kappt Abfragen bei 10.000 Zeilen; der Rest kommt in Zeitfenstern", async () => {
    const w = smallWorld();
    const tasks = w.databases.get(IDS.TASKS)!;
    for (let i = 0; i < 7; i++) w.row(tasks, uid(4, 50 + i), `Extra ${i}`, { created: `2026-02-0${i + 1}T09:00:00.000Z`, inZip: false });
    const cap: Change = (p, _q, answer, body) => {
      if (p !== `data_sources/${IDS.TASKS_DS}/query`) return undefined;
      const from = JSON.stringify(body.filter ?? {}).match(/"on_or_after":"([^"]+)"/)?.[1] ?? "";
      const all = (answer.results as J[]).filter((r) => (r.created_time as string) >= from);
      if (body.sorts) all.sort((a, b) => ((a.created_time as string) < (b.created_time as string) ? -1 : 1));
      return { ...answer, results: all.slice(0, 4), has_more: false, next_cursor: null, request_status: all.length > 4 ? { type: "incomplete", incomplete_reason: "query_result_limit_reached" } : { type: "complete" } };
    };
    const { store, run } = setup(w);
    await run("full", cap);
    expect(store.children("d:" + IDS.TASKS_DS)).toHaveLength(9);
  });
  it("5: ein nicht lesbarer Toggle löscht beim erneuten Import nicht, was darin steht, und bleibt gemeldet", async () => {
    const w = smallWorld(), T = uid(0xb, 3), NEW = uid(0xb, 91);
    const { store, run } = setup(w);
    await run("full");
    w.pages.get(IDS.HOME)!.body.unshift({ t: "p", id: NEW, text: "New" });
    touch(w, IDS.HOME, "2026-11-02T08:00:00.000Z");
    const r = await run("full", (p) => (p === `blocks/${T}/children` ? 403 : undefined));
    expect(texts(store, IDS.HOME)[0]).toBe("New");
    expect(texts(store, T)).toEqual(["Inside toggle", "Nested in toggle"]);
    expect(kindsOf(r)).toContain("unreadable");
    // Der nächste volle Lauf holt sie nach, auch wenn sich in Notion nichts geändert hat.
    w.pages.get(IDS.HOME)!.body.push({ t: "p", id: uid(0xb, 92), text: "Last" });
    const again = await run("full");
    expect(kindsOf(again)).not.toContain("unreadable");
    expect(texts(store, IDS.HOME)).toContain("Last");
  });
});

describe("Notion-Durchsicht: Reiter, Quellen und Widgets", () => {
  it("10: eine von drei Ansichten nicht lesbar: die anderen kommen, die fehlende steht im Bericht", async () => {
    const { store, run } = setup(withLinked([view(1, "A", IDS.TASKS_DS), view(2, "B", IDS.TASKS_DS), view(3, "C", IDS.TASKS_DS)]));
    const r = await run("full", (p) => (p === "views/" + uid(0x98, 2) ? 404 : undefined));
    expect(viewsOf(store, LINKED).map((v) => v.name)).toEqual(["A", "C"]);
    expect(kindsOf(r)).toEqual(["linkedViews"]);
  });
  it("10: ein Reiter, dessen Quelle nicht geteilt ist, steht im Bericht", async () => {
    const { store, run } = setup(withLinked([view(1, "A", IDS.TASKS_DS), view(2, "B", uid(3, 9))]));
    const r = await run("full");
    expect(viewsOf(store, LINKED).map((v) => v.name)).toEqual(["A"]);
    expect(kindsOf(r)).toEqual(["linkedViews"]);
  });
  it("9/15: eigene Quelle und fremder Reiter in einem Container: beide kommen an", async () => {
    const w = smallWorld();
    const tasks = w.databases.get(IDS.TASKS)!;
    tasks.views.push(view(4, "Persons", IDS.PEOPLE_DS, { parent: { type: "database_id", database_id: IDS.TASKS } }));
    for (const store of [await (async () => { const s = setup(w); await s.run("full"); return s.store; })(), (await apiImport(w)).store]) {
      const found = [...store.views.values()].find((v) => v.name === "Persons")!;
      expect(found.databaseID).toBe(IDS.PEOPLE_DS);
      expect(store.blocks.get(found.blockID)).toMatchObject({ parent: "b:" + IDS.HOME, props: { databaseID: IDS.PEOPLE_DS } });
      expect(store.databases.get(IDS.PEOPLE_DS)!.blockID).toBe(IDS.PEOPLE);
    }
  });
  it("11: Umweg über die Quelle: ein Widget, das zu einem anderen Container gehört, bleibt im Dashboard", async () => {
    const w = withLinked([dashboard(1, "Board", IDS.TASKS_DS, [2, 3]), view(2, "W1", IDS.TASKS_DS, { dashboard_view_id: uid(0x98, 1) }),
      view(3, "W2", IDS.PEOPLE_DS, { dashboard_view_id: uid(0x98, 1), parent: { type: "database_id", database_id: IDS.PEOPLE } })]);
    w.viewsByLinkedContainer = false;
    const { store, run } = setup(w);
    await run("full");
    const [dash] = viewsOf(store, LINKED);
    expect(dash!.dashboard!.rows[0]!.widgets.map((x) => store.views.get(x.viewID)?.name)).toEqual(["W1", "W2"]);
  });
  it("12/37: Dashboard ohne eigene Quelle bleibt; Quellen, die nur Widgets zeigen, bekommen keine Extra-Tabelle", async () => {
    const w = withLinked([dashboard(1, "Overview", null, [2, 3]), view(2, "W1", IDS.TASKS_DS, { dashboard_view_id: uid(0x98, 1) }), view(3, "W2", IDS.PEOPLE_DS, { dashboard_view_id: uid(0x98, 1) })]);
    for (const viaApi of [false, true]) {
      const store = viaApi ? (await apiImport(w)).store : await (async () => { const s = setup(w); await s.run("full"); return s.store; })();
      expect(viewsOf(store, LINKED).map((v) => v.name)).toEqual(["Overview"]);
      expect(viewsOf(store, LINKED)[0]!.dashboard!.rows[0]!.widgets).toHaveLength(2);
      const home = store.children("b:" + IDS.OTHER).map((id) => store.blocks.get(id)!.props?.databaseID).filter(Boolean);
      expect(home).toEqual([IDS.PEOPLE_DS, IDS.TASKS_DS]);
    }
  });
  it("13: Datenbank eines Widgets in Based gelöscht: kein Verweis ins Leere, sondern ein Hinweis", async () => {
    const w = withLinked([dashboard(1, "Board", IDS.TASKS_DS, [2, 3]), view(2, "W1", IDS.TASKS_DS, { dashboard_view_id: uid(0x98, 1) }), view(3, "W2", IDS.PEOPLE_DS, { dashboard_view_id: uid(0x98, 1) })], IDS.NOTES);
    const { store, run } = setup(w);
    await run("full");
    store.transact("Delete", (tx) => { tx.remove(`database:${IDS.PEOPLE_DS}` as never); tx.update(IDS.PEOPLE, (b) => { b.trashedAt = 1; }); });
    expect(store.databases.has(IDS.PEOPLE_DS)).toBe(false);
    touch(w, IDS.NOTES);
    const r = await run("full");
    const [dash] = viewsOf(store, LINKED);
    expect(dash!.dashboard!.rows.flatMap((x) => x.widgets).map((x) => store.views.get(x.viewID)?.name)).toEqual(["W1"]);
    expect(kindsOf(r)).toContain("linkedViews");
  });
  it("2: vertauschte Quellen: jeder Block behält seine Quelle und die in Based angelegten Reiter", async () => {
    const a = view(1, "A", IDS.TASKS_DS), b = view(2, "B", IDS.PEOPLE_DS);
    const w = withLinked([a, b]);
    const { store, run } = setup(w);
    await run("full");
    const blockOf = (ds: string) => store.children("b:" + IDS.OTHER).filter((id) => id !== IDS.PEOPLE && store.blocks.get(id)!.props?.databaseID === ds);
    const [ta] = blockOf(IDS.TASKS_DS), [pe] = blockOf(IDS.PEOPLE_DS);
    addView(store, ta!, "table", "Mine A"); addView(store, pe!, "table", "Mine B");
    (w.pages.get(IDS.OTHER)!.body.at(-1) as { views: JSONValue[] }).views = [b, a];
    touch(w, IDS.OTHER);
    // Eigene Reiter sind eine Änderung an der Seite: sie bleibt, wie sie ist, und steht im Bericht.
    expect(kindsOf(await run("full"))).toEqual(["conflict"]);
    expect([blockOf(IDS.TASKS_DS), blockOf(IDS.PEOPLE_DS)]).toEqual([[ta], [pe]]);
    expect(viewsOf(store, ta!).map((v) => v.name)).toEqual(["A", "Mine A"]);
    expect(viewsOf(store, pe!).map((v) => v.name)).toEqual(["B", "Mine B"]);
  });
  it("44: Link direkt auf eine verknüpfte Datenbank", async () => {
    const { store } = await apiImport(withLinked([view(1, "A", IDS.TASKS_DS)]), undefined, [LINKED]);
    expect(viewsOf(store, LINKED).map((v) => v.name)).toEqual(["A"]);
    expect(store.children("d:" + IDS.TASKS_DS)).toHaveLength(2);
  });
  it("39: Ansichten mit gesetztem Schnellfilter und Widgets bestimmen nicht die Zeilenreihenfolge", async () => {
    const w = smallWorld();
    const tasks = w.databases.get(IDS.TASKS)!;
    const own = { parent: { type: "database_id", database_id: IDS.TASKS } };
    const good = tasks.views[0]!;
    tasks.views = [view(5, "Quick", IDS.TASKS_DS, { ...own, quick_filters: { dn: { checkbox: { equals: true } } } }), view(6, "Widget", IDS.TASKS_DS, { ...own, dashboard_view_id: uid(0x98, 7) }), good];
    const asked: string[] = [];
    await setup(w).run("full", (p) => { if (p.endsWith("/queries")) asked.push(p.split("/")[1]!); return undefined; });
    expect(asked).toContain((good as { id: string }).id);
    expect(asked).not.toContain(uid(0x98, 5));
    expect(asked).not.toContain(uid(0x98, 6));
  });
});

describe("Notion-Durchsicht: Zeilen und Plätze", () => {
  it("16: Zeilen einer nicht geteilten Datenbank gehen nicht verloren", async () => {
    const w = smallWorld(), LONE = uid(4, 70), DB = uid(2, 7), DS = uid(3, 7);
    const hidden = w.database(DB, DS, "Secret list", { parent: IDS.HOME, shared: false });
    w.pages.get(IDS.HOME)!.body.push({ t: "db", id: DB });
    w.row(hidden, uid(4, 71), "In export", { body: [{ t: "p", id: uid(0xb, 71), text: "From zip" }] });
    w.row(hidden, LONE, "Only shared", { inZip: false, body: [{ t: "p", id: uid(0xb, 70), text: "Lone body" }], values: { Note: { id: "nt", type: "rich_text", rich_text: rich("kept?") } } });
    const { store, run } = setup(w);
    const r = await run("full");
    expect([...store.blocks.values()].filter((b) => plain(b.text) === "In export")).toHaveLength(1);
    expect(texts(store, uid(4, 71))).toEqual(["From zip"]);
    expect(store.blocks.get(LONE)).toBeDefined();
    expect(texts(store, LONE)).toEqual(["Lone body"]);
    expect(r.state.warnings.join("\n")).toMatch(/“Only shared”.*database/);
  });
  it("16: wird einer Datenbank später die Freigabe entzogen, behalten ihre Zeilen Platz und Werte", async () => {
    const w = smallWorld();
    const { store, run } = setup(w);
    await run("full");
    const before = structuredClone(store.blocks.get(IDS.T1)!);
    expect(before.values).toBeDefined();
    const tasks = w.databases.get(IDS.TASKS)!;
    tasks.shared = false;
    w.pages.get(IDS.T1)!.inZip = false; w.pages.get(IDS.T2)!.inZip = false;
    await run("full");
    expect(store.blocks.get(IDS.T1)).toMatchObject({ parent: before.parent, values: before.values });
  });
  it("16: eine Zeile, die nur die Suche nennt, kommt trotzdem in ihre Datenbank", async () => {
    const { store, run } = setup(smallWorld());
    await run("full", (p, _q, a) => (p === `data_sources/${IDS.TASKS_DS}/query` ? { ...a, results: (a.results as J[]).slice(0, 1) } : undefined));
    expect(store.children("d:" + IDS.TASKS_DS).sort()).toEqual([IDS.T1, IDS.T2]);
  });
  it("40: eine Datenbank in einer Zeile bleibt in dieser Zeile", async () => {
    const w = smallWorld(), DB = uid(2, 0), DS = uid(3, 0);
    const inner = w.database(DB, DS, "Inner", { parent: IDS.T1, inline: true });
    w.row(inner, uid(4, 80), "Inner row");
    w.pages.get(IDS.T1)!.body.push({ t: "db", id: DB });
    const hybrid = setup(w);
    await hybrid.run("full");
    for (const store of [hybrid.store, (await apiImport(w)).store]) {
      expect(store.blocks.get(DB)!.parent).toBe("b:" + IDS.T1);
      expect(store.databases.get(DS)!.blockID).toBe(DB);
      expect(store.children("d:" + DS)).toEqual([uid(4, 80)]);
    }
  });
  it("41: nach dem Export verschobene Unterseite: es gilt der Ort in Notion", async () => {
    const w = smallWorld();
    const { store, run } = setup(w);
    const zip = openNotionExport(w.zip());
    // „Nested“ lag im Export unter Home; jetzt steht es in einem Toggle auf „Other tree“.
    const toggle = uid(0xb, 95);
    w.pages.get(IDS.HOME)!.body = w.pages.get(IDS.HOME)!.body.filter((b) => b.id !== uid(0xb, 3));
    w.pages.get(IDS.OTHER)!.body.push({ t: "toggle", id: toggle, text: "Moved here", children: [{ t: "sub", id: IDS.NESTED }] });
    w.pages.get(IDS.NESTED)!.inBlock = toggle;
    touch(w, IDS.HOME, "2026-11-02T08:00:00.000Z"); touch(w, IDS.OTHER, "2026-11-02T08:00:00.000Z");
    void run;
    await new HybridNotionImport(new NotionClient("x", w.transport(), nap), zip, storeHybridTarget(store), undefined, {}).run("full");
    expect(store.blocks.get(IDS.NESTED)!.parent).toBe("b:" + toggle);
  });
  it("42: Links in den Import behalten ihren Anker", async () => {
    const w = smallWorld(), L = uid(0xd, 9), block = uid(0xb, 10), hex = (s: string) => s.replaceAll("-", "");
    const href = `https://www.notion.so/${hex(IDS.SPEC)}?pvs=4#${hex(block)}`;
    w.pages.get(IDS.NOTES)!.body = [{ t: "raw", id: L, type: "paragraph", html: `<p id="${L}"><a href="${href}">x</a></p>`, body: { rich_text: [{ type: "text", plain_text: "x", href, text: { content: "x", link: { url: href } }, annotations: {} }] } }];
    const link = (store: WorkspaceStore) => (store.blocks.get(L)!.text as { m?: { link?: string } }[])[0]!.m!.link;
    const { store, run } = setup(w);
    await run("full");
    expect(link(store)).toBe(`based://page/${IDS.SPEC}#${block}`);
    expect(link((await apiImport(w)).store)).toBe(`based://page/${IDS.SPEC}#${block}`);
  });
});

// MARK: Eigenschaften und Filter, direkt über den Mapper

const DB = uid(2, 1), DS = uid(3, 1), DB2 = uid(2, 2), DS2 = uid(3, 2);
const source = (ds: string, db: string, properties: J): JSONValue => ({ object: "data_source", id: ds, parent: { type: "database_id", database_id: db }, title: rich("S"), properties: { Name: { id: "title", type: "title", title: {} }, ...properties } });
const row = (ds: string, id: string, title: string, properties: J = {}, o: J = {}): JSONValue => ({ object: "page", id, parent: { type: "data_source_id", data_source_id: ds }, created_time: "2026-01-05T09:30:00.000Z", properties: { Name: { id: "title", type: "title", title: rich(title) }, ...properties }, ...o });
function snapshot(properties: J, rows: JSONValue[], views: JSONValue[] = [], other: { properties: J; rows: JSONValue[] } = { properties: {}, rows: [] }): NotionSnapshot {
  const s = emptySnapshot();
  for (const [db, ds, p, r, v] of [[DB, DS, properties, rows, views], [DB2, DS2, other.properties, other.rows, []]] as const) {
    s.databases.set(db, { object: "database", id: db, title: rich("DB"), data_sources: [{ id: ds }] });
    s.dataSources.set(ds, source(ds, db, p));
    s.views.set(db, [...v]);
    s.rows.set(ds, r.map((x) => (x as { id: string }).id));
    for (const x of r) s.pages.set((x as { id: string }).id, x);
    s.roots.push({ database: db });
  }
  return s;
}
function imported(s: NotionSnapshot) {
  const b = new ImportBuilder({ createdBy: null });
  mapNotionSnapshot(s, b);
  const store = newStore();
  const report = commitImport(store, b);
  const db = store.databases.get(DS)!;
  return { store, report, db, prop: (name: string) => db.properties.find((p) => p.name === name)!, notes: [...b.notes, ...b.warnings].join("\n") };
}

describe("Notion-Durchsicht: Eigenschaften", () => {
  const user = (n: number) => ({ object: "user", id: uid(7, n), name: "P" + n });
  const mention = (n: number): JSONValue => ({ type: "mention", plain_text: `@P${n} `, mention: { type: "user", user: user(n) }, annotations: {} });

  it("17: gekürzte Titel, Texte und Personen werden vollständig nachgelesen", async () => {
    const w = smallWorld(), t = w.pages.get(IDS.T1)!;
    const tasks = w.databases.get(IDS.TASKS)!;
    tasks.properties.Text = { id: "tx", type: "rich_text", rich_text: {} };
    tasks.properties.Who = { id: "wh", type: "people", people: {} };
    const many = Array.from({ length: 30 }, (_, i) => i);
    const short = many.slice(0, 25);
    t.values = { Text: { id: "tx", type: "rich_text", rich_text: short.map(mention) }, Who: { id: "wh", type: "people", people: short.map(user) }, Name: { id: "title", type: "title", title: short.map(mention) } };
    const change: Change = (p) => {
      const m = p.match(/^pages\/(.+)\/properties\/(.+)$/);
      if (!m || m[1] !== IDS.T1) return undefined;
      const type = { tx: "rich_text", wh: "people", title: "title" }[m[2]!]!;
      return { object: "list", has_more: false, next_cursor: null, results: many.map((n) => ({ object: "property_item", type, [type]: type === "people" ? user(n) : mention(n) })) };
    };
    const { store } = await apiImport(w, change);
    const got = JSON.stringify(store.blocks.get(IDS.T1));
    expect(plain(store.blocks.get(IDS.T1)!.text)).toContain("@P29");
    expect(got.match(/@P29/g)!.length).toBeGreaterThanOrEqual(2);
    expect(got).toContain('"P29"');
  });
  it("18: Relation, die nur die Datenbank nennt", () => {
    const x = imported(snapshot({ Rel: { id: "rl", type: "relation", relation: { database_id: DB2 } } }, [row(DS, uid(4, 1), "A", { Rel: { id: "rl", type: "relation", relation: [{ id: uid(4, 9) }] } })], [], { properties: {}, rows: [row(DS2, uid(4, 9), "Z")] }));
    expect(x.prop("Rel")).toMatchObject({ type: "relation", relation: { databaseID: DS2 } });
    expect(x.store.blocks.get(uid(4, 1))!.values![x.prop("Rel").id]).toEqual({ relation: { _0: [uid(4, 9)] } });
  });
  it("19: Optionen, die nur in Zeilen stehen, kommen ins Schema", () => {
    const x = imported(snapshot({ State: { id: "st", type: "status", status: { options: [], groups: [] } }, Tags: { id: "tg", type: "multi_select", multi_select: { options: [] } } },
      [row(DS, uid(4, 1), "A", { State: { id: "st", type: "status", status: { id: "o9", name: "Late", color: "red" } }, Tags: { id: "tg", type: "multi_select", multi_select: [{ id: "t1", name: "New", color: "blue" }] } })]));
    expect(x.prop("State").options).toEqual([{ id: "o9", name: "Late", color: "red" }]);
    expect(x.prop("Tags").options).toMatchObject([{ id: "t1", name: "New" }]);
  });
  it("20: Rollup-Ziel nach ID, nicht nach einem wiederverwendeten Namen", () => {
    const rel = { id: "rl", type: "relation", relation: { data_source_id: DS2 } };
    const cfg = { relation_property_id: "rl", relation_property_name: "Rel", rollup_property_id: "p1", rollup_property_name: "Price", function: "sum" };
    const x = imported(snapshot({ Rel: rel, Sum: { id: "sm", type: "rollup", rollup: cfg } }, [], [], { properties: { "Old price": { id: "p1", type: "number", number: {} }, Price: { id: "p2", type: "number", number: {} } }, rows: [] }));
    const target = x.store.databases.get(DS2)!.properties.find((p) => p.name === "Old price")!;
    expect(x.prop("Sum").rollup!.targetPropertyID).toBe(target.id);
  });
  it("21: Verifikation bleibt als Text lesbar", () => {
    const v = (verification: JSONValue) => ({ Check: { id: "vf", type: "verification", verification } });
    const x = imported(snapshot({ Check: { id: "vf", type: "verification", verification: {} } }, [
      row(DS, uid(4, 1), "A", v({ state: "verified", verified_by: user(1), date: { start: "2026-01-01T00:00:00.000Z", end: "2026-04-01T00:00:00.000Z" } })),
      row(DS, uid(4, 2), "B", v({ state: "expired", verified_by: null, date: null })), row(DS, uid(4, 3), "C", v({ state: "unverified", verified_by: null, date: null })),
    ]));
    const text = (id: string) => plain((x.store.blocks.get(id)!.values?.[x.prop("Check").id] as { text: { _0: string } } | undefined)?.text._0);
    expect(x.prop("Check").type).toBe("text");
    expect(text(uid(4, 1))).toMatch(/^Verified by P1, 2026-01-01.*2026-04-01/);
    expect(text(uid(4, 2))).toBe("Expired");
    expect(text(uid(4, 3))).toBe("");
  });
  it("35: „Eindeutige Werte“ als Rollup: bleibt lebend, der Unterschied steht an der Spalte", () => {
    const x = imported(snapshot({ Rel: { id: "rl", type: "relation", relation: { data_source_id: DS2 } }, U: { id: "un", type: "rollup", rollup: { relation_property_id: "rl", rollup_property_id: "title", function: "show_unique" } } }, []));
    expect(x.prop("U")).toMatchObject({ type: "rollup", description: expect.stringMatching(/unique/i) as string });
  });
});

describe("Notion-Durchsicht: Filter zeigen nie weniger als in Notion", () => {
  const NOW = new Date(2026, 4, 13, 12); // Mittwoch, 13. Mai 2026
  const swift = (d: Date) => (d.getTime() - 978_307_200_000) / 1000;
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const plus = (d: Date, days: number, months = 0) => new Date(d.getFullYear(), d.getMonth() + months, d.getDate() + days, 12);
  const show = (x: ReturnType<typeof imported>, now = NOW) => {
    const v: DatabaseView = [...x.store.views.values()].find((y) => y.name === "F")!;
    const engine = new QueryEngine(x.store);
    engine.now = swift(now);
    return engine.run(v).rows.map((r) => plain(r.text) || titleOf(x.store, r.id));
  };
  const f = (filter: JSONValue, o: J = {}) => [view(20, "F", DS, { filter, ...o })];

  it("30/32: Grenzen „vor/in einer Woche/einem Monat“ laufen mit; genau, wo Based es kann, sonst weiter und gemeldet", () => {
    const offsets = [-40, -32, -31, -30, -29, -8, -7, -6, -2, -1, 0, 1, 2, 6, 7, 8, 9, 29, 30, 31, 32, 40];
    const bounds: [string, Date, (n: Date) => Date][] = [["one_week_ago", NOW, (n) => plus(n, -7)], ["one_week_from_now", NOW, (n) => plus(n, 7)], ["one_month_ago", NOW, (n) => plus(n, 0, -1)], ["one_month_from_now", NOW, (n) => plus(n, 0, 1)]];
    const ops: [string, (a: string, b: string) => boolean][] = [["before", (a, b) => a < b], ["on_or_before", (a, b) => a <= b], ["after", (a, b) => a > b], ["on_or_after", (a, b) => a >= b], ["equals", (a, b) => a === b]];
    const exact = new Set(["one_week_ago before", "one_month_ago before", "one_week_ago on_or_after", "one_month_ago on_or_after", "one_week_from_now after", "one_month_from_now after", "one_week_from_now on_or_before", "one_month_from_now on_or_before"]);
    // Import heute, angesehen heute und zwei Wochen später.
    for (const later of [NOW, plus(NOW, 14)]) {
      const days = offsets.map((n) => iso(plus(later, n)));
      const rows = days.map((d, i) => row(DS, uid(4, 100 + i), d, { Due: { id: "du", type: "date", date: { start: d } } }));
      for (const [name, , bound] of bounds) for (const [op, test] of ops) {
        const x = imported(snapshot({ Due: { id: "du", type: "date", date: {} } }, rows, f({ property: "Due", date: { [op]: name } })));
        const want = days.filter((d) => test(d, iso(bound(later)))), got = show(x, later);
        expect(got, `${op} ${name}`).toEqual(expect.arrayContaining(want));
        if (exact.has(`${name} ${op}`)) expect(got, `${op} ${name}`).toEqual(want);
        else {
          expect(got.length, `${op} ${name}`).toBeLessThan(days.length);
          expect(x.notes).toMatch(/View “F”: 1 filter condition.*more/);
        }
      }
    }
  });
  it("31: „diese Woche/dieser Monat“ verstecken nichts und stehen mit der Ansicht im Bericht", () => {
    const days = Array.from({ length: 31 }, (_, i) => iso(new Date(2026, 4, i + 1)));
    const rows = days.map((d, i) => row(DS, uid(4, 100 + i), d, { Due: { id: "du", type: "date", date: { start: d } } }));
    for (const [op, a, b] of [["this_week", "2026-05-10", "2026-05-17"], ["this_month", "2026-05-01", "2026-05-31"]] as const) {
      const x = imported(snapshot({ Due: { id: "du", type: "date", date: {} } }, rows, f({ property: "Due", date: { [op]: {} } })));
      expect(show(x)).toEqual(expect.arrayContaining(days.filter((d) => d >= a && d <= b)));
      expect(x.notes).toMatch(/View “F”: 1 filter condition/);
    }
  });
  it("28: nicht Übersetzbares in „und“ fällt weg, in „oder“ die ganze Gruppe", () => {
    const rows = ["a", "b"].map((n, i) => row(DS, uid(4, 1 + i), n, { Done: { id: "dn", type: "checkbox", checkbox: i === 0 } }));
    const done = { property: "Done", checkbox: { equals: true } }, odd = { property: "Done", checkbox: { sounds_like: "x" } };
    const props = { Done: { id: "dn", type: "checkbox", checkbox: {} } };
    expect(show(imported(snapshot(props, rows, f({ and: [done, odd] }))))).toEqual(["a"]);
    expect(show(imported(snapshot(props, rows, f({ or: [done, odd] }))))).toEqual(["a", "b"]);
    expect(show(imported(snapshot(props, rows, f({ and: [done, { or: [odd, done] }] }))))).toEqual(["a"]);
  });
  it("29: Rollup mit any/every/none", () => {
    const other = { properties: { Tag: { id: "tg", type: "select", select: { options: [{ id: "x", name: "Red" }, { id: "y", name: "Reddish" }] } } }, rows: [
      row(DS2, uid(5, 1), "r", { Tag: { id: "tg", type: "select", select: { id: "x", name: "Red" } } }), row(DS2, uid(5, 2), "s", { Tag: { id: "tg", type: "select", select: { id: "y", name: "Reddish" } } })] };
    const link = (...n: number[]) => ({ Rel: { id: "rl", type: "relation", relation: n.map((i) => ({ id: uid(5, i) })) } });
    const rows = [row(DS, uid(4, 1), "red", link(1)), row(DS, uid(4, 2), "both", link(1, 2)), row(DS, uid(4, 3), "reddish", link(2)), row(DS, uid(4, 4), "empty")];
    const props = { Rel: { id: "rl", type: "relation", relation: { data_source_id: DS2 } }, Roll: { id: "ro", type: "rollup", rollup: { relation_property_id: "rl", rollup_property_id: "tg", function: "show_original" } } };
    const go = (cond: JSONValue) => { const x = imported(snapshot(props, rows, f({ property: "Roll", rollup: cond }), other)); return { got: show(x), notes: x.notes }; };
    const any = go({ any: { select: { equals: "Red" } } });
    expect(any.got).toEqual(expect.arrayContaining(["red", "both"]));
    expect(any.got).not.toContain("empty");
    expect(any.notes).toMatch(/View “F”: 1 filter/);
    // Notion: jede Zeile, in der alle (oder keine) passen, auch die leere.
    for (const q of ["every", "none"]) {
      const r = go({ [q]: { select: { equals: "Red" } } });
      expect(r.got).toHaveLength(4);
      expect(r.notes).toMatch(/View “F”: 1 filter/);
    }
    expect(go({ any: { select: { is_not_empty: true } } }).got).toEqual(["red", "both", "reddish"]);
    expect(go({ none: { select: { is_not_empty: true } } }).got).toEqual(["empty"]);
  });
  it("33: „ich“ gibt es in Based-Filtern nicht: weggelassen und gemeldet", () => {
    const rows = [row(DS, uid(4, 1), "mine", { Who: { id: "wh", type: "people", people: [user1] } }), row(DS, uid(4, 2), "other", { Who: { id: "wh", type: "people", people: [] } })];
    const props = { Who: { id: "wh", type: "people", people: {} } };
    for (const v of ["me", ["me", user1.id]] as JSONValue[]) {
      const x = imported(snapshot(props, rows, f({ property: "Who", people: { contains: v } })));
      expect(show(x)).toEqual(["mine", "other"]);
      expect(x.notes).toMatch(/View “F”: 1 filter condition/);
    }
  });
  const user1 = { object: "user", id: uid(7, 1), name: "P1" };
  it("28: Bedingungen auf unbekannte Optionen und nicht importierte Relationen leeren die Ansicht nicht", () => {
    const x = imported(snapshot({ State: { id: "st", type: "select", select: { options: [{ id: "a", name: "A" }] } } }, [row(DS, uid(4, 1), "a")], f({ property: "State", select: { equals: "Gone" } })));
    expect(show(x)).toEqual(["a"]);
    expect(x.notes).toMatch(/View “F”: 1 filter condition/);
    const y = imported(snapshot({ Rel: { id: "rl", type: "relation", relation: { data_source_id: uid(3, 99) } } }, [row(DS, uid(4, 1), "a", { Rel: { id: "rl", type: "relation", relation: [{ id: uid(4, 99) }] } })], f({ property: "Rel", relation: { contains: uid(4, 99) } })));
    expect(show(y)).toEqual(["a"]);
    // Eine Option, die nur eine Zeile kennt, filtert richtig.
    const z = imported(snapshot({ State: { id: "st", type: "select", select: { options: [] } } }, [row(DS, uid(4, 1), "a", { State: { id: "st", type: "select", select: { id: "o", name: "Late" } } }), row(DS, uid(4, 2), "b")], f({ property: "State", select: { equals: "Late" } })));
    expect(show(z)).toEqual(["a"]);
  });
});

describe("Notion-Zuordnung: Werte und Rollups folgen der ID, nicht einem wiederverwendeten Namen", () => {
  const rel = { id: "rl", type: "relation", relation: { data_source_id: DS2 } };

  it("ein Wert mit unbekannter ID kommt nur in eine gleichnamige Spalte derselben Art; sonst steht er im Bericht", () => {
    const x = imported(snapshot({ Price: { id: "new", type: "number", number: {} } }, [
      row(DS, uid(4, 1), "a", { Price: { id: "old", type: "rich_text", rich_text: rich("cheap") } }), row(DS, uid(4, 2), "b", { Price: { id: "old", type: "number", number: 3 } }),
    ]));
    expect(x.store.blocks.get(uid(4, 1))!.values).toBeUndefined();
    expect(x.store.blocks.get(uid(4, 2))!.values).toEqual({ [x.prop("Price").id]: { number: { _0: 3 } } });
    expect(x.notes).toContain("“DB” / Price (1)");
  });
  it("führt die ID der Relation oder der Zielspalte ins Leere, bleiben die Werte aus Notion", () => {
    const target = { properties: { Cost: { id: "c2", type: "number", number: {} } }, rows: [] };
    const cfg = { relation_property_id: "rl", relation_property_name: "Rel", rollup_property_id: "c2", rollup_property_name: "Cost", function: "sum" };
    for (const stale of [{ relation_property_id: "gone" }, { rollup_property_id: "gone" }]) {
      const x = imported(snapshot({ Rel: rel, Sum: { id: "sm", type: "rollup", rollup: { ...cfg, ...stale } } },
        [row(DS, uid(4, 1), "a", { Sum: { id: "sm", type: "rollup", rollup: { type: "number", number: 12, function: "sum" } } })], [], target));
      expect(x.prop("Sum").type).toBe("number");
      expect(x.store.blocks.get(uid(4, 1))!.values![x.prop("Sum").id]).toEqual({ number: { _0: 12 } });
    }
    expect(imported(snapshot({ Rel: rel, Sum: { id: "sm", type: "rollup", rollup: cfg } }, [], [], target)).prop("Sum").type).toBe("rollup");
  });
});

describe("Notion-Zuordnung: Container und ihre Quellen", () => {
  it("eine verknüpfte Datenbank in einer Zeile filtert nach Erstell- und sortiert nach Bearbeitungszeit: beide Spalten gibt es, sonst verborgen", () => {
    const s = snapshot({}, [row(DS, uid(4, 1), "a")], [view(21, "Plain", DS)]);
    s.databases.set(LINKED, { object: "database", id: LINKED, is_inline: true, title: [], data_sources: [{ id: DS }] });
    s.children.set(uid(4, 1), [{ object: "block", id: LINKED, type: "child_database", child_database: { title: "" } }]);
    s.views.set(LINKED, [view(22, "Recent", DS, { filter: { timestamp: "created_time", created_time: { past_week: {} } }, sorts: [{ timestamp: "last_edited_time", direction: "descending" }] })]);
    const x = imported(s);
    const recent = [...x.store.views.values()].find((v) => v.name === "Recent")!, plainView = [...x.store.views.values()].find((v) => v.name === "Plain")!;
    const filtered = (recent.filter!.items[0] as { condition: { _0: { propertyID: string } } }).condition._0.propertyID;
    for (const [id, type] of [[filtered, "createdTime"], [recent.sorts![0]!.propertyID, "lastEditedTime"]] as const) {
      expect(x.db.properties.find((p) => p.id === id)?.type).toBe(type);
      expect(plainView.properties).toContainEqual({ id, visible: false });
    }
  });
  it("zwei Quellen, deren Container nicht lesbar ist oder eine nicht nennt: jede bekommt ihren Block", () => {
    const shown = (s: NotionSnapshot) => {
      const { store } = imported(s);
      return [DS, DS2].map((ds) => { const b = store.blocks.get(store.databases.get(ds)!.blockID)!; return [b.id, b.props?.databaseID, viewsOf(store, b.id).map((v) => v.databaseID)] as const; });
    };
    const orphans = snapshot({}, [row(DS, uid(4, 1), "a")], [], { properties: {}, rows: [row(DS2, uid(4, 9), "z")] });
    orphans.databases.clear(); orphans.roots = []; orphans.views.clear();
    orphans.dataSources.set(DS2, source(DS2, DB, {}));
    const unnamed = snapshot({}, [row(DS, uid(4, 1), "a")], [], { properties: {}, rows: [row(DS2, uid(4, 9), "z")] });
    unnamed.databases.delete(DB2); unnamed.roots = [{ database: DB }];
    unnamed.dataSources.set(DS2, source(DS2, DB, {}));
    for (const s of [orphans, unnamed]) {
      const [a, b] = shown(s);
      expect(a).toEqual([DB, DS, [DS]]);
      expect(b![0]).not.toBe(DB);
      expect(b!.slice(1)).toEqual([DS2, [DS2]]);
    }
  });
  it("andere Reihenfolge oder eine fehlende Quelle beim erneuten Import: jede Quelle bleibt in ihrem Block, mit ihren Ansichten", () => {
    const DS3 = uid(3, 3);
    const run = (store: WorkspaceStore, order: string[]) => {
      const s = emptySnapshot();
      s.databases.set(DB, { object: "database", id: DB, title: rich("DB"), data_sources: order.map((id) => ({ id })) });
      s.roots.push({ database: DB });
      for (const ds of order) { s.dataSources.set(ds, source(ds, DB, {})); s.rows.set(ds, []); }
      return commitHybridStructure(store, hybridStructureToWire(planHybridStructure(s, undefined, new Map())));
    };
    const state = (store: WorkspaceStore, ds: string) => { const b = store.databases.get(ds)!.blockID; return [b, store.blocks.get(b)!.props?.databaseID, viewsOf(store, b).map((v) => [v.id, v.name, v.databaseID, v.blockID])]; };
    for (const again of [[DS2, DS], [DS2], [DS3, DS, DS2]]) {
      const store = newStore();
      run(store, [DS, DS2]);
      for (const ds of [DS, DS2]) updateView(store, viewsOf(store, store.databases.get(ds)!.blockID)[0]!.id, (v) => { v.name = "Mine " + ds; });
      const before = [DS, DS2].map((ds) => state(store, ds));
      expect(before[0]![0]).toBe(DB);
      run(store, again);
      expect([DS, DS2].map((ds) => state(store, ds))).toEqual(before);
      if (again.includes(DS3)) expect(state(store, DS3).slice(1)).toMatchObject([DS3, [[expect.any(String), "Table", DS3, store.databases.get(DS3)!.blockID]]]);
    }
  });
});

describe("Notion-Zuordnung: verknüpfte Datenbanken", () => {
  it("Filter auf eine Relation, deren Ziel nicht geteilt ist: die Spalte ist Text, der Filter fällt weg und steht im Bericht", async () => {
    for (const shared of [true, false]) {
      const w = withLinked([view(1, "Ada", IDS.TASKS_DS, { filter: { property: "ow", relation: { contains: IDS.ADA } } })], IDS.NOTES);
      w.databases.get(IDS.PEOPLE)!.shared = shared;
      const { store, run } = setup(w);
      const r = await run("full");
      const owner = store.databases.get(IDS.TASKS_DS)!.properties.find((p) => p.name === "Owner")!;
      expect(owner.type).toBe(shared ? "relation" : "text");
      const [v] = viewsOf(store, LINKED);
      expect(new QueryEngine(store).run(v!).rows.map((x) => x.id)).toEqual(shared ? [IDS.T1] : [IDS.T1, IDS.T2]);
      expect(r.state.warnings.some((x) => /View “Ada”: 1 filter condition/.test(x))).toBe(!shared);
    }
  });
  it("ist keine ihrer Quellen geteilt, steht sie im Bericht", async () => {
    const { run } = setup(withLinked([view(1, "A", uid(3, 9))]));
    const r = await run("full");
    expect(kindsOf(r)).toEqual(["linkedViews"]);
    expect(r.state.warnings.join("\n")).toMatch(/views of 1 database that isn't shared/);
  });
  it("Umweg über die Quelle: ein Serverfehler bei einer Ansicht steht im Bericht, auch wenn die anderen ankamen", async () => {
    const w = withLinked([view(1, "A", IDS.TASKS_DS), view(2, "B", IDS.TASKS_DS)]);
    w.viewsByLinkedContainer = false;
    const { store, run } = setup(w);
    const r = await run("full", (p) => (p === "views/" + uid(0x98, 2) ? 502 : undefined));
    expect(viewsOf(store, LINKED).map((v) => v.name)).toEqual(["A"]);
    expect(r.state.warnings.join("\n")).toMatch(/couldn't return all views of database/);
  });
});

describe("Notion-Zuordnung: Formeln und feste Werte", () => {
  const num = (id: string, n: number): JSONValue => ({ id, type: "number", number: n });
  const formula = (id: string, expression: string): JSONValue => ({ id, type: "formula", formula: { expression } });
  const result = (id: string, r: J, kind = "formula"): JSONValue => ({ id, type: kind, [kind]: r });
  const at = (x: ReturnType<typeof imported>, id: string, name: string) => x.store.blocks.get(id)!.values?.[x.prop(name).id];

  it("Klammern, Anführungszeichen und Rückstriche in Spaltennamen und Texten machen eine Formel nicht zum festen Wert", () => {
    const names = new Map([["a", "Price (USD)"], ["b", 'C:\\ "x"\\']]);
    const ref = (id: string) => `{{notion:block_property:${id}:x}}`;
    expect(convertNotionFormula('prop("Price (USD)") * 2', names)).toBe('prop("Price (USD)") * 2');
    expect(convertNotionFormula(`${ref("a")} + " net (approx)"`, names)).toBe('prop("Price (USD)") + " net (approx)"');
    expect(convertNotionFormula(`prop("Price (USD)") + unknownThing(1)`, names)).toBeUndefined();
    const x = imported(snapshot({ [names.get("a")!]: { id: "a", type: "number", number: {} }, [names.get("b")!]: { id: "b", type: "number", number: {} }, F: formula("f", `${ref("a")} + ${ref("b")}`) },
      [row(DS, uid(4, 1), "A", { [names.get("a")!]: num("a", 2), [names.get("b")!]: num("b", 3) })]));
    expect(new QueryEngine(x.store).valueById(uid(4, 1), x.prop("F").id)).toEqual({ t: "number", v: 5 });
  });
  it("nennt eine Formel eine Spalte, die fehlt oder hier nur Text ist, bleibt der Wert aus Notion", () => {
    const x = imported(snapshot({
      Rel: { id: "rl", type: "relation", relation: { data_source_id: uid(3, 99) } }, Roll: { id: "ro", type: "rollup", rollup: { relation_property_id: "rl", rollup_property_id: "zz", function: "show_original" } }, Price: { id: "pr", type: "number", number: {} },
      Gone: formula("f1", 'prop("Deleted") + 1'), Linked: formula("f2", 'length(prop("Rel"))'), Rolled: formula("f3", 'length(prop("Roll"))'), Fine: formula("f4", 'prop("price") + 1'),
    }, [row(DS, uid(4, 1), "A", { Price: num("pr", 1), Gone: result("f1", { type: "number", number: 7 }), Linked: result("f2", { type: "number", number: 3 }), Rolled: result("f3", { type: "number", number: 4 }), Fine: result("f4", { type: "number", number: 2 }) })]));
    expect(["Gone", "Linked", "Rolled", "Fine"].map((n) => x.prop(n).type)).toEqual(["number", "number", "number", "formula"]);
    expect(["Gone", "Linked", "Rolled"].map((n) => at(x, uid(4, 1), n))).toEqual([7, 3, 4].map((n) => ({ number: { _0: n } })));
    expect(x.prop("Gone").description).toContain('prop("Deleted") + 1');
  });
  it("ergibt eine Formel mal eine Zahl, mal Text, ist die Spalte Text, in jeder Reihenfolge; ein leeres Ergebnis bleibt leer", () => {
    const go = (...r: J[]) => imported(snapshot({ F: formula("f", "unknownThing(1)") }, r.map((v, i) => row(DS, uid(4, 1 + i), "r" + i, { F: result("f", v) }))));
    const n: J = { type: "number", number: 5 }, t: J = { type: "string", string: "late" }, none: J = { type: "string", string: "" };
    for (const rows of [[n, t], [t, n]]) {
      const x = go(...rows);
      expect(x.prop("F").type).toBe("text");
      expect(rows.map((_, i) => at(x, uid(4, 1 + i), "F"))).toEqual(rows.map((v) => ({ text: { _0: v === n ? "5" : "late" } })));
    }
    expect(go(none, n).prop("F").type).toBe("number");
    const b = go({ type: "boolean", boolean: false }, { type: "boolean", boolean: null });
    expect(b.prop("F").type).toBe("checkbox");
    expect([at(b, uid(4, 1), "F"), at(b, uid(4, 2), "F")]).toEqual([{ checkbox: { _0: false } }, undefined]);
  });
  it("ein Rollup mit festen Werten behält Dateien, Personen und Orte; was Notion nicht oder gekürzt nennt, steht im Bericht", () => {
    const roll = (r: J) => ({ Roll: result("ro", r, "rollup") });
    const array: JSONValue[] = [{ type: "files", files: [{ name: "plan.pdf", type: "external", external: { url: "https://example.com/plan.pdf" } }] }, { type: "created_by", created_by: { object: "user", id: uid(7, 1), name: "Kim" } }, { type: "place", place: { name: "Vienna", lat: 48.2, lon: 16.4 } }];
    const many = Array.from({ length: 25 }, (_, i): JSONValue => ({ type: "number", number: i }));
    const x = imported(snapshot({ Roll: { id: "ro", type: "rollup", rollup: { function: "show_original" } } }, [
      row(DS, uid(4, 1), "A", roll({ type: "array", array })), row(DS, uid(4, 2), "B", roll({ type: "unsupported", unsupported: {} })), row(DS, uid(4, 3), "C", roll({ type: "array", array: [] })), row(DS, uid(4, 4), "D", roll({ type: "array", array: many }))]));
    expect(at(x, uid(4, 1), "Roll")).toEqual({ text: { _0: "plan.pdf, Kim, Vienna" } });
    expect(x.notes).toMatch(/“S” \/ Roll \(2\): Notion didn't return the complete result/);
  });
  it("Statusgruppen ohne Kennung bekommen bei jedem Import dieselbe", () => {
    const go = () => imported(snapshot({ State: { id: "st", type: "status", status: { options: [{ id: "o", name: "Open" }], groups: [{ name: "To-do", option_ids: ["o"] }] } } }, [])).prop("State").statusGroups;
    expect(go()).toMatchObject([{ name: "To-do", optionIDs: ["o"] }]);
    expect(go()).toEqual(go());
  });
});

describe("Notion-Zuordnung: Ansichten sagen, was in Based anders ist", () => {
  const status = { id: "st", type: "status", status: { options: [{ id: "d", name: "Done" }, { id: "o", name: "Open" }, { id: "w", name: "Doing" }], groups: [{ id: "g1", name: "To-do", option_ids: ["o"] }, { id: "g2", name: "In progress", option_ids: ["w"] }, { id: "g3", name: "Complete", option_ids: ["d"] }] } };
  const props = { State: status, Cost: { id: "co", type: "number", number: {} }, Due: { id: "du", type: "date", date: {} } };
  const rows = [10, 25].map((n, i) => row(DS, uid(4, 1 + i), "r" + n, { Cost: { id: "co", type: "number", number: n }, State: { id: "st", type: "status", status: { id: "o", name: "Open" } } }));
  const go = (o: J) => {
    const x = imported(snapshot(props, rows, [view(20, "F", DS, o)])), v = [...x.store.views.values()].find((y) => y.name === "F")!;
    return { x, v, points: () => chartPoints(new QueryEngine(x.store), new QueryEngine(x.store).run(v).rows, x.db, v.chart!).map((p) => p.value) };
  };
  const table = (o: J): J => ({ configuration: { type: "table", ...o } });

  it("Sortierung, Gruppen und Kalender nach einer Spalte, die es nicht gibt", () => {
    const s = go({ sorts: [{ property: "gone", direction: "ascending" }, { property: "co", direction: "descending" }, { timestamp: "opened_time", direction: "ascending" }] });
    expect(s.v.sorts).toEqual([{ propertyID: s.x.prop("Cost").id, ascending: false }]);
    expect(s.x.notes).toMatch(/View “F”: the property for a sort isn't in the database/);
    expect(s.x.db.properties.some((p) => p.type === "lastEditedTime")).toBe(false);
    expect(go(table({ group_by: { type: "relation", property_id: "gone" } })).x.notes).toMatch(/property for its groups/);
    expect(go({ type: "calendar", configuration: { type: "calendar", date_property_id: "gone" } }).x.notes).toMatch(/property for its dates/);
    expect(go({ sorts: [{ property: "co", direction: "descending" }] }).x.notes).not.toMatch(/View “F”/);
  });
  it("nach Statusgruppen gruppiert: die Optionen folgen den Gruppen; Bereiche und umgekehrte Datumsgruppen stehen im Bericht", () => {
    const s = go({ type: "board", configuration: { type: "board", group_by: { type: "status", property_id: "st", group_by: "group", sort: { type: "manual" } } } });
    expect(s.v.groupBy!.groupOrder).toEqual(["", "o", "w", "d"]);
    expect(s.x.notes).toMatch(/grouped by the groups of “State”/);
    expect(go(table({ group_by: { type: "number", property_id: "co", range_start: 0, range_end: 100, range_size: 10 } })).x.notes).toMatch(/“Cost” is grouped into ranges/);
    expect(go(table({ group_by: { type: "date", property_id: "du", group_by: "month", sort: { type: "descending" } } })).x.notes).toMatch(/descending order/);
    expect(go(table({ group_by: { type: "status", property_id: "st", group_by: "option" } })).x.notes).not.toMatch(/View “F”/);
  });
  it("Diagramme: eine Zählung mit Spalte zählt alle Zeilen, rohe Werte bleiben, unbekannte Berechnungen stehen im Bericht", () => {
    const chart = (o: J) => go({ type: "chart", configuration: { type: "chart", chart_type: "column", ...o } });
    const x_axis = { property_id: "st" };
    expect(chart({ x_axis, y_axis: { aggregator: "count", property_id: "title" } }).points()).toEqual([2]);
    const unique = chart({ x_axis, y_axis: { aggregator: "unique", property_id: "st" }, stack_by: { property_id: "st" }, sort: "y_ascending" });
    expect(unique.points()).toEqual([2]);
    expect(unique.x.notes).toMatch(/shows “unique” in Notion.*\n.*split into series.*\n.*other way round/);
    expect(chart({ x_axis_property_id: "title", y_axis_property_id: "co" }).points()).toEqual([10, 25]);
    expect(chart({ x_axis, y_axis: { aggregator: "sum", property_id: "gone" } }).x.notes).toMatch(/property for its values/);
    const sum = chart({ x_axis, y_axis: { aggregator: "sum", property_id: "co" } });
    expect(sum.points()).toEqual([35]);
    expect(sum.x.notes).not.toMatch(/View “F”/);
  });
  it("unbekannte Ansichtsart und ein Filter nur für Unteraufgaben", () => {
    const odd = go({ type: "whiteboard" });
    expect(odd.v.type).toBe("table");
    expect(odd.x.notes).toMatch(/“F” is a whiteboard view in Notion/);
    const filter = { property: "co", number: { greater_than: 12 } };
    expect(go({ filter, ...table({ subtasks: { property_id: "rl", filter_scope: "parents" } }) }).x.notes).toMatch(/only applies to parent items/);
    expect(go({ filter, ...table({ subtasks: { property_id: "rl", filter_scope: "parents_and_subitems" } }) }).x.notes).not.toMatch(/only applies/);
  });
  it("„oder“ bleibt „oder“, auch neben einem leeren „and“; ein unbekannter Zeitstempel fällt weg", () => {
    const cost = (n: number) => ({ property: "co", number: { equals: n } });
    const s = go({ filter: { and: null, or: [cost(10), cost(25)] } });
    expect(new QueryEngine(s.x.store).run(s.v).rows).toHaveLength(2);
    const t = go({ filter: { timestamp: "opened_time", opened_time: { before: "2020-01-01" } } });
    expect(new QueryEngine(t.x.store).run(t.v).rows).toHaveLength(2);
    expect(t.x.notes).toMatch(/View “F”: 1 filter condition/);
  });
  it("verknüpfte Ansicht, die ein Rollup nach einer Person filtert: der Name wird geholt, der Filter bleibt", async () => {
    const KIM = uid(7, 1);
    const w = withLinked([view(1, "Kim", IDS.TASKS_DS, { filter: { property: "ro", rollup: { any: { people: { contains: KIM } } } } })]);
    w.databases.get(IDS.TASKS)!.properties.Roll = { id: "ro", type: "rollup", rollup: { relation_property_id: "ow", rollup_property_id: "zz", function: "show_original" } };
    const { store, run } = setup(w);
    await run("full", (p) => (p === "users" ? { object: "list", results: [{ object: "user", id: KIM, name: "Kim" }], has_more: false, next_cursor: null } : undefined));
    expect(viewsOf(store, LINKED)[0]!.filter!.items).toMatchObject([{ condition: { _0: { op: "contains", value: { text: { _0: "Kim" } } } } }]);
  });
});

describe("Erneuter Import, bei dem etwas nicht ankommt", () => {
  const ownRow = (store: WorkspaceStore) => addRow(store, IDS.TASKS_DS, { title: "Own row" });
  const rowTitles = (store: WorkspaceStore) => store.children("d:" + IDS.TASKS_DS).map((id) => titleOf(store, id));
  const good = async () => { const w = smallWorld(), { store } = await apiImport(w, undefined, [IDS.HOME]); ownRow(store); return { w, store }; };

  it("bricht die Leitung an beliebiger Stelle ab, endet der Import mit einem Fehler und schreibt nichts", async () => {
    /** Nach `left` gelesenen Antworten ist die Leitung tot. Aufräumen bei Notion (DELETE) zählt nicht mit. */
    const cut = (w: World, left = Infinity) => { let reads = 0; return { reads: () => reads, transport: { send: async (method: string, ...rest: [string, Record<string, string>, string?]) => { if (method !== "DELETE" && ++reads > left) throw new TypeError("network down"); return w.transport().send(method, ...rest); } } as NotionTransport }; };
    const again = (store: WorkspaceStore, transport: NotionTransport) => new NotionWorkspaceImport("secret_x", transport, { client: nap }).run([IDS.HOME], store, undefined);
    const probe = await good(), whole = cut(probe.w);
    await again(probe.store, whole.transport);
    expect(rowTitles(probe.store)).toContain("Own row");
    for (let after = 0; after < whole.reads(); after += 1) {
      const { w, store } = await good();
      const was = JSON.stringify([...store.blocks.values()]);
      await expect(again(store, cut(w, after).transport), `nach ${after}`).rejects.toThrow("network down");
      expect(JSON.stringify([...store.blocks.values()])).toBe(was);
    }
    // Eine Anmeldeseite im WLAN antwortet mit 200 und HTML, ein gestörter Server mit 502.
    const { w, store } = await good();
    await expect(apiImport(w, (p) => (p.startsWith("databases/") ? "<html>Sign in</html>" : undefined), [IDS.HOME], store)).rejects.toThrow(/unreadable/);
    w.broken.add("databases/");
    await expect(apiImport(w, undefined, [IDS.HOME], store)).rejects.toThrow(/502/);
    expect(store.blocks.get(IDS.TASKS)!.props?.databaseID).toBe(IDS.TASKS_DS);
  });

  it("ist nur der Server einer Datei nicht erreichbar, fehlt die Datei mit einem Hinweis, der Rest kommt an", async () => {
    const w = smallWorld(), inner = w.transport();
    const image = { object: "block", id: "99999999-0000-4000-8000-000000000009", type: "image", has_children: false, image: { type: "file", file: { url: "https://files.example.com/a/plan.png?X-Amz-Signature=x" }, caption: [] } };
    const run = (alive: boolean) => { const store = newStore(); return { store, done: new NotionWorkspaceImport("secret_x", { send: async (method, url, headers, body) => {
      if (url.includes("files.example.com") || (!alive && url.endsWith("/users/me"))) throw new TypeError("Failed to fetch");
      const r = await inner.send(method, url, headers, body);
      if (!url.includes(`/blocks/${IDS.HOME}/children`)) return r;
      const list = JSON.parse(new TextDecoder().decode(r.body)) as { results: unknown[] };
      return { ...r, body: enc.encode(JSON.stringify({ ...list, results: [...list.results, image] })) };
    } }, { client: nap }).run([IDS.HOME], store, undefined) }; };
    const ok = run(true), report = await ok.done;
    expect(report.warnings.join("\n")).toContain("couldn't be reached");
    expect(rowTitles(ok.store)).toHaveLength(2);
    await expect(run(false).done).rejects.toThrow("Failed to fetch");
  });

  it("ist eine Datenbank nicht mehr geteilt, bleibt sie mit ihren Zeilen stehen", async () => {
    const { w, store } = await good();
    w.databases.get(IDS.TASKS)!.shared = false;
    const { report } = await apiImport(w, undefined, [IDS.HOME], store);
    expect(report.warnings.join("\n")).toMatch(/couldn't be read/);
    expect(store.blocks.get(IDS.TASKS)!.props?.databaseID).toBe(IDS.TASKS_DS);
    expect(rowTitles(store)).toEqual(expect.arrayContaining(["Write docs", "Plan", "Own row"]));
  });

  it("die ID einer Datenbank als Ziel: Notion lehnt sie als Seite mit 400 ab, gelesen wird sie trotzdem", async () => {
    const w = smallWorld(), inner = w.transport();
    const refuse: NotionTransport = { send: async (method, url, headers, body) => (url.includes(`/pages/${IDS.TASKS}`)
      ? { status: 400, headers: {}, body: enc.encode(JSON.stringify({ code: "validation_error", message: "is a database, not a page" })) } : inner.send(method, url, headers, body)) };
    const store = newStore();
    await new NotionWorkspaceImport("secret_x", refuse, { client: nap }).run([IDS.TASKS], store, undefined);
    expect(rowTitles(store)).toHaveLength(2);
  });
});
