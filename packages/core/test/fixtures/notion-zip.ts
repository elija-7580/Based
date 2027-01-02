// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Erfundene Notion-Exporte als ZIP in einen Store einlesen (GitHub #622).
import { zipSync } from "fflate";
import { ImportFiles, importNotionItems, MemoryAssetSink, MemoryPersistence, WorkspaceStore, type ImportReport } from "../../src/index.js";

export type Tree = Record<string, string>;
const enc = new TextEncoder();

function loader(root: string) {
  return (tree: Tree, s = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" })): { s: WorkspaceStore; r: ImportReport } => {
    const zip = zipSync(Object.fromEntries(Object.entries(tree).map(([k, v]) => [`${root}/${k}`, enc.encode(v)])));
    return { s, r: importNotionItems(s, [{ files: new ImportFiles([["Export.zip", zip]]), path: "Export.zip" }], { assets: new MemoryAssetSink() }) };
  };
}
export const loadMarkdown = loader("Export-0a1b2c3d-1111-4222-8333-444455556666");
export const loadHTML = loader("Export-0a1b2c3d-1111-4222-8333-444455556666/Private & Shared");
