// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Befunde der zweiten Durchsicht am „Markdown & CSV“-Weg; die Nummer steht im Titel. Alle Daten sind erfunden.
import { statusGroups } from "../src/interop/notion-html.js";
import { describe, expect, it } from "vitest";
import { ImportFiles, importNotionItems, MemoryPersistence, WorkspaceStore } from "../src/index.js";

const enc = new TextEncoder();
type Files = [string, string][];
function load(files: Files, paths: string[]) {
  const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
  const tree = new ImportFiles(files.map(([p, s]): [string, Uint8Array] => [p, enc.encode(s)]));
  const report = importNotionItems(store, paths.map((path) => ({ files: tree, path })));
  return { store, report, dbs: [...store.databases.values()] };
}
const column = (csv: string, name: string) => {
  const { store, dbs } = load([["T.csv", csv]], ["T.csv"]);
  const p = dbs[0]!.properties.find((x) => x.name === name)!;
  return { p, values: store.children("d:" + dbs[0]!.id).map((id) => store.blocks.get(id)!.values?.[p.id]) };
};

describe("CSV-Durchsicht", () => {
  it("27: Dezimalkommas werden nicht zu Tausendern", () => {
    expect(column('Name,Amount\na,"12,5"\nb,"3,25"\nc,7\n', "Amount")).toMatchObject({ p: { type: "number" }, values: [{ number: { _0: 12.5 } }, { number: { _0: 3.25 } }, { number: { _0: 7 } }] });
    expect(column('Name,Amount\na,"1,234"\nb,"1,234,567.5"\n', "Amount").values).toEqual([{ number: { _0: 1234 } }, { number: { _0: 1234567.5 } }]);
    // Beides in einer Spalte ist nicht zu entscheiden: der Wortlaut bleibt.
    const mixed = column('Name,Amount\na,"12,5"\nb,"1,234"\nc,"99,75"\n', "Amount");
    expect(mixed.p.type).not.toBe("number");
    const price = column('Name,Price\na,"12,5 €"\nb,"1,20 €"\n', "Price");
    expect(price).toMatchObject({ p: { type: "number", numberFormat: "euro" }, values: [{ number: { _0: 12.5 } }, { number: { _0: 1.2 } }] });
  });
  it("47: „Not done“ und „Incomplete“ sind nicht erledigt", () => {
    const { p } = column("Name,Status\na,Done\nb,Not done\nc,Incomplete\nd,Complete\ne,In progress\nf,Not started\ng,Nicht erledigt\n", "Status");
    const names = (id: string) => p.statusGroups!.find((g) => g.name === id)!.optionIDs.map((o) => p.options!.find((x) => x.id === o)!.name);
    expect(names("Complete")).toEqual(["Done", "Complete"]);
    expect(names("In progress")).toEqual(["In progress"]);
    expect(names("To-do")).toEqual(["Not done", "Incomplete", "Not started", "Nicht erledigt"]);
  });
  it("48: Optionen, die sich nur in Groß- und Kleinschreibung unterscheiden, bleiben getrennt", () => {
    const { p, values } = column("Name,Status\na,Open\nb,open\n", "Status");
    expect(values.map((v) => p.options!.find((o) => o.id === (v as { status: { _0: string } }).status._0)!.name)).toEqual(["Open", "open"]);
  });
  it("46: mehrere Quellen mit mehreren Wurzeln: jede Wurzel hat ihren eigenen Platz", () => {
    const { store } = load([["A/one.md", "# one\n"], ["A/two.md", "# two\n"], ["A/three.md", "# three\n"], ["B/four.md", "# four\n"], ["B/five.md", "# five\n"]], ["A", "B"]);
    const keys = store.children("w").map((id) => store.blocks.get(id)!.sk);
    expect(keys).toHaveLength(5);
    expect(new Set(keys).size).toBe(5);
  });
  it("22: gleiche Titel mit anderen Werten sind zwei Datenbanken, gleiche Werte eine verknüpfte Ansicht", () => {
    const id = (n: number) => n.toString(16).padStart(32, "a");
    const files = (price: string): Files => [
      [`Shop ${id(1)}.md`, `# Shop\n\n[Goods](Shop%20${id(1)}/Goods%20${id(2)}.csv)\n\n[Untitled](Shop%20${id(1)}/Untitled%20${id(3)}.csv)\n`],
      [`Shop ${id(1)}/Goods ${id(2)}.csv`, "Name,Price\nTea,4\nMilk,2\n"], [`Shop ${id(1)}/Untitled ${id(3)}.csv`, `Name,Price\nMilk,2\nTea,${price}\n`],
    ];
    expect(load(files("4"), [""]).dbs).toHaveLength(1);
    expect(load(files("9"), [""]).dbs).toHaveLength(2);
  });
});

describe("HTML-Export: Statusgruppen", () => {
  it("„Not done“ und „Incomplete“ gelten nicht als erledigt, eine grüne Option schon", () => {
    const opts = [["Done", "gray"], ["Not done", "red"], ["Incomplete", "gray"], ["Doing", "gray"], ["Not started", "gray"], ["Ja", "green"]]
      .map(([name, color]) => ({ id: name!, name: name!, color: color! }));
    const by = Object.fromEntries(statusGroups(opts as never, "s").map((g) => [g.name, g.optionIDs]));
    expect(by).toEqual({ "To-do": ["Not done", "Incomplete", "Not started"], "In progress": ["Doing"], Complete: ["Done", "Ja"] });
  });
});
