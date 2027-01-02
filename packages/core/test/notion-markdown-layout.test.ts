// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// GitHub #622: Aufbau neuerer „Markdown & CSV“-Exporte aus Notion. Alle Namen und Inhalte sind erfunden.
import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { ImportFiles, importNotionItems, MemoryAssetSink, MemoryPersistence, plainText, WorkspaceStore, type Block, type Database, type PropertyValue } from "../src/index.js";
import { fileTokens, linkPropertyFiles, plainMentions, sourceCSV } from "../src/interop/notion-markdown-layout.js";
import { decodeInlineMarkdown } from "../src/interop/markdown.js";
import { parseDate } from "../src/query/value.js";

const id = (n: number) => n.toString(16).padStart(32, "a");
const dash = (h: string) => `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
const file = (n: number) => `attachments/${dash(id(n))}`;
const ROOT = "Export-0a1b2c3d-1111-4222-8333-444455556666";
const enc = new TextEncoder();

const fresh = () => new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
function load(tree: Record<string, string>, s = fresh()) {
  const zip = zipSync(Object.fromEntries(Object.entries(tree).map(([k, v]) => [`${ROOT}/${k}`, enc.encode(v)])));
  const r = importNotionItems(s, [{ files: new ImportFiles([["Export.zip", zip]]), path: "Export.zip" }], { assets: new MemoryAssetSink(), warnMissingFiles: true });
  return { s, r };
}
const live = (s: WorkspaceStore) => [...s.blocks.values()].filter((b) => b.trashedAt === undefined);
const kids = (s: WorkspaceStore, parent: string) => s.children(parent).map((k) => s.blocks.get(k)!);
const titles = (s: WorkspaceStore, parent: string) => kids(s, parent).map((b) => plainText(b.text));
const block = (s: WorkspaceStore, n: number): Block => s.blocks.get(dash(id(n)))!;
const db = (s: WorkspaceStore, title: string): Database => [...s.databases.values()].find((d) => plainText(d.title) === title)!;
const value = (s: WorkspaceStore, b: Block, d: Database, name: string): PropertyValue | undefined => b.values?.[d.properties.find((p) => p.name === name)!.id];
const counts = (s: WorkspaceStore) => ({ blocks: live(s).length, databases: s.databases.size, views: s.views.size });

describe("Notion „Markdown & CSV“: Ordner „attachments/“", () => {
  const tree = {
    [`Private & Shared/Garden ${id(1)}.md`]: `# Garden\n\nBefore\n\n[plan.html](../${file(2)}/plan.html)\n\n[notes.md](../${file(3)}/notes.md)\n\n![bed.png](../${file(4)}/bed.png)\n`,
    [`${file(2)}/plan.html`]: "<html><body><h1>Plan</h1></body></html>",
    [`${file(3)}/notes.md`]: "# Notes\n\nNot a page\n",
    [`${file(4)}/bed.png`]: "png",
    [`${file(5)}/unused.txt`]: "nobody links here",
  };

  it("angehängte .html- und .md-Dateien bleiben Anhänge ihrer Seite", () => {
    const { s, r } = load(tree);
    expect(titles(s, "w")).toEqual(["Garden"]);
    expect(kids(s, "b:" + dash(id(1))).map((b) => [b.type, (b.props?.asset as { name: string } | undefined)?.name])).toEqual([["text", undefined], ["file", "plan.html"], ["file", "notes.md"], ["image", "bed.png"]]);
    expect(r.warnings).toContain("1 file in the export isn't used by any page and wasn't imported");
  });

  it("ein zweiter Import legt nichts doppelt an", () => {
    const { s } = load(tree);
    const before = counts(s);
    load(tree, s);
    expect(counts(s)).toEqual(before);
  });

  it("Datei-Eigenschaft mit Pfad und Link gemischt: Spalte „Dateien“ mit der Datei", () => {
    const { s } = load({
      [`Tools ${id(1)}_all.csv`]: `Name,Files\nDrill,"${file(2)}/manual.txt, parts (https://example.org/a_(b))"\nSaw,\n`,
      [`${file(2)}/manual.txt`]: "text",
    });
    const d = db(s, "Tools"), [drill] = kids(s, "d:" + d.id);
    expect(d.properties[1]!.type).toBe("files");
    const files = (value(s, drill!, d, "Files") as unknown as { files: { _0: { name: string; url?: string; asset?: { size: number } }[] } }).files._0;
    expect(files.map((f) => [f.name, f.url, f.asset?.size])).toEqual([["manual.txt", undefined, 4], ["parts", "https://example.org/a_(b)", undefined]]);
  });

  it("Datei-Eigenschaft auf einer Seite ohne ihre Datenbank: Name im Text, Datei als Block", () => {
    const { s } = load({ [`Visit ${id(1)}.md`]: `# Visit\n\nFiles: ${file(2)}/map%201.txt, Site (https://example.org/x)\nKind: Trip\n\nBody\n`, [`${file(2)}/map 1.txt`]: "map" });
    const k = kids(s, "b:" + dash(id(1)));
    expect(k.map((b) => b.type)).toEqual(["text", "text", "file", "text"]);
    expect(plainText(k[0]!.text)).toBe("Files: map 1.txt, Site");
    expect((k[2]!.props?.asset as { name: string }).name).toBe("map 1.txt");
  });
});

