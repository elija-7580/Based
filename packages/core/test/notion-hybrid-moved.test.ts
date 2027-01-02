// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Hybrid-Import: Blöcke, die in Based auf eine andere Seite gezogen wurden, holt ein neuer Lauf nicht zurück; in Notion
// verschobene ziehen um. Dazu Ansichten und Spalten der importierten Datenbank. Alle Daten sind erfunden.
import { describe, expect, it } from "vitest";
import {
  addRow, addView, HybridNotionImport, ImportFiles, importNotionItems, MemoryHybridState, MemoryPersistence, NotionClient, NotionWorkspaceImport, openNotionExport, renameView, storeHybridTarget, viewsForBlock, WorkspaceStore,
} from "../src/index.js";
import type { Block } from "../src/index.js";
import { IDS, smallWorld, uid, type World } from "./fixtures/hybrid-world.js";

const plain = (t: Block["text"]) => (typeof t === "string" ? t : (t ?? []).map((r) => r.t ?? "").join(""));
const P = (n: number) => uid(0xbb, n);

function setup(w: World) {
  const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
  const state = new MemoryHybridState();
  let now = "2026-11-05T10:00:00Z";
  const run = (at?: string) => {
    const zip = at === undefined;
    if (at !== undefined) now = at;
    return new HybridNotionImport(new NotionClient("secret_x", w.transport(), { requestsPerSecond: 0, sleep: async () => {} }),
      zip ? openNotionExport(w.zip()) : undefined, storeHybridTarget(store, state), undefined, { clock: () => new Date(now) }).run(zip ? "full" : "delta");
  };
  return { store, run };
}
const texts = (s: WorkspaceStore, id: string): string[] => s.children("b:" + id).flatMap((k) => [plain(s.blocks.get(k)!.text), ...texts(s, k)]);
const move = (s: WorkspaceStore, id: string, page: string) => s.transact("Move", (tx) => tx.update(id, (b) => { b.parent = "b:" + page; b.sk = "z0"; }));
const edit = (w: World, id: string, at: string) => { w.pages.get(id)!.edited = at; };

/** „Notes“ mit zwei Absätzen und einem Toggle. */
function world() {
  const w = smallWorld();
  w.pages.get(IDS.NOTES)!.body = [{ t: "p", id: P(1), text: "One" }, { t: "p", id: P(2), text: "Two" }, { t: "toggle", id: P(3), text: "Fold", children: [{ t: "p", id: P(4), text: "Inner" }] }];
  return w;
}

describe("Hybrid-Import: verschobene Blöcke", () => {
  it("in Based verschoben: bleibt dort, auch mit Inhalt; die alte Seite folgt sonst Notion, der Bericht nennt sie", async () => {
    const w = world();
    const { store, run } = setup(w);
    await run();
    move(store, P(1), IDS.OTHER);
    move(store, P(3), IDS.OTHER);
    const other = texts(store, IDS.OTHER);
    w.pages.get(IDS.NOTES)!.body = [{ t: "p", id: P(1), text: "One v2" }, { t: "p", id: P(2), text: "Two v2" }, { t: "toggle", id: P(3), text: "Fold", children: [{ t: "p", id: P(4), text: "Inner" }] }, { t: "p", id: P(5), text: "Five" }];
    edit(w, IDS.NOTES, "2026-11-06T12:00:00.000Z");
    const r = await run("2026-11-07T10:00:00Z");
    expect(texts(store, IDS.OTHER)).toEqual(other);
    expect(texts(store, IDS.NOTES)).toEqual(["Two v2", "Five"]);
    expect(r.state.deviations).toMatchObject([{ kind: "conflict", id: IDS.NOTES }]);
    // Die Zielseite gilt als geändert: der verschobene Block geht nicht verloren, wenn Notion sie anfasst.
    edit(w, IDS.OTHER, "2026-11-08T12:00:00.000Z");
    await run("2026-11-09T10:00:00Z");
    expect(texts(store, IDS.OTHER)).toEqual(other);
  });

  it("Toggle verschoben, sein Inhalt blieb: der Inhalt bleibt auf der Seite", async () => {
    const w = world();
    const { store, run } = setup(w);
    await run();
    move(store, P(4), IDS.NOTES);
    move(store, P(3), IDS.OTHER);
    edit(w, IDS.NOTES, "2026-11-06T12:00:00.000Z");
    await run("2026-11-07T10:00:00Z");
    expect(texts(store, IDS.NOTES)).toEqual(["One", "Two", "Inner"]);
    expect(texts(store, IDS.OTHER).slice(-1)).toEqual(["Fold"]);
  });

  it("in Notion verschoben: zieht um – außer er wurde in Based geändert", async () => {
    for (const changed of [false, true]) {
      const w = world();
      const { store, run } = setup(w);
      await run();
      if (changed) store.setText(P(1), "Mine");
      const notes = w.pages.get(IDS.NOTES)!, spec = w.pages.get(IDS.OTHER)!;
      const [one, ...rest] = notes.body;
      notes.body = rest;
      spec.body.push(one!);
      edit(w, IDS.NOTES, "2026-11-06T12:00:00.000Z");
      edit(w, IDS.OTHER, "2026-11-06T12:01:00.000Z");
      await run("2026-11-07T10:00:00Z");
      expect(texts(store, IDS.NOTES)).toEqual(changed ? ["Mine", "Two", "Fold", "Inner"] : ["Two", "Fold", "Inner"]);
      expect(texts(store, IDS.OTHER).includes("One")).toBe(!changed);
    }
  });

  it("Blöcke ohne Herkunft (früherer Import): eine unberührte Zielseite behält sie, eine neu gelesene verliert nichts", async () => {
    for (const both of [false, true]) {
      const w = world();
      const { store, run } = setup(w);
      await run();
      store.transact("strip", (tx) => { for (const b of [...store.blocks.values()]) tx.update(b.id, (x) => { delete (x as Record<string, unknown>).notionPage; }); });
      move(store, P(1), IDS.OTHER);
      edit(w, IDS.NOTES, "2026-11-06T12:00:00.000Z");
      if (both) edit(w, IDS.OTHER, "2026-11-06T12:01:00.000Z");
      await run("2026-11-07T10:00:00Z");
      const at = [IDS.NOTES, IDS.OTHER].filter((p) => texts(store, p).includes("One"));
      expect(at).toEqual([both ? IDS.NOTES : IDS.OTHER]);
    }
  });
});

