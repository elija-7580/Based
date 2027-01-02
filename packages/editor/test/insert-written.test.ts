// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { blockCommands as cmd, createPage, deleteForever, MemoryPersistence, plainText, restorePages, setPageFormat, trashPages, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { insertWritten, takesText } from "../src/handwriting/insertWritten.js";

function page(...lines: { type?: string; text: string }[]) {
  const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "local" }), pageID = createPage(store, { title: "Notes" });
  const ids = lines.map((l) => cmd.insertBlock(store, { inside: pageID }, l.type ?? "text", { text: [{ t: l.text, m: {} }] })!.blockId);
  const read = () => store.children("b:" + pageID).map((id) => store.blocks.get(id)!).filter((b) => b.trashedAt === undefined).map((b) => `${b.type}: ${plainText(b.text)}`);
  return { store, pageID, ids, read };
}

describe("Gelesenes in die Seite setzen", () => {
  it("hängt einen Satz an den Text des Blocks, mit Abstand und in einem Undo-Schritt", () => {
    const { store, pageID, ids, read } = page({ text: "Morgen" });
    insertWritten(store, pageID, ids[0], "Müller anrufen");
    expect(read()).toEqual(["text: Morgen Müller anrufen"]);
    store.undo();
    expect(read()).toEqual(["text: Morgen"]);
  });
  it("füllt eine leere Zeile; eine Liste wird zu Blöcken", () => {
    const { store, pageID, ids, read } = page({ text: "" });
    insertWritten(store, pageID, ids[0], "- Tee\n- Brot");
    expect(read()).toEqual(["bulletedList: Tee", "bulletedList: Brot"]);
  });
  it("setzt eine Liste unter einen Block mit Text, statt sie hineinzuziehen", () => {
    const { store, pageID, ids, read } = page({ text: "Einkauf" }, { text: "Ende" });
    insertWritten(store, pageID, ids[0], "- [ ] Tee");
    expect(read()).toEqual(["text: Einkauf", "todo: Tee", "text: Ende"]);
  });
  it("unter dem letzten Block: leere Zeile nutzen, sonst eine neue; auch auf einer leeren Seite", () => {
    const some = page({ text: "Anfang" });
    insertWritten(some.store, some.pageID, undefined, "Neu");
    expect(some.read()).toEqual(["text: Anfang", "text: Neu"]);
    const none = page();
    insertWritten(none.store, none.pageID, undefined, "Neu");
    expect(none.read()).toEqual(["text: Neu"]);
    none.store.undo();
    expect(none.read()).toEqual([]);
  });
  it("wurde der Block inzwischen gelöscht, steht der Text am Ende der Seite", () => {
    const { store, pageID, ids, read } = page({ text: "weg" }, { text: "bleibt" });
    cmd.deleteBlocks(store, [ids[0]!]);
    insertWritten(store, pageID, ids[0], "Neu");
    expect(read()).toEqual(["text: bleibt", "text: Neu"]);
  });
  it("nimmt auf einer gesperrten, weggeworfenen oder gelöschten Seite nichts an", () => {
    const { store, pageID, ids, read } = page({ text: "Morgen" });
    const refuses = () => {
      expect(takesText(store, pageID)).toBe(false);
      expect(() => insertWritten(store, pageID, ids[0], "Nein")).toThrow("This page cannot be changed right now.");
    };
    setPageFormat(store, pageID, { locked: true });
    refuses();
    setPageFormat(store, pageID, { locked: false });
    trashPages(store, [pageID]);
    refuses();
    restorePages(store, [pageID]);
    expect([takesText(store, pageID), read()]).toEqual([true, ["text: Morgen"]]);
    deleteForever(store, [pageID]);
    refuses();
  });
  it("in Code bleibt Markdown, was es ist", () => {
    const { store, pageID, ids, read } = page({ type: "code", text: "x =" });
    insertWritten(store, pageID, ids[0], "- 1");
    expect(read()).toEqual(["code: x = - 1"]);
  });

  it("Bilder, Links und Einbettungen der Antwort bleiben Text: nichts lädt eine fremde Adresse", () => {
    const evil = ["![a](https://evil.example/p.png)", "[hier](https://evil.example)", "https://evil.example/x", "- [Liste](https://evil.example)", "| a | b |\n| --- | --- |\n| ![x](https://evil.example/t.png) | [y](https://evil.example) |", "Text\n\n![b](https://evil.example/q.png)"];
    for (const text of evil) for (const before of ["", "Notiz"]) {
      const { store, pageID, ids } = page({ text: before });
      insertWritten(store, pageID, ids[0], text);
      const made = [...store.blocks.values()].filter((b) => b.trashedAt === undefined);
      expect(made.map((b) => b.type).filter((t) => ["image", "embed", "bookmark", "video", "file", "audio", "pdf"].includes(t)), text).toEqual([]);
      const raw = JSON.stringify(made.map((b) => [b.text, b.props]));
      expect(raw, text).not.toMatch(/"(?:a|href|url|link|src)":"https/);
      expect(raw, text).toContain("evil.example");
    }
  });
});
