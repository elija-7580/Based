// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// GitHub #622: ein Teilexport einer anderen Datenbank gleichen Namens, und Tabellen und Zeilen ohne Namen. In den Papierkorb
// führt nur die Notion-ID der Datenbank. Gleiche Titel oder Zeilen tun es nie, auch nicht beim zweiten Import. Alles erfunden.
import { describe, expect, it } from "vitest";
import { makeBlock, plainText, type WorkspaceStore } from "../src/index.js";
import { BLUE, foreignStock, FORMATS, hexOf, idOf, inTrash, isAlive, liveRows, RED, tablesShown, textInside, valuesText, worldHTML, worldMarkdown, type ForeignName, type World, type WorldRow, type WorldTable } from "./fixtures/notion-world.js";
import { loadHTML, loadMarkdown, type Tree } from "./fixtures/notion-zip.js";

const row = (k: number, title: string, info: string, page: boolean): WorldRow => ({ k, title, info, page });
const table = (n: number, title: string, rows: WorldRow[], inline = false): WorldTable => ({ n, title, rows, inline, column: "Info" });
const world = (...tables: WorldTable[]): World => ({ home: "Hello", tables });
const find = (s: WorkspaceStore, title: string) => liveRows(s).find((b) => plainText(b.text) === title)!;
const addRow = (s: WorkspaceStore, beside: string, text: string) => s.transact("edit", (tx) => tx.put({ kind: "block", data: makeBlock({ id: "own-" + text, type: "page", parent: find(s, beside).parent, sk: "zz", text }, 5) }));
/** Je Datenbank ihre Zeilen mit dem Text ihrer Seite, ohne den Namen der Datenbank. */
const lists = (s: WorkspaceStore) => tablesShown(s).map((t) => t.slice(t.indexOf(": ") + 2).replaceAll("[|", "[")).sort();
const NO_KEY = { noKey: true };

describe("Markdown: eine fremde Datenbank gleichen Namens", () => {
  const kickoff = (info: string, page: boolean) => row(21, "Kickoff", info, page), soup = row(22, "Soup", BLUE, true), salt = row(23, "Salt", RED, false);
  const theirs = (title: string, ...rows: WorldRow[]) => worldMarkdown(world(table(11, title, rows)), NO_KEY);
  const OLD = "Ivy[] Kickoff[body1x] Oak[body2x]", NEW = "Kickoff[body21x] Salt[] Soup[body22x]";

  it.each([
    ["gleicher Wert", "md-same", RED, [OLD, NEW]],
    ["gemeinsame Zeile ohne Wert", "md-empty", "", [OLD, NEW]],
    ["anderer Wert", "md-same", BLUE, [OLD, NEW]],
    ["zwei „Tasks“ im Bestand", "md-two", RED, ["Elm[]", "Elm[body7x] Ivy[] Kickoff[body1x] Oak[body2x]", NEW]],
  ] as [string, ForeignName, string, string[]][])("%s: beide bleiben, jede mit ihren Zeilen", (_name, stock, info, expected) => {
    const s = foreignStock(stock), tree = theirs("Tasks", kickoff(info, true), soup, salt);
    for (let n = 0; n < 3; n++) { loadMarkdown(tree, s); expect([lists(s), inTrash(s)]).toEqual([[...expected].sort(), []]); }
  });

  it("gemeinsame Zeile ohne Seite, also ohne Notion-ID: auch wiederholte und kürzere Exporte räumen nichts", () => {
    const s = foreignStock("md-csv");
    for (const rows of [[kickoff(RED, false), soup, salt], [kickoff(RED, false), soup, salt], [kickoff(RED, false), soup], [kickoff(RED, false)]]) {
      loadMarkdown(theirs("Tasks", ...rows), s);
      expect(inTrash(s)).toEqual([]);
      expect(["Oak", "Ivy", "Soup", "Salt"].map((t) => find(s, t) && textInside(s, find(s, t).id).trim())).toEqual(["body2x", "", "body22x", ""]);
    }
  });

  it("in Based Geändertes in der eigenen „Tasks“ bleibt, und was daneben steht, auch", () => {
    const s = foreignStock("md-same");
    s.transact("edit", (tx) => tx.update(find(s, "Oak").id, (b) => { b.text = "My oak"; }));
    for (let n = 0; n < 2; n++) loadMarkdown(theirs("Tasks", kickoff(RED, true), soup, salt), s);
    expect([lists(s), inTrash(s)]).toEqual([["Ivy[] Kickoff[body1x] My oak[body2x]", NEW].sort(), []]);
  });

  it.each(["Untitled", "untitled", "Ohne Titel", ""])("beide heißen „%s“: das beweist nichts", (title) => {
    for (const shared of [kickoff(RED, true), kickoff(RED, false)]) {
      const s = foreignStock(shared.page ? "md-same" : "md-csv", { Tasks: title });
      const tree = Object.fromEntries(Object.entries(theirs("Tasks", shared, soup, salt)).map(([k, v]) => [k.replace("Tasks", title || "Untitled"), v.replaceAll("Tasks", title || "Untitled")]));
      for (let n = 0; n < 2; n++) loadMarkdown(tree, s);
      expect(inTrash(s)).toEqual([]);
      expect(lists(s)).toEqual(["Ivy[] Kickoff[] Oak[body2x]".replace("Kickoff[]", shared.page ? "Kickoff[body1x]" : "Kickoff[]"), `Kickoff[${shared.page ? "body21x" : ""}] Salt[] Soup[body22x]`].sort());
    }
  });

  it.each(["Untitled", "Ohne Titel", ""])("die einzige gemeinsame Zeile heißt „%s“: das beweist nichts", (title) => {
    const s = foreignStock("md-csv", { Kickoff: title });
    for (let n = 0; n < 2; n++) loadMarkdown(theirs("Tasks", row(21, title, RED, false), soup, salt), s);
    expect(inTrash(s)).toEqual([]);
    expect(lists(s)).toHaveLength(2);
    expect(liveRows(s).filter((b) => b.parent === find(s, "Oak").parent)).toHaveLength(3);
  });

  it("dieselbe Datenbank, nur über den Titel erkannt: sie wird übernommen, geräumt wird auch später nichts", () => {
    const s = foreignStock("md-same"), mine = (...rows: WorldRow[]) => worldMarkdown(world(table(10, "Tasks", rows)), NO_KEY);
    const [k, oak, ivy] = [row(1, "Kickoff", RED, true), row(2, "Oak", BLUE, true), row(3, "Ivy", BLUE, false)];
    addRow(s, "Oak", "Mine");
    for (const rows of [[k, oak, ivy], [k, oak], [k], [k]]) {
      loadMarkdown(mine(...rows), s);
      expect([lists(s), inTrash(s)]).toEqual([["Ivy[] Kickoff[body1x] Mine[] Oak[body2x]"], []]);
    }
  });
});

