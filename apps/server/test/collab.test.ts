// Hocuspocus unter /collab: zwei Provider auf derselben Seite sehen ihre Änderungen live; Zustand bleibt nach
// Neustart erhalten; ohne Token oder für eine unbekannte Seite keine Verbindung.
// BSD-220: Der Server füllt das Y.Doc aus den Records (einmal), schreibt Y-Änderungen als Records und übernimmt
// Record-Änderungen ins Y.Doc; zwei Geräte, die offline denselben Absatz ändern, behalten beide Änderungen.
// BSD-407 Teil 4c: alles über `text:<seite>` (ein Y.Text je Textblock); `page:<seite>` wird abgewiesen, gespeicherte
// alte Zustände bleiben in der Datenbank.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { afterEach, describe, expect, it } from "vitest";
import { createPage, plainText, type Block, type WorkspaceStore } from "@based/core";
import { TEXTS } from "@based/editor/headless";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { META_MAP, META_ORIGIN, RETIRED_DOC_MESSAGE } from "../src/collab.js";
import type { Socket } from "node:net";
import { WebSocket } from "ws";
import * as Y from "yjs";
import { createLogger } from "../src/log.js";
import { post, startApp, TOKEN } from "./helpers.js";

let cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

function provider(url: string, name: string, token = TOKEN, document = new Y.Doc()) {
  let failed = "";
  const p = new HocuspocusProvider({
    url: url.replace("http", "ws") + "/collab",
    name,
    token,
    document,
    onAuthenticationFailed: ({ reason }) => {
      failed = reason || "denied";
    },
  });
  cleanup.push(() => p.destroy());
  return { p, document, failed: () => failed };
}

const ytext = (d: Y.Doc, id: string) => d.getMap<Y.Text>(TEXTS).get(id);
/** Texte im Y.Doc je Block-ID (sortiert nach ID). */
const yTexts = (d: Y.Doc) => Object.fromEntries([...d.getMap<Y.Text>(TEXTS).entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, v.toString()]));

/** Texte der Kinder einer Seite im Store. */
const storeTexts = (store: WorkspaceStore, page: string) => store.children("b:" + page).map((id) => plainText(store.blocks.get(id)?.text));

/** Kind-Block einer Seite anlegen (wie ein Swift-Client über Sync v2). */
function addChild(store: WorkspaceStore, page: string, id: string, text: string, sk = "a0") {
  const now = store.now();
  store.transact("t", (tx) => tx.put({ kind: "block", data: { id, type: "text", parent: "b:" + page, sk, text, createdAt: now, updatedAt: now } as Block }));
}

