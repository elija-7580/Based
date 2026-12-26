// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, describe, expect, it } from "vitest";
import type { StoreClient } from "../worker/client.js";
import { chatDeleted, fromClosingDialog, lastStep, nextRedo, redoStep, tookBack, undoKey, movedText, movedToTrash, offerUndo, runUndoable, runUndoableResult, redoNext, subscribeSteps, takeStep, trashedText, trashPages, undoNext } from "./pageUndo.js";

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
  it("„Moved to Trash“ steht erst da, wenn wirklich etwas im Papierkorb liegt", async () => {
    const notices: string[] = [];
    const client = (command: () => Promise<unknown>) => ({ command, showNotice: (m: string) => notices.push(m) }) as unknown as StoreClient;
    expect(await trashPages(client(async () => { throw new Error("gone"); }), ["a"], "a")).toBe(false);
    expect(lastStep()).toBeUndefined();
    expect(notices).toEqual(["Couldn’t move to Trash. Try again."]);
    // Geschützte Seite: der Worker sagt es selbst, hier gibt es nichts zurückzunehmen.
    expect(await trashPages(client(async () => []), ["a"], "a")).toBe(false);
    expect(lastStep()).toBeUndefined();
    expect(await trashPages(client(async () => ["a"]), ["a"], "a")).toBe(true);
    expect(takeStep()).toMatchObject({ undo: { op: "restore", ids: ["a"] }, reopen: "a" });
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
  it("⇧⌘Z gleich nach dem eigenen „Undo“ wartet auf dieses und wiederholt es", async () => {
    let at = 1;
    const back = offerUndo(undefined, async () => { await new Promise((r) => setTimeout(r, 5)); at = 0; }, { label: "Done", redo: async () => { at = 1; } });
    void back();
    expect((await redoNext())?.label).toBe("Done");
    expect(at).toBe(1);
    takeStep();
  });
  it("Text im Hinweis", () => {
    expect(trashedText(1)).toBe("Moved to Trash");
    expect(trashedText(3)).toBe("Moved 3 pages to Trash");
    expect(movedText(1, "Private")).toBe("Moved to Private");
  });
  it("⇧⌘Z wiederholt den Befehl; der neue Schritt lässt sich wieder zurücknehmen, eine neue Aktion beendet das Wiederholen", async () => {
    let n = 0;
    const sent: unknown[] = [];
    const client = { command: async (c: unknown) => { sent.push(c); return { ok: true, step: "h:" + (n += 1) }; } } as unknown as StoreClient;
    await runUndoable(client, { op: "deleteTeamspace", id: "t" }, "Deleted");
    tookBack(takeStep()!);
    expect(nextRedo()?.text).toBe("Deleted");
    await redoStep();
    expect(sent).toEqual([1, 2].map(() => ({ op: "undoable", command: { op: "deleteTeamspace", id: "t" } })));
    expect(lastStep()).toMatchObject({ text: "Deleted", undo: { op: "undoStep", step: "h:2" } });
    expect(nextRedo()).toBeUndefined();
    tookBack(takeStep()!);
    movedToTrash(["x"]);
    expect(nextRedo()).toBeUndefined();
    takeStep();
  });
  it("Bereich mit eigenem Hinweis: Undo am Hinweis zählt auch für ⇧⌘Z, danach sagt der gemeinsame Hinweis, was geschah", async () => {
    let redone = 0;
    const back = offerUndo(undefined, async () => undefined, { label: "Archived", redo: async () => { redone += 1; } });
    expect(lastStep()?.text).toBeUndefined();
    await back();
    await redoStep();
    expect(redone).toBe(1);
    expect(takeStep()?.text).toBe("Archived");
  });
  it("was nicht mehr geht (Mail ist gesendet), überspringt ⌘Z", () => {
    let sent = false;
    movedToTrash(["a"]);
    offerUndo(undefined, async () => undefined, { label: "Send", valid: () => !sent });
    expect(lastStep()?.label).toBe("Send");
    sent = true;
    expect(takeStep()?.undo).toEqual({ op: "restore", ids: ["a"] });
    expect(lastStep()).toBeUndefined();
  });
  it("Schritt aus der Rückfrage, die noch zugeht: ⌘Z gilt ihm; später oder ohne Rückfrage nicht", () => {
    const had = (globalThis as { document?: unknown }).document;
    const dialog = (open: boolean) => { (globalThis as { document?: unknown }).document = { querySelector: () => (open ? {} : null) }; };
    try {
      dialog(true);
      movedToTrash(["a"]);
      const at = lastStep()!.at;
      expect([fromClosingDialog(lastStep(), at + 300), fromClosingDialog(lastStep(), at + 5000)]).toEqual([true, false]);
      dialog(false);
      movedToTrash(["b"]);
      expect(fromClosingDialog(lastStep(), lastStep()!.at)).toBe(false);
    } finally { (globalThis as { document?: unknown }).document = had; }
  });
  it("Tasten", () => {
    const e = { key: "z", metaKey: true, ctrlKey: false, shiftKey: false, altKey: false };
    expect(undoKey(e)).toBe("undo");
    expect(undoKey({ ...e, key: "Z", shiftKey: true })).toBe("redo");
    expect(undoKey({ ...e, metaKey: false, ctrlKey: true, key: "y" })).toBe("redo");
    expect(undoKey({ ...e, metaKey: false })).toBeUndefined();
  });
});

describe("⌘Z und ⇧⌘Z schnell hintereinander, und wenn es einmal nicht geht", () => {
  afterEach(() => { while (takeStep()); });
  const run = async (s: { undo: unknown }) => { await (s.undo as () => Promise<unknown>)(); return true; };
  const later = () => new Promise((r) => setTimeout(r, 5));
  const gone = () => {
    const at: Record<string, boolean> = { A: true, B: true };
    for (const k of ["A", "B"]) offerUndo(undefined, async () => { await later(); at[k] = false; }, { label: k, redo: async () => { await later(); at[k] = true; } });
    return at;
  };
  it("⇧⌘Z und gleich danach ⌘Z meint denselben Schritt, nicht den davor", async () => {
    const at = gone();
    await undoNext(run);
    expect(at).toEqual({ A: true, B: false });
    void redoNext();
    expect((await undoNext(run))?.step.label).toBe("B");
    expect(at).toEqual({ A: true, B: false });
  });
  it("scheitert ein Schritt, kommt er beim nächsten ⌘Z noch einmal dran; nach dem dritten Mal gibt er den Weg frei", async () => {
    let offline = true;
    const done: string[] = [];
    offerUndo(undefined, async () => { done.push("A"); }, { label: "A" });
    offerUndo(undefined, async () => { if (offline) throw new Error("offline"); done.push("B"); }, { label: "B" });
    expect((await undoNext(run))?.result).toBe("failed");
    offline = false;
    expect((await undoNext(run))?.step.label).toBe("B");
    expect(done).toEqual(["B"]);
    offerUndo(undefined, async () => { throw new Error("gone"); }, { label: "C" });
    for (let i = 0; i < 3; i++) expect((await undoNext(run))?.step.label).toBe("C");
    expect((await undoNext(run))?.step.label).toBe("A");
  });
  it("scheitert das Wiederholen, bleibt es für das nächste ⇧⌘Z stehen", async () => {
    let offline = true, count = 0;
    offerUndo(undefined, async () => undefined, { label: "A", redo: async () => { if (offline) throw new Error("offline"); count += 1; } });
    await undoNext(run);
    await expect(redoNext()).rejects.toThrow("offline");
    offline = false;
    await redoNext();
    expect(count).toBe(1);
  });
});