describe.each(FORMATS)("%s: zwei „Tasks“ im selben Ordner", (_format, treeOf, load) => {
  const whole = { noKey: true, plainFolder: true };
  /** Keine Ansicht zeigt Kickoff. In „_all.csv“ steht es bei beiden, eine Seitendatei gibt es nur für das fremde. */
  const partial = { ...whole, hiddenPages: (r: WorldRow) => r.k === 61, shown: (r: WorldRow) => r.title !== "Kickoff" };
  const kickoff = row(1, "Kickoff", RED, true), milk = row(2, "Milk", BLUE, true), oak = row(3, "Oak", BLUE, true);
  const mine = table(10, "Tasks", [kickoff, milk, oak]);
  const theirs = (info: string) => table(50, "Tasks", [row(61, "Kickoff", info, true), row(62, "Soup", BLUE, true)]);
  const everywhere = (s: WorkspaceStore) => [...s.blocks.values()].filter((b) => isAlive(s, b.id)).map((b) => plainText(b.text)).join(" ");
  const listOf = (s: WorkspaceStore, title: string) => liveRows(s).filter((b) => b.parent === find(s, title).parent).map((b) => `${plainText(b.text)}[${textInside(s, b.id).trim()}]`).sort();

  it.each([["gleicher Wert", RED], ["ohne Wert", ""], ["anderer Wert", BLUE]])("Kickoff steht in beiden, %s: die fremde Seite ersetzt keine Zeile", (_name, info) => {
    const s = load(treeOf(world(mine), whole)).s;
    for (let n = 0; n < 3; n++) {
      const { r: report } = load(treeOf(world(mine, theirs(info)), partial), s);
      expect([listOf(s, "Oak"), inTrash(s)]).toEqual([["Kickoff[body1x]", "Milk[body2x]", "Oak[body3x]"], []]);
      expect(everywhere(s).split("body61x")).toHaveLength(2);
      if (info !== BLUE) expect(report.warnings.join()).toContain("could belong to more than one");
    }
    expect(listOf(s, "Soup")).toHaveLength(2);
  });

  it.each([["gleicher Wert", RED], ["ohne Wert", ""]])("leerer Arbeitsbereich, %s: die Seite steht in keiner der beiden, geht aber nicht verloren", (_name, info) => {
    const { s, r: report } = load(treeOf(world(mine, theirs(info)), partial));
    expect([listOf(s, "Oak"), listOf(s, "Soup"), inTrash(s)]).toEqual([["Kickoff[]", "Milk[body2x]", "Oak[body3x]"], ["Kickoff[]", "Soup[body62x]"], []]);
    expect(everywhere(s)).toContain("body61x");
    expect(report.warnings.join()).toContain("could belong to more than one");
    // Später liegt die Seite der eigenen Zeile bei, die fremde Datenbank nicht: nichts wird vermischt, nichts verschwindet.
    load(treeOf(world(mine), whole), s);
    expect([listOf(s, "Oak"), inTrash(s)]).toEqual([["Kickoff[body1x]", "Milk[body2x]", "Oak[body3x]"], []]);
    expect(everywhere(s)).toContain("body61x");
  });

  it("beide Seiten liegen bei und sehen gleich aus: wiederholt bleibt jede in ihrer Datenbank", () => {
    const s = load(treeOf(world(mine), whole)).s;
    for (let n = 0; n < 3; n++) {
      load(treeOf(world(mine, theirs(RED)), whole), s);
      expect([listOf(s, "Oak"), inTrash(s)]).toEqual([["Kickoff[body1x]", "Milk[body2x]", "Oak[body3x]"], []]);
      expect(everywhere(s).split("body61x")).toHaveLength(2);
    }
  });
});