describe("Notion „Markdown & CSV“: Datenbanken", () => {
  const described = {
    [`Home ${id(1)}.md`]: `# Home\n\n[Plants](Home/Plants%20${id(2)}.md)\n`,
    [`Home/Plants ${id(2)}.md`]: `# Plants\n\n[Plants](Plants%20${id(2)}_all.csv)\n\nfilters: \nBed\nsort: \nPlanted: descending`,
    [`Home/Plants ${id(2)}_all.csv`]: 'Name,Planted\nFern,"May 2, 2026"\nMoss,"May 1, 2026"\n',
    [`Home/Plants/Fern ${id(3)}.md`]: "# Fern\n\nPlanted: May 2, 2026\n\nShade\n",
  };

  it("die .md-Datei neben „_all.csv“ beschreibt nur die Datenbank: keine Seite, Sortierung übernommen, Filter gemeldet", () => {
    const { s, r } = load(described);
    const [b] = kids(s, "b:" + dash(id(1)));
    expect([b!.id, b!.type]).toEqual([dash(id(2)), "databasePage"]);
    const d = db(s, "Plants");
    expect(titles(s, "d:" + d.id)).toEqual(["Fern", "Moss"]);
    expect([...s.views.values()][0]!.sorts).toEqual([{ propertyID: d.properties[1]!.id, ascending: false }]);
    expect(r.warnings.some((w) => w.startsWith("1 database had a filter in Notion"))).toBe(true);
    const before = counts(s);
    load(described, s);
    expect(counts(s)).toEqual(before);
  });

  it("heißt die Seite der Datenbank anders als die Tabelle, gilt der Name der Seite und ihr Ordner", () => {
    const { s } = load({
      [`Cook Book ${id(2)}.md`]: `# Cook Book\n\n[Cook Book](Recipes%20${id(2)}_all.csv)`,
      [`Recipes ${id(2)}_all.csv`]: "Name\nSoup\n",
      [`Cook Book/Soup ${id(3)}.md`]: "# Soup\n\nBoil\n",
    });
    expect(titles(s, "d:" + db(s, "Cook Book").id)).toEqual(["Soup"]);
    expect(titles(s, "b:" + dash(id(3)))).toEqual(["Boil"]);
    expect(live(s).filter((b) => b.type === "page")).toHaveLength(1);
  });

  it("mehrere Quellen in einer Datenbank: je Quelle eine Tabelle mit ihrem Namen und ihren Zeilen aus dem gemeinsamen Ordner", () => {
    const { s } = load({
      [`Lab ${id(1)}_Batches ${id(2)}_all.csv`]: "Name,Size\nOne,3\n",
      [`Lab ${id(1)}_Orders ${id(3)}_all.csv`]: "Task,Shop\nGlass,North\n",
      [`Lab/Glass ${id(4)}.md`]: "# Glass\n\nShop: North\n\nOrder text\n",
      [`Lab/One ${id(5)}.md`]: "# One\n\nSize: 3\n\nBatch text\n",
    });
    expect([...s.databases.values()].map((d) => [plainText(d.title), d.blockID, titles(s, "d:" + d.id)])).toEqual([["Batches", dash(id(2)), ["One"]], ["Orders", dash(id(3)), ["Glass"]]]);
    expect(titles(s, "b:" + dash(id(4)))).toEqual(["Order text"]);
  });

  it("zwei gleichnamige Datenbanken teilen sich den Ordner: die leere nimmt der vollen die Zeilen nicht weg", () => {
    const { s } = load({
      [`Log ${id(1)}_all.csv`]: "Name,Day\n",
      [`Log ${id(2)}_all.csv`]: "Name,Day\nWalk,Monday\n",
      [`Log/Walk ${id(3)}.md`]: "# Walk\n\nDay: Monday\n\nFar\n",
    });
    expect([...s.databases.values()].map((d) => [d.blockID, titles(s, "d:" + d.id)])).toEqual([[dash(id(1)), []], [dash(id(2)), ["Walk"]]]);
    expect(titles(s, "b:" + dash(id(3)))).toEqual(["Far"]);
  });

  it("mehrzeilige Werte: sie entscheiden zwischen gleichnamigen Zeilen und stehen nicht noch einmal im Text", () => {
    const { s } = load({
      [`Papers ${id(1)}_all.csv`]: 'Name,Summary,Year\nRoots,"- Goal: a\n- Result: one",2001\nRoots,"- Goal: a\n- Result: two",2001\n',
      [`Papers/Roots ${id(2)}.md`]: "# Roots\n\nSummary: - Goal: a\n- Result: two\nYear: 2001\n\nSecond body\n",
      [`Papers/Roots ${id(3)}.md`]: "# Roots\n\nSummary: - Goal: a\n- Result: one\nYear: 2001\n\nFirst body\n",
    });
    const d = db(s, "Papers");
    expect(kids(s, "d:" + d.id).map((b) => titles(s, "b:" + b.id))).toEqual([["First body"], ["Second body"]]);
  });
});

