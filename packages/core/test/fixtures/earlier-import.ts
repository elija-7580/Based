// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bestand, wie ihn Based vor GitHub #622 aus einem Export mit ganzseitiger Datenbank „Plants“ gelesen hat: eine Seite und
// die Datenbank unter eigener Kennung: im HTML-Weg abgeleitet und in der Seite, im Markdown-Weg zufällig und daneben, auch
// ihre Zeilen ohne Seite. Alles erfunden.
import { commitImport, derivedID, ImportBuilder, makeBlock, MemoryPersistence, plainText, WorkspaceStore, type Block, type Database, type DatabaseView, type PropertyValue } from "../../src/index.js";

const ZERO = { counter: 0, millis: 0, node: "" };
export const hex = (n: number) => n.toString(16).padStart(32, "a");
export const uuid = (n: number) => hex(n).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
export const PAGE = uuid(2);
const random = (n: number) => `0f3c6b1e-5d2a-4c77-9e10-${n.toString(16).padStart(12, "0")}`;

export interface EarlierRow { id?: string; title: string; bed: string; body?: string }
export interface Earlier { store: WorkspaceStore; db: string; block: string; bed: string }

export function earlierImport(format: "html" | "markdown", rows: EarlierRow[], columnType: "select" | "text" = format === "html" ? "select" : "text"): Earlier {
  const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
  const b = new ImportBuilder({ now: () => 1000 });
  const inside = format === "html";
  const block = inside ? derivedID(PAGE, "block", "1") : random(1);
  const db = inside ? derivedID(block, "database") : random(2), bed = inside ? derivedID(db, "property", "Bed") : random(3), view = inside ? derivedID(block, "view") : random(4);
  const option = (name: string) => derivedID(db, "Bed", name);
  const names = [...new Set(rows.map((r) => r.bed))];
  b.add(makeBlock({ id: PAGE, type: "page", parent: "w", text: "Plants" }, 1000), true);
  if (!inside) b.append("text", "b:" + PAGE, { id: derivedID(PAGE, "md-block", "0"), text: "sort:" });
  b.add(makeBlock({ id: block, type: inside ? "databaseInline" : "databasePage", parent: inside ? "b:" + PAGE : "w", props: { databaseID: db, viewIDs: [view] } }, 1000), !inside);
  b.addDatabase({ id: db, blockID: block, title: inside ? "" : "Plants", createdAt: 1000, updatedAt: 1000, stamp: ZERO, properties: [{ id: "title", name: "Name", type: "title" },
    { id: bed, name: "Bed", type: columnType, ...(columnType === "select" ? { options: names.map((n) => ({ id: option(n), name: n, color: "default" })) } : {}) }] } as unknown as Database);
  b.addView({ id: view, databaseID: db, blockID: block, name: "Table", type: "table", sortKey: "a0", createdAt: 1000, updatedAt: 1000, stamp: ZERO } as unknown as DatabaseView);
  rows.forEach((r, i) => {
    const id = r.id ?? (inside ? derivedID(db, "row", String(i)) : random(10 + i));
    b.append("page", "d:" + db, { id, text: r.title, values: { [bed]: (columnType === "select" ? { select: { _0: option(r.bed) } } : { text: { _0: r.bed } }) as unknown as PropertyValue } });
    if (r.body !== undefined) { b.append("text", "b:" + id, { id: inside ? derivedID(id, "block", "1") : derivedID(id, "md-block", "0"), text: r.body }); b.markComplete("b:" + id); }
  });
  b.markComplete("d:" + db);
  commitImport(store, b);
  return { store, db, block, bed };
}

export const kids = (s: WorkspaceStore, parent: string): Block[] => s.children(parent).map((k) => s.blocks.get(k)!).filter((x) => x.trashedAt === undefined);
export const titles = (s: WorkspaceStore, parent: string): string[] => kids(s, parent).map((x) => plainText(x.text));
export const row = (s: WorkspaceStore, db: string, title: string): Block => kids(s, "d:" + db).find((x) => plainText(x.text) === title)!;

