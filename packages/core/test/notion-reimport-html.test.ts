// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// GitHub #622: HTML-Export über einen Bestand, den Based vorher anders gelesen hat, und mehrere Quellen. Alles erfunden.
import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { commitImport, derivedID, ImportBuilder, ImportFiles, importNotionItems, makeBlock, MemoryAssetSink, MemoryPersistence, plainText, WorkspaceStore, type Database, type DatabaseView, type PropertyValue } from "../src/index.js";
import { CHANGES, earlierImport, hex, kids, PAGE, reachable, row, titles, uuid } from "./fixtures/earlier-import.js";

const ROOT = "Export-0a1b2c3d-1111-4222-8333-444455556666/Private & Shared";
const enc = new TextEncoder();
type Tree = Record<string, string>;
function load(tree: Tree, s = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" })) {
  const zip = zipSync(Object.fromEntries(Object.entries(tree).map(([k, v]) => [`${ROOT}/${k}`, enc.encode(v)])));
  return { s, r: importNotionItems(s, [{ files: new ImportFiles([["Export.zip", zip]]), path: "Export.zip" }], { assets: new MemoryAssetSink() }) };
}
const counts = (s: WorkspaceStore) => ({ blocks: [...s.blocks.values()].filter((b) => b.trashedAt === undefined).length, databases: s.databases.size, views: s.views.size });
const chip = (t: string) => `<span class="selected-value">${t}</span>`;
const page = (n: number, title: string, body: string, props: [string, string, string][] = []) => `<html><head><title>${title}</title></head><body><article id="${uuid(n)}" class="page sans"><header><h1 class="page-title">${title}</h1>${props.length === 0 ? "" : `<table class="properties"><tbody>${props.map(([name, type, v]) => `<tr class="property-row property-row-${type}"><th><span>${name}</span></th><td>${v}</td></tr>`).join("")}</tbody></table>`}</header><div class="page-body">${body}</div></article></body></html>`;
const plantRow = (n: number, title: string, bed: string, body = "") => page(n, title, `<p>${body}</p>`, [["Bed", "select", chip(bed)]]);
const sizeRow = (n: number, title: string, size: string, body = "") => page(n, title, `<p>${body}</p>`, [["Size", "number", size]]);
const full = (title: string, heads: string[], rows: [number, string, string][]) => page(2, title, `<div class="collection-content-wrapper"><table class="collection-content"><thead><tr>${heads.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map(([n, t, v]) => `<tr id="${uuid(n)}"><td class="cell-title"><a href="Plants/${t}%20${hex(n)}.html">${t}</a></td><td>${v}</td></tr>`).join("")}</tbody></table></div><br/>`);
const setValue = (s: WorkspaceStore, id: string, column: string, v: string) => s.transact("t", (tx) => tx.update(id, (b) => { b.values = { ...b.values, [column]: { text: { _0: v } } as unknown as PropertyValue }; }));
const byTitle = (s: WorkspaceStore, t: string): Database => [...s.databases.values()].find((d) => plainText(d.title) === t)!;
const column = (d: Database, name: string) => d.properties.find((p) => p.name === name)!.id;
const facts = (s: WorkspaceStore) => Object.fromEntries([...s.databases.values()].map((d) => [plainText(d.title), titles(s, "d:" + d.id).sort()]));

const csvFile = `Plants ${hex(2)}.csv`, fernFile = `Plants/Fern ${hex(3)}.html`, mossFile = `Plants/Moss ${hex(4)}.html`;
const tree: Tree = {
  [`Plants ${hex(2)}.html`]: full("Plants", ["Name", "Bed"], [[3, "Fern", chip("North")]]),
  [csvFile]: "Name,Bed\nFern,North\nMoss,South\nIvy,North\n",
  [fernFile]: plantRow(3, "Fern", "North", "Shade"),
  [mossFile]: plantRow(4, "Moss", "South", "Wet"),
};
const ROWS = [{ id: uuid(3), title: "Fern", bed: "North", body: "Shade" }, { id: uuid(4), title: "Moss", bed: "South", body: "Wet" }];

