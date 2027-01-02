// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// GitHub #622: ein erneuter Export räumt, leert und verbindet nur, was er beweist. „Tasks“ hat Fern und Oak (mit Seite), Ivy
// und Moss (nur CSV). Je Ablauf: was Notion weggelassen hat, was danach in Based stehen muss. Alles erfunden.
import { describe, expect, it } from "vitest";
import { makeBlock, plainText, type Block, type ImportReport, type WorkspaceStore } from "../src/index.js";
import { BLUE, FORMATS, inTrash, liveRows, mainStock, RED, tablesShown, textInside, valuesText, withoutHome, type Shape, type World, type WorldRow, type WorldTable } from "./fixtures/notion-world.js";
import type { Tree } from "./fixtures/notion-zip.js";

const row = (k: number, title: string, info: string, page: boolean): WorldRow => ({ k, title, info, page });
const table = (n: number, title: string, rows: WorldRow[], inline = false): WorldTable => ({ n, title, rows, inline, column: "Info" });
const world = (...tables: WorldTable[]): World => ({ home: "Hello", tables });
const [fern, oak, ivy, moss] = [row(1, "Fern", RED, true), row(2, "Oak", BLUE, true), row(3, "Ivy", BLUE, false), row(4, "Moss", RED, false)] as const;
const birch = row(5, "Birch", RED, true);
const tasks = (inline: boolean, ...rows: WorldRow[]) => table(10, "Tasks", rows, inline);
const ALL = "Tasks: Fern[tok1x|body1x] Ivy[tok3x|] Moss[tok4x|] Oak[tok2x|body2x]";
const find = (s: WorkspaceStore, title: string): Block => liveRows(s).find((b) => plainText(b.text) === title)!;
const info = (s: WorkspaceStore, title: string) => { const t = valuesText(find(s, title)); return t.includes(RED) ? "red" : t.includes(BLUE) ? "blue" : t; };
const own = (s: WorkspaceStore, id: string, block: Partial<Block> & Pick<Block, "type" | "parent">) => s.transact("edit", (tx) => tx.put({ kind: "block", data: makeBlock({ id, sk: "zz", text: "Own", ...block }, 5) }));
const moved = (r: ImportReport) => r.warnings.filter((w) => w.startsWith("Moved"));
const without = (tree: Tree, ...ends: string[]): Tree => Object.fromEntries(Object.entries(tree).filter(([k]) => !ends.some((e) => k.endsWith(e))));
const only = (tree: Tree, name: string): Tree => Object.fromEntries(Object.entries(tree).filter(([k]) => k.includes(`/${name} `)).map(([k, v]) => [k.split("/").pop()!, v]));

