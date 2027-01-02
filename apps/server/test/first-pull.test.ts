// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Erster Abgleich eines neuen Geräts: Gliederung und offene Seite kommen vor dem Rest (`GET /sync/v2/first`). Alte App
// mit neuem Server, neue App mit altem Server und ein Abbruch mittendrin enden beim gleichen Stand wie immer.
import { afterEach, describe, expect, it } from "vitest";
import { createDatabase, createPage, deleteForever, keyOf, recordKey, WorkspaceStore, type WireRecord } from "@based/core";
import { PULLED_KEY, SqlitePersistence, SyncClient, type SyncClientOptions } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { get, startApp, TOKEN } from "./helpers.js";

let apps: { close(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(apps.map((a) => a.close()));
  apps = [];
});

const block = (id: string, type: string, parent: string, sk = "a0", props?: object): WireRecord => ({ kind: "block", data: { id, type, parent, sk, text: `text of ${id}`, createdAt: 0, updatedAt: 0, ...(props ? { props } : {}) } } as WireRecord);

/** 12 000 lose Blöcke auf einer alten Seite, danach (am Ende des Logs) die Seite, die jemand öffnen will. */
async function start(filler = 12_000) {
  const app = await startApp({ firstPull: true });
  apps.push(app);
  const store = app.sync.store;
  const put = (records: WireRecord[]) => store.transact("Seed", (tx) => { for (const r of records) tx.put(r); }, { undoable: false });
  put([block("old", "page", "w", "a0")]);
  for (let i = 0; i < filler; i += 4000) put(Array.from({ length: Math.min(4000, filler - i) }, (_, n) => block(`fill-${i + n}`, "text", "b:old", "a" + String(i + n).padStart(6, "0"))));
  store.transact("Name", (tx) => tx.put({ kind: "workspace", data: { ...store.workspace, name: "Seed" } } as WireRecord), { undoable: false });
  const db = createDatabase(store, { parent: "w", title: "Tasks", sampleRows: 0 });
  put([block("row", "page", `d:${db.databaseID}`), block("row-text", "text", "b:row")]);
  put([block("top", "page", "w", "a1"), block("toggle", "toggle", "b:top"), block("open", "page", "b:toggle"), block("line", "text", "b:open", "a0"), block("inner", "text", "b:line"), block("child", "page", "b:open", "a1"), block("child-text", "text", "b:child")]);
  return { app, store, db, put };
}

const ids = (records: WireRecord[]) => records.map((r) => r.data.id);
const first = async (url: string, page?: string) => ((await get(`${url}/sync/v2/first${page ? `?page=${page}` : ""}`)).body as { records: WireRecord[] }).records;

function device(url: string, opts: Partial<SyncClientOptions> = {}, file = openNodeDatabase()) {
  const persistence = new SqlitePersistence(file);
  const store = new WorkspaceStore({ persistence, node: "phone", propertyRecords: true });
  const calls: string[] = [];
  const inner = opts.fetch ?? fetch;
  const client = new SyncClient(store, persistence, { baseURL: url, token: TOKEN, ...opts, fetch: (input, init) => { calls.push(String(input).slice(url.length)); return inner(input, init); } });
  return { store, persistence, client, calls, file };
}
/** Records, die sich zwischen Gerät und Server unterscheiden. */
function differences(a: WorkspaceStore, b: WorkspaceStore): string[] {
  const of = (store: WorkspaceStore) => new Map(store.allRecords().map((r) => [recordKey(r), JSON.stringify(Object.entries(r.data).sort(([x], [y]) => (x < y ? -1 : 1)))]));
  const x = of(a), y = of(b);
  return [...new Set([...x.keys(), ...y.keys()])].filter((k) => x.get(k) !== y.get(k));
}