describe("HTML: ganzseitige Datenbank, die schon als Tabelle in ihrer Seite steht", () => {
  it("ohne Änderung: dieselbe Datenbank in derselben Seite, nur die Zeile aus der CSV kommt dazu", () => {
    const e = earlierImport("html", ROWS), before = counts(e.store);
    for (let n = 0; n < 2; n++) {
      load(tree, e.store);
      expect(counts(e.store)).toEqual({ ...before, blocks: before.blocks + 1 });
      expect(reachable(e.store).databases).toEqual([e.db]);
      expect(e.store.blocks.get(PAGE)!.type).toBe("page");
      expect(titles(e.store, "d:" + e.db)).toEqual(["Fern", "Moss", "Ivy"]);
      expect(row(e.store, e.db, "Ivy").values![e.bed]).toEqual(row(e.store, e.db, "Fern").values![e.bed]);
    }
  });

  it.each(CHANGES)("$name bleibt, auch nach einem weiteren Import", ({ apply, check }) => {
    const e = earlierImport("html", ROWS);
    apply(e);
    const before = counts(e.store), mine = check(e), rows = titles(e.store, "d:" + e.db);
    for (let n = 0; n < 2; n++) {
      load(tree, e.store);
      expect(check(e)).toEqual(mine);
      expect(counts(e.store)).toEqual({ ...before, blocks: before.blocks + 1 });
      expect(reachable(e.store).databases).toEqual([e.db]);
      expect(titles(e.store, "d:" + e.db).sort()).toEqual([...rows, "Ivy"].sort());
    }
  });

  it("die Tabelle in Based gelöscht, eigener Absatz da: die Seite bleibt eine Seite und zeigt beides", () => {
    const e = earlierImport("html", ROWS);
    CHANGES.at(-1)!.apply(e);
    e.store.transact("t", (tx) => { tx.remove(`database:${e.db}` as never); tx.remove(`block:${e.block}` as never); });
    for (let n = 0; n < 2; n++) {
      load(tree, e.store);
      expect(reachable(e.store).texts).toEqual(expect.arrayContaining(["My note", "Fern", "Moss", "Ivy"]));
      expect(e.store.databases.size).toBe(1);
    }
  });
});