describe.each(FORMATS)("%s: ganz leere Zeilen", (_format, tree, load) => {
  const first = row(1, "", RED, true), milk = row(2, "Milk", BLUE, true), empty = row(3, "", "", true), plants = world(table(10, "Plants", [first, milk, empty]));

  it.each([["die mit Wert", 1], ["die leere", 3]])("eine namenlose Zeile samt Seite fehlt (%s), „_all.csv“ nennt beide: nichts wird geräumt", (_name, hidden) => {
    const s = load(tree(plants, { noKey: true })).s;
    for (let n = 0; n < 2; n++) load(tree(plants, { noKey: true, hiddenPages: false, shown: (r) => r.k !== hidden }), s);
    expect(inTrash(s)).toEqual([]);
    expect(liveRows(s).map((b) => textInside(s, b.id).trim()).sort()).toEqual(expect.arrayContaining(["body1x", "body2x", "body3x"]));
    // Die leere Zeile bekommt nicht den Wert der anderen.
    expect(valuesText(liveRows(s).find((b) => textInside(s, b.id).includes("body3x"))!)).not.toContain("red thing");
    expect(valuesText(liveRows(s).find((b) => textInside(s, b.id).includes("body1x"))!)).toContain("red thing");
  });

  it("nur die leere Zeile fehlt, jede andere hat einen Titel: sie bleibt", () => {
    const pots = world(table(10, "Pots", [milk, empty])), s = load(tree(pots, { noKey: true })).s;
    for (let n = 0; n < 2; n++) load(tree(pots, { noKey: true, hiddenPages: false, shown: (r) => r.k !== 3 }), s);
    expect(inTrash(s)).toEqual([]);
    expect(liveRows(s).map((b) => textInside(s, b.id).trim()).sort()).toEqual(["body2x", "body3x"]);
  });

  it("gefiltert in einen leeren Workspace: die namenlose Zeile mit Wert kommt aus „_all.csv“, auch beim zweiten Mal einmal", () => {
    const some = () => tree(plants, { noKey: true, hiddenPages: false, shown: (r) => r.k !== 1 }), s = load(some()).s;
    load(some(), s);
    expect(liveRows(s).filter((b) => valuesText(b).includes("red thing"))).toHaveLength(1);
    expect(valuesText(liveRows(s).find((b) => textInside(s, b.id).includes("body3x"))!)).not.toContain("red thing");
  });
});

describe("Zeilen ohne Titel", () => {
  const tree = (...rows: WorldRow[]) => worldMarkdown(world(table(10, "Tasks", rows)), NO_KEY);
  it.each(["", "Untitled", "Ohne Titel"])("„%s“ mit anderem Wert ist eine andere Zeile, mit gleichem dieselbe", (title) => {
    const oak = row(2, "Oak", RED, false), s = loadMarkdown(tree(row(1, title, RED, false), oak)).s, old = liveRows(s).find((b) => plainText(b.text) !== "Oak")!;
    loadMarkdown(tree(row(1, title, RED, false), oak), s);
    expect(liveRows(s)).toHaveLength(2);
    s.transact("edit", (tx) => tx.put({ kind: "block", data: makeBlock({ id: "note", type: "text", parent: "b:" + old.id, sk: "a0", text: "My note" }, 5) }));
    loadMarkdown(tree(row(1, title, "", false), oak), s);
    expect(s.blocks.get(old.id)?.trashedAt).toBeUndefined();
    expect(valuesText(s.blocks.get(old.id)!)).toContain("red thing");
    expect(liveRows(s)).toHaveLength(3);
  });
});

