// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Weggeräumt wird nur, woran wirklich niemand etwas getan hat; alles andere bleibt liegen.
import { postPageComment } from "@based/brain";
import { boardObjectToBlock, keyBetween, parseWBObject, type Block, type BoardPageStep, type WBObject, type WorkspaceStore } from "@based/core";
import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, describe, expect, it } from "vitest";
import { StoreHost } from "./host.js";

let hosts: StoreHost[] = [];
afterEach(() => { hosts.forEach((h) => h.stop()); hosts = []; });

async function setup() {
  const db = openNodeDatabase(":memory:");
  const host = new StoreHost({ post: () => undefined, open: async ({ device }) => ({ ...openWorkspace(db, { device }), persistent: true }), defer: (fn) => fn() });
  hosts.push(host);
  await host.init(undefined, undefined, undefined);
  await host.loadFeatures(); // `trashUntouched` fragt das Brain, das erst nach dem Start nachkommt
  const store = host.ws!.store;
  return {
    host, store,
    page: () => host.command({ op: "createPage", format: { font: "serif" } }) as string,
    database: () => host.command({ op: "createDatabase", title: "Untitled database" }) as string,
    clear: (id: string) => host.command({ op: "trashUntouched", id }),
    trashed: (id: string) => store.blocks.get(id)?.trashedAt !== undefined,
  };
}
const child = (store: WorkspaceStore, parent: string, more: Partial<Block> = {}) => {
  const now = store.now();
  store.transact("t", (tx) => tx.put({ kind: "block", data: { id: crypto.randomUUID().toUpperCase(), type: "text", parent, sk: keyBetween(undefined, undefined), createdAt: now, updatedAt: now, ...more } as Block }));
};

describe("trashUntouched", () => {
  it("legt eine unberührte Seite in den Papierkorb, holbar und ohne Undo-Schritt", async () => {
    const w = await setup();
    const id = w.page();
    expect(w.clear(id)).toBe(true);
    expect(w.trashed(id)).toBe(true);
    expect(w.clear(id)).toBe(false);
    w.host.command({ op: "restore", ids: [id] });
    expect(w.trashed(id)).toBe(false);
    const kept = w.page();
    w.host.command({ op: "rename", id: kept, title: "Plan" });
    w.clear(w.page());
    // Das Letzte, was es noch gibt und jemand selbst getan hat, ist der Name – nicht das Wegräumen.
    expect(w.host.command({ op: "undo" })).toBe("Rename");
  });

  it("holt beim Zurückkommen nur zurück, was noch leer ist: später selbst Gelöschtes bleibt im Papierkorb", async () => {
    const w = await setup();
    const empty = w.page(), used = w.page();
    w.clear(empty);
    w.clear(used);
    // Von Hand zurückgeholt, beschrieben und wieder gelöscht
    w.host.command({ op: "restore", ids: [used] });
    w.host.command({ op: "rename", id: used, title: "Plan" });
    w.host.command({ op: "trash", ids: [used] });
    for (const id of [empty, used]) w.host.command({ op: "restoreUntouched", id });
    expect([w.trashed(empty), w.trashed(used)]).toEqual([false, true]);
  });

  const pageCases: [string, (w: Awaited<ReturnType<typeof setup>>, id: string) => void][] = [
    ["Titel", ({ host }, id) => host.command({ op: "rename", id, title: "Plan" })],
    ["leerer Absatz im Inhalt", ({ store }, id) => child(store, "b:" + id)],
    ["Unterseite", ({ host }, id) => host.command({ op: "createPage", parent: id })],
    ["Favorit", ({ host }, id) => host.command({ op: "favorite", ids: [id], on: true })],
    ["Symbol", ({ store }, id) => store.transact("t", (tx) => tx.update(id, (b) => { b.props = { ...b.props, icon: "🍞" }; }))],
    ["Erwähnung auf einer anderen Seite", ({ store, host }, id) => child(store, "b:" + (host.command({ op: "createPage", title: "Notes" }) as string), { text: [{ t: "x", mention: { page: { _0: id } } }] })],
    ["Kommentar", ({ store }, id) => { expect(postPageComment(store, id, { author: "owner", name: "Owner" }, "Look here")).toBeTruthy(); }],
  ];
  it.each(pageCases)("lässt eine Seite liegen: %s", async (_, touch) => {
    const w = await setup();
    const id = w.page();
    touch(w, id);
    expect(w.clear(id)).toBe(false);
    expect(w.trashed(id)).toBe(false);
  });

  it("lässt jede Datenbank liegen, auch eine leere: gleich darauf wählt man sie in einer Routine", async () => {
    const w = await setup();
    const id = w.database();
    expect(w.clear(id)).toBe(false);
    expect(w.trashed(id)).toBe(false);
  });
});

