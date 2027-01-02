// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// GitHub #622, Nachprüfung, HTML-Export: im Zweifel nie zusammenführen. Die Tabelle zeigt nur Zeilen der exportierten
// Ansicht, die CSV-Datei daneben nennt alle. Gegenstück zu `notion-reimport-doubt.test.ts`. Alles erfunden.
import { describe, expect, it } from "vitest";
import { makeBlock, plainText, type PropertyValue, type WorkspaceStore } from "../src/index.js";
import { hex, kids, row, titles, uuid } from "./fixtures/earlier-import.js";
import { htmlTree, runWorld } from "./fixtures/notion-doubt-world.js";
import { loadHTML as load, type Tree } from "./fixtures/notion-zip.js";
import { cpuTime, expectWithinBudget } from "./perf-budget.js";

const text = (t: string) => ({ text: { _0: t } }) as unknown as PropertyValue;
const valueText = (v: unknown) => (v as { text?: { _0: string } } | undefined)?.text?._0 ?? "";
const PAIRS: [string, string][] = [["C", "C++"], ["1.1", "11"], ["schon", "schön"], ["🔥 Idee", "💡 Idee"], ["C", "c"], ["a-b", "ab"]];
/** Werte länger als eine Auswahl: die Spalte bleibt Text. */
const long = (t: string) => `${t} ${"and so on ".repeat(4)}end`;

interface Shown { id: number; title: string; bed: string; body?: string; column?: string }
const doc = (n: number, title: string, body: string, props: [string, string][] = []) => `<html><head><title>${title}</title></head><body><article id="${uuid(n)}" class="page sans"><header><h1 class="page-title">${title}</h1><table class="properties"><tbody>${props.map(([k, v]) => `<tr class="property-row property-row-text"><th>${k}</th><td>${v}</td></tr>`).join("")}</tbody></table></header><div class="page-body">${body}</div></article></body></html>`;
const pageFile = (folder: string, r: Shown) => ({ [`${folder}/Row ${hex(r.id)}.html`]: doc(r.id, r.title, `<p>${r.body ?? ""}</p>`, [[r.column ?? "Bed", long(r.bed)]]) });
/** Datenbank als ganze Seite: die Tabelle zeigt `shown` (mit Seite), die CSV nennt `all`. */
function database(page: number, title: string, shown: Shown[], all: [string, string][]): Tree {
  const folder = `${title} ${hex(page)}`;
  const trs = shown.map((r) => `<tr id="${uuid(r.id)}"><td class="cell-title"><a href="${encodeURIComponent(folder)}/Row%20${hex(r.id)}.html">${r.title}</a></td><td class="cell-text">${long(r.bed)}</td></tr>`).join("");
  return {
    [`${folder}.html`]: doc(page, title, `<div class="collection-content-wrapper"><table class="collection-content"><thead><tr><th>Name</th><th>Bed</th></tr></thead><tbody>${trs}</tbody></table></div>`),
    [`${folder}.csv`]: `Name,Bed\n${all.map(([t, b]) => `${/[\n,]/.test(t) ? `"${t}"` : t},${long(b)}\n`).join("")}`,
    ...Object.assign({}, ...shown.map((r) => pageFile(folder, r))) as Tree,
  };
}
const only = (s: WorkspaceStore) => { const d = [...s.databases.values()][0]!; return { db: d.id, bed: d.properties.find((p) => p.name === "Bed")!.id }; };
const beds = (s: WorkspaceStore, db: string, bed: string) => kids(s, "d:" + db).map((b) => `${plainText(b.text)}=${valueText(b.values?.[bed]).split(" ")[0]}`).sort();
const setBed = (s: WorkspaceStore, id: string, bed: string, to: string) => s.transact("t", (tx) => tx.update(id, (b) => { b.values = { ...b.values, [bed]: text(to) }; }));

