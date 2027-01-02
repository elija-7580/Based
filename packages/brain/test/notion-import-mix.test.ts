// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// #622 zusammen mit #898–#900: gewöhnlicher ZIP-Import und Hybridlauf im Wechsel, mit Vorschau, Vorlagen und
// Kommentaren. Eigenes bleibt, nichts entsteht doppelt, die Vorschau nennt dieselben Zahlen. Alle Daten sind erfunden.
import { describe, expect, it } from "vitest";
import {
  addRow, addView, HybridNotionImport, ImportFiles, importNotionItems, MemoryHybridState, MemoryPersistence, NotionClient, openNotionExport, plainText, resolveImportPlaces, runNotionComments, setDefaultTemplate,
  storeHybridTarget, templatesOf, viewsForBlock, WorkspaceStore, type NotionCommentsState, type NotionPreview,
} from "@based/core";
import { changePageComment, commentOwner, pageDiscussion, storeCommentsTarget } from "../src/index.js";
import { IDS, smallWorld, uid, type World } from "../../core/test/fixtures/hybrid-world.js";

const nap = { requestsPerSecond: 0, sleep: async () => {} };
const BUG = uid(7, 1), WEEKLY = uid(7, 2);

function talkingWorld(): World {
  const w = smallWorld(), tasks = w.databases.get(IDS.TASKS)!;
  w.template(tasks, BUG, "Bug", { body: [{ t: "p", id: uid(0xb, 70), text: "Steps" }] });
  w.template(tasks, WEEKLY, "Weekly", { isDefault: true, body: [{ t: "p", id: uid(0xb, 73), text: "Went well" }] });
  w.comment(IDS.HOME, uid(0xc0, 1), uid(0xd0, 1), "Still the plan?", { by: "Mira" });
  w.comment(IDS.HOME, uid(0xc0, 2), uid(0xd0, 1), "Yes.", { by: "Jo" });
  w.comment(IDS.HOME, uid(0xc0, 3), uid(0xd0, 2), "Another topic", { by: "Ada" });
  return w;
}

function setup(w: World) {
  const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" }), state = new MemoryHybridState();
  const seen: NotionPreview[] = [];
  let saved: NotionCommentsState | undefined;
  const target = storeCommentsTarget(store, { load: () => saved, save: (s) => { saved = structuredClone(s); } });
  return {
    store, seen,
    zip: () => importNotionItems(store, [{ files: new ImportFiles([["Export.zip", w.zip()]]), path: "Export.zip" }]),
    hybrid: () => new HybridNotionImport(new NotionClient("secret_x", w.transport(), nap), openNotionExport(w.zip()), storeHybridTarget(store, state), undefined,
      { clock: () => new Date("2026-11-05T10:00:00Z"), confirm: (p) => { seen.push(p); return Promise.resolve(true); } }).run("full"),
    comments: () => runNotionComments(new NotionClient("secret_x", w.transport(), nap), target, { start: { scope: "pages", pageIDs: [...w.pages.keys()] } }),
    talk: () => pageDiscussion(store, IDS.HOME, commentOwner()).map((c) => c.body),
  };
}

const live = (s: WorkspaceStore) => [...s.blocks.values()].filter((b) => b.trashedAt === undefined);
const databaseOf = (s: WorkspaceStore, block: string) => s.databases.get(s.blocks.get(block)!.props!.databaseID!)!;
const rows = (s: WorkspaceStore, db: string) => s.children("d:" + db).map((id) => s.blocks.get(id)!).filter((b) => b.props?.isTemplate !== true && b.trashedAt === undefined);
const names = (s: WorkspaceStore, db: string) => rows(s, db).map((b) => plainText(b.text)).sort();
const size = (s: WorkspaceStore) => ({ blocks: live(s).length, databases: s.databases.size, views: s.views.size });

describe("ZIP- und Hybridimport im Wechsel", () => {
  it("die Zahlen der Vorschau passen zum Ergebnis, im leeren und im schon importierten Workspace", async () => {
    for (const first of [false, true]) {
      const t = setup(talkingWorld());
      if (first) t.zip();
      await t.hybrid();
      const all = [...t.store.databases.values()].flatMap((d) => rows(t.store, d.id));
      const pages = live(t.store).filter((b) => b.type === "page" && !b.parent.startsWith("d:"));
      expect(t.seen).toHaveLength(1);
      expect(t.seen[0]).toMatchObject({ pages: pages.length, rows: all.length, databases: t.store.databases.size, atLeast: false });
    }
  });

  it("eigene Zeile, Ansicht, Titel, Vorlagenwahl und Kommentare bleiben; weitere Läufe ändern nichts mehr", async () => {
    const t = setup(talkingWorld()), { store } = t;
    t.zip();
    const before = databaseOf(store, IDS.TASKS);
    const own = addRow(store, before.id, { title: "Mine" })!, plan = addView(store, IDS.TASKS, "calendar", "Plan")!;
    store.setText(IDS.T1, "Write better docs");
    await t.hybrid();
    await t.comments();
    setDefaultTemplate(store, IDS.TASKS_DS, BUG);
    const other = pageDiscussion(store, IDS.HOME, commentOwner()).find((c) => c.body === "Another topic");
    expect(changePageComment(store, IDS.HOME, other!.id, commentOwner(), { remove: true })).toBe("ok");

    const check = () => {
      const db = databaseOf(store, IDS.TASKS);
      expect(names(store, db.id)).toEqual(["Mine", "Plan", "Write better docs"]);
      expect(store.blocks.get(own)!.parent).toBe("d:" + db.id);
      expect(viewsForBlock(store, IDS.TASKS).map((v) => v.id)).toContain(plan);
      expect(templatesOf(store, db.id).map((b) => plainText(b.text)).sort()).toEqual(["Bug", "Weekly"]);
      expect(db.defaultTemplateID).toBe(BUG);
      expect(t.talk().sort()).toEqual(["Still the plan?", "Yes."]);
      expect(names(store, databaseOf(store, IDS.PEOPLE).id)).toEqual(["Ada", "Bob"]);
    };
    check();
    const settled = size(store);
    for (const again of ["zip", "hybrid", "zip", "hybrid"] as const) {
      await t[again]();
      await t.comments();
      check();
      // Der HTML-Export kennt nur die gezeigte Ansicht: unveränderte weitere holt erst der nächste Hybridlauf zurück.
      expect(size(store)).toEqual(again === "zip" ? { ...settled, views: settled.views - 1 } : settled);
    }
  });

  it("der Bericht des ZIP-Imports führt zu dem, was in Based blieb", () => {
    const t = setup(talkingWorld());
    t.zip();
    t.store.setText(IDS.T1, "Write better docs");
    const report = t.zip();
    const line = report.warnings.find((x) => x.startsWith("Kept 1 block changed"))!;
    expect(resolveImportPlaces(t.store, report.places?.[line] ?? [])).toMatchObject([{ kind: "page", open: IDS.T1 }]);
  });
});
