// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Gerät war länger weg, als der Server Löschungen aufhebt, und hat etwas geändert, das inzwischen endgültig
// gelöscht ist. Es darf das weder unbemerkt für alle zurückholen noch die Änderung verlieren: Der Nutzer entscheidet.
// Dazu die Löschung mit weit vorgehender Uhr, deren Stempel der Server berichtigt.
import { afterEach, describe, expect, it } from "vitest";
import { addRow, createDatabase, createPage, deleteForever, keyOf, movePages, plainText, PRIVATE, StampClock, type RecordKeyString, type WorkspaceStore } from "@based/core";
import { GONE_KEY, openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { createApp, type App } from "../src/app.js";
import { silentLogger } from "../src/log.js";
import { TOKEN } from "./helpers.js";

const DAY = 86_400_000;
let app: App | undefined, port = 0;
afterEach(async () => { await app?.close(); app = undefined; });

async function start() {
  app = createApp({ token: TOKEN, log: silentLogger, compactEvery: false, scheduleEvery: false, mail: false, caldav: false, db: ":memory:" });
  ({ port } = await app.listen(0, "127.0.0.1"));
  return app;
}
type Fetch = typeof fetch;
function device(name: string, fetcher?: Fetch) {
  const ws = openWorkspace(openNodeDatabase(":memory:"), { node: name });
  let client: SyncClient | undefined;
  const on = () => (client ??= new SyncClient(ws.store, ws.persistence, { baseURL: `http://127.0.0.1:${port}`, token: TOKEN, ...(fetcher ? { fetch: fetcher } : {}) }));
  return { ...ws, sync: () => on().syncOnce(), items: () => on().goneItems(), decide: (keep: boolean, keys?: RecordKeyString[]) => on().decideGone(keys ?? on().goneItems().map((i) => i.key), keep), reopen: () => { client = undefined; } };
}
const text = (s: WorkspaceStore, parent: string, id: string, t: string) => s.transact("Type", (tx) => tx.put({ kind: "block", data: { id, type: "paragraph", parent: "b:" + parent, sk: "a0" + id.length, text: t, createdAt: 0, updatedAt: 0, stamp: { millis: 0, counter: 0, node: "" } } }));
const say = (s: WorkspaceStore, id: string) => plainText(s.blocks.get(id)?.text);
/** Der Server hebt Löschungen 90 Tage auf; hier ist diese Zeit um. */
const later = () => { expect(app!.sync.compactTombstones(90, Date.now() + 100 * DAY)).toBeGreaterThan(0); };

/** A und B kennen „Plan“ mit Text und Unterseite; B löscht die Seite endgültig, A ändert sie ohne Verbindung. */
async function away(edit: (s: WorkspaceStore, plan: string) => void, fetcher?: Fetch) {
  await start();
  const a = device("AAAA", fetcher), b = device("BBBB");
  const other = createPage(a.store, { title: "Other" }), plan = createPage(a.store, { title: "Plan" });
  const sub = createPage(a.store, { title: "Sub", parent: plan });
  text(a.store, plan, "line", "before"); text(a.store, plan, "line2", "stays"); text(a.store, other, "o1", "other");
  await a.sync(); await b.sync(); await a.sync();
  edit(a.store, plan);
  deleteForever(b.store, [plan]);
  createPage(b.store, { title: "New at B" });
  await b.sync();
  later();
  return { a, b, plan, sub, other };
}

describe("länger weg als 90 Tage", () => {
  it("fragt, statt die gelöschte Seite zurückzuholen, und gleicht alles andere ab", async () => {
    const { a, b, plan, other } = await away((s, p) => { text(s, p, "line", "after"); s.setText("o1", "changed offline"); createPage(s, { title: "New at A" }); });
    await a.sync();
    expect(a.items()).toEqual([{ key: keyOf("block", plan), kind: "page", title: "Plan" }]);
    expect(say(a.store, "line")).toBe("after");
    for (const id of [plan, "line", "line2"]) expect(app!.sync.store.blocks.has(id)).toBe(false);
    await b.sync();
    expect(b.store.blocks.has(plan)).toBe(false);
    expect(say(b.store, "o1")).toBe("changed offline");
    const titles = [...b.store.blocks.values()].filter((x) => x.type === "page").map((x) => plainText(x.text));
    expect(titles).toContain("New at A");
    expect(titles).not.toContain("Recovered blocks");
    expect([...a.store.blocks.values()].map((x) => plainText(x.text))).toContain("New at B");
    expect(a.store.blocks.get(other)?.trashedAt).toBeUndefined();
    // Auch nach einem Neustart, weiterem Tippen und weiteren Runden geht nichts davon hinaus.
    a.reopen();
    a.store.setText("line", "after, more");
    text(a.store, plan, "line333", "new line");
    await a.sync(); await a.sync();
    expect(a.items()).toHaveLength(1);
    expect(app!.sync.store.blocks.has("line")).toBe(false);
    expect(app!.sync.store.blocks.has("line333")).toBe(false);
  });

  it("„Keep“ bringt die ganze Seite mit der Änderung zu allen zurück", async () => {
    const { a, b, plan, sub } = await away((s, p) => text(s, p, "line", "after"));
    await a.sync();
    a.store.setText("line", "after, more");
    await a.sync();
    a.decide(true);
    expect(a.items()).toEqual([]);
    expect(a.persistence.meta(GONE_KEY)).toBeUndefined();
    await a.sync(); await b.sync();
    expect(say(b.store, plan)).toBe("Plan");
    expect(say(b.store, "line")).toBe("after, more");
    expect(say(b.store, "line2")).toBe("stays");
    expect(b.store.blocks.get(sub)?.parent).toBe("b:" + plan);
    b.store.setText("line2", "from B");
    await b.sync(); await a.sync();
    expect(say(a.store, "line2")).toBe("from B");
  });

  it("„Delete“ entfernt sie auch hier; was erst danach hineinkam, liegt im Papierkorb", async () => {
    const { a, b, plan, sub, other } = await away((s, p) => text(s, p, "line", "after"));
    await a.sync();
    movePages(a.store, [other], { kind: "page", id: plan });
    await a.sync();
    a.decide(false);
    for (const id of [plan, sub, "line", "line2"]) expect(a.store.blocks.has(id)).toBe(false);
    await a.sync(); await b.sync();
    expect(a.items()).toEqual([]);
    for (const s of [a.store, b.store]) {
      expect(s.blocks.has(plan)).toBe(false);
      expect(s.blocks.get(other)?.trashedAt).toBeTypeOf("number");
      expect(say(s, "o1")).toBe("other");
    }
  });

  it("eine neue Seite in einer gelöschten wartet mit; ohne eigene Änderung wird still aufgeräumt", async () => {
    const { a, plan } = await away((s, p) => { createPage(s, { title: "New inside", parent: p }); });
    await a.sync();
    expect(a.items().map((i) => i.title)).toEqual(["Plan"]);
    expect([...app!.sync.store.blocks.values()].some((x) => plainText(x.text) === "New inside")).toBe(false);
    a.decide(true);
    await a.sync();
    expect(say(app!.sync.store, plan)).toBe("Plan");
    await app!.close();
    const quiet = await away(() => {});
    await quiet.a.sync();
    expect(quiet.a.items()).toEqual([]);
    expect(quiet.a.store.blocks.has(quiet.plan)).toBe(false);
  });

  it("aus der gelöschten Seite herausgeschoben: nur diese Unterseite wird gefragt und kommt vollständig zurück", async () => {
    const { a, b, plan, sub } = await away((s, p) => { movePages(s, [[...s.blocks.values()].find((x) => plainText(x.text) === "Sub")!.id], { kind: "top", section: PRIVATE }); expect(p).toBeTruthy(); });
    await a.sync();
    expect(a.items().map((i) => i.title)).toEqual(["Sub"]);
    expect(a.store.blocks.has(plan)).toBe(false);
    a.decide(true);
    await a.sync(); await b.sync();
    expect(b.store.blocks.get(sub)?.parent).toBe("w");
  });

  it("Zeile einer gelöschten Datenbank: die Datenbank mit Spalten, Ansichten und allen Zeilen", async () => {
    await start();
    const a = device("AAAA"), b = device("BBBB");
    const db = createDatabase(a.store, { parent: "w", title: "Tasks" });
    const one = addRow(a.store, db.databaseID, { title: "One" }), two = addRow(a.store, db.databaseID, { title: "Two" });
    await a.sync(); await b.sync();
    const ids = [one!, two!];
    a.store.setText(ids[0]!, "One, edited");
    deleteForever(b.store, [db.blockID]);
    await b.sync();
    later();
    await a.sync();
    expect(a.items()).toEqual([{ key: keyOf("block", db.blockID), kind: "database", title: "Tasks" }]);
    expect(a.store.views.size).toBeGreaterThan(0);
    a.decide(true);
    await a.sync(); await b.sync();
    expect(b.store.databases.get(db.databaseID)?.properties.length).toBe(a.store.databases.get(db.databaseID)?.properties.length);
    expect(b.store.views.size).toBe(a.store.views.size);
    expect(ids.map((id) => say(b.store, id))).toEqual(["One, edited", "Two"]);
  });

  it("ein anderes Gerät holt die Seite zurück: keine Frage mehr, die eigene neuere Änderung geht hinaus", async () => {
    await start();
    const a = device("AAAA"), b = device("BBBB"), c = device("CCCC");
    const plan = createPage(a.store, { title: "Plan" });
    text(a.store, plan, "line", "before");
    await a.sync(); await b.sync(); await c.sync();
    c.store.setText("line", "from C");
    a.store.setText("line", "from A");
    deleteForever(b.store, [plan]);
    await b.sync();
    later();
    await a.sync(); await c.sync();
    c.decide(true);
    await c.sync();
    a.store.setText("line", "from A, later");
    await a.sync(); await a.sync(); await c.sync();
    expect(a.items()).toEqual([]);
    expect(say(a.store, "line")).toContain("from A, later");
    expect(say(c.store, "line")).toBe(say(a.store, "line"));
  });

  it("bricht der volle Abgleich ab, wird erst nach einem vollständigen gefragt und nichts geht hinaus", async () => {
    let pulls = 0, fail = false;
    const flaky: Fetch = async (input, init) => {
      if (fail && new URL(String(input)).pathname === "/sync/v2/pull" && ++pulls === 2) throw new TypeError("fetch failed");
      return fetch(input, init);
    };
    const { a, plan } = await away((s, p) => text(s, p, "line", "after"), flaky);
    fail = true;
    await expect(a.sync()).rejects.toThrow("fetch failed");
    expect(a.items()).toEqual([]);
    a.reopen();
    await a.sync();
    expect(a.items()).toHaveLength(1);
    expect(app!.sync.store.blocks.has(plan)).toBe(false);
  });
});

describe("Löschung mit weit vorgehender Uhr", () => {
  const ahead = (d: ReturnType<typeof device>) => { d.store.clock.wallClock = () => Date.now() + 3 * StampClock.maxDrift; };
  // Ohne `Date` bemerkt das Gerät seine Uhr nicht (Proxy ohne den Header).
  const noDate: Fetch = async (input, init) => {
    const r = await fetch(input, init), h = new Headers(r.headers);
    h.delete("date"); h.delete("content-encoding"); h.delete("content-length");
    return new Response(await r.arrayBuffer(), { status: r.status, headers: h });
  };

  it("das Gerät übernimmt den Stempel des Servers und nimmt eine spätere Wiederherstellung an", async () => {
    await start();
    const a = device("AAAA", noDate), b = device("BBBB");
    const page = createPage(a.store, { title: "Page" }), key = keyOf("block", page);
    await a.sync(); await b.sync();
    ahead(a);
    deleteForever(a.store, [page]);
    expect(a.persistence.tombstone(key)!.millis).toBeGreaterThan(Date.now() + StampClock.maxDrift);
    await a.sync();
    expect(a.persistence.tombstone(key)).toEqual(app!.sync.persistence.tombstone(key));
    // B hat die Seite noch und ändert sie nach der Löschung: sie kommt für alle zurück, auch bei A.
    b.store.setText(page, "Back");
    await b.sync(); await a.sync();
    expect(say(app!.sync.store, page)).toBe("Back");
    expect(say(a.store, page)).toBe("Back");
  });

  it("verliert die Löschung gegen eine neuere Änderung am Server, zeigt das Gerät diese", async () => {
    await start();
    let drop = false;
    const a = device("AAAA", async (input, init) => {
      const r = await noDate(input, init);
      if (drop && new URL(String(input)).pathname === "/sync/v2/push") { drop = false; throw new TypeError("fetch failed"); }
      return r;
    }), b = device("BBBB");
    const page = createPage(a.store, { title: "Page" });
    await a.sync(); await b.sync();
    ahead(a);
    deleteForever(a.store, [page]);
    // Die Löschung kommt an, die Antwort nicht. Bis zum zweiten Versuch hat B die Seite geändert.
    drop = true;
    await expect(a.sync()).rejects.toThrow("fetch failed");
    await new Promise((r) => setTimeout(r, 5));
    b.store.setText(page, "Newer");
    await b.sync(); await a.sync();
    expect(say(app!.sync.store, page)).toBe("Newer");
    expect(say(a.store, page)).toBe("Newer");
  });
});