describe("Hocuspocus /collab", () => {
  it("Gerät war zweimal verbunden und ist weg: sein Push gilt sofort wieder als Änderung, nicht als veraltet", async () => {
    const app = await startApp({ collabDebounce: 50 });
    cleanup.push(() => app.close());
    const id = createPage(app.sync.store, { title: "Funkloch" });
    addChild(app.sync.store, id, "x1", "milk");
    const name = `text:${id}`;
    const b = provider(app.url, name);
    const a = provider(app.url, name);
    a.p.setAwarenessField("node", "AAAA0001");
    const nodes = () => [...app.collab.hocuspocus.documents.get(name)!.awareness.getStates().values()].map((s) => (s as { node?: string }).node).filter(Boolean);
    await expect.poll(() => b.p.isSynced && nodes(), { timeout: 3000 }).toEqual(["AAAA0001"]);
    a.p.disconnect();
    await expect.poll(nodes, { timeout: 3000 }).toEqual([]);
    await a.p.connect();
    await expect.poll(() => a.p.isSynced, { timeout: 3000 }).toBe(true);
    a.p.setAwarenessField("node", "AAAA0001"); // wie jede Bewegung der Schreibmarke
    await expect.poll(nodes, { timeout: 3000 }).toEqual(["AAAA0001"]);
    a.p.disconnect(); // ohne Abmeldung, wie im Funkloch
    await expect.poll(nodes, { timeout: 3000 }).toEqual([]);

    // Offline weitergeschrieben, jetzt kommt der Record: er muss auch im offenen Dokument des anderen ankommen.
    const ws = openWorkspace(openNodeDatabase(":memory:"), { node: "AAAA0001" });
    const device = new SyncClient(ws.store, ws.persistence, { baseURL: app.url, token: TOKEN });
    await device.syncNow();
    ws.store.transact("Edit", (tx) => tx.update("x1", (x) => { x.text = "milk tea"; }));
    await device.syncNow();
    await expect.poll(() => ytext(b.document, "x1")?.toString(), { timeout: 3000 }).toBe("milk tea");
    await new Promise((r) => setTimeout(r, 300));
    expect(storeTexts(app.sync.store, id)).toEqual(["milk tea"]);
  }, 20_000);

  it("Mitglied ohne Echtzeit-Text: abgewiesen, zählt aber nicht als falsches Token", async () => {
    const lines: string[] = [];
    const app = await startApp({ log: createLogger({ write: (line) => void lines.push(line) }) });
    const denied = () => lines.some((l) => l.includes("access denied"));
    cleanup.push(() => app.close());
    const id = createPage(app.sync.store, { title: "Nur für mich" });
    const invited = (await post(`${app.url}/members/v1/invites`, { login: "ada@example.org", role: "member" })).body as { code: string };
    const { token } = (await post(`${app.url}/members/v1/join`, { code: invited.code, password: "another long passphrase" }, {})).body as { token: string };
    expect(token).toMatch(/^bdu_/);
    const member = provider(app.url, `text:${id}`, token);
    await expect.poll(member.failed, { timeout: 5000 }).not.toBe("");
    expect(member.p.isSynced).toBe(false);
    expect(denied()).toBe(false);
    const wrong = provider(app.url, `text:${id}`, "bdu_wrong");
    await expect.poll(wrong.failed, { timeout: 5000 }).not.toBe("");
    expect(denied()).toBe(true);
  });

  it("zwei Geräte bearbeiten dieselbe Seite live; Zustand überlebt einen Neustart", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-collab-"));
    const db = join(dir, "based.sqlite");
    const app = await startApp({ db, collabDebounce: 50 });
    const id = createPage(app.sync.store, { title: "Gemeinsam" });
    addChild(app.sync.store, id, "x1", "");

    const a = provider(app.url, `text:${id}`);
    const b = provider(app.url, `text:${id}`);
    await expect.poll(() => a.p.isSynced && b.p.isSynced && ytext(a.document, "x1") !== undefined, { timeout: 5000 }).toBe(true);

    ytext(a.document, "x1")!.insert(0, "Hallo von A");
    await expect.poll(() => ytext(b.document, "x1")?.toString(), { timeout: 5000 }).toBe("Hallo von A");
    // BSD-220: als Record geschrieben (erreicht so Sync v2 und den Swift-Client).
    await expect.poll(() => storeTexts(app.sync.store, id), { timeout: 5000 }).toEqual(["Hallo von A"]);

    await expect.poll(() => app.collab.opts.states.load(`text:${id}`)?.length ?? 0, { timeout: 5000 }).toBeGreaterThan(0);
    a.p.destroy();
    b.p.destroy();
    await app.close();

    const again = await startApp({ db });
    cleanup.push(() => again.close());
    const c = provider(again.url, `text:${id}`);
    await expect.poll(() => ytext(c.document, "x1")?.toString(), { timeout: 5000 }).toBe("Hallo von A");
  });

  it("BSD-220: der Server füllt das Y.Doc einmal aus den Records – zwei Geräte sehen den Inhalt nicht doppelt", async () => {
    const app = await startApp({ collabDebounce: 50 });
    cleanup.push(() => app.close());
    const id = createPage(app.sync.store, { title: "Vorhanden" });
    addChild(app.sync.store, id, "x1", "Erster Absatz", "a0");
    addChild(app.sync.store, id, "x2", "Zweiter Absatz", "a1");
    const a = provider(app.url, `text:${id}`);
    const b = provider(app.url, `text:${id}`);
    await expect.poll(() => a.p.isSynced && b.p.isSynced, { timeout: 5000 }).toBe(true);
    const expected = { x1: "Erster Absatz", x2: "Zweiter Absatz" };
    await expect.poll(() => yTexts(a.document), { timeout: 5000 }).toEqual(expected);
    await expect.poll(() => yTexts(b.document), { timeout: 5000 }).toEqual(expected);
    expect(a.document.getMap(META_MAP).get(META_ORIGIN)).toBe("server");
    // Laden ändert keine Records.
    expect(storeTexts(app.sync.store, id)).toEqual(["Erster Absatz", "Zweiter Absatz"]);
  });

  it("BSD-220: Record-Änderungen (Sync-Push, MCP) erreichen die Geräte über Yjs", async () => {
    const app = await startApp({ collabDebounce: 50 });
    cleanup.push(() => app.close());
    const id = createPage(app.sync.store, { title: "Swift schreibt" });
    addChild(app.sync.store, id, "x1", "alt");
    const a = provider(app.url, `text:${id}`);
    await expect.poll(() => a.p.isSynced && ytext(a.document, "x1") !== undefined, { timeout: 5000 }).toBe(true);
    app.sync.store.setText("x1", "neu vom Swift-Client");
    addChild(app.sync.store, id, "x2", "dazu", "a5");
    await expect.poll(() => yTexts(a.document), { timeout: 5000 }).toEqual({ x1: "neu vom Swift-Client", x2: "dazu" });
  });

  it("ein Gerät mit und eines ohne Echtzeit-Text tippen gleichzeitig in dieselbe Zeile: kein Zeichen fehlt", async () => {
    const app = await startApp({ collabDebounce: 50 });
    cleanup.push(() => app.close());
    const id = createPage(app.sync.store, { title: "Gemischt" });
    addChild(app.sync.store, id, "x1", "|");
    const live = provider(app.url, `text:${id}`);
    await expect.poll(() => live.p.isSynced && ytext(live.document, "x1") !== undefined, { timeout: 12_000 }).toBe(true);
    const ws = openWorkspace(openNodeDatabase(), { node: "RECORDS1" });
    const plainDevice = new SyncClient(ws.store, ws.persistence, { baseURL: app.url, token: TOKEN });
    await plainDevice.syncOnce();
    const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
    let typing = true;
    const rounds = (async () => { while (typing) { await plainDevice.syncOnce(); await pause(15); } })();
    const right = "abcdefghijklmnopqrstuvwxyz0123456789", left = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    await Promise.all([
      (async () => { for (const c of right) { const t = ytext(live.document, "x1")!; t.insert(t.length, c); await pause(23); } })(),
      (async () => { for (const c of left) { const t = plainText(ws.store.blocks.get("x1")?.text), at = t.indexOf("|"); ws.store.setText("x1", t.slice(0, at) + c + t.slice(at)); await pause(31); } })(),
    ]);
    typing = false;
    await rounds;
    await expect.poll(async () => { await plainDevice.syncOnce(); return plainText(ws.store.blocks.get("x1")?.text); }, { timeout: 12_000 }).toBe(`${left}|${right}`);
    // Der letzte Push kann noch einmal zurückgekommen sein (hier war Neues); erst die nächste Runde bringt ihn dann hin.
    await expect.poll(async () => { await plainDevice.syncOnce(); return ytext(live.document, "x1")?.toString(); }, { timeout: 12_000 }).toBe(`${left}|${right}`);
    expect(storeTexts(app.sync.store, id)).toEqual([`${left}|${right}`]);
  }, 40_000);

  it("BSD-220: zwei Geräte ändern offline denselben Absatz – nach dem Abgleich sind beide Änderungen da", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-collab-"));
    const db = join(dir, "based.sqlite");
    let app = await startApp({ db, collabDebounce: 50 });
    const id = createPage(app.sync.store, { title: "Konflikt" });
    addChild(app.sync.store, id, "x1", "Hallo Welt");
    const a = provider(app.url, `text:${id}`);
    const b = provider(app.url, `text:${id}`);
    await expect.poll(() => a.p.isSynced && b.p.isSynced && ytext(b.document, "x1") !== undefined, { timeout: 5000 }).toBe(true);
    expect(ytext(a.document, "x1")!.toString()).toBe("Hallo Welt");

    // Beide offline (Server weg), beide ändern denselben Absatz.
    a.p.destroy();
    b.p.destroy();
    await app.close();
    ytext(a.document, "x1")!.insert(0, "A: ");
    const tb = ytext(b.document, "x1")!;
    tb.insert(tb.length, " (B)");

    // Wieder online: dieselben Y.Docs (lokal gespeicherter Stand) verbinden sich neu.
    app = await startApp({ db, collabDebounce: 50 });
    cleanup.push(() => app.close());
    const pa = provider(app.url, `text:${id}`, TOKEN, a.document);
    const pb = provider(app.url, `text:${id}`, TOKEN, b.document);
    await expect.poll(() => pa.p.isSynced && pb.p.isSynced, { timeout: 5000 }).toBe(true);
    await expect.poll(() => ytext(a.document, "x1")!.toString(), { timeout: 5000 }).toBe("A: Hallo Welt (B)");
    await expect.poll(() => ytext(b.document, "x1")!.toString(), { timeout: 5000 }).toBe("A: Hallo Welt (B)");
    await expect.poll(() => storeTexts(app.sync.store, id), { timeout: 5000 }).toEqual(["A: Hallo Welt (B)"]);
    expect(app.sync.store.blocks.get("x1")?.type).toBe("text");
  });

  it("BSD-220: ein Text für einen unbekannten Block oder ein falscher Typ beendet den Server nicht und ändert keine Records", async () => {
    const app = await startApp({ collabDebounce: 50 });
    cleanup.push(() => app.close());
    const id = createPage(app.sync.store, { title: "Kaputt" });
    addChild(app.sync.store, id, "x1", "bleibt");
    const a = provider(app.url, `text:${id}`);
    await expect.poll(() => a.p.isSynced && ytext(a.document, "x1") !== undefined, { timeout: 5000 }).toBe(true);
    const before = app.sync.store.allRecords().length;
    a.document.transact(() => {
      a.document.getMap(TEXTS).set("gibt-es-nicht", new Y.Text("lose"));
      a.document.getMap(TEXTS).set("auch-nicht", new Y.Map() as never);
    });
    await new Promise((r) => setTimeout(r, 300));
    expect(storeTexts(app.sync.store, id)).toEqual(["bleibt"]);
    expect(app.sync.store.allRecords().length).toBe(before);
    expect((await fetch(app.url + "/health")).status).toBeLessThan(500);
  });

  it("falscher Token, unbekannte Seite oder altes Seiten-Dokument (page:): abgewiesen; alter Zustand bleibt gespeichert", async () => {
    const app = await startApp();
    cleanup.push(() => app.close());
    const id = createPage(app.sync.store, { title: "Privat" });
    const wrong = provider(app.url, `text:${id}`, "falsch");
    await expect.poll(() => wrong.failed(), { timeout: 5000 }).not.toBe("");
    const unknown = provider(app.url, "text:gibt-es-nicht");
    await expect.poll(() => unknown.failed(), { timeout: 5000 }).not.toBe("");
    expect(wrong.p.isSynced).toBe(false);
    // BSD-407 Teil 4c: Ein Y-Zustand aus der BlockNote-Zeit liegt noch in der Datenbank – er wird nicht geladen,
    // nicht verändert und nicht gelöscht.
    const old = new Y.Doc();
    old.getXmlFragment("blocks").insert(0, [new Y.XmlElement("blockGroup")]);
    const oldState = Y.encodeStateAsUpdate(old);
    app.collab.opts.states.save(`page:${id}`, oldState);
    const retired = provider(app.url, `page:${id}`);
    await expect.poll(() => retired.failed(), { timeout: 5000 }).not.toBe("");
    // Hocuspocus meldet dem Client nur „permission-denied“; die Meldung steht im Server-Log.
    expect(RETIRED_DOC_MESSAGE).toMatch(/Update Based/);
    expect(retired.p.isSynced).toBe(false);
    expect(app.collab.opts.states.load(`page:${id}`)).toEqual(oldState);
    expect(app.collab.sessions.size).toBe(0);
  });

  it("Text einer gelöschten Seite geht, sobald die Löschung abgelaufen ist; alles andere bleibt", async () => {
    const app = await startApp({ compactEvery: 50 });
    cleanup.push(() => app.close());
    const { store } = app.sync, states = app.collab.opts.states;
    const kept = createPage(store, { title: "Bleibt" }), gone = createPage(store, { title: "Weg" }), recent = createPage(store, { title: "Eben gelöscht" });
    const stored = (updated: number, ...names: string[]) => { for (const n of names) { states.save(n, new Uint8Array([0, 0])); states.db.run("UPDATE yjs_documents SET updated = ? WHERE name = ?", [updated, n]); } };
    const now = Date.now(), day = 86_400_000, old = (now - 100 * day) / 1000;
    stored(old, `text:${kept}`, `text:${gone}`, `text:${recent}`, `page:${gone}`);
    stored(now / 1000, "text:gerade-geschrieben");
    const push = async (id: string, millis: number) => expect((await post(`${app.url}/sync/v2/push`, { records: [], deletions: [{ kind: "block", id, stamp: { millis, counter: 0, node: "dev" } }] })).status).toBe(200);
    await push(gone, now + 1000);
    expect(app.collab.forgetDeleted(90)).toBe(0); // die Löschung ist noch nicht abgelaufen
    app.sync.compactTombstones(90, now + 91 * day);
    await push(recent, now + 1000);
    await expect.poll(() => states.load(`text:${gone}`), { timeout: 5000 }).toBeUndefined(); // regelmäßiges Aufräumen
    for (const n of [`text:${kept}`, `text:${recent}`, `page:${gone}`, "text:gerade-geschrieben"]) expect(states.load(n), n).toBeDefined();
  });

  it("andere WebSocket-Pfade: 404", async () => {
    const app = await startApp();
    cleanup.push(() => app.close());
    const ws = new WebSocket(app.url.replace("http", "ws") + "/anders");
    const result = await new Promise<string>((r) => {
      ws.onerror = () => r("error");
      ws.onopen = () => r("open");
    });
    expect(result).toBe("error");
  });
});