describe("Erster Abgleich: zuerst Gliederung und offene Seite", () => {
  it("die Gliederung nennt alle Seiten samt dem, worin sie liegen, aber weder Zeilen noch Text", async () => {
    const { app, db } = await start(10);
    const got = ids(await first(app.url));
    expect(got).toEqual(expect.arrayContaining(["old", "top", "toggle", "open", "child", db.databaseID, db.blockID]));
    for (const id of ["row", "row-text", "fill-0", "line", "child-text"]) expect(got).not.toContain(id);
    expect(got.indexOf("top")).toBeLessThan(got.indexOf("toggle"));
    expect(got.indexOf("toggle")).toBeLessThan(got.indexOf("open"));
    expect(new Set(got).size).toBe(got.length);
  });

  it("eine Seite kommt ganz, mit allem darüber; Unterseiten nur mit Titel; Unbekanntes ergibt nichts", async () => {
    const { app, db } = await start(10);
    const open = ids(await first(app.url, "open"));
    expect(open).toEqual(expect.arrayContaining(["top", "toggle", "open", "line", "inner", "child"]));
    expect(open).not.toContain("child-text");
    expect(open).not.toContain("old");
    const row = ids(await first(app.url, "row"));
    expect(row).toEqual(expect.arrayContaining([db.blockID, db.databaseID, "row", "row-text"]));
    expect(ids(await first(app.url, db.blockID))).toEqual(expect.arrayContaining([db.databaseID, "row"]));
    expect(await first(app.url, "nothing")).toEqual([]);
  });

  it("der unberührte Standard-Workspace des Servers kommt nicht mit (der `pull` nennt ihn auch nicht)", async () => {
    const app = await startApp({ firstPull: true });
    apps.push(app);
    expect(await first(app.url)).toEqual([]);
  });

  it("eine verspätete Antwort holt nichts zurück, was inzwischen gelöscht ist", async () => {
    const { app, store, put } = await start();
    let release = () => {}, released = false, lateApplied = false;
    const gate = new Promise<void>((done) => { release = () => { released = true; done(); }; });
    const d = device(app.url, {
      openPage: () => undefined,
      fetch: async (input, init) => {
        const url = String(input);
        if (url.includes("page=open")) {
          const reply = await fetch(input, init); // Stand von vor der Löschung
          store.transact("Delete", (tx) => tx.remove(keyOf("block", "inner")), { undoable: false });
          put(Array.from({ length: 11_000 }, (_, n) => block(`more-${n}`, "text", "b:old", "b" + String(n).padStart(6, "0"))));
          await gate;
          return reply;
        }
        if (url.includes("limit=5000") && url.includes("after=1&")) {
          d.client.want("open");
          await new Promise((r) => setTimeout(r, 1000));
        } else if (released) await new Promise((r) => setTimeout(r, 300)); // die Runde läuft noch, während die Antwort ankommt
        return fetch(input, init);
      },
    });
    const apply = d.store.applyRemote.bind(d.store);
    d.store.applyRemote = (records, removed, stamps) => {
      if (released && records.some((r) => r.data.id === "line")) lateApplied = true;
      const result = apply(records, removed, stamps);
      if (removed?.includes("block:inner")) release();
      return result;
    };
    await d.client.syncOnce();
    expect(lateApplied).toBe(true);
    expect(d.store.blocks.has("inner")).toBe(false);
    expect(differences(d.store, store)).toEqual([]);
  }, 20_000);

  it("nennt auch Echtzeit-Text, der noch nicht als Record steht", async () => {
    const { app } = await start(10);
    const { sync } = app, live = sync.beforeReply;
    sync.beforeReply = () => { live?.(); sync.store.transact("Live", (tx) => tx.update("line", (b) => { b.text = "just typed"; }), { undoable: false }); };
    expect((await first(app.url, "open")).find((r) => r.data.id === "line")!.data).toMatchObject({ text: "just typed" });
  });

  it("ohne den Schalter bietet der Server es nicht an, und ein Gerät fragt nicht danach", async () => {
    const app = await startApp();
    apps.push(app);
    expect((await get(`${app.url}/sync/v2/info`)).body!.sync).not.toHaveProperty("first");
    expect((await get(`${app.url}/sync/v2/first`)).status).toBe(404);
    const d = device(app.url, { openPage: () => "open", firstMissing: -1 });
    await d.client.syncOnce();
    expect(d.calls.some((c) => c.includes("/first"))).toBe(false);
  });

  it("nur für Geräte des Besitzers", async () => {
    const { app } = await start(10);
    expect((await fetch(`${app.url}/sync/v2/first`)).status).toBe(401);
    // Ein Gast bekommt es nicht angekündigt und nicht beantwortet
    const { token } = app.share.acceptInvite(app.share.createLink("invite", "top", "edit", { kind: "owner" }).secret!, "Bob");
    const guest = { Authorization: `Bearer ${token}` };
    expect((await get(`${app.url}/sync/v2/info`)).body!.sync).toMatchObject({ first: true });
    expect((await get(`${app.url}/sync/v2/info`, guest)).body!.sync).not.toHaveProperty("first");
    expect((await get(`${app.url}/sync/v2/first`, guest)).status).toBe(403);
  });

  it("die offene Seite ist da, bevor der Rest geholt wird; am Ende fehlt nichts", async () => {
    const { app, store } = await start();
    let seen: boolean[] | undefined;
    const d = device(app.url, {
      openPage: () => "open",
      fetch: (input, init) => {
        if (String(input).includes("limit=5000")) seen ??= ["open", "line", "inner", "child"].map((id) => d.store.blocks.has(id));
        return fetch(input, init);
      },
    });
    await d.client.syncOnce();
    expect(seen).toEqual([true, true, true, true]);
    expect(differences(d.store, store)).toEqual([]);
    // Nichts davon gilt als eigene Änderung, und die nächste Runde beginnt nicht von vorn.
    d.calls.length = 0;
    expect(await d.client.syncOnce()).toMatchObject({ pushed: 0, received: 0 });
    expect(d.calls.some((c) => c.includes("/first"))).toBe(false);
  });

  it("eine Seite, die erst während des Abgleichs geöffnet wird, wird vorgezogen", async () => {
    const { app } = await start(14_000);
    let had: boolean | undefined;
    const d = device(app.url, {
      openPage: () => undefined,
      fetch: async (input, init) => {
        const url = String(input);
        if (url.includes("limit=5000") && url.includes("after=1&")) {
          d.client.want("open");
          await new Promise((r) => setTimeout(r, 300));
          had = d.store.blocks.has("line");
        }
        return fetch(input, init);
      },
    });
    await d.client.syncOnce();
    expect(had).toBe(true);
    d.calls.length = 0;
    d.client.want("old"); // danach nicht mehr nötig
    expect(d.calls).toEqual([]);
  });

  it("bricht die Leitung nach der Gliederung, weiß das Gerät auch nach einem Neustart, welchen Seiten der Text fehlt", async () => {
    const { app, put } = await start();
    put([{ kind: "block", data: { ...block("empty", "page", "w", "a2").data, text: "" } } as WireRecord]);
    let cut = true, told = 0;
    const file = openNodeDatabase();
    const slow: Partial<SyncClientOptions> = {
      openPage: () => "open",
      onArriving: () => { told++; },
      fetch: (input, init) => (cut && String(input).includes("limit=5000") && !String(input).includes("after=0") ? Promise.reject(new TypeError("fetch failed")) : fetch(input, init)),
    };
    const a = device(app.url, slow, file);
    put([block("before", "page", "w", "a3")]);
    a.store.transact("Mine", (tx) => tx.put(block("was-here", "page", "w", "a4")));
    expect(a.client.arriving).toBeUndefined();
    expect(a.client.textArriving("was-here")).toBe(false);
    await expect(a.client.syncOnce()).rejects.toThrow();
    expect(told).toBeGreaterThan(0);
    expect(a.client.arriving).toBeDefined();
    expect(["top", "open", "child", "empty", "was-here", "nothing"].filter((id) => a.client.textArriving(id))).toEqual(["child", "empty"]);
    // Neustart ohne Leitung. Eine Seite von hier ist leer, weil sie neu ist; eine umbenannte wartet weiter auf ihren Text.
    const b = device(app.url, slow, file);
    const mine = createPage(b.store, { title: "Mine" });
    b.store.transact("Rename", (tx) => tx.update("child", (x) => { x.text = "Renamed"; }));
    expect(["child", "empty", mine].filter((id) => b.client.textArriving(id))).toEqual(["child", "empty"]);
    // Der Rest ist da: Nichts steht mehr aus.
    cut = false;
    await b.client.syncOnce();
    expect(b.client.arriving).toBeUndefined();
    expect(b.client.textArriving("empty")).toBe(false);
    expect(b.store.blocks.has("child-text")).toBe(true);
  }, 20_000);

  it("auch ohne vorgezogene Gliederung ist eine Seite unterwegs, solange ihr Text erst mit einem späteren Teil kommt", async () => {
    const app = await startApp();
    apps.push(app);
    const store = app.sync.store;
    const put = (records: WireRecord[]) => store.transact("Seed", (tx) => { for (const r of records) tx.put(r); }, { undoable: false });
    put([block("late", "page", "w", "a0"), block("old", "page", "w", "a1")]);
    for (let i = 0; i < 12_000; i += 4000) put(Array.from({ length: 4000 }, (_, n) => block(`fill-${i + n}`, "text", "b:old", "a" + String(i + n).padStart(6, "0"))));
    put([block("late-text", "text", "b:late")]);
    let cut = true, told = 0;
    const file = openNodeDatabase();
    const opts: Partial<SyncClientOptions> = {
      onArriving: () => { told++; },
      fetch: (input, init) => (cut && String(input).includes("after=10000") ? Promise.reject(new TypeError("fetch failed")) : fetch(input, init)),
    };
    const a = device(app.url, opts, file);
    const mine = createPage(a.store, { title: "Mine" });
    await expect(a.client.syncOnce()).rejects.toThrow();
    expect(told).toBe(1);
    expect(["late", "old", mine].filter((id) => a.client.textArriving(id))).toEqual(["late"]);
    // Auch nach einem Neustart, bis der Rest da ist
    const b = device(app.url, opts, file);
    expect(b.client.textArriving("late")).toBe(true);
    cut = false;
    await b.client.syncOnce();
    expect([b.client.arriving, b.client.textArriving("late"), b.store.blocks.has("late-text")]).toEqual([undefined, false, true]);
    // Ein kleiner Abgleich kommt auf einmal: nichts steht aus
    told = 0;
    put([block("small", "page", "w", "a2")]);
    await b.client.syncOnce();
    expect([b.store.blocks.has("small"), told]).toEqual([true, 0]);
  }, 20_000);

  it("eine leere Seite, die schon hier war, wartet auf nichts, auch wenn sie während des Abgleichs umbenannt wird", async () => {
    const app = await startApp();
    apps.push(app);
    const store = app.sync.store;
    const put = (records: WireRecord[]) => store.transact("Seed", (tx) => { for (const r of records) tx.put(r); }, { undoable: false });
    put(["known", "elsewhere"].map((id, i) => block(id, "page", "w", "a" + i)));
    let cut = false;
    const file = openNodeDatabase();
    const opts: Partial<SyncClientOptions> = { fetch: (input, init) => (cut && /after=1\d{4}\b/.test(String(input)) ? Promise.reject(new TypeError("fetch failed")) : fetch(input, init)) };
    const a = device(app.url, opts, file);
    await a.client.syncOnce();
    const mine = createPage(a.store, { title: "Mine" });
    // Eine andere Seite kommt neu dazu, die eine von hier benennt ein anderes Gerät um
    put([block("late", "page", "w", "a5"), { kind: "block", data: { ...block("elsewhere", "page", "w", "a1").data, text: "Renamed there" } } as WireRecord]);
    for (let i = 0; i < 12_000; i += 4000) put(Array.from({ length: 4000 }, (_, n) => block(`fill-${i + n}`, "text", "b:late", "a" + String(i + n).padStart(6, "0"))));
    store.transact("Empty", (tx) => { for (let i = 0; i < 12_000; i++) tx.put(block(`fill-${i}`, "text", "b:other", "a" + String(i).padStart(6, "0"))); }, { undoable: false });
    cut = true;
    await expect(a.client.syncOnce()).rejects.toThrow();
    expect(a.client.arriving).toBeDefined();
    const pages = ["known", "elsewhere", mine, "late"], waiting = (d: typeof a) => pages.filter((id) => d.client.textArriving(id));
    expect(waiting(a)).toEqual(["late"]);
    for (const id of ["known", mine, "late"]) a.store.transact("Rename", (tx) => tx.update(id, (x) => { x.text = "Renamed"; }));
    expect(waiting(a)).toEqual(["late"]);
    expect(waiting(device(app.url, opts, file))).toEqual(["late"]);
  }, 20_000);

  it("auch nach dem Löschen der neuesten Blöcke gilt eine neue Seite als unterwegs (Import gelöscht und neu importiert)", async () => {
    const app = await startApp();
    apps.push(app);
    const store = app.sync.store;
    const put = (records: WireRecord[]) => store.transact("Seed", (tx) => { for (const r of records) tx.put(r); }, { undoable: false });
    const lines = (name: string, parent: string) => Array.from({ length: 6000 }, (_, n) => block(`${name}-${n}`, "text", "b:" + parent, "a" + String(n).padStart(6, "0")));
    put([block("old", "page", "w", "a0"), block("blank", "page", "w", "a1")]);
    put(lines("first", "old"));
    let cut = false;
    const file = openNodeDatabase();
    const opts: Partial<SyncClientOptions> = { fetch: (input, init) => (cut && Number(new URL(String(input)).searchParams.get("after")) >= 16_000 ? Promise.reject(new TypeError("fetch failed")) : fetch(input, init)) };
    const a = device(app.url, opts, file);
    await a.client.syncOnce();
    store.transact("Gone", (tx) => { for (let n = 5999; n >= 0; n--) tx.remove(`block:first-${n}`); }, { undoable: false });
    put([block("late", "page", "w", "a2")]);
    put(lines("again", "old"));
    put([block("late-text", "text", "b:late")]);
    cut = true;
    await expect(a.client.syncOnce()).rejects.toThrow();
    a.store.transact("Rename", (tx) => tx.update("blank", (x) => { x.text = "Renamed"; }));
    for (const d of [a, device(app.url, opts, file)]) expect([d.store.blocks.has("late"), d.store.blocks.has("late-text"), d.client.textArriving("late"), d.client.textArriving("blank")]).toEqual([true, false, true, false]);
    cut = false;
    await a.client.syncOnce();
    expect([a.client.arriving, a.store.blocks.has("late-text")]).toEqual([undefined, true]);
  }, 20_000);

  /** Ein Gerät mit `known` und `note` holt danach 12 000 Blöcke und die Seite `late`; die Leitung bricht nach zwei Teilen. */
  async function halfway() {
    const app = await startApp();
    apps.push(app);
    const store = app.sync.store;
    const put = (records: WireRecord[]) => store.transact("Seed", (tx) => { for (const r of records) tx.put(r); }, { undoable: false });
    const { databaseID } = createDatabase(store, { parent: "w", title: "Tasks", sampleRows: 0 });
    put([block("known", "page", "w", "a0"), block("note", "text", "b:known")]);
    const line = { cut: false }, file = openNodeDatabase();
    const opts: Partial<SyncClientOptions> = { fetch: (input, init) => (line.cut && Number(new URL(String(input)).searchParams.get("after")) >= 10_000 ? Promise.reject(new TypeError("fetch failed")) : fetch(input, init)) };
    const a = device(app.url, opts, file);
    await a.client.syncOnce();
    put([block("late", "page", "w", "a5"), block("whole", "page", "w", "a6"), block("whole-text", "text", "b:whole")]);
    for (let i = 0; i < 12_000; i += 4000) put(Array.from({ length: 4000 }, (_, n) => block(`fill-${i + n}`, "text", "b:known", "a" + String(i + n).padStart(6, "0"))));
    put([block("late-text", "text", "b:late")]);
    line.cut = true;
    await expect(a.client.syncOnce()).rejects.toThrow();
    return { a, line, databaseID, restart: () => device(app.url, opts, file), finish: async (d: typeof a) => { line.cut = false; await d.client.syncOnce(); } };
  }
  const local = (d: ReturnType<typeof device>, record: WireRecord) => d.store.transact("Mine", (tx) => tx.put(record));
  const keysLeft = (d: ReturnType<typeof device>) => d.file.all("SELECT key FROM meta WHERE CAST(key AS TEXT) LIKE 'sync.v2.arriv%'").map((r) => String(r.key));

  it.each([
    ["„Turn into page“", "note", (d: ReturnType<typeof device>) => d.store.transact("Turn into page", (tx) => tx.update("note", (b) => { b.type = "page"; }))],
    ["Import einer leeren Seite mit altem Datum", "imported", (d: ReturnType<typeof device>) => local(d, block("imported", "page", "w", "b0"))],
    ["Import einer leeren Zeile mit altem Datum", "imported-row", (d: ReturnType<typeof device>, db: string) => local(d, block("imported-row", "page", `d:${db}`))],
    ["eine hier geleerte Seite, deren Text schon da war", "whole", (d: ReturnType<typeof device>) => d.store.transact("Empty", (tx) => tx.remove("block:whole-text"))],
    ["eine angekommene Seite, hier endgültig gelöscht und neu importiert", "late", (d: ReturnType<typeof device>) => { deleteForever(d.store, ["late"]); local(d, block("late", "page", "w", "b1")); }],
  ] as const)("%s während des Abgleichs: eine eigene leere Seite, kein fehlender Text, auch nach einem Neustart", async (_, id, act) => {
    const { a, restart, finish, databaseID } = await halfway();
    expect(a.client.textArriving("late")).toBe(true);
    act(a, databaseID);
    expect([a.store.blocks.get(id)?.type, a.client.textArriving(id)]).toEqual(["page", false]);
    const b = restart();
    expect([b.client.textArriving(id), b.client.textArriving("late")]).toEqual([false, id !== "late"]);
    await finish(b);
    expect([b.client.arriving, b.store.blocks.has("late-text"), keysLeft(b)]).toEqual([undefined, true, []]);
  }, 20_000);

  it("bricht das Schreiben eines Teils ab, steht weder die Seite noch ihre Kennung in der Datei", async () => {
    const { a, restart } = await halfway();
    const steps = (d: typeof a) => keysLeft(d).filter((k) => k.startsWith("sync.v2.arrived.")).length, before = steps(a);
    expect(before).toBeGreaterThan(0);
    const arrivals = (a.client as unknown as { arrivals: { applying(r: WireRecord[], apply: () => void): void } }).arrivals;
    const more = [block("crash", "page", "w", "c0")], run = a.file.run.bind(a.file);
    a.file.run = (sql: string, params?: Parameters<typeof run>[1]) => { if (sql.includes("INTO changes")) throw new Error("crash"); return run(sql, params); };
    try { arrivals.applying(more, () => a.store.applyRemote(more)); } catch { /* der Store meldet es auch selbst */ }
    a.file.run = run;
    const b = restart();
    expect([b.store.blocks.has("crash"), b.client.textArriving("crash"), steps(b)]).toEqual([false, false, before]);
    // Ohne Abbruch beides
    const again = (b.client as unknown as { arrivals: typeof arrivals }).arrivals;
    again.applying(more, () => b.store.applyRemote(more));
    const c = restart();
    expect([c.store.blocks.has("crash"), c.client.textArriving("crash"), steps(c)]).toEqual([true, true, before + 1]);
  }, 20_000);

  it("eine ältere Version hat den Abgleich beendet oder begonnen: nichts Altes gilt weiter, und nichts bleibt liegen", async () => {
    const { a, restart, finish } = await halfway();
    // Sie kennt nur den einen Wert. Beendet:
    a.persistence.setMeta("sync.v2.arriving", undefined);
    const b = restart();
    expect([b.client.arriving, b.client.textArriving("late"), keysLeft(b).length > 0]).toEqual([undefined, false, true]);
    // Und einen neuen begonnen: Die Liste des alten gilt nicht
    b.persistence.setMeta("sync.v2.arriving", JSON.stringify({ seq: 1, at: 1 }));
    const c = restart();
    expect([c.client.arriving, c.client.textArriving("late")]).toEqual([0, false]);
    await finish(c);
    expect([c.client.arriving, c.store.blocks.has("late-text"), keysLeft(c)]).toEqual([undefined, true, []]);
    // Nur beendet, und danach kommt nichts mehr: Die nächste Runde räumt trotzdem auf
    c.persistence.setMeta("sync.v2.arrived.7", JSON.stringify({ of: "old", wait: ["late"] }));
    await c.client.syncOnce();
    expect(keysLeft(c)).toEqual([]);
  }, 20_000);

  it("mehrere Workspaces: Was in einem aussteht, betrifft den anderen nicht", async () => {
    const one = await halfway(), two = await halfway();
    await two.finish(two.a);
    local(two.a, block("blank", "page", "w", "c1"));
    expect([one.a.client.textArriving("late"), two.a.client.textArriving("late"), two.a.client.textArriving("blank"), two.a.client.arriving]).toEqual([true, false, false, undefined]);
    expect([one.restart().client.textArriving("late"), two.restart().client.textArriving("late"), keysLeft(two.a)]).toEqual([true, false, []]);
  }, 30_000);

  it("eine Seite, die der Server ganz geschickt hat, ist wirklich leer", async () => {
    const { app, put } = await start(14_000);
    put([block("empty", "page", "w", "a2")]);
    const seen: (boolean | number | undefined)[] = [];
    const d = device(app.url, {
      openPage: () => undefined,
      fetch: async (input, init) => {
        const url = String(input);
        if (url.includes("limit=5000") && url.includes("after=1&")) {
          seen.push(d.client.textArriving("empty"), d.client.arriving);
          d.client.want("empty");
          await new Promise((r) => setTimeout(r, 300));
          seen.push(d.client.textArriving("empty"), d.client.arriving);
        }
        return fetch(input, init);
      },
    });
    await d.client.syncOnce();
    expect(seen).toEqual([true, 0, false, 1]);
  }, 20_000);

  it("neue App mit altem Server, und umgekehrt: dieselben Anfragen wie bisher", async () => {
    const { app, store } = await start();
    const old = device(app.url, {
      openPage: () => "open",
      fetch: async (input, init) => {
        const r = await fetch(input, init);
        if (!String(input).includes("/sync/v2/info")) return r;
        const body = await r.json() as { sync: Record<string, unknown> };
        delete body.sync.first;
        return new Response(JSON.stringify(body), { headers: r.headers });
      },
    });
    await old.client.syncOnce();
    const without = device(app.url);
    await without.client.syncOnce();
    for (const d of [old, without]) {
      expect(d.calls.filter((c) => c.includes("/first"))).toEqual([]);
      expect(d.calls.find((c) => c.includes("/pull"))).toContain("after=0&limit=5000");
      expect(differences(d.store, store)).toEqual([]);
    }
  });

  it("scheitert das Vorziehen, läuft der Abgleich wie immer", async () => {
    const { app, store } = await start();
    const d = device(app.url, { openPage: () => "open", fetch: (input, init) => (String(input).includes("/first") ? Promise.resolve(new Response("nope", { status: 502 })) : fetch(input, init)) });
    await d.client.syncOnce();
    expect(differences(d.store, store)).toEqual([]);
  });

  it("bricht der Abgleich danach ab, macht der nächste dort weiter und nichts fehlt oder geht als eigene Änderung hinaus", async () => {
    const { app, store } = await start();
    const cut = device(app.url, { openPage: () => "open", fetch: (input, init) => (String(input).includes("limit=5000") ? Promise.reject(new TypeError("fetch failed")) : fetch(input, init)) });
    await expect(cut.client.syncOnce()).rejects.toThrow("fetch failed");
    expect(cut.store.blocks.has("line")).toBe(true);
    // Nur mit einem Cursor über 0 bemerkt ein späterer Abgleich, dass der Server Löschungen schon entfernt hat.
    expect(cut.persistence.metaInt(PULLED_KEY)).toBeGreaterThan(0);
    // Auf dem Server verschwindet inzwischen eine der vorgezogenen Zeilen, samt Vermerk.
    store.transact("Delete", (tx) => tx.remove(keyOf("block", "inner")), { undoable: false });
    app.sync.compactTombstones(-1);
    expect(app.sync.oldestSeq).toBeGreaterThan(0);
    const again = device(app.url, { openPage: () => "open" }, cut.file);
    expect(again.store.blocks.has("inner")).toBe(true);
    const r = await again.client.syncOnce();
    expect(r.pushed).toBe(0);
    expect(again.store.blocks.has("inner")).toBe(false);
    expect(differences(again.store, store)).toEqual([]);
  });

  /** Neues Gerät, offene Seite schon da, dann bricht die Leitung; jemand tippt hier und inzwischen auch woanders in dieselbe Zeile. */
  async function typedEarly() {
    const { app, store, put } = await start(24_000);
    let left = 0, bytes = 0;
    const d = device(app.url, { openPage: () => "open", fetch: async (input, init) => {
      if (String(input).includes("limit=5000") && left-- <= 0) throw new TypeError("fetch failed");
      const r = await fetch(input, init);
      if (String(input).includes("limit=5000")) bytes += (await r.clone().text()).length;
      return r;
    } });
    await expect(d.client.syncOnce()).rejects.toThrow("fetch failed");
    d.store.transact("Typing", (tx) => tx.update("line", (b) => { b.text = "text of line, typed here"; }));
    store.transact("Typing", (tx) => tx.update("line", (b) => { b.text = "there: text of line"; }), { undoable: false });
    return { app, store, put, d, allow: (n: number) => { left = n; }, bytes: () => bytes };
  }
  const both = "there: text of line, typed here";

  it("schon getippt, und die Leitung bricht immer wieder: jeder Versuch kommt weiter, am Ende steht beides da", async () => {
    const { store, d, allow } = await typedEarly();
    let tries = 0;
    for (let done = false; !done && tries < 10; tries++) {
      allow(2);
      done = await d.client.syncOnce().then(() => true, () => false);
    }
    expect(tries).toBeLessThan(6);
    expect([d.store, store].map((s) => s.blocks.get("line")?.text)).toEqual([both, both]);
    expect(differences(d.store, store)).toEqual([]);
  }, 20_000);

  it("schon getippt, Leitung hält: nichts kommt doppelt, eine Runde genügt", async () => {
    const { app, store, d, allow, bytes } = await typedEarly();
    allow(100);
    expect(await d.client.syncOnce()).toMatchObject({ pushed: 1 });
    const alone = device(app.url, { openPage: () => "open" });
    let whole = 0;
    alone.client = new SyncClient(alone.store, alone.persistence, { baseURL: app.url, token: TOKEN, fetch: async (i, o) => { const r = await fetch(i, o); if (String(i).includes("limit=5000")) whole += (await r.clone().text()).length; return r; } });
    await alone.client.syncOnce();
    expect(bytes()).toBeLessThan(whole * 1.2);
    expect(store.blocks.get("line")?.text).toBe(both);
    expect(differences(d.store, store)).toEqual([]);
  }, 20_000);

  it("schon getippt, und der Server nimmt nichts an: Der Rest kommt trotzdem, das Getippte später", async () => {
    const { store, d, allow } = await typedEarly();
    allow(100);
    const inner = d.client as unknown as { request: (method: string, ...rest: unknown[]) => Promise<unknown> }, request = inner.request.bind(d.client);
    let full = true;
    inner.request = (method, ...rest) => (method === "POST" && full ? Promise.reject(new Error("The server can't save changes right now.")) : request(method, ...rest));
    await expect(d.client.syncOnce()).rejects.toThrow("can't save");
    expect(d.store.blocks.size).toBeGreaterThanOrEqual(store.blocks.size);
    expect(d.store.blocks.get("line")?.text).toBe(both);
    full = false;
    await d.client.syncOnce();
    expect(differences(d.store, store)).toEqual([]);
  }, 20_000);

  it("ein Server, der alte Löschungen schon entfernt hat: Nach einem Abbruch geht es weiter statt von vorn", async () => {
    const { app, store } = await start(24_000);
    store.transact("Delete", (tx) => tx.remove(keyOf("block", "fill-23999")), { undoable: false });
    app.sync.compactTombstones(-1);
    let left = 0;
    const d = device(app.url, { openPage: () => "open", fetch: (input, init) => (String(input).includes("limit=5000") && left-- <= 0 ? Promise.reject(new TypeError("fetch failed")) : fetch(input, init)) });
    let tries = 0;
    for (let done = false; !done && tries < 10; tries++) {
      done = await d.client.syncOnce().then(() => true, () => false);
      left = 2;
    }
    expect(tries).toBeLessThan(6);
    expect(differences(d.store, store)).toEqual([]);
  }, 20_000);
});

