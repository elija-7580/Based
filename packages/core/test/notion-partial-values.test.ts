// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// GitHub #622: was die zufälligen Teilexporte an Fehlern fanden, je als fester Ablauf. Den Typ einer Spalte errät der Import
// aus den Werten, die er gerade sieht; eine Seite kommt einmal mit, einmal ohne ihre Datenbank. Alles erfunden.
import { describe, expect, it } from "vitest";
import { plainText, type Block, type WorkspaceStore } from "../src/index.js";
import { formatNumber } from "../src/query/display.js";
import { FORMATS, inTrash, liveRows, rowHex, tablesShown, textInside, type Shape, type WorldRow, type WorldTable } from "./fixtures/notion-world.js";
import type { Tree } from "./fixtures/notion-zip.js";

const row = (k: number, title: string, info: string, page = false): WorldRow => ({ k, title, info, page });
const table = (rows: WorldRow[], title = "Tasks", n = 10): WorldTable => ({ n, title, rows, inline: true, column: "Info" });
const find = (s: WorkspaceStore, title: string): Block => liveRows(s).find((b) => plainText(b.text) === title)!;
const column = (s: WorkspaceStore, b: Block) => s.databases.get(b.parent.slice(2))!.properties.find((p) => p.name === "Info");
/** Wert der Spalte „Info“, wie die Tabelle ihn zeigt. */
function shown(s: WorkspaceStore, title: string): string | undefined {
  const b = find(s, title), p = column(s, b), v = p && b.values?.[p.id];
  if (!p || !v) return undefined;
  const raw = (Object.values(v)[0] as { _0: unknown })._0;
  if (typeof raw === "number") return formatNumber(raw, p.numberFormat).replace(/\.00$/, "");
  if (typeof raw === "boolean") return raw ? "Yes" : "No";
  return p.options?.find((o) => o.id === raw)?.name ?? plainText(raw as never);
}
const pageOnly = (tree: Tree, r: WorldRow): Tree => Object.fromEntries(Object.entries(tree).filter(([f]) => f.includes(rowHex(r))).map(([f, v]) => [f.split("/").pop()!, v]));
const some = (...keys: number[]): Shape => ({ csv: "view", hiddenPages: false, shown: (r) => keys.includes(r.k) });

