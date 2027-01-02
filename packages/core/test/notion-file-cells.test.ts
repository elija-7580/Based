// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// GitHub #622: Dateien und Links in Zellen. CSV und Seite nennen dieselbe Datei verschieden, und jeder Import gibt ihr eine neue
// Kennung. Die Zeile bleibt trotzdem eine, auch nach dem dritten Import. Alles erfunden.
import { expect, it } from "vitest";
import { ImportFiles, importNotionItems, MemoryPersistence, plainText, WorkspaceStore } from "../src/index.js";
import { StreamingAssetSink } from "../src/interop/prepare-files.js";
import { fileTokens } from "../src/interop/notion-markdown-layout.js";
import { sameValue, written } from "../src/interop/same-value.js";
import { zipSync } from "fflate";
import { FORMATS, hexOf, idOf, inTrash, liveRows } from "./fixtures/notion-world.js";
import type { Tree } from "./fixtures/notion-zip.js";

const DB = hexOf(10), FERN = hexOf(1001), OAK = hexOf(1002);
/** Wie in der App: jede Datei bekommt bei jedem Import eine zufällige Kennung. */
function load(tree: Tree, s = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" })): WorkspaceStore {
  const zip = zipSync(Object.fromEntries(Object.entries(tree).map(([k, v]) => [`Export-0a1b2c3d-1111-4222-8333-444455556666/${k}`, new TextEncoder().encode(v)])));
  importNotionItems(s, [{ files: new ImportFiles([["Export.zip", zip]]), path: "Export.zip" }], { assets: new StreamingAssetSink(() => {}, { lazy: true }) });
  return s;
}
const shown = (s: WorkspaceStore) => liveRows(s).map((b) => plainText(b.text)).sort();
const csv = (rows: string[][]) => rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c}"` : c)).join(",") + "\n").join("");

it("Markdown: CSV und Seite geben einem Link in der Datei-Spalte verschiedene Namen", () => {
  const list = csv([["Name", "Files"], ["Fern", "attachments/aa/plan.pdf, Proposal (https://files.example/p1)"], ["Oak", "attachments/bb/plan.pdf, Proposal (https://files.example/p2)"]]);
  const page = (title: string, dir: string, n: number) => `# ${title}\n\nFiles: ../attachments/${dir}/plan.pdf, download (https://files.example/p${n})\n\nText ${title}\n`;
  const tree = { [`Tasks ${DB}.csv`]: list, [`Tasks ${DB}_all.csv`]: list, [`Tasks/Fern ${FERN}.md`]: page("Fern", "aa", 1), [`Tasks/Oak ${OAK}.md`]: page("Oak", "bb", 2), "attachments/aa/plan.pdf": "%PDF a", "attachments/bb/plan.pdf": "%PDF b" };
  const s = load(tree);
  for (let n = 0; n < 3; n++) { expect([shown(s), inTrash(s)]).toEqual([["Fern", "Oak"], []]); load(tree, s); }
});

it.each([["Markdown", "md"], ["HTML", "html"]] as const)("%s: gleichnamige Zeilen mit Datei, nur in der CSV: kein Import verdoppelt sie", (name, ext) => {
  if (!FORMATS.some(([n]) => n === name)) return;
  const list = csv([["Name", "Files"], ["Notes", "a.pdf"], ["Notes", "b.pdf"]]);
  const dir = ext === "md" ? "Home" : `Home ${hexOf(1)}`;
  const home = ext === "md" ? `# Home\n\n[Tasks](Home/Tasks%20${DB}.csv)\n` : `<html><head><title>Home</title></head><body><article id="${idOf(1)}" class="page sans"><header><h1 class="page-title">Home</h1></header><div class="page-body"><div id="${idOf(10)}" class="collection-content"><h4 class="collection-title">Tasks</h4><table class="collection-content"><thead><tr><th>Name</th><th>Files</th></tr></thead><tbody></tbody></table></div></div></article></body></html>`;
  const tree = { [`Home ${hexOf(1)}.${ext}`]: home, [`${dir}/Tasks ${DB}.csv`]: list, [`${dir}/Tasks ${DB}_all.csv`]: list, [`${dir}/a.pdf`]: "%PDF a", [`${dir}/b.pdf`]: "%PDF bb" };
  const s = load(tree);
  for (let n = 0; n < 3; n++) { expect([shown(s), inTrash(s)]).toEqual([["Notes", "Notes"], []]); load(tree, s); }
});

it("ein Pfad mit Komma bleibt eine Datei, auch neben anderen", () => {
  const files = new Set(["Trip May 4, 2026/a, b.jpg", "Trip May 4, 2026/c.jpg", "d.jpg"]), isFile = (p: string) => files.has(p);
  const cell = "Trip%20May%204,%202026/a,%20b.jpg, Trip%20May%204,%202026/c.jpg, d.jpg";
  expect(fileTokens(cell, isFile)).toEqual([{ path: "Trip May 4, 2026/a, b.jpg" }, { path: "Trip May 4, 2026/c.jpg" }, { path: "d.jpg" }]);
  expect(fileTokens("d.jpg, missing.jpg", isFile)).toEqual([{ path: "d.jpg" }, { path: "missing.jpg" }]);
});

it("die CSV nennt ihre Dateien vom eigenen Ordner oder vom Ordner darüber aus, und nur, was es gibt", () => {
  const files = new Set(["Home/Tasks/a.jpg"]), isFile = (p: string) => files.has(p);
  expect(written("Tasks/a.jpg", { dir: "Home", isFile })).toBe("Home/Tasks/a.jpg");
  expect(written("Tasks/a.jpg", { dir: "Home/Tasks", isFile })).toBe("Home/Tasks/a.jpg");
  expect(written("Tasks/b.jpg", { dir: "Home/Tasks", isFile })).toBe("Tasks/b.jpg");
});

it.each([
  ["a (https://x.example/1)", "b (https://x.example/1)", true], ["a (https://x.example/1)", "a (https://x.example/2)", false],
  ["p/a.pdf, a (https://x.example/1)", "p/a.pdf, b (https://x.example/1)", true], ["p/a.pdf", "q/a.pdf", false],
])("Dateien „%s“ und „%s“ gleich: %s", (a, b, same) => { expect(sameValue(a, b, "files")).toBe(same); });
