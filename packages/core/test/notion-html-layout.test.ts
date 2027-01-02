// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// GitHub #622: Aufbau neuerer HTML-Exporte aus Notion (Ordner ohne Kennung, Tabelle im Rahmen, CSV mit allen Zeilen).
// Alle Namen und Inhalte sind erfunden.
import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { ImportFiles, importNotionItems, MemoryAssetSink, MemoryPersistence, plainText, WorkspaceStore, type Block, type Database, type PropertyValue } from "../src/index.js";
import { csvCell, rowsOnlyInCSV } from "../src/interop/csv-rows.js";

const id = (n: number) => n.toString(16).padStart(32, "a");
const dash = (h: string) => `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
const ROOT = "Export-0a1b2c3d-1111-4222-8333-444455556666/Private & Shared";
const enc = new TextEncoder();

const html = (n: number, title: string, body: string, props = "") =>
  `<html><head><title>${title}</title></head><body><article id="${dash(id(n))}" class="page sans"><header><h1 class="page-title">${title}</h1>${props === "" ? "" : `<table class="properties"><tbody>${props}</tbody></table>`}</header><div class="page-body">${body}</div></article></body></html>`;
const prop = (name: string, type: string, value: string) => `<tr class="property-row property-row-${type}"><th><span>${name}</span></th><td>${value}</td></tr>`;
const chip = (t: string) => `<span class="selected-value">${t}</span>`;
const p = (n: number, t: string) => `<p id="${dash(id(n))}">${t}</p>`;
const row = (n: number, href: string, title: string, ...cells: string[]) => `<tr id="${dash(id(n))}"><td class="cell-title"><a href="${href}">${title}</a></td>${cells.map((c) => `<td>${c}</td>`).join("")}</tr>`;
const table = (heads: string[], rows: string) => `<div class="collection-content-wrapper"><table class="collection-content"><thead><tr>${heads.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>`;
/** Ganzseitige Datenbank, wie Notion sie heute schreibt: Tabelle im Rahmen, dahinter leere Zeilen. */
const fullPage = (n: number, title: string, heads: string[], rows: string) => html(n, title, `${table(heads, rows)}<br/><br/>`);

const fresh = () => new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
function load(tree: Record<string, string>, s = fresh()) {
  const zip = zipSync(Object.fromEntries(Object.entries(tree).map(([k, v]) => [`${ROOT}/${k}`, enc.encode(v)])));
  const r = importNotionItems(s, [{ files: new ImportFiles([["Export.zip", zip]]), path: "Export.zip" }], { assets: new MemoryAssetSink(), warnMissingFiles: true });
  return { s, r };
}
const live = (s: WorkspaceStore) => [...s.blocks.values()].filter((b) => b.trashedAt === undefined);
const kids = (s: WorkspaceStore, parent: string) => s.children(parent).map((k) => s.blocks.get(k)!);
const titles = (s: WorkspaceStore, parent: string) => kids(s, parent).map((b) => plainText(b.text));
const db = (s: WorkspaceStore, title: string): Database => [...s.databases.values()].find((d) => plainText(d.title) === title)!;
const rowOf = (s: WorkspaceStore, d: Database, title: string): Block => kids(s, "d:" + d.id).find((b) => plainText(b.text) === title)!;
const value = (b: Block, d: Database, name: string): PropertyValue | undefined => b.values?.[d.properties.find((x) => x.name === name)!.id];
const option = (b: Block, d: Database, name: string) => {
  const v = value(b, d, name) as unknown as { select?: { _0: string } } | undefined;
  return d.properties.find((x) => x.name === name)!.options?.find((o) => o.id === v?.select?._0)?.name;
};
const counts = (s: WorkspaceStore) => ({ blocks: live(s).length, databases: s.databases.size, views: s.views.size });
const twice = (tree: Record<string, string>) => { const { s } = load(tree), before = counts(s); load(tree, s); expect(counts(s)).toEqual(before); };

/** Home > Plants (ganzseitig): Fern in der Tabelle, Moss nur als Seite, Ivy und Reed nur in der CSV. */
const plants = {
  [`Home ${id(1)}.html`]: html(1, "Home", `${p(50, "Hello")}<figure id="${dash(id(2))}" class="link-to-page"><a href="Home/Plants%20${id(2)}.html">Plants</a></figure>`),
  [`Home/Plants ${id(2)}.html`]: fullPage(2, "Plants", ["Name", "Bed", "Done"], row(3, `Plants/Fern%20${id(3)}.html`, "Fern", chip("North"), `<div class="checkbox checkbox-on"></div>`)),
  [`Home/Plants ${id(2)}.csv`]: "\uFEFFName,Bed,Done\nFern,North,Yes\nMoss,South,No\nIvy,North,Yes\nReed,,No\n",
  [`Home/Plants/Fern ${id(3)}.html`]: html(3, "Fern", p(51, "Shade"), prop("Bed", "select", chip("North")) + prop("Done", "checkbox", `<div class="checkbox checkbox-on"></div>`)),
  [`Home/Plants/Moss ${id(4)}.html`]: html(4, "Moss", p(52, "Wet"), prop("Bed", "select", chip("South"))),
};

describe("Neuer HTML-Export: ganzseitige Datenbank", () => {
  it("Tabelle im Rahmen ohne Kennung: eine Datenbank mit dem Titel der Seite", () => {
    const { s } = load(plants);
    expect(titles(s, "w")).toEqual(["Home"]);
    expect([...s.databases.values()].map((d) => plainText(d.title))).toEqual(["Plants"]);
    expect(kids(s, "b:" + dash(id(1))).map((b) => b.type)).toEqual(["text", "databasePage"]);
  });

  it("nimmt Zeilen dazu, die nur die Seite oder nur die CSV nennt, mit ihren Werten", () => {
    const { s, r } = load(plants);
    const d = db(s, "Plants");
    expect(titles(s, "d:" + d.id).sort()).toEqual(["Fern", "Ivy", "Moss", "Reed"]);
    expect(["Fern", "Ivy", "Moss", "Reed"].map((t) => option(rowOf(s, d, t), d, "Bed"))).toEqual(["North", "North", "South", undefined]);
    expect(value(rowOf(s, d, "Ivy"), d, "Done")).toEqual(value(rowOf(s, d, "Fern"), d, "Done"));
    expect(titles(s, "b:" + dash(id(4)))).toEqual(["Wet"]);
    expect(r.warnings.some((w) => w.includes("2 rows are only in the CSV file"))).toBe(true);
  });

  it("ein zweiter Import legt nichts doppelt an", () => twice(plants));

  it("nennt die CSV andere Zeilen als die Tabelle, fehlt keine, und der Bericht nennt beide Seiten", () => {
    const { s, r } = load({ ...plants, [`Home/Plants ${id(2)}.csv`]: "Name,Bed,Done\nOak,East,No\nElm,East,No\nAsh,West,No\n" });
    expect(titles(s, "d:" + db(s, "Plants").id).sort()).toEqual(["Ash", "Elm", "Fern", "Moss", "Oak"]);
    expect(r.warnings.some((w) => w.includes("3 rows are only in the CSV file"))).toBe(true);
    expect(r.warnings.some((w) => w.includes("2 rows of the table are not in the CSV file"))).toBe(true);
  });

  it("„#“ im Titel einer Zeile: dieselbe Zeile wie in der CSV, nicht eine zweite", () => {
    const tree = { ...plants, [`Home/Plants/Bed #2 ${id(5)}.html`]: html(5, "Bed #2", p(53, "Sand"), prop("Bed", "select", chip("South"))), [`Home/Plants ${id(2)}.csv`]: "Name,Bed,Done\nFern,North,Yes\nMoss,South,No\nBed #2,South,No\n" };
    const { s } = load(tree), d = db(s, "Plants");
    expect(titles(s, "d:" + d.id).sort()).toEqual(["Bed #2", "Fern", "Moss"]);
    expect(titles(s, "b:" + rowOf(s, d, "Bed #2").id)).toEqual(["Sand"]);
    twice(tree);
  });

  it("Datum im Titel: die Tabelle schreibt „@Yesterday“, die Seite den Tag", () => {
    const { s } = load({
      [`Log ${id(2)}.html`]: fullPage(2, "Log", ["Name", "Bed"], row(3, `Log/2%20May%20${id(3)}.html`, "@Yesterday", chip("North"))),
      [`Log ${id(2)}.csv`]: "Name,Bed\n\"@May 2, 2026\",North\n",
      [`Log/2 May ${id(3)}.html`]: html(3, "<time>@May 2, 2026</time>", p(51, "Rain"), prop("Bed", "select", chip("North"))),
    });
    expect(titles(s, "d:" + db(s, "Log").id).join()).not.toContain("Yesterday");
  });

  it("mehrere Quellen: die Seite zeigt eine, die anderen kommen aus ihrer CSV als eigene Datenbank", () => {
    const { [`Home/Plants ${id(2)}.csv`]: main, ...rest } = plants;
    const tree = { ...rest, [`Home/Plants ${id(2)}_Zones ${id(21)}.csv`]: main!, [`Home/Plants ${id(2)}_Beds ${id(20)}.csv`]: "Name,Size,Built\nNorth,4,\"May 2, 2026\"\nSouth,6,\"May 3, 2026\"\n" };
    const { s } = load(tree), beds = db(s, "Beds");
    expect([...s.databases.values()].map((d) => plainText(d.title)).sort()).toEqual(["Beds", "Plants"]);
    expect(titles(s, "d:" + db(s, "Plants").id).sort()).toEqual(["Fern", "Ivy", "Moss", "Reed"]);
    expect(titles(s, "d:" + beds.id)).toEqual(["North", "South"]);
    expect(beds.properties.map((x) => [x.name, x.type])).toEqual([["Name", "title"], ["Size", "number"], ["Built", "date"]]);
    expect(Object.keys(rowOf(s, beds, "North").values ?? {})).toHaveLength(2);
    twice(tree);
  });

  it("eine verknüpfte Ansicht auf einer anderen Seite nimmt ihr die Zeilen nicht weg", () => {
    const { s } = load({ ...plants, [`Board ${id(8)}.html`]: html(8, "Board", `<div id="${dash(id(9))}" class="collection-content"><h4 class="collection-title">Plants</h4>${table(["Name", "Bed", "Done"], row(3, `Home/Plants/Fern%20${id(3)}.html`, "Fern", chip("North"), ""))}</div>`) });
    expect(s.databases.size).toBe(1);
    expect(titles(s, "d:" + db(s, "Plants").id)).toHaveLength(4);
  });
});

