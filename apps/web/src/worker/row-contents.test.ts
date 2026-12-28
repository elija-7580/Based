// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Eine geöffnete Datenbank bringt ihre Zeilen ohne deren Inhalt in den Hauptthread; wer ihn braucht, bekommt ihn vorher.
import { blockCommands, dbops, loadRowContents, plainText, subtree, withRowContents, type Block, type WireRecord } from "@based/core";
import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, describe, expect, it } from "vitest";
import { StoreClient } from "./client.js";
import { StoreHost } from "./host.js";
import "./features.js"; // schon übersetzt, bevor die Uhr eines Tests läuft (der Host lädt ihn sonst erst im Test)
import type { Endpoint, Event, PageRecords, RequestMessage } from "./protocol.js";

const hosts: StoreHost[] = [];
afterEach(() => { for (const h of hosts.splice(0)) h.stop(); });
const settle = () => new Promise((r) => setTimeout(r, 15));

async function setup(old = false) {
  const clients: Set<(e: { data: Event }) => void>[] = [];
  const db = openNodeDatabase(":memory:");
  const host = new StoreHost({
    post: (e) => { const c = structuredClone(e); setTimeout(() => clients.forEach((s) => s.forEach((f) => f({ data: c })))); },
    open: async ({ device }) => ({ ...openWorkspace(db, { device }), persistent: true }), defer: (fn) => setTimeout(fn, 0),
  });
  hosts.push(host);
  let queue = Promise.resolve();
  let n = 0;
  const connect = () => {
    // Zwei Tabs am selben Host: eigene Nummern je Tab, wie im Leader (leader.ts)
    const mine = new Set<(e: { data: Event }) => void>(), base = 1e6 * n++;
    clients.push(mine);
    const end: Endpoint<Event, RequestMessage> = {
      postMessage: (m) => {
        const c = structuredClone({ ...m, id: m.id + base }) as RequestMessage & { flat?: boolean };
        if (old) delete c.flat; // ein älterer Store-Tab kennt das Feld nicht
        setTimeout(() => { queue = queue.then(() => host.handle(c)); });
      },
      addEventListener: (_t, f) => mine.add((e) => {
        if (e.data.type !== "reply") return f(e);
        const id = e.data.id - base;
        if (id > 0 && id < 1e6) f({ data: { ...e.data, id } });
      }),
      removeEventListener: () => undefined,
    };
    return new StoreClient(end);
  };
  const client = connect();
  await client.init({});
  const store = host.ws!.store;
  const made = dbops.createDatabase(store, { parent: "w", title: "Notes", viewType: "table", sampleRows: 0 });
  const put = (id: string, parent: string, text: string, more: Partial<Block> = {}) => store.transact("t", (tx) => tx.put({ kind: "block", data: { id, parent, text, type: "text", sk: "a" + id, createdAt: 1, updatedAt: 1, ...more } as Block }));
  for (const r of ["R1", "R2"]) {
    put(r, "d:" + made.databaseID, "Row " + r, { type: "page" });
    put(r + "a", "b:" + r, "inside " + r);
    put(r + "b", `b:${r}a`, "deeper " + r);
  }
  await settle();
  return { host, client, connect, store, made, put };
}
const inside = (s: { children(p: string): string[] } & Parameters<typeof subtree>[0], row: string) => subtree(s, row).map((id) => plainText(s.blocks.get(id)?.text));

