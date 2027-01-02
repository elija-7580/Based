// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// BSD-269: einzelne .excalidraw- und .canvas-Dateien (ohne Obsidian-Vault) werden Boards, mit eingebetteten Bildern.
import { describe, expect, it } from "vitest";
import { boardObjectsOf, ImportFiles, importNotionItems, isBoardPage, MemoryAssetSink, MemoryPersistence, plainText, WorkspaceStore } from "../src/index.js";
import { excalidrawNote } from "./fixtures/excalidraw.js";

const enc = new TextEncoder();
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const scene = (files: Record<string, unknown> = { pic: { id: "pic", mimeType: "image/png", dataURL: `data:image/png;base64,${PNG}` } }) => JSON.stringify({
  type: "excalidraw", version: 2, source: "test",
  elements: [
    { id: "r", type: "rectangle", x: 0, y: 0, width: 200, height: 100 },
    { id: "t", type: "text", x: 10, y: 10, width: 80, height: 20, text: "Start", containerId: "r" },
    { id: "i", type: "image", x: 300, y: 0, width: 120, height: 90, fileId: "pic" },
  ],
  files,
});
const canvas = JSON.stringify({ nodes: [
  { id: "a", type: "text", text: "Idea", x: 0, y: 0, width: 200, height: 80 },
  { id: "p", type: "file", file: "pics/pic.png", x: 300, y: 0, width: 100, height: 100 },
], edges: [] });

function load(tree: Record<string, string | Uint8Array>, paths: string[]) {
  const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
  const files = new ImportFiles(Object.entries(tree).map(([k, v]) => [k, typeof v === "string" ? enc.encode(v) : v] as const));
  const sink = new MemoryAssetSink();
  const report = importNotionItems(store, paths.map((path) => ({ files, path })), { assets: sink });
  const roots = report.rootIDs.map((id) => store.blocks.get(id)!);
  return { store, sink, report, roots, titles: roots.map((b) => plainText(b.text)) };
}

describe("Board-Dateien ohne Vault (BSD-269)", () => {
  it(".excalidraw allein: ein Board oben im Workspace, Text in der Form, Bild aus der Datei", () => {
    const { store, sink, report, roots, titles } = load({ "Flow.excalidraw": scene() }, ["Flow.excalidraw"]);
    expect(titles).toEqual(["Flow"]);
    expect(isBoardPage(roots[0]!)).toBe(true);
    const objs = boardObjectsOf(store, roots[0]!.id);
    expect(objs.map((o) => o.kind)).toEqual(["shape", "image"]);
    expect(objs[0]).toMatchObject({ text: "Start" });
    const [asset] = [...sink.files.values()];
    expect(objs[1]).toMatchObject({ ref: `based-asset:${asset!.ref.id}`, style: { mime: "image/png", name: "Flow image 1.png" } });
    expect([...asset!.data.slice(1, 4)]).toEqual([...enc.encode("PNG")]);
    expect(report.assets).toBe(1);
    expect(report.warnings).toEqual([]);
  });

  it("mehrere Dateien: je ein Board; ein mitgewähltes Bild landet auf dem Canvas", () => {
    const { store, roots, titles } = load({ "Map.canvas": canvas, "Flow.excalidraw": scene(), "pic.png": "PNG" }, ["Map.canvas", "Flow.excalidraw"]);
    expect(titles).toEqual(["Map", "Flow"]);
    expect(boardObjectsOf(store, roots[0]!.id).map((o) => o.kind)).toEqual(["shape", "image"]);
  });

  it("einzelne Plugin-Notiz (.excalidraw.md) wird ein Board statt Zeichensalat; gewöhnliches Markdown bleibt eine Seite", () => {
    const { roots, titles } = load({ "Sketch.excalidraw.md": excalidrawNote(), "Note.md": "Hello" }, ["Sketch.excalidraw.md", "Note.md"]);
    expect([...titles].sort()).toEqual(["Note", "Sketch"]);
    expect(isBoardPage(roots[titles.indexOf("Sketch")]!)).toBe(true);
    expect(isBoardPage(roots[titles.indexOf("Note")]!)).toBe(false);
  });

  it("Ordner mit Zeichnungen ohne .obsidian: Zeichnungen werden Boards, Notizen Seiten", () => {
    const { store, roots, report } = load({ "Work/Flow.excalidraw": scene(), "Work/Map.canvas": canvas, "Work/Note.md": "Hello" }, ["Work"]);
    const kids = store.children("b:" + roots[0]!.id).map((id) => store.blocks.get(id)!);
    expect(kids.map((b) => [plainText(b.text), isBoardPage(b)])).toEqual([["Flow", true], ["Map", true], ["Note", false]]);
    expect(report.warnings.join("\n")).not.toMatch(/Obsidian vault/);
  });

  it("Ordner mit CSV daneben: die Datenbank bleibt, die Zeichnung kommt als Board dazu", () => {
    const { store, report } = load({ "Work/Tasks.csv": "Name,Done\nA,Yes\n", "Work/Flow.excalidraw": scene(), "Work/Sketch.excalidraw.md": excalidrawNote() }, ["Work"]);
    expect(report.databases).toBe(1);
    expect([...store.blocks.values()].filter((b) => isBoardPage(b)).map((b) => plainText(b.text)).sort()).toEqual(["Flow", "Sketch"]);
    expect([...store.blocks.values()].filter((b) => plainText(b.text) === "Sketch")).toHaveLength(1);
  });

  it("Bilddaten, die kein Bild oder kaputt sind, fallen mit Hinweis weg", () => {
    for (const file of [{ dataURL: "data:text/html;base64,PGI+" }, { dataURL: "data:image/png;base64,%%%" }, { dataURL: 7 }, null]) {
      const { store, sink, roots, report } = load({ "Flow.excalidraw": scene({ pic: file }) }, ["Flow.excalidraw"]);
      expect(boardObjectsOf(store, roots[0]!.id).map((o) => o.kind)).toEqual(["shape"]);
      expect(sink.files.size).toBe(0);
      expect(report.warnings.join("\n")).toMatch(/an image without its file was skipped/);
    }
  });

  it("unlesbare Datei: leeres Board mit Hinweis", () => {
    const { store, roots, report } = load({ "Flow.excalidraw": "nope" }, ["Flow.excalidraw"]);
    expect(boardObjectsOf(store, roots[0]!.id)).toHaveLength(0);
    expect(report.warnings.join("\n")).toMatch(/Couldn't read the drawing in Flow\.excalidraw/);
  });
});