describe("HTML: Zeilen nur aus der CSV", () => {
  const start = () => { const { s } = load(tree); const d = byTitle(s, "Plants"); setValue(s, row(s, d.id, "Ivy").id, column(d, "Bed"), "Mine"); return { s, d, bed: column(d, "Bed"), ivy: row(s, d.id, "Ivy").id }; };
  const mine = { text: { _0: "Mine" } };
  const ivyPage = { [`Plants/Ivy ${hex(6)}.html`]: plantRow(6, "Ivy", "North", "Climbs") };

  it("bekommt die Zeile ihre Seite, bleibt es dieselbe mit Änderung und Inhalt, auch wenn die Seite wieder fehlt", () => {
    const { s, d, bed, ivy } = start();
    for (const more of [ivyPage, ivyPage, {}, ivyPage]) {
      load({ ...tree, ...more }, s);
      expect(titles(s, "d:" + d.id).sort()).toEqual(["Fern", "Ivy", "Moss"]);
      expect(s.blocks.get(ivy)!.values![bed]).toEqual(mine);
      expect(titles(s, "b:" + ivy)).toEqual(["Climbs"]);
    }
  });

  it("fehlt die CSV, bleibt jede Zeile und der Bericht sagt es", () => {
    const { s, d, bed, ivy } = start();
    const { [csvFile]: _, ...rest } = tree;
    const { r } = load(rest, s);
    expect(titles(s, "d:" + d.id).sort()).toEqual(["Fern", "Ivy", "Moss"]);
    expect(s.blocks.get(ivy)!.values![bed]).toEqual(mine);
    expect(r.warnings.some((w) => w.startsWith("Not in this export, kept:") && w.includes("“Ivy”"))).toBe(true);
  });

  it("nennt die CSV lauter andere Zeilen, bleibt Geändertes und jede ihrer Zeilen kommt dazu", () => {
    const { s, d, bed, ivy } = start();
    load({ ...tree, [csvFile]: "Name,Bed\nOak,East\nElm,East\nAsh,West\nFir,West\n" }, s);
    expect(titles(s, "d:" + d.id).sort()).toEqual(["Ash", "Elm", "Fern", "Fir", "Ivy", "Moss", "Oak"]);
    expect(s.blocks.get(ivy)!.values![bed]).toEqual(mine);
    // Auch Unverändertes, das nur die frühere CSV kannte, geht nicht, solange die CSV nicht zur Tabelle passt.
    load({ ...tree, [csvFile]: "Name,Bed\nOak,East\n" }, s);
    expect(titles(s, "d:" + d.id).sort()).toEqual(["Ash", "Elm", "Fern", "Fir", "Ivy", "Moss", "Oak"]);
  });

  it("Teil-Export ohne Zeilenseite, dann der ganze: Inhalt und Kennung bleiben", () => {
    const { s } = load(tree), d = byTitle(s, "Plants"), before = counts(s);
    const { [mossFile]: _, ...part } = tree;
    for (const t of [part, tree, part]) {
      load(t, s);
      expect(counts(s)).toEqual(before);
      expect(titles(s, "b:" + uuid(4))).toEqual(["Wet"]);
      expect(row(s, d.id, "Moss").id).toBe(uuid(4));
    }
  });

  it("gleiche Titel in anderer Reihenfolge: jede Zeile behält ihre Werte", () => {
    const twins = (a: string, b: string) => ({ ...tree, [csvFile]: `Name,Bed,Note\nFern,North,\nMoss,South,\nIvy,${a}\nIvy,${b}\n` });
    const { s } = load(twins("North,a", "South,b")), d = byTitle(s, "Plants"), note = column(d, "Note");
    const ids = () => Object.fromEntries(kids(s, "d:" + d.id).filter((b) => plainText(b.text) === "Ivy").map((b) => [b.id, b.values![note]]));
    const before = ids();
    load(twins("South,b", "North,a"), s);
    expect(ids()).toEqual(before);
  });
});

describe("HTML: Zeilenseite ohne Eigenschaften, die die Tabelle nicht zeigt", () => {
  const bare = (csv: string): Tree => ({ ...tree, [csvFile]: csv, [`Plants/Reed ${hex(6)}.html`]: page(6, "Reed", "<p>Tall</p>") });

  it("alle Spalten leer: eine Zeile mit Inhalt, keine zweite aus der CSV", () => {
    const { s, r } = load(bare("Name,Bed\nFern,North\nMoss,South\nIvy,North\nReed,\n")), d = byTitle(s, "Plants");
    expect(titles(s, "d:" + d.id).sort()).toEqual(["Fern", "Ivy", "Moss", "Reed"]);
    expect([row(s, d.id, "Reed").id, titles(s, "b:" + uuid(6))]).toEqual([uuid(6), ["Tall"]]);
    expect(r.warnings.filter((w) => w.includes("only in the CSV file"))[0]).toMatch(/: 1 row /);
  });

  it("nur die Titelspalte: jede Zeile einmal", () => {
    const { s } = load({ [`Plants ${hex(2)}.html`]: page(2, "Plants", `<div class="collection-content-wrapper"><table class="collection-content"><thead><tr><th>Name</th></tr></thead><tbody><tr id="${uuid(3)}"><td class="cell-title"><a href="Plants/Fern%20${hex(3)}.html">Fern</a></td></tr></tbody></table></div>`),
      [csvFile]: "Name\nFern\nMoss\n", [fernFile]: page(3, "Fern", ""), [mossFile]: page(4, "Moss", "<p>Wet</p>") });
    expect(titles(s, "d:" + byTitle(s, "Plants").id).sort()).toEqual(["Fern", "Moss"]);
  });
});

