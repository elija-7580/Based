// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// GitHub #622: „Markdown & CSV“-Export über einen Bestand, den Based vorher anders gelesen hat. Alles erfunden.
import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { addTemplate, commitImport, duplicateRow, ImportBuilder, ImportFiles, importNotionItems, makeBlock, MemoryAssetSink, MemoryPersistence, plainText, resolveImportPlaces, WorkspaceStore, type Database, type PropertyValue } from "../src/index.js";
import { adoptExisting } from "../src/interop/reimport-adopt.js";
import { CHANGES, earlierImport, hex, kids, PAGE, reachable, row, titles, uuid } from "./fixtures/earlier-import.js";

const ROOT = "Export-0a1b2c3d-1111-4222-8333-444455556666";
const enc = new TextEncoder();
function load(tree: Record<string, string>, s = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" })) {
  const zip = zipSync(Object.fromEntries(Object.entries(tree).map(([k, v]) => [`${ROOT}/${k}`, enc.encode(v)])));
  return { s, r: importNotionItems(s, [{ files: new ImportFiles([["Export.zip", zip]]), path: "Export.zip" }], { assets: new MemoryAssetSink() }) };
}
const counts = (s: WorkspaceStore) => ({ blocks: [...s.blocks.values()].filter((b) => b.trashedAt === undefined).length, databases: s.databases.size, views: s.views.size });
const text = (t: string) => ({ text: { _0: t } }) as unknown as PropertyValue;
const setValue = (s: WorkspaceStore, id: string, column: string, v: string) => s.transact("t", (tx) => tx.update(id, (b) => { b.values = { ...b.values, [column]: text(v) }; }));

const optionOf = (s: WorkspaceStore, db: string, column: string, title: string) => {
  const v = row(s, db, title).values![column] as unknown as { select?: { _0: string } };
  return s.databases.get(db)!.properties.find((p) => p.id === column)!.options?.find((o) => o.id === v.select?._0)?.name;
};

const fernWith = (bed: string) => ({ [`Plants/Fern ${hex(3)}.md`]: `# Fern\n\nBed: ${bed}\n\nShade\n` });
const fern = fernWith("North");
const described = (csv: string) => ({ [`Plants ${hex(2)}.md`]: `# Plants\n\n[Plants](Plants%20${hex(2)}_all.csv)\n\nsort: \nBed: descending`, [`Plants ${hex(2)}_all.csv`]: csv });
const tree = { ...described("Name,Bed\nFern,North\nIvy,South\nReed,South\n"), ...fern };
const ROWS = [{ id: uuid(3), title: "Fern", bed: "North", body: "Shade" }, { title: "Ivy", bed: "South" }, { title: "Reed", bed: "South" }];