it("ein Leser, dessen Verbindung stillsteht, wird getrennt; die anderen schreiben weiter", async () => {
  const app = await startApp({ collabMaxBacklog: 200_000 });
  cleanup.push(() => app.close());
  const id = createPage(app.sync.store, { title: "Lang" });
  addChild(app.sync.store, id, "x1", "start");
  const sockets: WebSocket[] = [];
  class Still extends WebSocket { constructor(url: string, protocols?: string[]) { super(url, protocols); sockets.push(this); } }
  const reader = new HocuspocusProvider({ url: app.url.replace("http", "ws") + "/collab", name: `text:${id}`, token: TOKEN, document: new Y.Doc(), WebSocketPolyfill: Still } as never);
  cleanup.push(() => reader.destroy());
  const writer = provider(app.url, `text:${id}`);
  await expect.poll(() => reader.isSynced && writer.p.isSynced, { timeout: 5000 }).toBe(true);
  const connections = () => app.collab.hocuspocus.documents.get(`text:${id}`)?.getConnections().length;
  expect(connections()).toBe(2);
  (sockets[0] as unknown as { _socket: Socket })._socket.pause();
  const t = ytext(writer.document, "x1")!;
  for (let i = 0; i < 150 && connections() === 2; i++) {
    t.delete(0, t.length);
    t.insert(0, "x".repeat(100_000) + i);
    await new Promise((r) => setTimeout(r, 5));
  }
  expect(connections()).toBe(1);
  expect(writer.p.isSynced).toBe(true);
}, 20_000);