describe("HTML: zwei Quellen mit Zeilenseiten in einem Ordner", () => {
  const sources = (shown: "Zones" | "Beds"): Tree => ({
    [`Plants ${hex(2)}.html`]: shown === "Zones" ? full("Plants", ["Name", "Bed"], [[3, "Fern", chip("North")]]) : full("Plants", ["Name", "Size"], [[30, "North", "4"]]),
    [`Plants ${hex(2)}_Zones ${hex(21)}.csv`]: "Name,Bed\nFern,North\nMoss,South\nNorth,South\n",
    [`Plants ${hex(2)}_Beds ${hex(20)}.csv`]: "Name,Size\nNorth,4\nSouth,6\nWest,8\n",
    [fernFile]: plantRow(3, "Fern", "North", "Shade"),
    [mossFile]: plantRow(4, "Moss", "South", "Wet"),
    [`Plants/North ${hex(5)}.html`]: plantRow(5, "North", "South", "A plant"),
    [`Plants/North ${hex(30)}.html`]: sizeRow(30, "North", "4", "A bed"),
    [`Plants/South ${hex(31)}.html`]: sizeRow(31, "South", "6", "Sunny"),
  });

  it("jede Seite steht einmal, bei ihrer Quelle und mit Inhalt; nur die Zeile ohne Seite kommt aus der CSV", () => {
    const { s, r } = load(sources("Zones"));
    expect(facts(s)).toEqual({ Plants: ["Fern", "Moss", "North"], Beds: ["North", "South", "West"] });
    const beds = byTitle(s, "Beds");
    expect(row(s, beds.id, "North").id).toBe(uuid(30));
    expect(titles(s, "b:" + uuid(30))).toEqual(["A bed"]);
    expect(beds.properties.map((p) => p.name)).toEqual(["Name", "Size"]);
    expect(byTitle(s, "Plants").properties.map((p) => p.name)).toEqual(["Name", "Bed"]);
    expect(r.warnings.filter((w) => w.includes("only in the CSV file"))).toHaveLength(1);
    const before = counts(s);
    load(sources("Zones"), s);
    expect(counts(s)).toEqual(before);
  });

  it("zeigt der nächste Export zuerst die andere Quelle, bleibt jede Datenbank dieselbe", () => {
    const { s } = load(sources("Zones")), before = counts(s), was = facts(s);
    const plants = byTitle(s, "Plants"), beds = byTitle(s, "Beds");
    setValue(s, uuid(4), column(plants, "Bed"), "Mine");
    setValue(s, uuid(31), column(beds, "Size"), "Mine");
    s.transact("t", (tx) => tx.put({ kind: "database", data: { ...s.databases.get(beds.id)!, properties: [...beds.properties, { id: "own-column", name: "Own", type: "text" }] } }));
    for (const shown of ["Beds", "Zones", "Beds"] as const) {
      load(sources(shown), s);
      expect(counts(s)).toEqual(before);
      expect(facts(s)).toEqual(was);
      expect([byTitle(s, "Plants").id, byTitle(s, "Beds").id]).toEqual([plants.id, beds.id]);
      expect(s.blocks.get(plants.blockID)!.props?.databaseID).toBe(plants.id);
      expect(s.blocks.get(beds.blockID)!.props?.databaseID).toBe(beds.id);
      expect([...s.views.values()].every((v) => s.blocks.get(v.blockID)?.props?.databaseID === v.databaseID)).toBe(true);
      expect(s.blocks.get(uuid(4))!.values![column(plants, "Bed")]).toEqual({ text: { _0: "Mine" } });
      expect(s.databases.get(beds.id)!.properties.some((p) => p.id === "own-column")).toBe(true);
    }
  });

  const whole = (shown: "Zones" | "Beds"): Tree => Object.fromEntries(Object.entries(sources(shown)).map(([k, v]) => [k.replace(/\.csv$/, "_all.csv"), v]));
  const withoutMoss = (): Tree => Object.fromEntries(Object.entries(whole("Zones")).filter(([k]) => k !== mossFile).map(([k, v]) => [k, v.replace("Moss,South\n", "")]));
  const inTrash = (s: WorkspaceStore) => [...s.blocks.values()].filter((b) => b.trashedAt !== undefined).map((b) => plainText(b.text));

  const westPage: Tree = { [`Plants/West ${hex(32)}.html`]: sizeRow(32, "West", "8", "Dry") };

  it.each([
    ["gemerkt, jede Zeile mit Seite: die Zeile, die kein Export mehr nennt, geht", true, westPage, ["Moss"]],
    ["gemerkt, „West“ ohne Seite könnte die umbenannte Zeile sein: sie bleibt", true, {}, []],
    ["nur an Spalten und Zeilen erkannt: auch beim dritten Import bleibt sie", false, westPage, []],
  ] as [string, boolean, Tree, string[]][])("welche Quelle die Seite zeigt, %s", (_name, marked, more, gone) => {
    const { s } = load({ ...whole("Zones"), ...more }), plants = byTitle(s, "Plants").id;
    if (!marked) s.transact("t", (tx) => { const { importSource: _s, ...d } = s.databases.get(plants)! as Database & Record<string, unknown>; tx.put({ kind: "database", data: d as Database }); });
    for (let n = 0; n < 3; n++) { load({ ...withoutMoss(), ...more }, s); expect(inTrash(s)).toEqual(gone); }
  });

  it("nennt ein späterer Export nur noch die andere Quelle, bleiben die Zeilen der gezeigten", () => {
    const { s } = load(whole("Zones")), only = Object.fromEntries(Object.entries(whole("Beds")).filter(([k]) => !k.includes("_Zones") && ![fernFile, mossFile, `Plants/North ${hex(5)}.html`].includes(k)));
    for (let n = 0; n < 3; n++) { load(only, s); expect([inTrash(s), facts(s).Plants]).toEqual([[], expect.arrayContaining(["Fern", "Moss", "North"])]); }
  });

  // Eine Zeile zieht nur um, wenn „…_all.csv“ beweist, dass sie in die andere Quelle gehört (GitHub #622).
  it.each([["_all.csv", ["Fern", "Moss", "North"], ["North", "South", "West"]], [".csv", ["Fern", "Moss", "North", "North"], ["South", "West"]]] as const)("über einen Bestand, in dem beide Quellen in einer Tabelle standen: nichts geht verloren (%s)", (end, plants, beds) => {
    const e = earlierImport("html", [...ROWS, { id: uuid(30), title: "North", bed: "South", body: "A bed" }]);
    setValue(e.store, uuid(3), e.bed, "Mine");
    CHANGES.at(-1)!.apply(e);
    for (let n = 0; n < 2; n++) {
      const { r } = load(Object.fromEntries(Object.entries(sources("Zones")).map(([k, v]) => [k.replace(/\.csv$/, end), v])), e.store);
      expect(titles(e.store, "d:" + e.db).sort()).toEqual(plants);
      expect(row(e.store, e.db, "Fern").values![e.bed]).toEqual({ text: { _0: "Mine" } });
      expect(titles(e.store, "d:" + byTitle(e.store, "Beds").id).sort()).toEqual(beds);
      expect(e.store.blocks.get(uuid(30))!.trashedAt).toBeUndefined();
      expect(r.warnings.some((w) => w.startsWith("Kept 1 row in its database"))).toBe(end === ".csv");
      expect(reachable(e.store).texts).toContain("My note");
    }
  });
});

