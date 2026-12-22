// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import type { StoreClient } from "../worker/client.js";
import { chatDeleted, lastStep, movedText, movedToTrash, offerUndo, runUndoable, runUndoableResult, subscribeSteps, takeStep, trashedText } from "./pageUndo.js";

describe("Schritte an Seiten zurücknehmen", () => {
  it("merkt Löschungen, gibt sie einzeln zurück (letzte zuerst) und meldet Änderungen", () => {
    let calls = 0;
    const off = subscribeSteps(() => calls++);
    movedToTrash(["a"], "a");
    movedToTrash(["b", "c"]);
    expect(lastStep()).toMatchObject({ undo: { ids: ["b", "c"] }, reopen: undefined, text: "Moved 2 pages to Trash" });
    expect(takeStep()?.undo).toEqual({ op: "restore", ids: ["b", "c"] });
    expect(takeStep()).toMatchObject({ undo: { op: "restore", ids: ["a"] }, reopen: "a" });
    expect(takeStep()).toBeUndefined();
    movedToTrash([]);
    expect(lastStep()).toBeUndefined();
    expect(calls).toBe(4);
    off();
  });
  it("Import: das Ergebnis steht im Hinweis; ohne neue Einträge gibt es nichts zurückzunehmen", async () => {
    const client = (added: number) => ({ command: async () => ({ ok: true, value: { added, skipped: 0 }, ...(added ? { step: "h:9" } : {}) }) }) as unknown as StoreClient;
    const run = (added: number) => runUndoableResult<{ added: number }>(client(added), { op: "crm", q: { op: "importContacts", rows: [] } }, (r) => `${r.added} added`);
    expect(await run(0)).toMatchObject({ undoable: false, value: { added: 0 } });
    expect(lastStep()).toBeUndefined();
    expect(await run(2)).toMatchObject({ undoable: true });
    expect(takeStep()).toMatchObject({ text: "2 added", undo: { op: "undoStep", step: "h:9" } });
  });
  it("Befehl ohne Wirkung merkt nichts; höchstens 20 Schritte", async () => {
    let n = 0;
    const client = (ok: boolean) => ({ command: async () => ok ? { ok, step: "h:" + (n += 1) } : { ok } }) as unknown as StoreClient;
    expect(await runUndoable(client(false), { op: "moveInto", ids: ["a"], parent: "a" }, "x")).toBe(false);
    expect(lastStep()).toBeUndefined();
    for (let i = 0; i < 25; i++) expect(await runUndoable(client(true), { op: "rename", id: "a", title: "b" })).toBe(true);
    let taken = 0;
    while (takeStep()) taken += 1;
    expect(taken).toBe(20);
  });
  it("ein gelöschter Chat lässt sich mit derselben Taste zurückholen", () => {
    const after = () => undefined;
    chatDeleted("h:7", after);
    expect(takeStep()).toMatchObject({ text: "Chat deleted", undo: { op: "undoStep", step: "h:7" }, after });
  });
  it("Bereich nimmt selbst zurück (Drive): genau dieser Schritt, einmal – auch wenn danach etwas anderes kam", () => {
    let undone = 0;
    const undo = offerUndo(undefined, async () => { undone += 1; });
    movedToTrash(["later"]);
    undo();
    undo();
    expect(undone).toBe(1);
    expect(takeStep()?.undo).toEqual({ op: "restore", ids: ["later"] });
    expect(takeStep()).toBeUndefined();
  });
  it("Text im Hinweis", () => {
    expect(trashedText(1)).toBe("Moved to Trash");
    expect(trashedText(3)).toBe("Moved 3 pages to Trash");
    expect(movedText(1, "Private")).toBe("Moved to Private");
  });
});