describe("boardPage: die Seite aus „Turn into page“", () => {
  const step = (w: Awaited<ReturnType<typeof setup>>, id: string, what: BoardPageStep) => w.host.command({ op: "boardPage", id, step: what }) as string;
  async function made() {
    const w = await setup(), id = w.page();
    child(w.store, "b:" + id, { text: "Two days" });
    return { w, id, line: w.store.children("b:" + id)[0]!, stamp: step(w, id, { do: "stamp" }) };
  }
  it("räumt sie weg und holt sie zurück, ohne Undo-Schritt", async () => {
    const { w, id, stamp } = await made();
    w.host.command({ op: "rename", id: w.page(), title: "Other" });
    const away = step(w, id, { do: "trash", stamp });
    expect(w.trashed(id)).toBe(true);
    const back = step(w, id, { do: "restore", stamp: away });
    expect(w.trashed(id)).toBe(false);
    step(w, id, { do: "trash", stamp: back });
    expect(w.trashed(id)).toBe(true);
    expect(w.host.command({ op: "undo" })).toBe("Rename");
  });
  const later = () => new Promise((r) => setTimeout(r, 5));
  it("zählt Verbindungen an ihrer Karte nicht als Erwähnung, eine zweite Karte schon", async () => {
    const { w, id, stamp } = await made();
    const board = w.host.command({ op: "createPage", title: "Board" }) as string, card = "wbp-" + id;
    const put = (data: Record<string, unknown>, all: WBObject[] = []) => {
      const obj = parseWBObject(data)!;
      w.store.transact("t", (tx) => tx.put({ kind: "block", data: boardObjectToBlock(obj, board, w.store.now(), undefined, new Map([...all, obj].map((o) => [o.id, o]))) }));
      return obj;
    };
    const at = { x: 0, y: 0, w: 100, h: 80 };
    const own = put({ id: card, kind: "page", ref: id, z: "a0", ...at }), road = put({ id: "road", kind: "page", ref: "ROADMAP", z: "a1", ...at }), other = put({ id: "other", kind: "note", z: "a2", ...at });
    const all = [own, road, other];
    put({ id: "k", kind: "connector", from: { id: card }, to: { id: "other" }, z: "b0" }, all);
    put({ id: "m", kind: "connector", from: { id: card }, to: { id: "road" }, z: "b1" }, all);
    put({ id: "n", kind: "connector", from: { id: "road" }, to: { id: card }, z: "b2" }, all);
    expect(w.store.blocks.get("m")!.props).toMatchObject({ linkSource: id, linkTarget: "ROADMAP" });
    expect(step(w, id, { do: "stamp" })).toBe(stamp);
    put({ id: "again", kind: "page", ref: id, z: "a3", ...at });
    expect(step(w, id, { do: "trash", stamp })).toBe("kept");
    expect(w.trashed(id)).toBe(false);
  });
  it("holt jemand sie selbst zurück und schreibt darin, gilt sie nach ⇧⌘Z nicht als unberührt", async () => {
    for (const touch of ["restored", "in trash"]) {
      const { w, id, line, stamp } = await made();
      const away = step(w, id, { do: "trash", stamp });
      await later();
      if (touch === "restored") w.host.command({ op: "restore", ids: [id] });
      w.store.transact("t", (tx) => tx.update(line, (b) => { b.text = "Three days"; }));
      const back = step(w, id, { do: "restore", stamp: away });
      expect(back).toBe("kept");
      expect(step(w, id, { do: "trash", stamp: back })).toBe("kept");
      expect(w.trashed(id)).toBe(false);
    }
  });
  it("meldet „gone“, wenn sie endgültig gelöscht ist", async () => {
    const { w, id, stamp } = await made();
    const away = step(w, id, { do: "trash", stamp });
    await w.host.command({ op: "deleteForever", ids: [id] });
    expect(step(w, id, { do: "restore", stamp: away })).toBe("gone");
  });
  it("lässt sie stehen, sobald jemand etwas darin geschrieben hat, auch eine Ebene tiefer", async () => {
    for (const touch of [
      (m: Awaited<ReturnType<typeof made>>) => m.w.store.transact("t", (tx) => tx.update(m.line, (b) => { b.text = "Three days"; })),
      (m: Awaited<ReturnType<typeof made>>) => child(m.w.store, "b:" + m.line),
      (m: Awaited<ReturnType<typeof made>>) => m.w.host.command({ op: "rename", id: m.id, title: "Plan" }),
      (m: Awaited<ReturnType<typeof made>>) => { expect(postPageComment(m.w.store, m.id, { author: "owner", name: "Owner" }, "Look here")).toBeTruthy(); },
    ]) {
      const m = await made();
      await new Promise((r) => setTimeout(r, 5));
      touch(m);
      expect(step(m.w, m.id, { do: "trash", stamp: m.stamp })).toBe("kept");
      expect(m.w.trashed(m.id)).toBe(false);
    }
  });
});