describe("HTML: eine Tabelle, die früher als Kopie gelesen wurde und die Zeilen einer anderen Datenbank zeigt", () => {
  const HOME = uuid(7), BLOCK = uuid(9), COPY = derivedID(BLOCK, "database"), BED = derivedID(COPY, "property", "Bed"), NOTE = derivedID(COPY, "property", "Note");
  const STAMP = { counter: 0, millis: 0, node: "" };
  const withOverview: Tree = {
    ...tree,
    [`Overview ${hex(7)}.html`]: page(7, "Overview", `<div id="${uuid(9)}" class="collection-content"><h4 class="collection-title">Plants</h4><table class="collection-content"><thead><tr><th>Name</th><th>Bed</th></tr></thead><tbody><tr id="${uuid(3)}"><td class="cell-title"><a href="Plants/Fern%20${hex(3)}.html">Fern</a></td><td>${chip("North")}</td></tr></tbody></table></div>`),
  };
  const text = (v: string) => ({ text: { _0: v } }) as unknown as PropertyValue;
  /** Plants steht schon richtig da, die Tabelle auf „Overview“ noch als eigene Datenbank mit zwei Zeilen. */
  const withCopy = () => addTable(load(tree).s, ["Fern", "Gone"].map((title, i) => ({ id: derivedID(COPY, "row", String(i)), title })));
  function addTable(s: WorkspaceStore, rows: { id: string; title: string }[], values: Record<string, PropertyValue> = { [BED]: text("North"), [NOTE]: text("Old") }): WorkspaceStore {
    const b = new ImportBuilder({ now: () => 1000 });
    b.add(makeBlock({ id: HOME, type: "page", parent: "w", text: "Overview" }, 1000), true);
    b.add(makeBlock({ id: BLOCK, type: "databaseInline", parent: "b:" + HOME, props: { databaseID: COPY, viewIDs: [derivedID(BLOCK, "view")] } }, 1000));
    b.addDatabase({ id: COPY, blockID: BLOCK, title: "Plants", createdAt: 1000, updatedAt: 1000, stamp: STAMP, properties: [{ id: "title", name: "Name", type: "title" }, { id: BED, name: "Bed", type: "text" }, { id: NOTE, name: "Note", type: "text" }] } as unknown as Database);
    b.addView({ id: derivedID(BLOCK, "view"), databaseID: COPY, blockID: BLOCK, name: "Table", type: "table", sortKey: "a0", createdAt: 1000, updatedAt: 1000, stamp: STAMP } as unknown as DatabaseView);
    for (const { id, title } of rows) b.append("page", "d:" + COPY, { id, text: title, values });
    b.markComplete("d:" + COPY);
    commitImport(s, b);
    return s;
  }
  const edit = (s: WorkspaceStore, changed = derivedID(COPY, "row", "0")) => s.transact("t", (tx) => {
    tx.put({ kind: "database", data: { ...s.databases.get(COPY)!, title: "My plants", properties: [...s.databases.get(COPY)!.properties, { id: "own-column", name: "Own", type: "text" }] } });
    tx.update(changed, (b) => { b.values = { ...b.values, "own-column": text("Mine"), [NOTE]: text("My note") }; });
    tx.put({ kind: "block", data: makeBlock({ id: "own-row", type: "page", parent: "d:" + COPY, sk: "z5", text: "Own" }, 5000) });
    tx.put({ kind: "view", data: { id: "own-view", databaseID: COPY, blockID: BLOCK, name: "Board", type: "board", sortKey: "a5", createdAt: 5000, updatedAt: 5000, stamp: STAMP } as unknown as DatabaseView });
    tx.update(BLOCK, (b) => { b.props = { ...b.props, viewIDs: [...(b.props?.viewIDs ?? []), "own-view"] }; });
  });
  const dropMarks = (s: WorkspaceStore) => s.transact("t", (tx) => { const { importedSchema: _s, ...d } = s.databases.get(COPY)! as Database & Record<string, unknown>; tx.put({ kind: "database", data: d as Database }); });

  const kept = (r: { warnings: string[] }) => r.warnings.filter((w) => w.startsWith("Kept 1 table where this export shows another database"));
  const inTrash = (s: WorkspaceStore) => [...s.blocks.values()].filter((b) => b.trashedAt !== undefined).map((b) => b.id);

  for (const old of [false, true]) it(`eigene Spalte, Werte, Zeile und Ansicht: die Tabelle bleibt, wie sie ist, und der Bericht sagt es${old ? " (Bestand ohne Merkfelder)" : ""}`, () => {
    const s = withCopy(), plants = s.blocks.get(PAGE)!.props!.databaseID!;
    edit(s);
    if (old) dropMarks(s);
    const before = counts(s), copy = structuredClone([s.databases.get(COPY), s.blocks.get(BLOCK), s.views.get("own-view")]);
    for (let n = 0; n < 3; n++) {
      const { r } = load(withOverview, s);
      expect(kept(r)).toHaveLength(1);
      expect([counts(s), inTrash(s)]).toEqual([before, []]);
      expect([s.databases.get(COPY), s.blocks.get(BLOCK), s.views.get("own-view")]).toEqual(copy);
      expect([titles(s, "d:" + COPY).sort(), titles(s, "d:" + plants).sort()]).toEqual([["Fern", "Gone", "Own"], ["Fern", "Ivy", "Moss"]]);
    }
  });

  it("unverändert, dieselben Zeilen mit denselben Werten, aber ohne Notion-ID: nichts kommt in den Papierkorb", () => {
    for (const values of [undefined, { [BED]: text("North") }]) {
      const { s } = load(tree), plants = s.blocks.get(PAGE)!.props!.databaseID!;
      addTable(s, [{ id: derivedID(COPY, "row", "0"), title: "Fern" }], values);
      for (let n = 0; n < 2; n++) {
        expect(kept(load(withOverview, s).r)).toHaveLength(1);
        expect([titles(s, "d:" + COPY), titles(s, "d:" + plants).sort(), inTrash(s)]).toEqual([["Fern"], ["Fern", "Ivy", "Moss"], []]);
      }
    }
  });

  it("jede Zeile der Tabelle steht mit ihrer Notion-ID im Export, und nichts ist eigen: die Tabelle zeigt danach die Datenbank selbst", () => {
    const s = addTable(new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" }), [{ id: uuid(3), title: "Fern" }, { id: uuid(4), title: "Moss" }]), plants = derivedID(PAGE, "database");
    for (let n = 0; n < 2; n++) {
      const { r } = load(withOverview, s);
      expect([kept(r), inTrash(s), [...s.databases.keys()]]).toEqual([[], [], [plants]]);
      expect([s.databases.get(plants)!.blockID, s.blocks.get(BLOCK)!.props?.databaseID]).toEqual([PAGE, plants]);
      expect(titles(s, "d:" + plants).sort()).toEqual(["Fern", "Ivy", "Moss"]);
      expect([...s.views.values()].every((v) => s.blocks.get(v.blockID)!.props!.viewIDs!.includes(v.id))).toBe(true);
    }
  });

  it("ebenso, aber mit eigener Spalte, Zeile und Ansicht: Eigenes bleibt in der Tabelle, die Datenbank kommt daneben", () => {
    const s = addTable(new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" }), [{ id: uuid(3), title: "Fern" }, { id: uuid(4), title: "Moss" }]);
    edit(s, uuid(3));
    for (let n = 0; n < 3; n++) {
      load(withOverview, s);
      expect([s.blocks.get(BLOCK)!.props?.databaseID, s.blocks.get(uuid(3))!.parent, inTrash(s)]).toEqual([COPY, "d:" + COPY, []]);
      expect(titles(s, "d:" + COPY)).toEqual(expect.arrayContaining(["Fern", "Own"]));
      expect(s.blocks.get(uuid(3))!.values!["own-column"]).toEqual(text("Mine"));
      expect([...titles(s, "d:" + COPY), ...titles(s, "d:" + derivedID(PAGE, "database"))].sort()).toEqual(["Fern", "Ivy", "Moss", "Own"]);
    }
  });
});
