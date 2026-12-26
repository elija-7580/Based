// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Zwei Geräte ändern denselben Block, ohne voneinander zu wissen: Beides bleibt, nichts steht doppelt da, alle
// Geräte und der Server enden beim selben Stand.
import { copyFileSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { canonicalStringify, keyOf, type WireRecord } from "@based/core";
import { openWorkspace, SyncClient, type SqlDatabase } from "../src/index.js";
import { openNodeDatabase } from "../src/drivers/node.js";
import { FakeServer } from "./fake-server.js";

const block = (id: string, text: string, extra: Record<string, unknown> = {}) => ({ kind: "block", data: { id, type: "paragraph", parent: "b:p", sk: "a0", text, createdAt: 0, updatedAt: 0, ...extra } }) as unknown as WireRecord;

function device(server: FakeServer, node: string, db: SqlDatabase = openNodeDatabase()) {
  const { store, persistence } = openWorkspace(db, { node, propertyRecords: server.store.propertyRecords });
  const sync = new SyncClient(store, persistence, { baseURL: "https://based.test/", token: server.token, fetch: server.fetch, pageSize: 500 });
  return { store, persistence, db, sync, text: () => store.blocks.get("x")?.text, type: (t: string) => store.setText("x", t) };
}
type Device = ReturnType<typeof device>;
/** Vor diesem Stand: Client einer Version, die nichts zusammenführt. */
function old(d: Device) {
  Object.assign(d.sync, { mergeIncoming: (r: WireRecord[]) => r, mergeBeforePush: async () => {} });
  return d;
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function pair(text = "Gemeinsam") {
  const server = new FakeServer();
  const a = device(server, "AAAAAAAA"), b = device(server, "BBBBBBBB");
  a.store.transact("New", (tx) => {
    tx.put({ kind: "block", data: { id: "p", type: "page", parent: "w", sk: "a0", text: "Seite", createdAt: 0, updatedAt: 0 } } as unknown as WireRecord);
    tx.put(block("x", text));
  });
  await a.sync.syncOnce();
  await b.sync.syncOnce();
  expect(b.text()).toBe(text);
  await wait(5);
  return { server, a, b };
}
async function settle(server: FakeServer, ...all: Device[]) {
  for (let i = 0; i < 3; i++) for (const d of all) await d.sync.syncOnce();
  const text = server.store.blocks.get("x")?.text;
  for (const d of all) expect(d.text()).toEqual(text);
  const seq = server.persistence.maxSeq();
  for (const d of all) await d.sync.syncOnce();
  expect(server.persistence.maxSeq()).toBe(seq); // kein Hin und Her
  return text;
}

describe("Zwei Geräte ändern dieselbe Zeile", () => {
  for (const first of ["a", "b"] as const) {
    it(`beide offline, ${first} kommt zuerst zurück`, async () => {
      const { server, a, b } = await pair();
      a.type("Gemeinsam OFFA");
      await wait(5);
      b.type("ONB Gemeinsam");
      const order = first === "a" ? [a, b] : [b, a];
      expect(await settle(server, ...order)).toBe("ONB Gemeinsam OFFA");
    });
  }

  it("über einen Neustart des Geräts hinweg", async () => {
    const { server, a, b } = await pair();
    a.type("Gemeinsam OFFA");
    b.type("ONB Gemeinsam");
    await b.sync.syncOnce();
    const again = device(server, "AAAAAAAA", a.db);
    expect(await settle(server, again, b)).toBe("ONB Gemeinsam OFFA");
  });

  it("beide schicken gleichzeitig: wer überschrieben wurde, führt nach", async () => {
    const { server, a, b } = await pair();
    a.type("Gemeinsam EINS");
    await wait(5);
    b.type("ZWEI Gemeinsam");
    await wait(5);
    // b sieht nichts Neues und schickt erst nach a
    Object.assign(b.sync, { mergeBeforePush: async () => {} });
    await a.sync.syncOnce();
    await b.sync.syncOnce();
    expect(server.store.blocks.get("x")?.text).toBe("ZWEI Gemeinsam");
    expect(await settle(server, a, b)).toBe("ZWEI Gemeinsam EINS");
  });

  it("nacheinander: eine gesehene Änderung darf gelöscht werden und kommt nicht wieder", async () => {
    const { server, a, b } = await pair();
    a.type("Gemeinsam falsch");
    await a.sync.syncOnce();
    await b.sync.syncOnce();
    await wait(5);
    b.type("Gemeinsam");
    expect(await settle(server, b, a)).toBe("Gemeinsam");
  });

  it("viele Runden hin und her: nichts verloren, nichts doppelt", async () => {
    const { server, a, b } = await pair("#");
    for (let i = 0; i < 12; i++) {
      a.type(`${a.text() as string} a${i}`);
      b.type(`b${i} ${b.text() as string}`);
      if (i % 3 !== 0) await a.sync.syncOnce();
      if (i % 4 !== 1) await b.sync.syncOnce();
    }
    const words = String(await settle(server, a, b)).split(" ");
    for (let i = 0; i < 12; i++) for (const w of [`a${i}`, `b${i}`]) expect(words.filter((x) => x === w)).toHaveLength(1);
  });

  it("drei Geräte ohne Pause: es kommt zur Ruhe", async () => {
    const { server, a, b } = await pair("0");
    const c = device(server, "CCCCCCCC");
    await c.sync.syncOnce();
    const all = [a, b, c];
    for (let i = 1; i <= 30; i++) {
      const d = all[i % 3]!;
      // Wechselnd ersetzen, anhängen und verschieben, ohne je auf die anderen zu warten
      if (i % 4 === 0) d.store.transact("Move", (tx) => tx.update("x", (x) => { x.sk = `a${i}`; }));
      else d.type(i % 2 ? `${i}` : `${d.text() as string} ${i}`);
      if (i % 5 !== 0) await all[(i * 7) % 3]!.sync.syncOnce();
    }
    await settle(server, a, b, c);
  });

  it("die Antwort auf den Push geht verloren", async () => {
    const { server, a, b } = await pair();
    a.type("Gemeinsam EINS");
    const push = server.push.bind(server);
    server.push = (body) => { push(body); throw new TypeError("connection lost"); };
    await expect(a.sync.syncOnce()).rejects.toThrow();
    server.push = push;
    a.type("Gemeinsam EINS ZWEI");
    expect(await settle(server, a, b)).toBe("Gemeinsam EINS ZWEI");
  });

  it("Datenbankzeile: Titel hier, Werte dort", async () => {
    const { server, a, b } = await pair();
    a.store.transact("Edit", (tx) => tx.update("x", (x) => { (x as unknown as { values: object }).values = { s: { text: { _0: "neu" } } }; }));
    b.type("Titel Gemeinsam");
    await settle(server, a, b);
    expect(server.store.blocks.get("x")).toMatchObject({ text: "Titel Gemeinsam", values: { s: { text: { _0: "neu" } } } });
  });
});

describe("Mit älteren Versionen", () => {
  it("das ältere Gerät schickt zuerst", async () => {
    const { server, a, b } = await pair();
    old(b);
    b.type("ALT Gemeinsam");
    a.type("Gemeinsam NEU");
    await b.sync.syncOnce();
    expect(await settle(server, a, b)).toBe("ALT Gemeinsam NEU");
  });
  it("das ältere Gerät überschreibt danach, was es nicht gesehen hat", async () => {
    const { server, a, b } = await pair();
    old(b);
    a.type("Gemeinsam NEU");
    await wait(5);
    b.type("ALT Gemeinsam");
    await wait(5);
    await a.sync.syncOnce();
    await b.sync.syncOnce();
    expect(await settle(server, a, b)).toBe("ALT Gemeinsam NEU");
  });
});

describe("Was gemerkt wird", () => {
  it("vorhandene Datei ohne Ausgangsstände: läuft weiter wie bisher und merkt ab der nächsten Änderung", async () => {
    const { server, a, b } = await pair();
    a.type("Gemeinsam OFFA");
    a.persistence.clearBases(); // wie mit der Vorversion getippt
    b.type("ONB Gemeinsam");
    await b.sync.syncOnce();
    await settle(server, a, b);
    a.type(`${a.text() as string} EINS`);
    b.type(`ZWEI ${b.text() as string}`);
    expect(await settle(server, a, b)).toMatch(/^ZWEI .* EINS$/);
  });
  it("ohne Server nichts, beim ersten Push das Neue, Fremdes räumt auf", async () => {
    const { store, persistence } = openWorkspace(openNodeDatabase(), {});
    store.transact("New", (tx) => tx.put(block("x", "eins")));
    store.setText("x", "zwei");
    expect(persistence.editedBlocks().size).toBe(0);
    const { a, b } = await pair();
    // Geht die Antwort auf den ersten Push verloren, muss er trotzdem als Ausgangsstand bekannt sein
    expect([...a.persistence.editedBlocks()]).toContain("x");
    a.type("A Gemeinsam");
    expect(a.persistence.bases("x").map((r) => r.record.data)).toMatchObject([{ text: "Gemeinsam" }]);
    await a.sync.syncOnce();
    await b.sync.syncOnce();
    await wait(5);
    b.type("A Gemeinsam B");
    await b.sync.syncOnce();
    await a.sync.syncOnce();
    expect(a.text()).toBe("A Gemeinsam B");
    expect(a.persistence.editedBlocks().has("x")).toBe(false);
    a.type("x");
    a.store.transact("Delete", (tx) => tx.remove(keyOf("block", "x")));
    expect(a.persistence.editedBlocks().has("x")).toBe(false);
  });
});

describe("Ausgangsstände auf der Platte", () => {
  const texts = (d: Device) => d.persistence.bases("x").map((b) => (b.record.kind === "block" ? b.record.data.text : ""));
  it("scheitern danach viele Pushs, bleibt der letzte bestätigte Stand", async () => {
    const { server, a } = await pair("null");
    a.type("bestätigt");
    await a.sync.syncOnce();
    const fetcher: typeof fetch = async (i, o) => {
      if (String(i).includes("/push")) throw new TypeError("lost");
      return server.fetch(i, o);
    };
    Object.assign(a.sync, { fetcher });
    for (let i = 0; i < 12; i++) {
      a.type(`Versuch ${i}`);
      await a.sync.syncOnce().catch(() => undefined);
    }
    expect(texts(a)).toContain("bestätigt");
    expect(texts(a)).toContain("Versuch 11");
    expect(texts(a).length).toBeLessThanOrEqual(8);
  });
  it("bricht Echtzeit-Text immer wieder ab, wächst die Liste nicht ohne Ende", async () => {
    const { a } = await pair();
    a.type("los");
    for (let i = 0; i < 260; i++) a.persistence.sentLive([["x", `Stand ${i}`]], false);
    expect(texts(a).at(-1)).toBe("Stand 259");
    expect(texts(a).length).toBeLessThanOrEqual(202);
  });
  it("ein Beobachter ändert denselben Block noch einmal: Dessen Ausgangsstand bleibt der zusammengeführte", async () => {
    const { server, a, b } = await pair();
    a.type("Gemeinsam OFFA");
    b.type("ONB Gemeinsam");
    await b.sync.syncOnce();
    let once = true;
    a.store.observe((c) => { if (c.name === "Merge" && once) { once = false; a.store.transact("Weg", (tx) => tx.remove(keyOf("block", "x"))); } });
    await a.sync.syncOnce();
    expect(once).toBe(false);
    expect(a.persistence.editedBlocks().has("x")).toBe(false);
    await a.sync.syncOnce();
    expect(server.store.blocks.has("x")).toBe(false);
  });
});

describe("Vorhandene Beta-Daten", () => {
  const dir = fileURLToPath(new URL("./fixtures/beta/", import.meta.url));
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sqlite"))) {
    it(`${file}: beide Änderungen bleiben, alles andere bleibt unberührt`, async () => {
      const path = join(mkdtempSync(join(tmpdir(), "based-merge-")), "a.sqlite");
      copyFileSync(join(dir, file), path);
      const db = openNodeDatabase(path);
      const probe = openWorkspace(db, { node: "AAAAAAAA" });
      const server = new FakeServer({ propertyRecords: probe.store.propertyRecords });
      const a = device(server, "AAAAAAAA", db), other = openNodeDatabase();
      await a.sync.syncOnce();
      const b = device(server, "BBBBBBBB", other);
      await b.sync.syncOnce();
      const rest = (d: Device) => d.store.allRecords().filter((r) => r.data.id !== "fx-p" && r.kind !== "workspace").map((r) => canonicalStringify(r)).sort();
      const before = rest(a);
      const text = a.store.blocks.get("fx-p")?.text as string;
      expect(text).toContain("🙂");
      a.store.setText("fx-p", `${text} OFFA`);
      b.store.setText("fx-p", `ONB ${text}`);
      for (const d of [b, a, b]) await d.sync.syncOnce();
      for (const d of [a, b]) {
        expect(d.store.blocks.get("fx-p")?.text).toBe(`ONB ${text} OFFA`);
        expect(rest(d)).toEqual(before);
      }
    });
  }
});