/** Antworten, die auf ein Zeichen warten. `held`: die Anfrage ist beim Server angekommen. */
function gate(match: (url: string) => boolean) {
  let release = () => {}, arrived = () => {};
  const open = new Promise<void>((r) => { release = r; }), held = new Promise<void>((r) => { arrived = r; });
  let used = false;
  const via = async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const reply = await fetch(input, init);
    if (used || !match(String(input))) return reply;
    used = true;
    arrived();
    await open;
    return reply;
  };
  return { via, release, held };
}
const pause = (ms = 300) => new Promise((r) => setTimeout(r, ms));

describe("Erster Abgleich, während andere weiterarbeiten", () => {
  it.each([["vor", true], ["nach", false]])("endgültig gelöscht bleibt gelöscht, auch hier verschoben; alte Antwort kommt %s der Löschung", async (_, before) => {
    const { app, store, put } = await start(14_000);
    const rest = gate((u) => u.includes("after=1&")), late = gate((u) => u.includes("page=open"));
    const d = device(app.url, { openPage: () => undefined, fetch: (i, o) => (String(i).includes("page=open") ? late.via(i, o) : rest.via(i, o)) });
    const round = d.client.syncOnce();
    await rest.held;
    await pause(); // die Gliederung ist da
    store.transact("Rename", (tx) => tx.update("open", (b) => { b.text = "renamed elsewhere"; }), { undoable: false });
    d.client.want("open");
    await late.held;
    d.store.transact("Move", (tx) => tx.update("open", (b) => { b.parent = "w"; b.sk = "zz"; }));
    deleteForever(store, ["open"]);
    put([block("later", "page", "w", "a5")]);
    if (before) { late.release(); await pause(); }
    rest.release();
    await round;
    late.release();
    await pause();
    await d.client.syncOnce();
    await d.client.syncOnce();
    expect([store.blocks.has("open"), d.store.blocks.has("open")]).toEqual([false, false]);
    expect(differences(d.store, store)).toEqual([]);
  }, 30_000);

  it("hier endgültig gelöscht, bevor der Inhalt kam: er geht mit, auch nach einem Abbruch; Neues von anderen wird gerettet", async () => {
    const { app, store, put, db } = await start(14_000);
    const rest = gate((u) => u.includes("after=1&"));
    let cut = false;
    const d = device(app.url, { openPage: () => undefined, fetch: (i, o) => (cut ? Promise.reject(new TypeError("fetch failed")) : rest.via(i, o)) });
    const round = d.client.syncOnce();
    await rest.held;
    await pause();
    expect([d.store.blocks.has("open"), d.store.blocks.has("line"), d.store.blocks.has(db.blockID), d.store.blocks.has("row")]).toEqual([true, false, true, false]);
    const gone = ["open", db.blockID, "old"];
    d.client.purging(gone);
    deleteForever(d.store, gone);
    put([block("fresh", "text", "b:old", "zz")]);
    cut = true;
    rest.release();
    await expect(round).rejects.toThrow("fetch failed");
    const again = device(app.url, { openPage: () => undefined }, d.file);
    for (let i = 0; i < 3; i++) await again.client.syncOnce();
    for (const s of [store, again.store]) {
      expect(["open", "line", "inner", "child", "child-text", "row", "row-text", "fill-0", "fill-13999"].filter((id) => s.blocks.has(id))).toEqual([]);
      expect(s.blocks.get("fresh")!.parent).toMatch(/^b:/);
      expect(s.blocks.has("top")).toBe(true);
    }
    expect(differences(again.store, store)).toEqual([]);
    expect(again.persistence.meta("sync.v2.catchUp")).toBeUndefined();
  }, 60_000);

  it("entfernt der Server Löschungen mitten in der Runde, holt das Gerät alles noch einmal", async () => {
    const { app, store, put } = await start();
    const cut = device(app.url, { openPage: () => "open", fetch: (i, o) => (String(i).includes("limit=5000") ? Promise.reject(new TypeError("fetch failed")) : fetch(i, o)) });
    await expect(cut.client.syncOnce()).rejects.toThrow();
    deleteForever(store, ["open"]);
    put([block("later", "page", "w", "a5")]);
    let done = false;
    const d = device(app.url, {
      openPage: () => undefined,
      fetch: (i, o) => {
        if (String(i).includes("limit=5000") && !done) { done = true; app.sync.compactTombstones(-1); } // `info` ist schon gelesen
        return fetch(i, o);
      },
    }, cut.file);
    expect(d.store.blocks.has("open")).toBe(true);
    await d.client.syncNow();
    expect(done).toBe(true);
    expect(d.store.blocks.has("open")).toBe(false);
    expect(differences(d.store, store)).toEqual([]);
    d.calls.length = 0;
    await d.client.syncNow();
    expect(d.calls.some((c) => c.includes("after=0&"))).toBe(false);
  }, 30_000);

  it("die Antwort sagt, wie weit der Server war: eine ältere Sicherung fällt trotz kleinem Cursor auf", async () => {
    const { app } = await start();
    const seq = app.sync.seq;
    const d = device(app.url, { openPage: () => "open", fetch: (i, o) => (String(i).includes("limit=5000") ? Promise.reject(new TypeError("fetch failed")) : fetch(i, o)) });
    await expect(d.client.syncOnce()).rejects.toThrow();
    expect(d.persistence.metaInt(PULLED_KEY)).toBeLessThan(10);
    if (app.sync.boot) expect(JSON.parse(d.persistence.meta("sync.v2.history")!)).toEqual({ boot: app.sync.boot, seq });
    expect((await get(`${app.url}/sync/v2/first`)).body).toMatchObject({ seq });
  });
});

