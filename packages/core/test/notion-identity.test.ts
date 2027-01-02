// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// GitHub #622: wann zwei Dinge eines Imports dasselbe sind (`identity.ts`), an den kleinsten Beispielen der Prüfung. Was
// vermischt oder verliert, fällt am Kennzeichen jeder Zeile auf. Alles erfunden.
import { describe, expect, it } from "vitest";
import { makeBlock, plainText, type Block, type ImportReport, type WorkspaceStore } from "../src/index.js";
import { identify, type Identity } from "../src/interop/identity.js";
import { onlyOnce } from "../src/interop/reimport-adopt.js";
import { sameHeading } from "../src/interop/row-titles.js";
import { differs, written } from "../src/interop/same-value.js";
import { BLUE, FORMATS, hexOf, idOf, inTrash, isAlive, liveRows, mainStock, RED, stockWorld, tablesShown, textInside, valuesText, withoutHome, worldHTML, worldMarkdown, type StockName, type World, type WorldRow, type WorldTable } from "./fixtures/notion-world.js";
import { loadHTML, loadMarkdown, type Tree } from "./fixtures/notion-zip.js";

const row = (k: number, title: string, info: string, page: boolean): WorldRow => ({ k, title, info, page });
const table = (n: number, title: string, rows: WorldRow[], inline = false): WorldTable => ({ n, title, rows, inline, column: "Info" });
const world = (...tables: WorldTable[]): World => ({ home: "Hello", tables });
const reports = (r: ImportReport, start: string) => r.warnings.filter((w) => w.startsWith(start));
const update = (s: WorkspaceStore, title: string, f: (b: Block) => void) => s.transact("edit", (tx) => tx.update(liveRows(s).find((b) => plainText(b.text) === title)!.id, f));

