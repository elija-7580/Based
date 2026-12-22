// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Notion „Markdown & CSV“: eine Seite mit Eigenschaftszeilen, deren Datenbank nicht im Export liegt (einzeln
// exportiert, Vorlage). Die Relation stand als roher Pfad im Text:
// „PARA: Workspace Governance & Maintenance (../SB_PARA/Workspace%20Governance%20&%20Maintenance%20<id>.md)“.
import { describe, expect, it } from "vitest";
import { ImportFiles, importNotionItems, linkPropertyLines, MemoryPersistence, WorkspaceStore, type Block } from "../src/index.js";

const enc = (s: string) => new TextEncoder().encode(s);
const ID = "db5d4d70567749ba9666eb28b0d557b4";
const PATH = `../SB_PARA/Workspace%20Governance%20&%20Maintenance%20${ID}.md`;
const PAGE = `# _Project Name_\n\nDate Created: January 26, 2026 11:36 AM\nPARA: Workspace Governance & Maintenance (${PATH})\nStatus: Archived\n\nSome text.\n`;

function run(files: [string, string][]) {
  const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "n" });
  importNotionItems(store, [{ files: new ImportFiles(files.map(([p, t]) => [p, enc(t)])), path: "Export" }]);
  const blocks = [...store.blocks.values()];
  const page = (title: string) => blocks.find((b: Block) => b.type === "page" && plain(b).includes(title))!;
  const lines = (title: string) => blocks.filter((b) => b.parent === "b:" + page(title).id).sort((a, b) => (a.sk < b.sk ? -1 : 1));
  return { page, lines };
}
const plain = (b: Block) => (typeof b.text === "string" ? b.text : (b.text as { t: string }[]).map((r) => r.t).join(""));

describe("Notion-Import: Verweise in den Eigenschaftszeilen einer Seite ohne Datenbank", () => {
  it("liegt das Ziel im Export, wird der Verweis eine Verknüpfung zur Seite, ohne Pfad im Text", () => {
    const { page, lines } = run([
      ["Export/Projects/_Project Name_ 0123456789abcdef0123456789abcdef.md", PAGE],
      [`Export/SB_PARA/Workspace Governance & Maintenance ${ID}.md`, "# Workspace Governance & Maintenance\n\nArea.\n"],
    ]);
    const para = lines("_Project Name_").find((b) => plain(b).startsWith("PARA: "))!;
    expect(plain(para)).not.toContain("SB_PARA");
    expect(plain(para)).not.toContain(".md");
    expect(JSON.stringify(para.text)).toContain(page("Workspace Governance").id);
    // Die anderen Zeilen bleiben Text.
    expect(lines("_Project Name_").map(plain)).toEqual(expect.arrayContaining(["Date Created: January 26, 2026 11:36 AM", "Status: Archived", "Some text."]));
  });

  it("liegt das Ziel nicht im Export, bleibt der Titel ohne den rohen Pfad", () => {
    const { lines } = run([["Export/Projects/_Project Name_ 0123456789abcdef0123456789abcdef.md", PAGE]]);
    expect(lines("_Project Name_").map(plain)).toContain("PARA: Workspace Governance & Maintenance");
  });

  it("Titel mit Markdown-Zeichen bleibt wörtlich", () => {
    const { page, lines } = run([
      ["Export/Tasks/Task 0123456789abcdef0123456789abcdef.md", `# Task\n\nProject: _Project Name_ [v2] (../P/Project%20Name%20${ID}.md)\n\nBody.\n`],
      [`Export/P/Project Name ${ID}.md`, "# _Project Name_ [v2]\n\nText.\n"],
    ]);
    const line = lines("# Task".slice(2)).find((b) => plain(b).startsWith("Project: "))!;
    expect(plain(line)).toBe("Project: _Project Name_ [v2]");
    expect(JSON.stringify(line.text)).toContain(page("Project Name").id);
  });

  it("Zeile einer Datenbank: eine Eigenschaft, die die Tabelle nicht kennt, bekommt die Verknüpfung auch", () => {
    const { page, lines } = run([
      ["Export/Tasks abc.csv", "Name,Status\nTask,Open\n"],
      ["Export/Tasks abc/Task 0123456789abcdef0123456789abcdef.md", `# Task\n\nStatus: Open\nArea: Home (../Areas/Home%20${ID}.md)\n\nBody.\n`],
      [`Export/Areas/Home ${ID}.md`, "# Home\n\nText.\n"],
    ]);
    const line = lines("Task").find((b) => plain(b).startsWith("Area: "))!;
    expect(plain(line)).toBe("Area: Home");
    expect(JSON.stringify(line.text)).toContain(page("Home").id);
  });

  it("mehrere Verweise in einer Zeile, Titel mit Klammern", () => {
    const out = linkPropertyLines(`\nArea: Home (v2) (a/Home%20${ID}.md), Other (b/Other%20${ID}.md)\n\nText`, (p) => p.startsWith("a/"));
    expect(out).toBe(`\nArea: [Home (v2)](a/Home%20${ID}.md), Other\n\nText`);
  });

  it("gewöhnlicher Text bleibt, wie er ist", () => {
    const text = "Note: see the appendix (notes.md) for details.\n\nMore: nothing (x.md)\n";
    expect(linkPropertyLines(text, () => false)).toBe(text);
    const later = `Intro paragraph without a colon.\nPARA: Title (a/Title%20${ID}.md)\n`;
    expect(linkPropertyLines(later, () => true)).toBe(later);
  });
});