describe("Markdown: ganzseitige Datenbank, die schon in Based steht", () => {
  it("ohne Änderung: dieselbe Datenbank, keine Zeile doppelt", () => {
    const e = earlierImport("markdown", ROWS), before = counts(e.store);
    load(tree, e.store);
    expect(counts(e.store)).toEqual(before);
    expect(reachable(e.store).databases).toEqual([e.db]);
    expect(titles(e.store, "d:" + e.db)).toEqual(["Fern", "Ivy", "Reed"]);
  });

  it.each(CHANGES)("$name bleibt, auch nach einem weiteren Import", ({ apply, check }) => {
    const e = earlierImport("markdown", ROWS);
    apply(e);
    const before = counts(e.store), mine = check(e), rows = titles(e.store, "d:" + e.db);
    for (let n = 0; n < 2; n++) {
      load(tree, e.store);
      expect(check(e)).toEqual(mine);
      expect(counts(e.store)).toEqual(before);
      expect(reachable(e.store).databases).toEqual([e.db]);
      expect(titles(e.store, "d:" + e.db)).toEqual(rows);
    }
  });

  it("keine Zeile hat eine Seite, und eine gemeinsame hat einen anderen Wert: beide Datenbanken stehen da, und der Bericht sagt es", () => {
    const e = earlierImport("markdown", ROWS.slice(1));
    setValue(e.store, row(e.store, e.db, "Ivy").id, e.bed, "Mine");
    for (let n = 0; n < 2; n++) {
      const { r } = load(described("Name,Bed\nIvy,South\nReed,West\n"), e.store);
      expect(e.store.databases.size).toBe(2);
      expect(titles(e.store, "d:" + e.db)).toEqual(["Ivy", "Reed"]);
      expect(row(e.store, e.db, "Ivy").values![e.bed]).toEqual(text("Mine"));
      if (n === 0) expect(r.warnings).toContainEqual(expect.stringMatching(/^1 database was added as new/));
    }
  });

  it("keine Zeile hat eine Seite: gleicher Name, gleiche Spalten und kein Widerspruch genügen", () => {
    const e = earlierImport("markdown", ROWS.slice(1));
    setValue(e.store, row(e.store, e.db, "Ivy").id, e.bed, "Mine");
    const before = counts(e.store);
    load(described("Name,Bed\nIvy,South\nReed,South\nMoss,West\n"), e.store);
    expect(counts(e.store)).toEqual({ ...before, blocks: before.blocks + 1 });
    expect(row(e.store, e.db, "Ivy").values![e.bed]).toEqual(text("Mine"));
  });

  it("Neues aus der Quelle kommt trotzdem an", () => {
    const e = earlierImport("markdown", ROWS);
    load({ ...described("Name,Bed,Size\nFern,West,3\nIvy,South,4\nReed,South,5\nMoss,West,6\n"), [`Plants/Fern ${hex(3)}.md`]: "# Fern\n\nBed: West\nSize: 3\n\nSun\n" }, e.store);
    expect(titles(e.store, "d:" + e.db)).toEqual(["Fern", "Ivy", "Reed", "Moss"]);
    expect(optionOf(e.store, e.db, e.bed, "Fern")).toBe("West");
    expect(titles(e.store, "b:" + uuid(3))).toEqual(["Sun"]);
    expect(e.store.databases.get(e.db)!.properties.map((p) => p.name)).toEqual(["Name", "Bed", "Size"]);
  });
});

describe("Markdown: die Spalte wird beim neuen Lesen eine Auswahl", () => {
  it("der eigene Wert einer Zeile wandert mit und bleibt sichtbar", () => {
    const e = earlierImport("markdown", ROWS);
    setValue(e.store, row(e.store, e.db, "Fern").id, e.bed, "Mine");
    for (let n = 0; n < 2; n++) {
      load({ ...described("Name,Bed\nFern,West\nIvy,South\nReed,South\nMoss,West\n"), ...fernWith("West") }, e.store);
      expect(e.store.databases.get(e.db)!.properties[1]!.type).toBe("select");
      expect(optionOf(e.store, e.db, e.bed, "Fern")).toBe("Mine");
      expect(optionOf(e.store, e.db, e.bed, "Ivy")).toBe("South");
    }
  });

  it("passt ein eigener Wert nicht in den neuen Typ, behält die Spalte ihren", () => {
    const e = earlierImport("markdown", ROWS);
    setValue(e.store, row(e.store, e.db, "Fern").id, e.bed, "Mine");
    load({ ...described("Name,Bed\nFern,1\nIvy,2\nReed,3\n"), ...fernWith("1") }, e.store);
    expect(e.store.databases.get(e.db)!.properties[1]!.type).toBe("text");
    expect(row(e.store, e.db, "Fern").values![e.bed]).toEqual(text("Mine"));
  });
});