describe("Ähnliche Titel sind verschiedene Zeilen", () => {
  it.each(PAIRS)("„%s“ geändert, „%s“ kommt dazu: beide stehen da, auch nach einem weiteren Import", (a, b) => {
    const { s } = load(database(2, "Plants", [], [[a, "Open"]])), { db, bed } = only(s);
    setBed(s, row(s, db, a).id, bed, "Done");
    for (let n = 0; n < 2; n++) {
      load(database(2, "Plants", [], [[b, "Done"], [a, "Open"]]), s);
      expect(beds(s, db, bed)).toEqual([`${a}=Done`, `${b}=Done`].sort());
    }
  });

  it.each(PAIRS)("„%s“ geändert und in Notion gelöscht, „%s“ neu mit Seite: der Text steht nur bei ihr", (a, b) => {
    const { s } = load(database(2, "Plants", [], [[a, "Open"]])), { db, bed } = only(s), old = row(s, db, a).id;
    setBed(s, old, bed, "Done");
    for (let n = 0; n < 2; n++) {
      load(database(2, "Plants", [{ id: 6, title: b, bed: "Done", body: "New text" }], [[b, "Done"]]), s);
      expect(titles(s, "d:" + db).sort()).toEqual([a, b].sort());
      expect(titles(s, "b:" + old)).toEqual([]);
      expect(titles(s, "b:" + row(s, db, b).id)).toEqual(["New text"]);
    }
  });

  it.each(PAIRS)("Erstimport: die Tabelle zeigt „%s“, die CSV nennt zuerst „%s“ mit gleichen Werten", (a, b) => {
    const { s, r } = load(database(2, "Plants", [{ id: 6, title: a, bed: "Open", body: "Text of a" }], [[b, "Open"], [a, "Open"]])), { db } = only(s);
    expect(titles(s, "d:" + db).sort()).toEqual([a, b].sort());
    expect(titles(s, "b:" + row(s, db, a).id)).toEqual(["Text of a"]);
    expect(r.warnings.filter((w) => w.includes("only in the CSV file"))).toEqual([expect.stringMatching(/: 1 row is only/)]);
  });
});

describe("Zeilen aus der CSV-Datei", () => {
  it("geht die Rechnung nicht auf, kommen trotzdem alle, und der Bericht nennt beide Seiten", () => {
    const { s, r } = load(database(2, "Plants", [{ id: 6, title: "Fern", bed: "Open" }, { id: 7, title: "Moss", bed: "Open" }], [["Fern", "Open"], ["Oak", "Open"], ["Elm", "Done"]])), { db } = only(s);
    expect(titles(s, "d:" + db).sort()).toEqual(["Elm", "Fern", "Moss", "Oak"]);
    expect(r.warnings).toEqual(expect.arrayContaining([expect.stringMatching(/: 2 rows are only in the CSV file/), expect.stringMatching(/: 1 row of the table is not in the CSV file/)]));
  });

  it("gleich viele Zeilen, aber andere: auch dann fehlt keine", () => {
    const { s } = load(database(2, "Plants", [{ id: 6, title: "Fern", bed: "Open" }], [["Oak", "Open"]])), { db } = only(s);
    expect(titles(s, "d:" + db).sort()).toEqual(["Fern", "Oak"]);
  });

  it("gleicher Titel, und keine der CSV-Zeilen hat die Werte der Tabelle: keine geht verloren", () => {
    const { s, r } = load(database(2, "Plants", [{ id: 6, title: "Ivy", bed: "North" }], [["Ivy", "East"], ["Ivy", "West"]])), { db, bed } = only(s);
    expect(beds(s, db, bed)).toEqual(["Ivy=East", "Ivy=North", "Ivy=West"]);
    expect(r.warnings.some((w) => w.includes("compare them"))).toBe(true);
  });

  it("nur Umbruch oder „@“ unterscheiden Seite und CSV: eine Zeile, wenn sie eindeutig ist", () => {
    const one: Shown = { id: 6, title: "Ivypot", bed: "Open" };
    const unique = load(database(2, "Plants", [one], [["Ivy\npot", "Open"], ["Reed", "Open"]])).s, { db } = only(unique);
    expect(titles(unique, "d:" + db).sort()).toEqual(["Ivypot", "Reed"]);
    const two = load(database(2, "Plants", [one], [["Ivy\npot", "Open"], ["Ivyp\not", "Open"]])).s;
    expect(kids(two, "d:" + only(two).db)).toHaveLength(3);
    const exact = load(database(2, "Plants", [one], [["Ivy\npot", "Open"], ["Ivypot", "Open"]])).s;
    expect(kids(exact, "d:" + only(exact).db)).toHaveLength(2);
  });

  it.each([
    ["@Ada plans", "Ada (Team/Ada%20" + hex(9) + ".md) plans"], ["Call (@Ada)", "Call (Ada (https://app.notion.com/p/Ada-1?pvs=21))"],
    ["see plants.example", "see http://plants.example"], ["Mail ada@plants.example", "Mail mailto:ada@plants.example"],
    ["Long ".repeat(200), "Long ".repeat(260)],
  ])("Notion schreibt den Titel verschieden („%.30s“): eine Zeile", (page, listed) => {
    const { s } = load(database(2, "Plants", [{ id: 6, title: page, bed: "Open" }], [[listed, "Open"], ["Reed", "Open"]])), { db } = only(s);
    expect(kids(s, "d:" + db).map((b) => b.id)).toContain(uuid(6));
    expect(kids(s, "d:" + db)).toHaveLength(2);
  });

  it("3000 gleiche Titel: der zweite Import rechnet nicht jede Zeile gegen jede", () => {
    const shown = Array.from({ length: 50 }, (_, i): Shown => ({ id: 0x100 + i, title: "Ivy", bed: `b${i}` }));
    const tree = database(2, "Plants", shown, Array.from({ length: 3000 }, (_, i) => ["Ivy", `b${i}`])), { s } = load(tree), { db, bed } = only(s);
    setBed(s, kids(s, "d:" + db)[70]!.id, bed, "Mine");
    expectWithinBudget("zweiter HTML-Import mit 3000 gleichen Titeln", { import: 1500 }, () => ({ import: cpuTime(() => load(tree, s)) }));
    expect(kids(s, "d:" + db)).toHaveLength(3000);
  });
});