describe("Hybrid-Import: eigene Ansichten der Datenbank", () => {
  it("Kalender mit neuer Spalte und umbenannte Ansicht überstehen einen vollen und einen Delta-Lauf", async () => {
    const w = world();
    const { store, run } = setup(w);
    await run();
    const cal = addView(store, IDS.TASKS, "calendar", "Plan")!;
    const date = store.views.get(cal)!.datePropertyID!;
    renameView(store, viewsForBlock(store, IDS.TASKS)[0]!.id, "Mine");
    const check = () => {
      expect(viewsForBlock(store, IDS.TASKS).map((v) => v.name)).toEqual(["Mine", "Open", "Plan"]);
      expect(store.databases.get(IDS.TASKS_DS)!.properties.some((p) => p.id === date)).toBe(true);
      expect(store.blocks.get(IDS.TASKS)!.props!.viewIDs).toContain(cal);
    };
    await run();
    check();
    edit(w, IDS.T2, "2026-11-06T12:00:00.000Z");
    w.databases.get(IDS.TASKS)!.edited = "2026-11-06T12:00:00.000Z";
    await run("2026-11-07T10:00:00Z");
    check();
  });

  it("erst der Export allein, dann mit API: andere Kennungen derselben Datenbank, Eigenes zieht mit um", async () => {
    const w = world();
    const { store, run } = setup(w);
    importNotionItems(store, [{ files: new ImportFiles([["Export.zip", w.zip()]]), path: "Export.zip" }]);
    const before = store.blocks.get(IDS.TASKS)!.props!.databaseID!;
    expect(before).not.toBe(IDS.TASKS_DS);
    const cal = addView(store, IDS.TASKS, "calendar", "Plan")!;
    const date = store.views.get(cal)!.datePropertyID!;
    const row = addRow(store, before, { title: "My task" })!;
    await run();
    expect(store.databases.has(before)).toBe(false);
    expect(store.blocks.get(IDS.TASKS)!.props!.databaseID).toBe(IDS.TASKS_DS);
    expect(viewsForBlock(store, IDS.TASKS).map((v) => v.name)).toEqual(expect.arrayContaining(["All", "Open", "Plan"]));
    expect(store.databases.get(IDS.TASKS_DS)!.properties.some((p) => p.id === date)).toBe(true);
    expect(store.children("d:" + IDS.TASKS_DS)).toContain(row);
  });

  it("reiner API-Import: dasselbe", async () => {
    const w = world();
    const { store } = setup(w);
    const run = () => new NotionWorkspaceImport("secret_x", w.transport(), { client: { requestsPerSecond: 0, sleep: async () => {} } }).run([], store, undefined);
    await run();
    const cal = addView(store, IDS.TASKS, "calendar", "Plan")!;
    const r = await run();
    expect(viewsForBlock(store, IDS.TASKS).map((v) => v.name)).toEqual(["All", "Open", "Plan"]);
    expect(store.databases.get(IDS.TASKS_DS)!.properties.some((p) => p.id === store.views.get(cal)!.datePropertyID)).toBe(true);
    expect([r.keptLocalChanges, r.keptLocalAdditions]).toEqual([0, 2]);
  });
});

describe("Hybrid-Import nach dem gewöhnlichen ZIP-Import", () => {
  it("die Zeilen ziehen mit ihrer Datenbank auf Notions Kennung um, auch eigene; geänderte Werte bleiben", async () => {
    const w = smallWorld(), { store, run } = setup(w);
    importNotionItems(store, [{ files: new ImportFiles([["Export.zip", w.zip()]]), path: "Export.zip" }]);
    const container = [...store.databases.values()].find((d) => store.children("d:" + d.id).includes(IDS.ADA))!;
    const own = addRow(store, container.id, { title: "Mine" })!;
    store.transact("t", (tx) => tx.update(IDS.ADA, (b) => { b.text = "Ada L."; }));
    for (let n = 0; n < 2; n++) {
      await run();
      const db = store.databases.get(store.blocks.get(container.blockID)!.props!.databaseID!)!;
      expect(store.children("d:" + db.id).map((id) => plain(store.blocks.get(id)!.text)).sort()).toEqual(["Ada L.", "Bob", "Mine"]);
      expect(store.blocks.get(own)!.parent).toBe("d:" + db.id);
      expect([...store.blocks.values()].filter((b) => b.parent.startsWith("d:") && !store.databases.has(b.parent.slice(2)))).toEqual([]);
    }
  });
});