/** Alles, was man in der App erreicht: Kinder einer ganzseitigen Datenbank zeigt sie nicht, ihre Zeilen schon. */
export function reachable(s: WorkspaceStore): { texts: string[]; databases: string[] } {
  const texts: string[] = [], databases: string[] = [];
  const visit = (parent: string) => {
    for (const b of kids(s, parent)) {
      texts.push(plainText(b.text));
      const db = b.props?.databaseID;
      if (db !== undefined && s.databases.has(db)) { databases.push(db); if (s.databases.get(db)!.blockID === b.id) visit("d:" + db); }
      if (b.type !== "databasePage") visit("b:" + b.id);
    }
  };
  visit("w");
  return { texts, databases };
}

/** Eine Änderung in Based und was danach immer noch zu sehen sein muss. */
export interface Change { name: string; apply: (e: Earlier) => void; check: (e: Earlier) => unknown }
const now = 5000;
export const CHANGES: Change[] = [
  { name: "Name der Seite", apply: ({ store }) => store.transact("t", (tx) => tx.update(PAGE, (b) => { b.text = "My plants"; })), check: ({ store }) => plainText(store.blocks.get(PAGE)!.text) },
  { name: "Icon der Seite", apply: ({ store }) => store.transact("t", (tx) => tx.update(PAGE, (b) => { b.props = { ...b.props, icon: "🌱" }; })), check: ({ store }) => store.blocks.get(PAGE)!.props?.icon },
  { name: "Icon am Block der Datenbank", apply: ({ store, block }) => store.transact("t", (tx) => tx.update(block, (b) => { b.props = { ...b.props, icon: "🌱" }; })), check: ({ store, block }) => store.blocks.get(block)!.props?.icon },
  { name: "Name der Datenbank", apply: ({ store, db }) => store.transact("t", (tx) => tx.put({ kind: "database", data: { ...store.databases.get(db)!, title: "Greens" } })), check: ({ store, db }) => plainText(store.databases.get(db)!.title) },
  { name: "Wert einer Zeile mit Seite", apply: ({ store, db, bed }) => store.transact("t", (tx) => tx.update(row(store, db, "Fern").id, (b) => { b.values = { ...b.values, [bed]: { text: { _0: "Mine" } } as unknown as PropertyValue }; })), check: ({ store, db, bed }) => row(store, db, "Fern").values![bed] },
  { name: "Titel einer Zeile", apply: ({ store, db }) => store.transact("t", (tx) => tx.update(row(store, db, "Fern").id, (b) => { b.text = "Big fern"; })), check: ({ store, db }) => titles(store, "d:" + db).filter((t) => t.includes("ern")) },
  { name: "Text einer Zeile", apply: ({ store }) => store.transact("t", (tx) => { const p = kids(store, "b:" + uuid(3))[0]!; tx.update(p.id, (b) => { b.text = "My shade"; }); }), check: ({ store }) => titles(store, "b:" + uuid(3)) },
  { name: "eigene Zeile", apply: ({ store, db }) => store.transact("t", (tx) => tx.put({ kind: "block", data: makeBlock({ id: "own-row", type: "page", parent: "d:" + db, sk: "z5", text: "Own" }, now) })), check: ({ store, db }) => plainText(row(store, db, "Own").text) },
  { name: "eigene Spalte", apply: ({ store, db }) => store.transact("t", (tx) => { const d = store.databases.get(db)!; tx.put({ kind: "database", data: { ...d, properties: [...d.properties, { id: "own-column", name: "Mine", type: "text" }] } }); }), check: ({ store, db }) => store.databases.get(db)!.properties.find((p) => p.id === "own-column")?.name },
  { name: "eigene Ansicht", apply: ({ store, db, block }) => store.transact("t", (tx) => { tx.put({ kind: "view", data: { id: "own-view", databaseID: db, blockID: block, name: "Board", type: "board", sortKey: "a5", createdAt: now, updatedAt: now, stamp: ZERO } as unknown as DatabaseView }); tx.update(block, (b) => { b.props = { ...b.props, viewIDs: [...(b.props?.viewIDs ?? []), "own-view"] }; }); }), check: ({ store, block }) => [store.views.get("own-view")?.blockID === block, store.blocks.get(block)!.props?.viewIDs?.includes("own-view")] },
  { name: "eigener Absatz auf der Seite", apply: ({ store }) => store.transact("t", (tx) => tx.put({ kind: "block", data: makeBlock({ id: "own-text", type: "text", parent: "b:" + PAGE, sk: "z5", text: "My note" }, now) })), check: ({ store }) => reachable(store).texts.includes("My note") },
];