describe.each(FORMATS)("%s", (format, tree, load) => {
  describe("Notion-IDs entscheiden vor Titel und Inhalt", () => {
    const days = ["Mon", "Tue", "Wed"];
    const week = (n: number, from: number, info: string, page: boolean) => withoutHome(tree(world(table(n, "Week plan", days.map((d, i) => row(from + i, d, info, page))))));
    const shown = (from: number, page: boolean) => "Week plan: " + days.map((d, i) => `${d}[tok${from + i}x|${page ? `body${from + i}x` : ""}]`).join(" ");

    it.each([[true, true], [false, false], [true, false]])("zwei Wochenpläne gleichen Namens bleiben zwei (Zeilen mit Seite: %s, %s)", (first, second) => {
      const { s } = load(week(10, 1, RED, first));
      const info = [...s.databases.values()][0]!.properties.find((p) => p.name === "Info")!.id;
      update(s, "Wed", (b) => { b.values = { ...b.values, [info]: { text: { _0: "mine" } } as never }; });
      const expected = [shown(1, first), shown(11, second)].sort();
      for (const next of [week(20, 11, BLUE, second), week(10, 1, RED, first), week(20, 11, BLUE, second)]) {
        load(next, s);
        expect(tablesShown(s)).toEqual(expected);
        expect(liveRows(s).filter((b) => valuesText(b).includes("mine")).map((b) => /tok\d+x/.exec(valuesText(b))![0])).toEqual(["tok3x"]);
      }
      expect(inTrash(s)).toEqual([]);
    });

    it("Tabelle in Notion gelöscht, eine neue gleichen Namens mit denselben Titeln: beide stehen da, nichts wechselt", () => {
      const { s } = load(tree(world(table(10, "Tasks", [row(1, "Notes", RED, true), row(2, "Milk", RED, true)]))));
      for (let n = 0; n < 2; n++) {
        load(tree(world(table(20, "Tasks", [row(3, "Notes", BLUE, false), row(4, "Milk", BLUE, false), row(5, "Oak", BLUE, true)]))), s);
        expect(tablesShown(s)).toEqual(["Tasks: Milk[tok2x|body2x] Notes[tok1x|body1x]", "Tasks: Milk[tok4x|] Notes[tok3x|] Oak[tok5x|body5x]"]);
      }
    });
  });

  it("Zeile mit Seite gelöscht, eine neue gleichen Titels ohne Seite: sie zeigt den alten Text nicht", () => {
    const { s } = load(tree(world(table(10, "Tasks", [row(1, "Notes", RED, true), row(2, "Fern", RED, true)]))));
    for (let n = 0; n < 2; n++) {
      load(tree(world(table(10, "Tasks", [row(3, "Notes", BLUE, false), row(2, "Fern", RED, true)]))), s);
      const notes = liveRows(s).filter((b) => valuesText(b).includes("tok3x"));
      expect(notes.map((b) => textInside(s, b.id).trim())).toEqual([""]);
      expect(tablesShown(s)[0]).toContain("Fern[tok2x|body2x]");
    }
  });

  it("zwei Tabellen gleichen Namens auf einer Seite, beide Ansichten leer: jede bekommt ihre eigenen Zeilen", () => {
    const w = world(table(10, "Tasks", [row(1, "Fern", RED, false)], true), table(11, "Tasks", [row(2, "Oak", BLUE, true)], true));
    const { s } = load(format === "HTML" ? worldHTML(w, { shown: () => false }) : worldMarkdown(w));
    expect(tablesShown(s)).toEqual(["Tasks: Fern[tok1x|]", "Tasks: Oak[tok2x|body2x]"]);
  });

  it("eine Tabelle ohne sichtbare Zeile ist keine Ansicht einer anderen, deren Zeile nur gleich heißt", () => {
    const tables = (page: boolean) => tree(world(table(10, "Tasks", [row(1, "Notes", RED, page)], true), table(11, "Ideas", [row(2, "Notes", BLUE, true)])));
    const { s } = load(tables(false));
    expect(tablesShown(s)).toEqual(["Ideas: Notes[tok2x|body2x]", "Tasks: Notes[tok1x|]"]);
    const later = load(tables(true)).s;
    load(tables(false), later);
    expect(tablesShown(later)).toEqual(["Ideas: Notes[tok2x|body2x]", expect.stringContaining("Notes[tok1x|")]);
  });

  describe("was im Export fehlt, bleibt", () => {
    const html = (n: number, t: string, body: string) => `<html><head><title>${t}</title></head><body><article id="${idOf(n)}" class="page sans"><header><h1 class="page-title">${t}</h1></header><div class="page-body">${body}</div></article></body></html>`;
    const home = (file: boolean, link: boolean): Tree => (format === "HTML"
      ? { [`Home ${hexOf(1)}.html`]: html(1, "Home", `<p id="${idOf(600)}">Hello</p>` + (link ? `<div id="${idOf(2)}" class="link_to_page"><a href="Home%20${hexOf(1)}/Sub%20${hexOf(2)}.html">Sub</a></div>` : "")), ...(file ? { [`Home ${hexOf(1)}/Sub ${hexOf(2)}.html`]: html(2, "Sub", "<p>Sub text</p>") } : {}) }
      : { [`Home ${hexOf(1)}.md`]: `# Home\n\nHello\n\n${link ? `[Sub](Home/Sub%20${hexOf(2)}.md)\n` : ""}`, ...(file ? { [`Home/Sub ${hexOf(2)}.md`]: "# Sub\n\nSub text\n" } : {}) });

    it.each([true, false])("eine Unterseite (noch verlinkt: %s) steht mit ihrem Text weiter da, und der Bericht nennt sie", (link) => {
      const { s } = load(home(true, true));
      for (let n = 0; n < 2; n++) {
        const { r } = load(home(false, link), s);
        expect([isAlive(s, idOf(2)), textInside(s, idOf(2)).trim(), inTrash(s)]).toEqual([true, "Sub text", []]);
        expect(r.warnings).toContain("Not in this export, kept: 1 page, row or database: “Sub”.");
      }
    });

    it("eine Tabelle mit eigenen Zeilen und ohne: beide bleiben mit allem darin", () => {
      for (const own of [false, true]) {
        const { s } = load(tree(world(table(10, "Tasks", [row(1, "Fern", RED, true), row(2, "Oak", RED, false)], true))));
        const db = [...s.databases.keys()][0]!;
        if (own) s.transact("edit", (tx) => tx.put({ kind: "block", data: makeBlock({ id: "own", type: "page", parent: "d:" + db, sk: "zz", text: "Own" }, 5) }));
        const { r } = load(tree(world()), s);
        expect(tablesShown(s)).toEqual([`Tasks: Fern[tok1x|body1x] Oak[tok2x|]${own ? " Own[|]" : ""}`]);
        expect(r.warnings).toContain("Not in this export, kept: 1 page, row or database: “Tasks”.");
      }
    });

    it("eine unveränderte Zeile, die die vollständige Liste nicht mehr nennt, kommt in den Papierkorb, mit Zahl, Grund und Titel", () => {
      const { s } = load(tree(world(table(10, "Tasks", [row(1, "Fern", RED, true), row(2, "Oak", RED, true)]))));
      const { r } = load(tree(world(table(10, "Tasks", [row(1, "Fern", RED, true)]))), s);
      expect(inTrash(s)).toEqual(["Oak"]);
      expect(reports(r, "Moved")).toEqual(["Moved 1 unchanged row to the Trash because all rows in the complete list of its database are there without it: “Oak”."]);
    });
  });

  it("Teilexport, Vollexport und wieder Teilexport: alles steht einmal da", () => {
    const tasks = table(10, "Tasks", [row(1, "Fern", RED, true), row(2, "Oak", BLUE, false)]), ideas = table(11, "Ideas", [row(3, "Fern", BLUE, true)], true);
    const all = ["Ideas: Fern[tok3x|body3x]", "Tasks: Fern[tok1x|body1x] Oak[tok2x|]"];
    const { s } = load(withoutHome(tree(world(tasks))));
    for (const next of [tree(world(tasks, ideas)), withoutHome(tree(world(tasks))), tree(world(tasks, ideas))]) {
      load(next, s);
      expect(tablesShown(s).filter((t) => !all.includes(t))).toEqual([]);
    }
    expect([tablesShown(s), inTrash(s)]).toEqual([all, []]);
  });
});