describe("Markdown: Zeilen ohne eigene Seite", () => {
  const simple = (csv: string, more = {}) => ({ [`Plants ${hex(2)}_all.csv`]: csv, ...more });
  const start = (csv: string, more = {}) => { const { s } = load(simple(csv, more)); const d = [...s.databases.values()][0]!; return { s, db: d.id, bed: d.properties[1]!.id }; };
  const bedOf = (s: WorkspaceStore, db: string, bed: string) => kids(s, "d:" + db).map((b) => [plainText(b.text), (b.values?.[bed] as unknown as { text: { _0: string } } | undefined)?.text._0]);

  it("eine neue Zeile davor verschiebt keine Änderung auf eine andere Zeile", () => {
    const { s, db, bed } = start("Name,Bed\nIvy,South\nReed,South\n");
    setValue(s, row(s, db, "Ivy").id, bed, "Mine");
    for (let n = 0; n < 2; n++) {
      load(simple("Name,Bed\nMoss,West\nIvy,South\nReed,South\n"), s);
      expect(bedOf(s, db, bed).sort()).toEqual([["Ivy", "Mine"], ["Moss", "West"], ["Reed", "South"]]);
    }
  });

  it("gleiche Titel in anderer Reihenfolge: jede Zeile behält ihre Werte", () => {
    const { s, db, bed } = start("Name,Bed,Size\nIvy,South,a\nIvy,North,b\n");
    const north = kids(s, "d:" + db)[1]!.id;
    setValue(s, north, bed, "Mine");
    load(simple("Name,Bed,Size\nIvy,North,b\nIvy,South,a\n"), s);
    expect(bedOf(s, db, bed).sort()).toEqual([["Ivy", "Mine"], ["Ivy", "South"]]);
    expect((s.blocks.get(north)!.values![bed])).toEqual(text("Mine"));
  });

  it("in Based umbenannt und die Zeilen verschoben: nichts verschwindet", () => {
    const { s, db } = start("Name,Bed\nIvy,South\nReed,West\n");
    s.transact("t", (tx) => tx.update(row(s, db, "Ivy").id, (b) => { b.text = "My ivy"; }));
    load(simple("Name,Bed\nMoss,North\nIvy,South\nReed,West\n"), s);
    expect(titles(s, "d:" + db)).toEqual(expect.arrayContaining(["My ivy", "Moss", "Reed"]));
    const before = counts(s);
    load(simple("Name,Bed\nMoss,North\nIvy,South\nReed,West\n"), s);
    expect(counts(s)).toEqual(before);
  });

  it("die Zeile bekommt später ihre Seite: dieselbe Zeile, mit Änderung und neuem Inhalt", () => {
    const { s, db, bed } = start("Name,Bed\nFern,North\nReed,South\n"), old = row(s, db, "Fern").id;
    setValue(s, old, bed, "Mine");
    s.transact("t", (tx) => tx.update(old, (b) => { b.text = "Fern"; }));
    for (let n = 0; n < 2; n++) {
      load(simple("Name,Bed\nFern,North\nReed,South\n", fern), s);
      expect(bedOf(s, db, bed)).toEqual([["Fern", "Mine"], ["Reed", "South"]]);
      expect(titles(s, "b:" + old)).toEqual(["Shade"]);
    }
    // Danach umbenannt: die gemerkte Notion-ID findet sie trotzdem.
    s.transact("t", (tx) => tx.update(old, (b) => { b.text = "Big fern"; }));
    load(simple("Name,Bed\nFern,North\nReed,South\n", fern), s);
    expect(titles(s, "d:" + db)).toEqual(["Big fern", "Reed"]);
  });

  it("Teil-Export ohne die Seite der Zeile: Seite, Inhalt und Werte bleiben, danach der ganze Export", () => {
    const { s, db, bed } = start("Name,Bed\nFern,North\nReed,South\n", fern);
    const before = counts(s);
    for (const more of [{}, fern, {}]) {
      load(simple("Name,Bed\nFern,North\nReed,South\n", more), s);
      expect(counts(s)).toEqual(before);
      expect(row(s, db, "Fern").id).toBe(uuid(3));
      expect(titles(s, "b:" + uuid(3))).toEqual(["Shade"]);
      expect(bedOf(s, db, bed)).toEqual([["Fern", "North"], ["Reed", "South"]]);
    }
    // Ohne Seite und mit anderem Wert beweist nichts, dass es dieselbe ist: beide stehen da.
    for (let n = 0; n < 2; n++) {
      const { r } = load(simple("Name,Bed\nFern,West\nReed,South\n"), s);
      expect(bedOf(s, db, bed).sort()).toEqual([["Fern", "North"], ["Fern", "West"], ["Reed", "South"]]);
      expect(titles(s, "b:" + uuid(3))).toEqual(["Shade"]);
      expect(r.warnings).toContainEqual(expect.stringMatching(/^1 row in Based has the same title/));
    }
  });

  it("geändert und in der Quelle gelöscht: die Zeile bleibt und steht im Bericht, die unveränderte geht", () => {
    const { s, db, bed } = start("Name,Bed\nIvy,South\nReed,South\nMoss,West\n");
    setValue(s, row(s, db, "Ivy").id, bed, "Mine");
    const { r } = load(simple("Name,Bed\nMoss,West\n"), s);
    expect(titles(s, "d:" + db).sort()).toEqual(["Ivy", "Moss"]);
    expect(r.keptLocalChanges).toBe(1);
  });
});