describe("HTML: Tabellen ohne Namen", () => {
  const fern = row(1, "Fern", RED, true), oak = row(2, "Oak", BLUE, true), ivy = row(3, "Ivy", BLUE, false), moss = row(4, "Moss", RED, false);
  /** Datenbank, in der diese Zeile steht, als Titel der Seite darüber. */
  const pageOf = (s: WorkspaceStore, title: string) => {
    const block = s.blocks.get(s.databases.get(find(s, title).parent.slice(2))!.blockID)!;
    return plainText(block.type === "databasePage" || block.parent === "w" ? block.text : s.blocks.get(block.parent.slice(2))!.text);
  };

  it("zwei Zeilen zogen nach „Archive“, exportiert ist nur diese: „Tasks“ bleibt, wo sie ist, mit der eigenen Zeile", () => {
    const s = foreignStock("html-page");
    addRow(s, "Fern", "Mine");
    for (let n = 0; n < 2; n++) loadHTML(worldHTML(world(table(11, "Archive", [fern, oak]))), s);
    expect([pageOf(s, "Mine"), inTrash(s)]).toEqual(["Tasks", []]);
    loadHTML(worldHTML(world(table(10, "Tasks", [ivy, moss]), table(11, "Archive", [fern, oak]))), s);
    expect([pageOf(s, "Mine"), inTrash(s)]).toEqual(["Tasks", []]);
    expect(liveRows(s).filter((b) => ["Fern", "Oak"].includes(plainText(b.text)))).toHaveLength(2);
  });

  it.each([["gleicher Wert", RED], ["anderer Wert", BLUE]])("fremde Datenbank mit einer gleichnamigen Zeile, %s: getrennt", (_name, info) => {
    const s = foreignStock("html-one");
    addRow(s, "Oak", "Mine");
    for (let n = 0; n < 2; n++) loadHTML(worldHTML(world(table(11, "Recipes", [row(21, "Notes", info, true), row(22, "Soup", BLUE, true)]))), s);
    expect([pageOf(s, "Mine"), pageOf(s, "Oak"), pageOf(s, "Soup"), inTrash(s)]).toEqual(["Tasks", "Tasks", "Recipes", []]);
  });

  const page = (n: number, title: string, body: string) => `<html><head><title>${title}</title></head><body><article id="${idOf(n)}" class="page sans"><header><h1 class="page-title">${title}</h1></header><div class="page-body">${body}</div></article></body></html>`;
  /** Seite mit einer eingebetteten Tabelle ohne Kennung und Titel. */
  const site = (n: number, title: string, rows: [number, string, string][]): Tree => {
    const dir = `${title} ${hexOf(n)}`, csv = "Name,Info\n" + rows.map(([, a, i]) => `${a},${i}\n`).join(""), list = `${dir}/Untitled ${hexOf(n + 1)}`;
    const lines = rows.map(([k, a, i]) => `<tr id="${idOf(1000 + k)}"><td class="cell-title"><a href="${dir}/Untitled/${a}%20${hexOf(1000 + k)}.html">${a}</a></td><td>${i}</td></tr>`).join("");
    return { [`${dir}.html`]: page(n, title, `<p id="${idOf(4000 + n)}">intro ${title}</p><div class="collection-content-wrapper"><table class="collection-content"><thead><tr><th>Name</th><th>Info</th></tr></thead><tbody>${lines}</tbody></table></div>`),
      ...Object.fromEntries(rows.map(([k, a]) => [`${dir}/Untitled/${a} ${hexOf(1000 + k)}.html`, page(1000 + k, a, `<p id="${idOf(3000 + k)}">body${k}</p>`)])), [`${list}.csv`]: csv, [`${list}_all.csv`]: csv };
  };
  it("eingebettet ohne Kennung und Titel auf einer anderen Seite: getrennt", () => {
    const garden = site(40, "Garden", [[1, "Notes", RED], [2, "Oak", BLUE]]), kitchen = site(50, "Kitchen", [[21, "Notes", RED], [22, "Soup", BLUE]]), s = loadHTML(garden).s;
    addRow(s, "Oak", "Mine");
    for (const tree of [kitchen, kitchen, { ...garden, ...kitchen }]) {
      loadHTML(tree, s);
      expect([pageOf(s, "Mine"), pageOf(s, "Oak"), pageOf(s, "Soup"), inTrash(s)]).toEqual(["Garden", "Garden", "Kitchen", []]);
    }
  });
});