describe("Neuer HTML-Export: Seiten und Anhänge", () => {
  const attached = {
    [`Home ${id(1)}.html`]: html(1, "Home", `<figure id="${dash(id(50))}"><div class="source"><a href="Home/notes.md">notes.md</a></div></figure><figure id="${dash(id(51))}"><div class="source"><a href="Home/list.csv">list.csv</a></div></figure>`),
    "Home/notes.md": "# Notes\n\nNot a page\n",
    "Home/list.csv": "Name,Size\nA,1\nB,2\n",
  };

  it("angehängte .md- und .csv-Dateien bleiben Anhänge, auch beim zweiten Import", () => {
    const { s } = load(attached);
    expect(titles(s, "w")).toEqual(["Home"]);
    expect(s.databases.size).toBe(0);
    expect(kids(s, "b:" + dash(id(1))).map((b) => [b.type, (b.props?.asset as { name: string } | undefined)?.name])).toEqual([["file", "notes.md"], ["file", "list.csv"]]);
    twice(attached);
  });

  it("eine Seite, auf deren Ordner nichts zeigt, kommt unter die nächste Seite darüber", () => {
    const { s } = load({ ...plants, [`Home/Plants/Old/Deep ${id(6)}.html`]: html(6, "Deep", p(54, "Lost")) });
    expect(titles(s, "w")).toEqual(["Home"]);
    expect(s.blocks.get(dash(id(6)))?.parent).toBe("b:" + dash(id(1)));
  });

  it("Link auf eine Unterseite mit unkodiertem „#“ im Titel: die Seite steht an ihrer Stelle", () => {
    const { s } = load({ [`Home ${id(1)}.html`]: html(1, "Home", `<figure id="${dash(id(2))}" class="link-to-page"><a href="Home/Plan #2 ${id(2)}.html">Plan #2</a></figure>${p(50, "After")}`), [`Home/Plan #2 ${id(2)}.html`]: html(2, "Plan #2", p(51, "Inside")) });
    const k = kids(s, "b:" + dash(id(1)));
    expect(k.map((b) => [b.type, plainText(b.text)])).toEqual([["page", "Plan #2"], ["text", "After"]]);
    expect(titles(s, "b:" + k[0]!.id)).toEqual(["Inside"]);
  });
});