it("Markdown und HTML desselben Arbeitsbereichs abwechselnd: nichts verdoppelt sich", () => {
  const w = world(table(10, "Tasks", [row(1, "Fern", RED, true), row(2, "Oak", BLUE, false)]), table(11, "Ideas", [row(3, "Fern", BLUE, true)], true));
  const { s } = loadMarkdown(worldMarkdown(w)), all = ["Ideas: Fern[tok3x|body3x]", "Tasks: Fern[tok1x|body1x] Oak[tok2x|]"];
  for (let n = 0; n < 2; n++) {
    loadHTML(worldHTML(w), s);
    expect(tablesShown(s)).toEqual(all);
    loadMarkdown(worldMarkdown(w), s);
    expect(tablesShown(s)).toEqual(all);
  }
  expect(inTrash(s)).toEqual([]);
});

describe("Bestand, den `main` geschrieben hat", () => {
  it.each(["md-inline", "md-page", "html-inline", "html-page"] as StockName[])("%s: nach dem neuen Import fehlt keine Zeile, und der zweite ändert nichts", (name) => {
    const s = mainStock(name), tree = stockWorld(name.endsWith("inline"));
    const load = () => (name.startsWith("md") ? loadMarkdown(worldMarkdown(tree), s) : loadHTML(worldHTML(tree), s));
    load();
    const shown = tablesShown(s).join("\n");
    for (const expected of ["Notes[tok1x|]", "Fern[tok3x|body3x]", "Notes[tok2x|body2x]"]) expect(shown).toContain(expected);
    load();
    expect(tablesShown(s).join("\n")).toBe(shown);
  });
});

describe("die Regel selbst", () => {
  interface Thing { id?: string; title: string; value?: string }
  const rule: Identity<Thing, Thing> = {
    idA: (x) => x.id, idB: (x) => x.id, titleA: (x) => x.title, titleB: (x) => x.title,
    contradicts: (a, b) => differs(a.value ?? "", b.value ?? ""), values: { a: (x) => x.value ?? "", b: (x) => x.value ?? "" },
  };
  const pairs = (a: Thing[], b: Thing[], more: Partial<Identity<Thing, Thing>> = {}) => identify(a, b, { ...rule, ...more }).pairs.map((p) => [a.indexOf(p.a), b.indexOf(p.b), p.by]);

  it("beide mit Notion-ID: nur sie zählt", () => {
    expect(pairs([{ id: "1", title: "A", value: "x" }], [{ id: "1", title: "B", value: "y" }])).toEqual([[0, 0, "id"]]);
    expect(pairs([{ id: "1", title: "A", value: "x" }], [{ id: "2", title: "A", value: "x" }])).toEqual([]);
  });
  it("ohne ID: einmaliger Titel ohne Widerspruch; leer gegen gefüllt ist keiner", () => {
    expect(pairs([{ title: "A", value: "x" }], [{ id: "2", title: "A" }])).toEqual([[0, 0, "title"]]);
    expect(pairs([{ title: "A", value: "x" }], [{ title: "A", value: "y" }])).toEqual([]);
  });
  it("gleichnamige nur mit gleichen Werten, auch wenn nur eine Seite mehrere hat", () => {
    expect(pairs([{ title: "A" }], [{ title: "A", value: "x" }, { title: "A", value: "y" }])).toEqual([]);
    expect(pairs([{ title: "A", value: "y" }], [{ title: "A", value: "x" }, { title: "A", value: "y" }])).toEqual([[0, 1, "values"]]);
  });
  it("eine Ziel-ID wird je Import einmal vergeben, auch nicht an eine, die schon jemand trägt", () => {
    const w = { blocks: [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "taken" }], databases: [], views: [] } as never;
    const ids = onlyOnce(w, new Map([["a", "x"], ["b", "x"], ["c", "taken"]]));
    expect([...ids]).toEqual([["a", "x"]]);
  });
});

