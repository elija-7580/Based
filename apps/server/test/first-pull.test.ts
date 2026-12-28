// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Erster Abgleich eines neuen Geräts: Gliederung und offene Seite kommen vor dem Rest (`GET /sync/v2/first`). Alte App
// mit neuem Server, neue App mit altem Server und ein Abbruch mittendrin enden beim gleichen Stand wie immer.
import { afterEach, describe, expect, it } from "vitest";
import { createDatabase, createPage, keyOf, recordKey, WorkspaceStore, type WireRecord } from "@based/core";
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