describe("csv-rows", () => {
  const text = (r: string[], header: string[]) => ({ title: r[0]!, text: (h: string) => r[header.indexOf(h)] ?? "" });
  it("gleiche Titel: die Werte entscheiden, welche Zeile fehlt", () => {
    const header = ["Name", "Bed"], rows = [["Fern", "North"], ["Fern", "South"], ["Moss", ""]];
    expect(rowsOnlyInCSV({ rows, header, kinds: [], place: { dir: "", isFile: () => false }, complete: true }, [text(["Fern", "South"], header)], (t) => t)).toEqual({ only: [["Fern", "North"], ["Moss", ""]], unsure: new Set(), unlisted: 0, pairs: new Map([[0, ["Fern", "South"]]]) });
  });
  it("Relation aus der CSV: Links auf die Zeilen, sonst Text", () => {
    const links = csvCell("relation", `Fern (Plants/Fern%20${id(3)}.html), Moss (Plants/Moss%20${id(4)}.html)`).all((n) => n.tag === "a");
    expect(links.map((a) => [a.textContent, a.attr("href")])).toEqual([["Fern", `Plants/Fern%20${id(3)}.html`], ["Moss", `Plants/Moss%20${id(4)}.html`]]);
    expect(csvCell("relation", "Fern").textContent).toBe("Fern");
  });
});