describe.each(FORMATS)("%s", (format, tree, load) => {
  describe.each([["ganzseitig", false], ["eingebettet", true]] as const)("Tabelle %s", (_, inline) => {
    const full = () => tree(world(tasks(inline, fern, oak, ivy, moss)));

    it.each([
      ["nur die CSV der gefilterten Ansicht, nur die gezeigten Seiten", { csv: "view", hiddenPages: false }],
      ["nur die CSV der gefilterten Ansicht, alle Seiten", { csv: "view" }],
      ["keine CSV, nur die gezeigten Seiten", { csv: "none", hiddenPages: false }],
      ["keine CSV, alle Seiten", { csv: "none" }],
      ["gefiltert und mit ausgeblendeter Spalte", { csv: "view", hiddenPages: false, hideColumn: true }],
    ] as [string, Shape][])("%s: keine Zeile verschwindet, kein Wert wird leer", (_name, shape) => {
      const { s } = load(full());
      for (let n = 0; n < 2; n++) {
        const { r } = load(tree(world(tasks(inline, fern, oak, ivy, moss)), { ...shape, shown: (x) => x.k % 2 === 1 }), s);
        expect([tablesShown(s), inTrash(s), moved(r)]).toEqual([[ALL], [], []]);
        expect(["Fern", "Oak", "Ivy", "Moss"].map((t) => info(s, t))).toEqual(["red", "blue", "blue", "red"]);
      }
      load(full(), s);
      expect([tablesShown(s), inTrash(s)]).toEqual([[ALL], []]);
    });

    it("was der Export nicht nennt, steht als behalten im Bericht", () => {
      const { s } = load(full());
      const { r } = load(tree(world(tasks(inline, fern, oak, ivy, moss)), { csv: "view", hiddenPages: false, shown: (x) => x.k % 2 === 1 }), s);
      expect(r.warnings).toContain("Not in this export, kept: 2 pages, rows or databases: “Oak”, “Moss”.");
    });

    it("„X_all.csv“ nennt Oak nicht mehr, und jede Zeile darin hat ihre Seite: Oak kommt in den Papierkorb", () => {
      for (const csv of ["both", "all"] as const) {
        const { s } = load(tree(world(tasks(inline, fern, oak, birch))));
        const { r } = load(tree(world(tasks(inline, fern, birch)), { csv }), s);
        expect([tablesShown(s), inTrash(s)]).toEqual([["Tasks: Birch[tok5x|body5x] Fern[tok1x|body1x]"], ["Oak"]]);
        expect(moved(r)).toEqual(["Moved 1 unchanged row to the Trash because all rows in the complete list of its database are there without it: “Oak”."]);
      }
    });

    it("„X_all.csv“ nennt Moss (ohne Seite) nicht mehr: sie kommt in den Papierkorb", () => {
      for (const csv of ["both", "all"] as const) {
        const { s } = load(full());
        load(tree(world(tasks(inline, fern, oak, ivy)), { csv }), s);
        expect([tablesShown(s), inTrash(s)]).toEqual([["Tasks: Fern[tok1x|body1x] Ivy[tok3x|] Oak[tok2x|body2x]"], ["Moss"]]);
      }
    });

    it("„X_all.csv“ nennt Oak nicht mehr, aber Ivy ohne Seite: Ivy könnte die umbenannte Oak sein, alles bleibt, auch beim zweiten Mal", () => {
      for (const csv of ["both", "all"] as const) {
        const { s } = load(full());
        for (let n = 0; n < 2; n++) {
          const { r } = load(tree(world(tasks(inline, fern, ivy)), { csv }), s);
          expect([tablesShown(s), inTrash(s), moved(r)]).toEqual([[ALL], [], []]);
          expect(r.warnings).toContain("Not in this export, kept: 2 pages, rows or databases: “Oak”, “Moss”.");
        }
      }
    });

    it.each([
      ["Erwähnung im eigenen Text", (s: WorkspaceStore, id: string) => own(s, "mine", { type: "text", parent: "w", text: [{ t: "Moss", mention: { page: { _0: id } } }] as never })],
      ["Kommentar", (s: WorkspaceStore, id: string) => own(s, "mine", { type: "pageComment", parent: "w", props: { pageComment: { pageID: id, body: "Mine" } } as never })],
      ["eigene Relation", (s: WorkspaceStore, id: string) => own(s, "mine", { type: "page", parent: find(s, "Fern").parent, values: { rel: { relation: { _0: [id] } } } as never })],
      ["eigener Absatz darin", (s: WorkspaceStore, id: string) => own(s, "mine", { type: "text", parent: "b:" + id })],
    ] as const)("nicht mehr in der vollständigen Liste, aber mit Eigenem daran (%s): sie bleibt und steht im Bericht", (_name, edit) => {
      const { s } = load(full());
      edit(s, find(s, "Moss").id);
      const { r } = load(tree(world(tasks(inline, fern, oak, ivy))), s);
      expect([find(s, "Moss") !== undefined, inTrash(s)]).toEqual([true, []]);
      expect(r.warnings.some((w) => w.includes("“Moss”") || w.startsWith("Kept 1 block changed"))).toBe(true);
    });

    it("Fern und Oak ziehen in Notion nach „Archive“, exportiert wird nur „Archive“: „Tasks“ bleibt mit allem Eigenen", () => {
      for (const part of [true, false]) {
        const { s } = load(full()), db = find(s, "Fern").parent;
        own(s, "own", { type: "page", parent: db, text: "Eigene" });
        s.transact("edit", (tx) => tx.update(find(s, "Moss").id, (b) => { b.text = "Moss (mein)"; }));
        const archive = table(11, "Archive", [fern, oak], inline);
        for (let n = 0; n < 2; n++) {
          load(part ? withoutHomeUnless(inline, tree(world(archive))) : tree(world(tasks(inline, ivy, moss), archive)), s);
          expect(tablesShown(s)).toEqual(["Archive: Fern[tok1x|body1x] Oak[tok2x|body2x]", "Tasks: Eigene[|] Ivy[tok3x|] Moss (mein)[tok4x|]"]);
          expect([find(s, "Eigene").parent, inTrash(s)]).toEqual([db, []]);
        }
      }
    });

    it.each([
      ["die Seite von Fern", () => only(full(), "Fern")],
      ["alles ohne die Datenbank", () => without(full(), ".csv", `Tasks 7c${"a".padStart(30, "0")}.html`)],
    ])("einzeln exportiert: %s. Spaltenwerte und Ort bleiben", (_name, part) => {
      const { s } = load(full()), at = find(s, "Fern").parent;
      for (let n = 0; n < 2; n++) {
        load(part(), s);
        expect([find(s, "Fern").parent, info(s, "Fern"), textInside(s, find(s, "Fern").id).includes("body1x"), liveRows(s).length, inTrash(s)]).toEqual([at, "red", true, 4, []]);
      }
      load(full(), s);
      expect([tablesShown(s), inTrash(s)]).toEqual([[ALL], []]);
    });
  });

  it.each([["1,5", "15"], ["a b", "ab"], ["@Ada", "Ada"], ["true", "Yes"], ["http://x.de", "x.de"], ["3/4", "34"], ["Rot, Blau", "Rot Blau"], ["5 $", "5"]])("zwei Zeilen „Notes“ mit „%s“ und „%s“: jede Seite bei ihrem Wert", (a, b) => {
    const tasksWith = (pageA: boolean, pageB: boolean) => tree(world(table(10, "Tasks", [row(1, "Notes", a, pageA), row(2, "Notes", b, pageB), row(3, "Fern", RED, false)])), { noKey: true });
    const held = (s: WorkspaceStore) => liveRows(s).filter((x) => plainText(x.text) === "Notes").map((x) => {
      const d = s.databases.get(x.parent.slice(2))!, p = d.properties.find((y) => y.name === "Info")!, v = Object.values(x.values?.[p.id] ?? {})[0] as { _0: unknown };
      return `${p.options?.find((o) => o.id === v._0)?.name ?? plainText(v._0 as string)}|${textInside(s, x.id).trim()}`;
    }).sort();
    for (const [pageA, pageB] of [[true, false], [false, true], [false, false]] as const) {
      const expected = [`${a}|${pageA ? "body1x" : ""}`, `${b}|${pageB ? "body2x" : ""}`].sort();
      const { s } = load(tasksWith(pageA, pageB));
      expect(held(s)).toEqual(expected);
      load(tasksWith(pageA, pageB), s);
      expect(held(s)).toEqual(expected);
    }
    // Erst ohne Seiten, dann bekommt eine ihre: die andere bleibt, wie sie ist.
    const { s } = load(tasksWith(false, false));
    for (let n = 0; n < 2; n++) { load(tasksWith(false, true), s); expect(held(s)).toEqual([`${a}|`, `${b}|body2x`].sort()); }
  });

  it.each([["https://a.de/eins", "https://a.de/zwei"], ["3/4", "1/2"], ["siehe a/b", "siehe c/d"], ["Plan.md)", "Liste.md)"]])("zwei Tabellen mit gleichen Titeln, Werte „%s“ und „%s“: beide stehen da", (a, b) => {
    const both = tree(world(table(10, "Tasks", [row(1, "Notes", a, true), row(2, "Milk", a, true)]), table(11, "Other", [row(3, "Notes", b, false), row(4, "Milk", b, false)], true)), { noKey: true });
    const { s } = load(both);
    const shown = ["Other: Milk[|] Notes[|]", "Tasks: Milk[|body2x] Notes[|body1x]"];
    expect(tablesShown(s)).toEqual(shown);
    load(both, s);
    expect([tablesShown(s), inTrash(s)]).toEqual([shown, []]);
  });

  it("Bestand von main: eine gefilterte CSV räumt auch dort nichts weg", () => {
    const s = mainStock((format as string) === "HTML" ? "html-page" : "md-page"), before = liveRows(s).length;
    load(tree(world(table(10, "Tasks", [row(3, "Fern", RED, true)])), { csv: "view" }), s);
    expect([liveRows(s).length >= before, inTrash(s)]).toEqual([true, []]);
  });
});
it("Bestand von main ohne Notion-ID: Fern zieht nach „Archive“, exportiert wird nur „Archive“. „Tasks“ bleibt eine eigene Datenbank", () => {
  const s = mainStock("md-page"), load = FORMATS[0][2], tree = FORMATS[0][1];
  for (let n = 0; n < 2; n++) {
    load(withoutHome(tree(world(table(12, "Archive", [row(3, "Fern", RED, true)])))), s);
    expect([tablesShown(s).filter((t) => t.startsWith("Tasks")).length, tablesShown(s).some((t) => t.startsWith("Archive: Fern")), inTrash(s)]).toEqual([2, true, []]);
  }
});

/** Eingebettet steht die Tabelle in „Home“: die Seite muss mit. */
function withoutHomeUnless(inline: boolean, tree: Tree): Tree { return inline ? tree : withoutHome(tree); }