describe("derselbe Wert (`same-value.ts`)", () => {
  const id = "0123456789abcdef0123456789abcdef", other = "f".repeat(32);
  const read = (v: string, dir = "Home") => written(v, { dir, isFile: (path) => path.startsWith("files/") });
  const both = (a: string, b: string, kind?: string) => [differs(read(a), read(b, "Home/Sub"), kind), differs(read(b, "Home/Sub"), read(a), kind)];
  it.each([
    ["Beziehung, von zwei Ordnern aus, in anderer Reihenfolge", `Plan (A, B) (Ordner/Plan%20(A,%20B)%20${id}.html), Zwei (../Zwei%20${other}.html)`, `Zwei (Zwei%20${other}.html), Plan (A, B) (../Plan%20${id}.html)`, undefined],
    ["gekürzter Dateiname mit offener Klammer", `Plan (Teil eins) (Ordner/Plan%20(Teil%20${id}.html)`, `Plan (Teil eins) (../x/Plan%20(Teil%20${id}.html)`, undefined],
    ["Zeitzone", "May 4, 2026 9:30 AM (UTC)", "May 4, 2026 9:30 AM", "date"],
    ["Reihenfolge einer Mehrfachauswahl", "Rot, Blau", "Blau, Rot", "multiSelect"],
    ["Ort einer Datei", "../files/plan.pdf", "../../files/plan.pdf", "files"],
    ["Ort und Adresse", "../files/a/plan.pdf, Kopie (https://example.com/x)", "../../files/a/plan.pdf, Kopie (https://example.com/x)", "files"],
    ["Link", "Name (https://example.com/x)", "[Name](https://example.com/x)", "text"],
    ["Zahl", "1,500.0", "1500", "number"], ["Zahl mit Einheit", "$1,500", "$1500", "number"],
    ["Kästchen", "Yes", "true", "checkbox"], ["laufende Nummer", "JOB-91", "91", "uniqueID"], ["Zeilenende", "a\r\nb", "a\nb", "text"],
  ])("%s", (_, a, b, kind) => { expect(both(a, b, kind)).toEqual([false, false]); });

  const kinds = [undefined, "text", "number", "date", "checkbox", "multiSelect", "uniqueID", "select", "files"];
  it.each([["1,5", "15"], ["a b", "ab"], ["@Ada", "Ada"], ["3/4", "34"], ["Rot, Blau", "Rot Blau"], ["Rot, Blau", "Rot"], ["5 $", "5"], ["5 $", "6 $"], ["10%", "1%"], ["10%", "10"], ["JOB-91", "JOB-92"], ["http://x.de", "x.de"],
    ["a/plan.pdf", "b/plan.pdf"], ["a/plan.pdf", "plan.pdf"], ["https://example.com/a", "https://example.com/b"], ["Yes", "No"], ["Kopie (https://example.com/a)", "Kopie (https://example.com/b)"], ["Wert $x/2$", "Wert x/2"],
    ["May 4, 2026 9:30 AM", "May 4, 2026 9:30 PM"], ["May 4, 2026 9:30 AM (UTC)", "May 4, 2026 9:30 AM (GMT+2)"], [`Plan (x%20${id}.md)`, `Plan (x%20${other}.md)`]])("„%s“ und „%s“ bleiben in jeder Spalte verschieden", (a, b) => {
    for (const kind of kinds) expect([kind, ...both(a, b, kind)]).toEqual([kind, true, true]);
  });
  it.each([["true", "Yes"], ["1,500", "1500"], ["Rot, Blau", "Blau, Rot"], ["JOB-91", "91"]])("„%s“ und „%s“ sind als Text nicht gleich", (a, b) => { expect([both(a, b), both(a, b, "text")]).toEqual([[true, true], [true, true]]); });

  it("Titel: nur, was Notion in Seite und CSV nachweislich verschieden schreibt", () => {
    for (const [a, b] of [["Zeile eins\nZeile zwei", "Zeile einsZeile zwei"], ["Zeile eins\nZeile zwei", "Zeile eins Zeile zwei"], ["http://x.de", "x.de"], ["lang ".repeat(300), "lang ".repeat(180)]] as const) expect([a, sameHeading(a, b), sameHeading(b, a)]).toEqual([a, true, true]);
    for (const [a, b] of [["a b", "ab"], ["1,5", "15"], ["@Notes", "Notes"], ["C", "C++"], ["a\u00a0b", "ab"]] as const) expect([a, sameHeading(a, b), sameHeading(b, a)]).toEqual([a, false, false]);
    expect(sameHeading("Notes", "@Notes", true)).toBe(true);
  });
});