describe("Markdown: mehrere Quellen, vorher als Zeilen ohne Seite gelesen", () => {
  const lab = {
    [`Lab ${hex(1)}_Batches ${hex(2)}_all.csv`]: "Name,Bed\nOne,North\nTwo,South\n",
    [`Lab ${hex(1)}_Orders ${hex(8)}_all.csv`]: "Task,Shop\nGlass,North\n",
    [`Lab/Glass ${hex(4)}.md`]: "# Glass\n\nShop: North\n\nOrder text\n",
    [`Lab/One ${hex(5)}.md`]: "# One\n\nBed: North\n\nBatch text\n",
  };
  /** Vorher: die Datenbank unter ihrer heutigen Kennung, „One“ einmal als leere Zeile und einmal als Seite daneben. */
  function start() {
    const { s } = load({ [`Batches ${hex(2)}_all.csv`]: "Name,Bed\nOne,North\nTwo,South\n" });
    load({ [`One ${hex(5)}.md`]: "# One\n\nBed: North\n\nBatch text\n" }, s);
    const d = [...s.databases.values()][0]!;
    return { s, db: d.id, bed: d.properties[1]!.id, old: row(s, d.id, "One").id };
  }

  it("geänderte Zeile, und ihre Seite steht schon unter ihrer Notion-ID in Based: beide bleiben, und der Bericht sagt es", () => {
    const { s, db, bed, old } = start();
    setValue(s, old, bed, "Mine");
    for (let n = 0; n < 2; n++) {
      const { r } = load(lab, s);
      expect(titles(s, "d:" + db).sort()).toEqual(["One", "One", "Two"]);
      expect(s.blocks.get(old)!.values![bed]).toEqual(text("Mine"));
      expect([titles(s, "b:" + old), titles(s, "b:" + uuid(5))]).toEqual([[], ["Batch text"]]);
      expect(r.warnings).toContainEqual(expect.stringMatching(/^1 row in Based has the same title/));
    }
  });

  it("unverändert: die Seite wird die Zeile", () => {
    const { s, db } = start();
    load(lab, s);
    expect(kids(s, "d:" + db).map((b) => b.id)[0]).toBe(uuid(5));
    expect(titles(s, "d:" + db)).toEqual(["One", "Two"]);
  });

  it("Zeile und Seite geändert: beides bleibt sichtbar", () => {
    const { s, db, bed, old } = start();
    setValue(s, old, bed, "Mine");
    s.transact("t", (tx) => tx.update(kids(s, "b:" + uuid(5)).at(-1)!.id, (b) => { b.text = "My batch"; }));
    load(lab, s);
    expect(reachable(s).texts).toEqual(expect.arrayContaining(["One", "My batch"]));
    expect(kids(s, "d:" + db).some((b) => JSON.stringify(b.values ?? {}).includes("Mine"))).toBe(true);
  });
});

