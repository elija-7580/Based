// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { blockCommands as cmd, createPage, MemoryPersistence, WorkspaceStore } from "@based/core";
import { locateQuote, placeThreads } from "../src/blocks/comments.js";

describe("Textstelle eines Kommentars", () => {
  it("nimmt das Vorkommen, das der alten Stelle am nächsten ist", () => {
    const text = "one two one two one";
    expect(locateQuote(text, "one", 0)).toBe(0);
    expect(locateQuote(text, "one", 9)).toBe(8);
    expect(locateQuote(text, "one", 99)).toBe(16);
  });
  it("findet nichts, wenn der Wortlaut weg ist", () => {
    expect(locateQuote("one two", "three", 0)).toBeUndefined();
    expect(locateQuote("one", "", 0)).toBeUndefined();
  });
});

describe("Kommentar nach dem Teilen eines Absatzes", () => {
  const quote = "Lieferung offen";
  const make = (other: string) => {
    let t = 1000;
    const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "test", now: () => (t += 60) });
    const page = createPage(store, { title: "Notes" });
    for (const id of store.children("b:" + page)) store.transact("clear", (tx) => tx.remove(`block:${id}`));
    store.transact("seed", (tx) => { for (const [id, text] of [["A", other], ["B", `Heute ${quote}`]] as const) tx.put({ kind: "block", data: { id, type: "text", parent: "b:" + page, sk: id, text, createdAt: 1, updatedAt: 1 } }); });
    cmd.splitBlock(store, "B", 6, 6);
    const ids = store.children("b:" + page);
    return { ids, places: placeThreads(store, [{ id: "c", blockID: "B", quote, start: 6, count: 1 } as never], () => ids) };
  };
  it("wandert mit dem Wortlaut in den neuen Absatz", () => {
    const { ids, places } = make("Anderes");
    expect(places).toEqual([{ id: "c", blockID: ids[2], from: 0, to: quote.length }]);
  });
  it("steht derselbe Wortlaut noch woanders, zeigt er auf keinen falschen", () => {
    expect(make(quote).places).toEqual([]);
  });
});