describe("Notion „Markdown & CSV“: Ordner und Links", () => {
  it("Export-Ordner und „Private & Shared“ werden keine Seiten, ein Teamspace schon – auch beim zweiten Import nur einmal", () => {
    const tree = {
      [`Private & Shared/Diary ${id(1)}.md`]: "# Diary\n",
      [`Workshop/${id(2)}/Start ${id(3)}.md`]: "# Start\n",
    };
    const { s } = load(tree);
    expect(titles(s, "w").sort()).toEqual(["Diary", "Workshop"]);
    expect(kids(s, "w").filter((b) => plainText(b.text) === "Workshop").map((b) => titles(s, "b:" + b.id))).toEqual([["Start"]]);
    load(tree, s);
    expect(titles(s, "w").sort()).toEqual(["Diary", "Workshop"]);
  });

  it("Ordner „@Not found“: die Seite kommt über die ID im Link an ihren Platz, ohne Link unter die nächste Seite", () => {
    const { s, r } = load({
      [`Goals ${id(1)}.md`]: `# Goals\n\n[Move](Goals/Move%20${id(2)}.md)\n`,
      [`Goals/Move ${id(2)}.md`]: `# Move\n\n[Budget](@Spring/Budget%20${id(3)}.md)\n`,
      [`Goals/@Not found/Budget ${id(3)}.md`]: "# Budget\n\nNumbers\n",
      [`Goals/@Not found/Lost ${id(4)}.md`]: "# Lost\n\nText\n",
    });
    expect(block(s, 3).parent).toBe("b:" + dash(id(2)));
    expect(block(s, 4).parent).toBe("b:" + dash(id(1)));
    expect(titles(s, "b:" + dash(id(4)))).toEqual(["Text"]);
    expect(r.warnings.some((w) => w.includes("weren't linked") || w.includes("wasn't linked") )).toBe(false);
  });

  it("eine Seite im Ordner einer Datenbank ohne Zeilenseite geht nicht verloren und steht im Bericht", () => {
    const { s, r } = load({
      [`Home ${id(1)}.md`]: `# Home\n\n[Wishes](Home/Wishes%20${id(2)}_all.csv)\n`,
      [`Home/Wishes ${id(2)}_all.csv`]: "Name\nBoat\n",
      [`Home/Wishes/@Not found/Loan ${id(3)}.md`]: "# Loan\n\nTerms\n",
    });
    expect(block(s, 3).parent).toBe("b:" + dash(id(1)));
    expect(titles(s, "b:" + dash(id(3)))).toEqual(["Terms"]);
    expect(r.warnings.some((w) => w.startsWith("1 page wasn't linked from its place"))).toBe(true);
  });

  it("zwei gleichnamige Seiten teilen sich den Ordner: jede behält ihre Unterseite", () => {
    const { s } = load({
      [`Trip ${id(1)}.md`]: "# Trip\n\nFirst\n",
      [`Trip ${id(2)}.md`]: `# Trip\n\n[Packing](Trip/Packing%20${id(3)}.md)\n`,
      [`Trip/Packing ${id(3)}.md`]: "# Packing\n",
    });
    expect(block(s, 3).parent).toBe("b:" + dash(id(2)));
  });

  it("erwähnte Seiten in Titeln: kein Pfad, Zeile und Datei finden zusammen (auch mit „#“ im Namen)", () => {
    const path = `Parts/RW#2%20${id(4)}.md`;
    const { s } = load({
      [`Plans ${id(1)}_all.csv`]: `Title,Note\nFit to Untitled (${path}),See Untitled (${path})\n`,
      [`Plans/Fit to @RW#2 ${id(2)}.md`]: `# Fit to @RW#2\n\nBody\n`,
      [`Parts ${id(3)}_all.csv`]: "Name\nRW#2\n",
      [`Parts/RW#2 ${id(4)}.md`]: "# RW#2\n",
    });
    const d = db(s, "Plans"), rows = kids(s, "d:" + d.id);
    expect(rows.map((b) => [b.id, plainText(b.text)])).toEqual([[dash(id(2)), "Fit to @RW#2"]]);
    expect(value(s, rows[0]!, d, "Note")).toEqual({ text: { _0: "See RW#2" } });
  });
});