it("die Seite der früheren Beschreibung bleibt erreichbar", () => {
  const e = earlierImport("markdown", ROWS);
  load(tree, e.store);
  expect(e.store.blocks.get(PAGE)!.trashedAt).toBeUndefined();
});

it("eine Kopie in Based gilt nie als die Zeile der Quelle", () => {
  const { s } = load(described("Name,Bed\nFern,North\nIvy,South\n")), db = [...s.databases.keys()][0]!;
  const fernID = row(s, db, "Fern").id;
  setValue(s, fernID, s.databases.get(db)!.properties[1]!.id, "Mine");
  load(tree, s);
  expect(row(s, db, "Fern").id).toBe(fernID);
  const copy = duplicateRow(s, fernID)!;
  expect(Object.keys(s.blocks.get(copy)!)).not.toContain("importSource");
  s.transact("t", (tx) => tx.update(fernID, (b) => { b.text = "Big fern"; }));
  s.transact("t", (tx) => tx.update(copy, (b) => { b.text = "My copy"; }));
  load(tree, s);
  expect([fernID, copy].map((id) => plainText(s.blocks.get(id)!.text))).toEqual(["Big fern", "My copy"]);
  expect(titles(s, "d:" + db).sort()).toEqual(["Big fern", "Ivy", "My copy", "Reed"]);
});

it("eine Vorlage mit dem Titel einer Zeile bleibt Vorlage", () => {
  const { s } = load(tree), db = [...s.databases.keys()][0]!, template = addTemplate(s, db, "Moss")!;
  s.transact("t", (tx) => tx.update(template, (b) => { (b as unknown as Record<string, unknown>).importFingerprint = "earlier"; }));
  load({ ...tree, ...described("Name,Bed\nFern,North\nIvy,South\nMoss,South\nReed,South\n") }, s);
  expect(s.blocks.get(template)!.props?.isTemplate).toBe(true);
  expect(titles(s, "d:" + db).filter((t) => t === "Moss")).toHaveLength(2);
});

it("die Hinweise im Bericht führen zu dem, was in Based geändert blieb", () => {
  const { s } = load(tree), db = [...s.databases.keys()][0]!;
  setValue(s, row(s, db, "Ivy").id, s.databases.get(db)!.properties[1]!.id, "Mine");
  CHANGES.find((c) => c.name === "eigene Zeile")!.apply({ store: s, db, block: s.databases.get(db)!.blockID, bed: "" });
  const { r } = load(tree, s), open = (start: string) => resolveImportPlaces(s, r.places?.[r.warnings.find((w) => w.startsWith(start))!] ?? []).map((p) => [p.title, p.open]);
  expect(open("Kept 1 block changed")).toEqual([["Ivy", row(s, db, "Ivy").id]]);
  expect(open("Kept 1 block added")).toEqual([["Own", "own-row"]]);
});

it("Sprungziele des Imports ziehen mit um, wenn die Datenbank ihre Kennung in Based behält", () => {
  const e = earlierImport("markdown", ROWS), b = new ImportBuilder({ now: () => 2000 }), next = uuid(70), column = uuid(71);
  b.add(makeBlock({ id: PAGE, type: "databasePage", parent: "w", props: { databaseID: next } }, 2000), true);
  b.addDatabase({ id: next, blockID: PAGE, title: "Plants", createdAt: 2000, updatedAt: 2000, stamp: { counter: 0, millis: 0, node: "" }, properties: [{ id: "title", name: "Name", type: "title" }, { id: column, name: "Bed", type: "text" }] } as unknown as Database);
  b.append("page", "d:" + next, { id: uuid(3), text: "Fern" });
  b.notes.push("A hint");
  b.point("A hint", { kind: "column", id: column, databaseID: next, title: "Bed" });
  const r = commitImport(e.store, adoptExisting(e.store, b));
  expect(resolveImportPlaces(e.store, r.places!["A hint"]!)).toEqual([{ kind: "column", title: "Plants / Bed", open: e.block }]);
});