it("Zeile mit eigener Seite, aber ohne Notion-ID: jeder Import trifft dieselbe, nichts kommt in den Papierkorb", () => {
  const folder = `Plants ${hex(2)}`, tree = {
    [`${folder}.html`]: doc(2, "Plants", `<div class="collection-content-wrapper"><table class="collection-content"><thead><tr><th>Name</th><th>Bed</th></tr></thead><tbody><tr><td class="cell-title"><a href="${encodeURIComponent(folder)}/Fern.html">Fern</a></td><td class="cell-text">${long("Open")}</td></tr></tbody></table></div>`),
    [`${folder}.csv`]: `Name,Bed\nFern,${long("Open")}\n`,
    [`${folder}/Fern.html`]: doc(6, "Fern", "<p>Shade</p>", [["Bed", long("Open")]]).replace(`id="${uuid(6)}"`, ""),
  };
  const { s } = load(tree), { db } = only(s), id = row(s, db, "Fern").id;
  expect([id[14], titles(s, "b:" + id)]).toEqual(["5", ["Shade"]]);
  for (let n = 0; n < 3; n++) {
    load(tree, s);
    expect(kids(s, "d:" + db).map((b) => b.id)).toEqual([id]);
    expect([...s.blocks.values()].filter((b) => b.trashedAt !== undefined)).toEqual([]);
  }
  s.transact("t", (tx) => tx.update(id, (b) => { b.text = "Mine"; }));
  load(tree, s);
  expect(titles(s, "d:" + db)).toEqual(["Mine"]);
});