describe.each(FORMATS)("%s", (_format, tree, load) => {
  const world = (...rows: WorldRow[]) => ({ home: "Hello", tables: [table(rows)] });

  it.each([
    ["Text, dann nur ein Kästchen", "siehe a/b", "Yes", ["siehe a/b", "Yes"]],
    ["Währung, dann nur eine schlichte Zahl", "$5", "7", ["$5", "7"]],
    ["schlichte Zahl, dann nur eine Währung", "7", "$5", ["7", "$5"]],
    ["Währung, dann nur Text", "$5", "siehe a/b", ["$5", "siehe a/b"]],
    ["Prozent, dann nur Text", "25%", "siehe a/b", ["25%", "siehe a/b"]],
    ["Währung mit Nachkommastellen, dann nur Text", "$1.125", "siehe a/b", ["$1.125", "siehe a/b"]],
  ])("%s: kein Wert geht verloren, auch keine Einheit", (_name, a, b, expected) => {
    const { s } = load(tree(world(row(1, "Fern", a))));
    for (let n = 0; n < 2; n++) {
      load(tree(world(row(1, "Fern", a), row(2, "Oak", b)), some(2)), s);
      expect([shown(s, "Fern"), shown(s, "Oak"), liveRows(s).length, inTrash(s)]).toEqual([...expected, 2, []]);
    }
  });

  it("eine vollständige Liste mit anderer Währung: die Werte folgen ihr", () => {
    const { s } = load(tree(world(row(1, "Fern", "$5"), row(2, "Oak", "$7"))));
    load(tree(world(row(1, "Fern", "€5"), row(2, "Oak", "€7"))), s);
    expect([shown(s, "Fern"), shown(s, "Oak")]).toEqual(["€5", "€7"]);
  });

  it("eine Zeile mit „25%“ bekommt ihre Seite: dieselbe Zeile, kein Widerspruch", () => {
    const { s } = load(tree(world(row(1, "Notes", "25%"), row(2, "Notes", "50%"))));
    for (let n = 0; n < 2; n++) {
      load(tree(world(row(1, "Notes", "25%", true), row(2, "Notes", "50%"))), s);
      expect(tablesShown(s)).toEqual(["Tasks: Notes[tok1x|body1x] Notes[tok2x|]"]);
    }
  });

  it("„1,5“ ist nicht fünfzehn", () => {
    const { s } = load(tree(world(row(1, "Fern", "1,5"), row(2, "Oak", "2,5"))));
    expect([shown(s, "Fern"), shown(s, "Oak")].map((v) => v?.replace(/[^\d]/g, (c) => (c === "," || c === "." ? "," : "")))).toEqual(["1,5", "2,5"]);
  });

  it("die gefilterte CSV zeigt nur „Yes“, eine Seite daneben hat „siehe a/b“: beide Werte stehen da", () => {
    const { s } = load(tree(world(row(1, "Fern", "Yes", true), row(2, "Oak", "siehe a/b", true)), { csv: "view", shown: (r) => r.k === 1 }));
    expect([shown(s, "Fern"), shown(s, "Oak") ?? textInside(s, find(s, "Oak").id)].join("|")).toMatch(/^Yes\|.*siehe a\/b/);
  });

  it("eine Zeile ohne Seite bekommt ihre Seite einzeln, dann wieder alles: eine Zeile mit Text und Wert", () => {
    const withPage = world(row(1, "Fern", "siehe a/b", true), row(2, "Oak", "siehe c/d"));
    const { s } = load(tree(world(row(1, "Fern", "siehe a/b"), row(2, "Oak", "siehe c/d"))));
    load(tree(withPage), s);
    for (let n = 0; n < 2; n++) {
      load(pageOnly(tree(withPage), withPage.tables[0]!.rows[0]!), s);
      expect([liveRows(s).length, shown(s, "Fern"), textInside(s, find(s, "Fern").id).includes("body1x"), inTrash(s)]).toEqual([2, "siehe a/b", true, []]);
    }
    load(tree(withPage), s);
    expect([tablesShown(s), inTrash(s)]).toEqual([["Tasks: Fern[tok1x|body1x] Oak[tok2x|]"], []]);
  });

  it("erst die Seite allein, dann ihre Datenbank: der Wert steht einmal in der Spalte, die Seite ist die Zeile", () => {
    const full = world(row(1, "Fern", "siehe a/b", true), row(2, "Oak", "siehe c/d"));
    const { s } = load(pageOnly(tree(full), full.tables[0]!.rows[0]!));
    for (let n = 0; n < 2; n++) {
      load(tree(full), s);
      expect([tablesShown(s), shown(s, "Fern"), inTrash(s)]).toEqual([["Tasks: Fern[tok1x|body1x] Oak[tok2x|]"], "siehe a/b", []]);
    }
  });

  it("ausgeblendete Spalte vor einer bekannten: gleichnamige Zeilen bleiben bei ihrer Seite", () => {
    const rows = [row(1, "Notes", "siehe a/b", true), row(2, "Notes", "siehe c/d", true), row(3, "Notes", "siehe e/f")];
    const { s } = load(tree(world(...rows)));
    for (let n = 0; n < 2; n++) {
      load(tree(world(...rows), { csv: "view", hideColumn: true }), s);
      expect(tablesShown(s)).toEqual(["Tasks: Notes[tok1x|body1x] Notes[tok2x|body2x] Notes[tok3x|]"]);
    }
  });

  it("Zeile zieht um, exportiert wird nur die alte Datenbank ohne vollständige Liste: ihr Wert bleibt", () => {
    const tables = (moved: boolean) => ({ home: "Hello", tables: [table(moved ? [row(2, "Oak", "siehe c/d")] : [row(1, "Fern", "siehe a/b", true), row(2, "Oak", "siehe c/d")]), table([row(3, "Ivy", "siehe e/f"), ...(moved ? [row(1, "Fern", "siehe a/b", true)] : [])], "Archive", 11)] });
    const { s } = load(tree(tables(false)));
    load(tree(tables(true), { csv: "view" }), s);
    expect([shown(s, "Fern"), liveRows(s).filter((b) => plainText(b.text) === "Fern").length, inTrash(s)]).toEqual(["siehe a/b", 1, []]);
    load(tree(tables(true)), s);
    expect([tablesShown(s), inTrash(s)]).toEqual([["Archive: Fern[tok1x|body1x] Ivy[tok3x|]", "Tasks: Oak[tok2x|]"], []]);
  });
});
