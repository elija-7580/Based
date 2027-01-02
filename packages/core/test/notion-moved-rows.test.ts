// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// GitHub #622: eine Zeile fehlt in der vollständigen Liste ihrer Datenbank, steht aber anderswo im Export, nur ohne ihre Seite:
// umgezogen, umbenannt, oder Based hatte sie nie in der richtigen Tabelle. Sie bleibt, im Zweifel doppelt. Alles erfunden.
import { describe, expect, it } from "vitest";
import { plainText, type Block, type WorkspaceStore } from "../src/index.js";
import { BLUE, FORMATS, hexOf, inTrash, isAlive, liveRows, RED, splitStock, splitWorld, tablesShown, textInside, worldHTML, worldMarkdown, type Shape, type World, type WorldRow, type WorldTable } from "./fixtures/notion-world.js";
import { loadHTML, loadMarkdown, type Tree } from "./fixtures/notion-zip.js";

const row = (k: number, title: string, info: string, page = true): WorldRow => ({ k, title, info, page });
const table = (n: number, title: string, rows: WorldRow[], inline = false): WorldTable => ({ n, title, rows, inline, column: "Info" });
const world = (...tables: WorldTable[]): World => ({ home: "Hello", tables });
const [oak, milk, fern] = [row(1, "Oak", RED), row(2, "Milk", BLUE), row(3, "Fern", RED)];
/** Die Seiten dieser Zeilen fehlen, in „X_all.csv“ stehen sie. */
const without = (...ks: number[]): Shape => ({ noKey: true, shown: (r) => !ks.includes(r.k), hiddenPages: false });
const bodies = (s: WorkspaceStore): string => liveRows(s).map((b) => textInside(s, b.id)).join(" ");
const everywhere = (s: WorkspaceStore): string => [...s.blocks.values()].filter((b) => isAlive(s, b.id)).map((b) => plainText(b.text)).join(" ");
const titles = (s: WorkspaceStore): string[] => liveRows(s).map((b: Block) => plainText(b.text)).sort();
/** Alle Dateien einer Datenbank mit dieser Endung fehlen. */
const withoutFile = (tree: Tree, n: number, ...ends: string[]): Tree => Object.fromEntries(Object.entries(tree).filter(([f]) => !(f.includes(hexOf(n)) && ends.some((e) => f.endsWith(e)) && !f.includes(hexOf(n) + "/"))));

const STOCKS = [["Markdown", worldMarkdown, loadMarkdown], ["HTML", worldHTML, loadHTML]] as const;
const WAYS = STOCKS.flatMap((from) => FORMATS.map((to) => [from[0], to[0], from, to] as const));

describe.each(WAYS)("%s, dann %s", (_from, _to, [, writeFirst, readFirst], [, write, read]) => {
  describe.each([["ganzseitig", false], ["eingebettet", true]] as const)("Tabellen %s", (_name, inline) => {
    const first = () => readFirst(writeFirst(world(table(10, "Tasks", [oak, milk], inline), table(11, "Ideas", [fern], inline)), { noKey: true })).s;

    it.each([["gleicher Titel", milk], ["zugleich umbenannt", row(2, "Soup", BLUE)], ["zugleich ohne Titel", row(2, "", BLUE)]])("Milk zieht nach „Ideas“ um, ihre Seite fehlt (%s): sie bleibt mit ihrem Text", (_title, now) => {
      const s = first();
      for (let n = 0; n < 3; n++) {
        read(write(world(table(10, "Tasks", [oak], inline), table(11, "Ideas", [fern, now], inline)), without(2)), s);
        expect([inTrash(s), bodies(s).includes("body2x"), liveRows(s).length]).toEqual([[], true, 4]);
      }
      // Liegt die Seite später bei, steht Milk einmal da, in „Ideas“.
      read(write(world(table(10, "Tasks", [oak], inline), table(11, "Ideas", [fern, now], inline)), { noKey: true }), s);
      expect(bodies(s).split("body2x")).toHaveLength(2);
    });

    it("vollständiger Export, jede Zeile mit Seite: eine gelöschte kommt in den Papierkorb, eine neue dazu, danach ändert sich nichts", () => {
      const s = first();
      for (let n = 0; n < 3; n++) {
        read(write(world(table(10, "Tasks", [oak, row(5, "Elm", BLUE)], inline), table(11, "Ideas", [fern], inline)), { noKey: true }), s);
        expect([titles(s), inTrash(s)]).toEqual([["Elm", "Fern", "Oak"], ["Milk"]]);
      }
    });
  });
});