describe("Bausteine", () => {
  it("sourceCSV trennt Container und Quelle", () => {
    expect(sourceCSV(`a/Lab ${id(1)}_Orders ${id(2)}_all.csv`)).toEqual({ container: `Lab ${id(1)}`, source: `Orders ${id(2)}` });
    expect(sourceCSV(`a/Lab ${id(1)}_all.csv`)).toBeUndefined();
  });
  it("fileTokens lehnt gewöhnlichen Text mit Adresse ab; plainMentions lässt Text ohne Pfad stehen", () => {
    expect(fileTokens("https://example.org/a.pdf")).toBeUndefined();
    expect(plainMentions("Untitled (draft)", () => "x")).toBe("Untitled (draft)");
    expect(plainMentions(`Untitled (A/B%20${id(1)}.md)`, () => undefined)).toBe("Untitled");
  });
  it("linkPropertyFiles ändert nichts, wenn eine Datei fehlt", () => {
    const body = `Files: ${file(1)}/a.txt\n\nText`;
    expect(linkPropertyFiles(body, () => false)).toBe(body);
  });
  it("Linkziel mit Klammern endet an der passenden Klammer", () => {
    const link = (t: string) => decodeInlineMarkdown(t).map((r) => [r.t, r.m.link]);
    expect(link("[Law](Law%20(AT)%201.md) (related)")).toEqual([["Law", "Law%20(AT)%201.md"], [" (related)", undefined]]);
    expect(link("[Cut](Cut%20(11%201.md) next")).toEqual([["Cut", "Cut%20(11%201.md"], [" next", undefined]]);
  });
  it("Adressen, die Code ausführen, werden kein Link", () => {
    const link = (t: string) => decodeInlineMarkdown(t).map((r) => [r.t, r.m.link]);
    expect(link("[a](javascript:alert(1))")).toEqual([["a", undefined]]);
    expect(link("[b](Java\tScript:x)")).toEqual([["b", undefined]]);
    expect(link("[c](data:text/html,x)")).toEqual([["c", undefined]]);
    expect(link("[d](tel:+49221000)")).toEqual([["d", "tel:+49221000"]]);
  });
  it("zweistellige Jahre meinen 1970 bis 2069", () => {
    expect([parseDate("1/21/22")?.day, parseDate("21.1.22")?.day, parseDate("6/1/85")?.day, parseDate("1/21/2022")?.day]).toEqual(["2022-01-21", "2022-01-21", "1985-06-01", "2022-01-21"]);
  });
});