describe("Zeilen ohne Inhalt", () => {
  it("die Datenbank kommt ohne den Inhalt ihrer Zeilen; Vorlagen kommen ganz", async () => {
    const { client, made, put } = await setup();
    put("T", "d:" + made.databaseID, "Template", { type: "page", props: { isTemplate: true } });
    put("Ta", "b:T", "from template");
    const page = await client.openPage(made.blockID);
    expect(page.store.children("d:" + made.databaseID)).toEqual(["R1", "R2", "T"]);
    expect(inside(page.store, "R1")).toEqual([]);
    expect(inside(page.store, "T")).toEqual(["from template"]);
  });

  it("Duplizieren holt den Inhalt vorher: die gespeicherte Kopie ist vollständig, ⌘Z nimmt sie ganz zurück", async () => {
    const { client, store, made } = await setup();
    const page = await client.openPage(made.blockID);
    withRowContents(page.store, ["R1", "R2"], () => dbops.duplicateRows(page.store, ["R1", "R2"]));
    await settle(); await settle();
    const copies = store.children("d:" + made.databaseID).filter((id) => !/^R\d$/.test(id));
    expect(copies.map((id) => inside(store, id)).sort()).toEqual([["inside R1", "deeper R1"], ["inside R2", "deeper R2"]]);
    const ids = copies.flatMap((id) => [id, ...subtree(store, id)]);
    page.store.undo();
    await settle();
    expect(ids.filter((id) => store.blocks.has(id))).toEqual([]);
    expect(inside(store, "R1")).toEqual(["inside R1", "deeper R1"]);
  });

  it("kommt der Inhalt nicht, entsteht keine leere Kopie", async () => {
    const { host, client, store, made } = await setup();
    const page = await client.openPage(made.blockID);
    host.rowContents = host.openPage = () => { throw new Error("gone"); };
    withRowContents(page.store, ["R1"], () => dbops.duplicateRow(page.store, "R1"));
    await settle(); await settle();
    expect(store.children("d:" + made.databaseID)).toEqual(["R1", "R2"]);
  });

  it("nachgeholt ist der Stand des Workers: Gelöschtes verschwindet, Neues kommt, Späteres läuft mit", async () => {
    const { client, store, made, put } = await setup();
    const page = await client.openPage(made.blockID);
    await loadRowContents(page.store, ["R1"]);
    expect(inside(page.store, "R1")).toEqual(["inside R1", "deeper R1"]);
    store.transact("t", (tx) => store.deleteBlocksIn(tx, ["R1b"]));
    put("R1c", "b:R1", "later");
    await settle();
    expect(inside(page.store, "R1")).toEqual(["inside R1", "later"]);
    await loadRowContents(page.store, ["R1"]);
    expect(inside(page.store, "R1")).toEqual(["inside R1", "later"]);
  });

  it("Synced-Original im Text einer Zeile kommt mit ihrem Inhalt", async () => {
    const { client, host, made, put } = await setup();
    const other = host.command({ op: "createPage", title: "Other" }) as string;
    put("orig", "b:" + other, "", { type: "syncedBlock" });
    put("shared", "b:orig", "shared text");
    put("copy", "b:R1", "", { type: "syncedBlock", props: { syncSource: "orig" } });
    const page = await client.openPage(made.blockID);
    expect(page.store.blocks.has("shared")).toBe(false);
    await loadRowContents(page.store, ["R1"]);
    expect(page.store.blocks.has("shared")).toBe(true);
  });

  it("zeigt eine Ansicht Seiteninhalt, ist er da – von Anfang an oder sobald es sie gibt", async () => {
    const { client, store, made } = await setup();
    const page = await client.openPage(made.blockID);
    dbops.addView(page.store, made.blockID, "gallery");
    await settle(); await settle();
    expect(inside(page.store, "R1")).toEqual(["inside R1", "deeper R1"]);
    page.close();
    await settle(); await settle();
    const again = await client.openPage(made.blockID);
    expect(again).not.toBe(page);
    expect([...store.views.values()].some((v) => v.type === "gallery")).toBe(true);
    expect(inside(again.store, "R1")).toEqual(["inside R1", "deeper R1"]);
    expect(loadRowContents(again.store, ["R1"])).toBeUndefined();
  });

  it("aus einer Zeile herausgezogen, bringt ein Block mit, was in ihm steht", async () => {
    const { client, store, made } = await setup();
    const page = await client.openPage(made.blockID);
    store.transact("t", (tx) => tx.update("R1a", (b) => { b.parent = "b:" + made.blockID; }));
    await settle();
    expect(inside(page.store, "R1a")).toEqual(["deeper R1"]);
  });

  it("nach einem Wechsel des Store-Tabs bleibt Nachgeholtes und hier Geschriebenes stehen", async () => {
    const { client, store, made } = await setup();
    const page = await client.openPage(made.blockID);
    withRowContents(page.store, ["R1"], () => dbops.duplicateRow(page.store, "R1"));
    await settle(); await settle();
    await client.resync();
    const copy = store.children("d:" + made.databaseID).find((id) => !/^R\d$/.test(id))!;
    expect(inside(page.store, copy)).toEqual(["inside R1", "deeper R1"]);
    expect(inside(page.store, "R2")).toEqual(["inside R2", "deeper R2"]);
    page.store.undo();
    await settle();
    expect(store.blocks.has(copy)).toBe(false);
  });

  it("zwei Tabs: der zweite nimmt dem ersten nichts weg", async () => {
    const { client, connect, store, made } = await setup();
    const a = await client.openPage(made.blockID);
    await loadRowContents(a.store, ["R1"]);
    const b = await connect().openPage(made.blockID);
    store.transact("t", (tx) => store.deleteBlocksIn(tx, ["R1b"]));
    await settle();
    expect(inside(a.store, "R1")).toEqual(["inside R1"]);
    await loadRowContents(b.store, ["R2"]);
    expect(inside(b.store, "R2")).toEqual(["inside R2", "deeper R2"]);
  });

  it("⌘Z, bevor der Inhalt da ist, nimmt das Duplizieren zurück und nicht den Schritt davor", async () => {
    const { client, store, made } = await setup();
    const page = await client.openPage(made.blockID);
    page.store.setText("R1", "Renamed");
    await settle();
    withRowContents(page.store, ["R1"], () => dbops.duplicateRow(page.store, "R1"));
    page.store.undo();
    await settle(); await settle();
    expect(store.children("d:" + made.databaseID)).toEqual(["R1", "R2"]);
    expect(plainText(store.blocks.get("R1")!.text)).toBe("Renamed");
    page.store.undo();
    await settle();
    expect(plainText(store.blocks.get("R1")!.text)).toBe("Row R1");
    page.store.redo();
    await settle();
    expect(plainText(store.blocks.get("R1")!.text)).toBe("Renamed");
  });

  it("eine alte Antwort nimmt nichts weg, was hier zurückgeholt oder nicht gespeichert ist", async () => {
    const { client, host, store, made } = await setup();
    const page = await client.openPage(made.blockID);
    await loadRowContents(page.store, ["R1"]);
    const answer = host.rowContents.bind(host);
    host.rowContents = (p, ids) => answer(p, ids).filter((r) => !["R1a", "R1b"].includes((r.data as Block).id));
    withRowContents(page.store, ["R1"], () => dbops.duplicateRow(page.store, "R1"));
    await settle(); await settle();
    const copy = store.children("d:" + made.databaseID).find((id) => !/^R\d$/.test(id))!;
    expect(inside(page.store, "R1")).toEqual(["inside R1", "deeper R1"]);
    expect(inside(store, copy)).toEqual(["inside R1", "deeper R1"]);
  });

  it("wer die Datenbank gleich verlässt, bekommt die Kopie trotzdem", async () => {
    const { client, store, made } = await setup();
    const page = await client.openPage(made.blockID);
    withRowContents(page.store, ["R1"], () => dbops.duplicateRow(page.store, "R1"));
    page.close();
    await settle(); await settle(); await settle();
    const copy = store.children("d:" + made.databaseID).find((id) => !/^R\d$/.test(id))!;
    expect(inside(store, copy)).toEqual(["inside R1", "deeper R1"]);
    expect(await client.openPage(made.blockID)).not.toBe(page);
  });

  it("kennt der Store-Tab die Frage nicht oder die Seite noch nicht, kommt alles, und die Kopie entsteht", async () => {
    for (const how of ["schweigt", "kennt die Seite nicht"]) {
      const { client, host, store, made } = await setup();
      const page = await client.openPage(made.blockID);
      const handle = host.handle.bind(host);
      host.handle = async (m) => { if (m.type !== "rowContents" || how !== "schweigt") return handle(m); };
      if (how !== "schweigt") (host as unknown as { openPages: Map<string, unknown> }).openPages.clear();
      withRowContents(page.store, ["R1"], () => dbops.duplicateRow(page.store, "R1"));
      if (how === "schweigt") await client.resync();
      await settle(); await settle(); await settle();
      const copy = store.children("d:" + made.databaseID).find((id) => !/^R\d$/.test(id));
      expect(copy, how).toBeDefined();
      expect(inside(store, copy!), how).toEqual(["inside R1", "deeper R1"]);
    }
  });

  it("eine Zeile kommt ganz oder gar nicht: Ändert ein anderer etwas darin, kommt kein einzelner Block", async () => {
    const { client, store, made, put } = await setup();
    const page = await client.openPage(made.blockID);
    store.transact("t", (tx) => tx.update("R1a", (b) => { b.text = "changed"; }));
    await settle();
    expect(page.store.blocks.has("R1a")).toBe(false);
    // Hineingezogen, was die Replik schon hatte: dann die ganze Zeile
    await loadRowContents(page.store, ["R2"]);
    store.transact("t", (tx) => tx.update("R2a", (b) => { b.parent = "b:R1"; b.sk = "z"; }));
    await settle();
    expect(inside(page.store, "R1")).toEqual(["changed", "inside R2", "deeper R1", "deeper R2"]);
    // Hineingeschrieben aus diesem Fenster ebenso
    put("R3", "d:" + made.databaseID, "Row R3", { type: "page" });
    put("R3a", "b:R3", "inside R3");
    await settle();
    page.store.transact("t", (tx) => tx.put({ kind: "block", data: { id: "R3z", parent: "b:R3", type: "text", text: "mine", sk: "z", createdAt: 1, updatedAt: 1 } as Block }));
    await settle(); await settle();
    expect(inside(page.store, "R3")).toEqual(["inside R3", "mine"]);
  });

  it("eine hier angelegte Zeile läuft weiter mit, auch was andere darin schreiben", async () => {
    const { client, store, made, put } = await setup();
    const page = await client.openPage(made.blockID);
    const row = dbops.addRow(page.store, made.databaseID)!;
    await settle();
    put("new-a", "b:" + (typeof row === "string" ? row : (row as { id: string }).id), "by someone else");
    await settle();
    expect(page.store.blocks.has("new-a")).toBe(true);
    expect(store.blocks.has("new-a")).toBe(true);
  });

  it("zwei Tabs: Öffnet der zweite, haben beide alles, auch Originale aus anderen Zeilen und von anderen Seiten", async () => {
    for (const old of [false, true]) {
      const { client, connect, host, made, put } = await setup();
      const other = host.command({ op: "createPage", title: "Other" }) as string;
      put("orig", "b:" + other, "", { type: "syncedBlock" });
      put("shared", "b:orig", "shared text");
      put("copy", "b:R1", "", { type: "syncedBlock", props: { syncSource: "orig" } });
      put("own", "b:R1", "", { type: "syncedBlock" });
      put("own-text", "b:own", "own text");
      put("own-copy", "b:R2", "", { type: "syncedBlock", props: { syncSource: "own" } });
      const a = await client.openPage(made.blockID);
      const second = connect();
      const b = old ? undefined : await second.openPage(made.blockID);
      if (old) await second.request({ type: "openPage", pageID: made.blockID });
      await settle();
      for (const s of [a, b]) if (s) for (const id of ["R1b", "R2b", "shared", "own-text", "own-copy"]) expect(s.store.blocks.has(id), id).toBe(true);
    }
  });

  it("aus einer Zeile herausgezogen, kommt auch das Original einer Kopie darin mit", async () => {
    const { client, store, host, made, put } = await setup();
    const other = host.command({ op: "createPage", title: "Other" }) as string;
    put("orig", "b:" + other, "", { type: "syncedBlock" });
    put("shared", "b:orig", "shared text");
    put("copy", "b:R1a", "", { type: "syncedBlock", props: { syncSource: "orig" } });
    const page = await client.openPage(made.blockID);
    await loadRowContents(page.store, ["R2"]);
    store.transact("t", (tx) => tx.update("R1a", (b) => { b.parent = "b:R2"; }));
    await settle();
    expect(page.store.blocks.has("copy")).toBe(true);
    expect(page.store.blocks.has("shared")).toBe(true);
  });

  it("„Paste synced block“ im Peek findet ein Original in einer anderen Zeile", async () => {
    const { client, made, put } = await setup();
    put("own", "b:R1", "", { type: "syncedBlock" });
    put("own-text", "b:own", "own text");
    const page = await client.openPage(made.blockID);
    expect(await client.includeSynced("R2", "own", page.store)).toBe(true);
    expect(page.store.blocks.has("own-text")).toBe(true);
    expect(inside(page.store, "R1")).toContain("deeper R1");
  });

  it("aus der Zwischenablage kommt ein Block mit allem, was in ihm steht", async () => {
    const { client, store, made } = await setup();
    const page = await client.openPage(made.blockID);
    await loadRowContents(page.store, ["R2"]);
    // Der Replik ist nur der äußere Block bekannt (z. B. als Vorfahr eines Synced-Originals).
    page.receive([{ kind: "block", data: store.blocks.get("R1a")! }], []);
    const records = ["R1a", "R1b"].map((id): WireRecord => ({ kind: "block", data: store.blocks.get(id)! }));
    blockCommands.insertContentAfter(page.store, "R2a", { based: { roots: ["R1a"], records } } as never);
    expect(inside(page.store, "R2")).toEqual(["inside R2", "inside R1", "deeper R2", "deeper R1"]);
  });

  it("ein älterer Store-Tab schickt alles, ein älteres Fenster bekommt alles", async () => {
    const { client, host, made } = await setup(true);
    const page = await client.openPage(made.blockID);
    expect(inside(page.store, "R1")).toEqual(["inside R1", "deeper R1"]);
    expect(loadRowContents(page.store, ["R1"])).toBeUndefined();
    const r = host.openPage(made.blockID) as PageRecords;
    expect(r.flat).toBeUndefined();
    expect(r.records.map((x: WireRecord) => x.kind === "block" && x.data.id)).toContain("R1b");
  });
});