describe.each(FORMATS)("%s", (format, write, read) => {
  it("main gab alle Seiten der ersten „Tasks“, in Notion ist nichts geändert, die Seite von Milk fehlt: sie bleibt mit ihrem Text", () => {
    const s = splitStock(), before = liveRows(s).length;
    for (let n = 0; n < 3; n++) {
      read(write(splitWorld, { ...without(4), plainFolder: true }), s);
      expect([inTrash(s).includes("Milk"), bodies(s).includes("body4x"), liveRows(s).length <= before]).toEqual([false, true, true]);
    }
    for (let n = 0; n < 2; n++) read(write(splitWorld, { noKey: true, plainFolder: true }), s);
    for (const k of [1, 2, 3, 4]) expect(bodies(s).split(`body${k}x`)).toHaveLength(2);
  });

  const SHARED = { noKey: true, plainFolder: true };
  it.each([
    ["ganzseitig, die Seite der zweiten liegt bei", false, [".csv"]],
    ["eingebettet, „Home“ nennt die zweite", true, [".csv"]],
  ] as const)("eine zweite „Tasks“ im selben Ordner, deren CSV fehlt (%s): ihre Seite „Soup“ beweist nicht, dass Kickoff fehlt", (_name, inline, ends) => {
    const kickoff = row(1, "Kickoff", RED), other = row(2, "Oak", BLUE), theirs = table(50, "Tasks", [row(62, "Soup", RED)], inline);
    const s = read(write(world(table(10, "Tasks", [kickoff, other], inline)), SHARED)).s;
    for (let n = 0; n < 3; n++) {
      const part = withoutFile(write(world(table(10, "Tasks", [row(1, "Soup", RED), other], inline), theirs), { ...SHARED, ...without(1) }), 50, ...ends);
      expect(Object.keys(part).some((f) => f.includes(hexOf(50)) && f.endsWith(".csv"))).toBe(false);
      const { r } = read(part, s);
      expect([titles(s).includes("Kickoff"), bodies(s).includes("body1x"), inTrash(s), everywhere(s).split("body62x").length]).toEqual([true, true, [], 2]);
      if (format === "Markdown") expect(r.warnings.join()).toContain("“Kickoff”");
    }
  });

  it("Milk bleibt in „Tasks“, weil von „Ideas“ nur die Ansicht vorliegt, und deren Spalte wird Text: ihr Wert bleibt lesbar", () => {
    const elm = row(5, "Elm", "blue");
    const s = loadMarkdown(worldMarkdown(world(table(10, "Tasks", [row(1, "Oak", "blue"), row(2, "Milk", "blue"), elm]), table(11, "Ideas", [fern])), { noKey: true })).s;
    const column = () => [...s.databases.values()].find((d) => plainText(d.title) === "Tasks")!.properties.find((p) => p.name === "Info")!;
    const milkRow = () => liveRows(s).find((b) => textInside(s, b.id).includes("body2x"))!;
    expect(column().type).toBe("select");
    for (let n = 0; n < 3; n++) {
      read(withoutFile(write(world(table(10, "Tasks", [row(1, "Oak", "green"), elm]), table(11, "Ideas", [fern, row(2, "Milk", "blue")])), { noKey: true }), 11, "_all.csv"), s);
      expect([column().type, milkRow().values?.[column().id], inTrash(s)]).toEqual(["text", { text: { _0: "blue" } }, []]);
    }
  });

  it("dieselbe „Tasks“ allein in ihrem Ordner: Kickoff ist gelöscht und kommt in den Papierkorb", () => {
    const s = read(write(world(table(10, "Tasks", [row(1, "Kickoff", RED), row(2, "Oak", BLUE)])), SHARED)).s;
    for (let n = 0; n < 3; n++) {
      read(write(world(table(10, "Tasks", [row(62, "Soup", RED), row(2, "Oak", BLUE)])), SHARED), s);
      expect([tablesShown(s), inTrash(s)]).toEqual([["Tasks: Oak[|body2x] Soup[|body62x]"], ["Kickoff"]]);
    }
  });
});