describe("Grenzen von `first`", () => {
  it("Blöcke im Kreis halten den Server nicht an", async () => {
    const { app, store } = await start(10);
    store.transact("Cycle", (tx) => { tx.put(block("c1", "toggle", "b:c2")); tx.put(block("c2", "toggle", "b:c1")); }, { undoable: false });
    expect(ids(await first(app.url, "c1")).filter((id) => id.startsWith("c")).sort()).toEqual(["c1", "c2"]);
  });

  it("zählt Bytes, nicht Zeichen, und nimmt nichts mit, was darüber geht", async () => {
    const { app, put } = await start(10);
    put([block("wide", "page", "w", "a7"), ...Array.from({ length: 3072 }, (_, n) => { const b = block(`w${n}`, "text", "b:wide", "a" + String(n).padStart(6, "0")); (b.data as { text: string }).text = "漢".repeat(1024); return b; })]);
    const got = await first(app.url, "wide");
    expect(got.length).toBeGreaterThan(1000);
    expect(Buffer.byteLength(JSON.stringify(got))).toBeLessThanOrEqual(4 * 1024 * 1024 + 1);
    put([block("huge", "page", "w", "a8"), block("h1", "text", "b:huge", "a0"), (() => { const b = block("h2", "text", "b:huge", "a1"); (b.data as { text: string }).text = "x".repeat(5 * 1024 * 1024); return b; })()]);
    expect(ids(await first(app.url, "huge"))).toEqual(expect.arrayContaining(["huge", "h1"]));
    expect(ids(await first(app.url, "huge"))).not.toContain("h2");
  });
});