describe("Gleichnamige Datenbanken: der Inhalt entscheidet", () => {
  const one = (page: number, rows: string[]) => database(page, "Aufgaben", [], rows.map((t) => [t, "Open"]));
  const contents = (s: WorkspaceStore) => [...s.databases.values()].map((d) => titles(s, "d:" + d.id).sort().join("+")).sort();
  const trashed = (s: WorkspaceStore) => [...s.blocks.values()].filter((b) => b.trashedAt !== undefined).length;
  const A = one(2, ["Milch", "Brot"]), B = one(3, ["Steuer", "Miete"]), BOTH = ["Brot+Milch", "Miete+Steuer"];
  const dbOf = (s: WorkspaceStore, title: string) => [...s.databases.values()].find((d) => titles(s, "d:" + d.id).includes(title))!;

  it.each(["verschoben", "davor gezogen", "gelöscht"])("eine %s: nichts wird vermischt", (how) => {
    const { s } = load({ ...A, ...B }), milk = dbOf(s, "Milch"), tax = dbOf(s, "Steuer");
    s.transact("t", (tx) => {
      if (how === "verschoben") { tx.put({ kind: "block", data: makeBlock({ id: "own-page", type: "page", parent: "w", sk: "zz", text: "Own" }, 5000) }); tx.update(milk.blockID, (b) => { b.parent = "b:own-page"; }); }
      else if (how === "davor gezogen") tx.update(tax.blockID, (b) => { b.sk = "Zz"; });
      else { for (const r of [...s.children("d:" + milk.id)]) tx.remove(`block:${r}` as never); tx.remove(`database:${milk.id}` as never); tx.remove(`block:${milk.blockID}` as never); }
    });
    for (let n = 0; n < 2; n++) { load({ ...A, ...B }, s); expect(contents(s)).toEqual(BOTH); expect(trashed(s)).toBe(0); expect(titles(s, "d:" + tax.id).sort()).toEqual(["Miete", "Steuer"]); }
  });
});

describe("Mehrere Quellen teilen sich einen Ordner", () => {
  const folder = `Lab ${hex(2)}`;
  const lab = (sizes: string, pages: Tree): Tree => ({
    [`${folder}.html`]: doc(2, "Lab", `<div class="collection-content-wrapper"><table class="collection-content"><thead><tr><th>Name</th><th>Bed</th></tr></thead><tbody></tbody></table></div>`),
    [`${folder}_Plants ${hex(8)}.csv`]: `Name,Bed\nIvy,${long("Open")}\n`,
    [`${folder}_Pots ${hex(9)}.csv`]: `Name,Size\n${sizes}`, ...pages,
  });
  const where = (s: WorkspaceStore, id: number) => s.databases.get(s.blocks.get(uuid(id))!.parent.slice(2))!.properties.map((p) => p.name);

  it("eine Spalte, die nur eine Quelle kennt, zählt mehr als der Titel in der anderen", () => {
    const { s } = load(lab(`Reed,${long("big")}\n`, pageFile(folder, { id: 6, title: "Ivy", bed: "small", column: "Size" })));
    // Neben der Zeile aus der CSV der zweiten Quelle; die erste behält ihre eigene „Ivy“ und bekommt keine Spalte dazu.
    expect(titles(s, s.blocks.get(uuid(6))!.parent).sort()).toEqual(["Ivy", "Reed"]);
    expect([...s.databases.values()].map((d) => d.properties.map((p) => p.name).join("+")).sort()).toEqual(["Name+Bed", "Name+Size"]);
  });

  it("ähnlicher Titel in der einen, genau dieser in der anderen: die zweite", () => {
    const tree = { ...lab(`Ivy!,x\n`, {}), [`${folder}/Row ${hex(6)}.html`]: doc(6, "Ivy!", "<p></p>") };
    expect(where(load(tree).s, 6)).toContain("Size");
  });

  it("nichts unterscheidet die Quellen: der Bericht nennt die Seite", () => {
    const { r } = load({ ...lab("Ivy,x\n", {}), [`${folder}/Row ${hex(6)}.html`]: doc(6, "Ivy", "<p></p>") });
    expect(r.warnings).toEqual(expect.arrayContaining([expect.stringMatching(/1 row page could belong to more than one of its data sources/)]));
  });
});

describe("Zufällige Abfolgen von Änderungen in Notion und Based", () => {
  const SEEDS = Array.from({ length: Number(process.env.NOTION_RANDOM_RUNS ?? 150) }, (_, i) => i + 1);
  it("in einen leeren Workspace", () => expect(SEEDS.flatMap((n) => runWorld(n, load, htmlTree, false) ?? [])).toEqual([]), 60_000);
  it("über einen Bestand mit zufälligen Kennungen", () => expect(SEEDS.flatMap((n) => runWorld(n, load, htmlTree, true) ?? [])).toEqual([]), 60_000);
});
