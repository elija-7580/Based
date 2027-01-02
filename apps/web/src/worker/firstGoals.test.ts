// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Erste echte Aufgabe (#1048): Inhalt, keine doppelte Aktion, Wiederaufnahme und nichts Halbes nach einem Fehler.
import {
  deleteForever, ensureWorkspaceTasks, localDay, MemoryPersistence, parseRecord, plainText, restorePages, rowsOf,
  setDatabaseLocked, trashPages, WorkspaceStore, type Block, type RichText,
} from "@based/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startGoal } from "./firstGoals.js";
import { FIRST_GOALS, type FirstGoalID } from "./firstGoalList.js";

afterEach(() => vi.restoreAllMocks());

const open = (persistence = new MemoryPersistence([]), propertyRecords = false) => new WorkspaceStore({ persistence, node: "n", propertyRecords });
const goalIDs = FIRST_GOALS.map((g) => g.id);
const lines = (store: WorkspaceStore, id: string): Block[] => store.children("b:" + id).map((x) => store.blocks.get(x)!);
const tasks = (store: WorkspaceStore): Block[] => rowsOf(store, ensureWorkspaceTasks(store)!.databaseID);
const goalPages = (store: WorkspaceStore, goal: FirstGoalID): Block[] => [...store.skeletonBlocks()].filter((b) => b.props?.starterGoal === goal);
const mentions = (text: RichText | undefined): string[] =>
  (Array.isArray(text) ? text : []).flatMap((r) => (r.mention && "page" in r.mention ? [r.mention.page._0] : []));

describe("Ziele", () => {
  it("höchstens drei, mit eigenem Namen, Satz und Symbol", () => {
    expect(FIRST_GOALS.length).toBeLessThanOrEqual(3);
    expect(new Set(goalIDs).size).toBe(FIRST_GOALS.length);
    for (const g of FIRST_GOALS) expect(g.title && g.description && g.icon, g.id).toBeTruthy();
  });

  it.each(goalIDs.flatMap((goal) => [[goal, false], [goal, true]] as const))("%s: Seite und offene Aufgabe für heute, gültige Records (Properties als Records: %s)", (goal, propertyRecords) => {
    const persistence = new MemoryPersistence([]), store = open(persistence, propertyRecords);
    const id = startGoal(store, goal), page = store.blocks.get(id)!;
    expect([page.type, page.parent]).toEqual(["page", "w"]);
    const body = lines(store, id), text = body.map((b) => plainText(b.text)).join("\n");
    // Gekennzeichnet als Beispiel, mit Grundlage, fehlendem Zugang und nächstem Schritt; nichts ist abgehakt.
    expect(plainText(body[0]!.text)).toMatch(/^Example page\. The entries are made up\./);
    expect(text).toContain("What this is based on");
    expect(text).toContain("No AI was used and nothing was sent.");
    expect(text).toContain("Not used: ");
    expect(text).toContain("Next step");
    expect(text).not.toMatch(/[–—]/);
    const todos = body.filter((b) => b.type === "todo");
    expect(todos.length).toBeGreaterThanOrEqual(3);
    expect(todos.every((b) => b.props?.checked !== true)).toBe(true);

    const rows = tasks(store);
    expect(rows).toHaveLength(1);
    const values = Object.values(rows[0]!.values ?? {});
    expect(JSON.stringify(values)).toContain(localDay(store.now()));
    // In beide Richtungen verlinkt.
    expect(body.flatMap((b) => mentions(b.text))).toEqual([rows[0]!.id]);
    expect(lines(store, rows[0]!.id).flatMap((b) => mentions(b.text))).toEqual([id]);
    for (const r of persistence.loadAll()) expect(() => parseRecord(r)).not.toThrow();
  });
});

describe("keine doppelte Aktion", () => {
  it("noch einmal wählen öffnet dieselbe Seite mit allen Änderungen", () => {
    const store = open(), id = startGoal(store, "day"), todo = lines(store, id).find((b) => b.type === "todo")!;
    store.transact("Edit", (tx) => tx.update(todo.id, (b) => { b.text = "Mein Termin"; b.props = { ...b.props, checked: true }; }));
    expect(startGoal(store, "day")).toBe(id);
    expect(store.blocks.get(todo.id)).toMatchObject({ text: "Mein Termin", props: { checked: true } });
    expect(goalPages(store, "day")).toHaveLength(1);
    expect(tasks(store)).toHaveLength(1);
  });

  it("eine gelöschte Aufgabe kommt nicht von selbst zurück", () => {
    const store = open(), id = startGoal(store, "notes");
    deleteForever(store, [tasks(store)[0]!.id]);
    expect(startGoal(store, "notes")).toBe(id);
    expect(tasks(store)).toHaveLength(0);
  });

  it("nach einem Neustart ist es dieselbe Seite; ein anderes Ziel legt seine eigene an", () => {
    const persistence = new MemoryPersistence([]), id = startGoal(open(persistence), "decision"), again = open(persistence);
    expect(startGoal(again, "decision")).toBe(id);
    expect(startGoal(again, "day")).not.toBe(id);
    expect(tasks(again)).toHaveLength(2);
  });

  it("aus dem Papierkorb kommt die Seite mit ihrem Inhalt zurück, endgültig gelöscht entsteht sie neu", () => {
    const store = open(), id = startGoal(store, "day"), todo = lines(store, id).find((b) => b.type === "todo")!;
    store.transact("Edit", (tx) => tx.update(todo.id, (b) => { b.text = "Bleibt"; }));
    trashPages(store, [id]);
    expect(startGoal(store, "day")).toBe(id);
    expect(store.blocks.get(id)!.trashedAt).toBeUndefined();
    expect(plainText(store.blocks.get(todo.id)!.text)).toBe("Bleibt");
    trashPages(store, [id]);
    deleteForever(store, [id]);
    const fresh = startGoal(store, "day");
    expect(fresh).not.toBe(id);
    expect(goalPages(store, "day").map((b) => b.id)).toEqual([fresh]);
  });

  it("liegt eine Kopie daneben, öffnet sich die ältere, die nicht im Papierkorb liegt", () => {
    const store = open(), id = startGoal(store, "day");
    trashPages(store, [id]);
    store.transact("Copy", (tx) => tx.put({ kind: "block", data: { ...store.blocks.get(id)!, id: "00000000-0000-4000-8000-000000000001", trashedAt: undefined, createdAt: store.now() + 5 } }));
    expect(startGoal(store, "day")).toBe("00000000-0000-4000-8000-000000000001");
    restorePages(store, [id]);
    expect(startGoal(store, "day")).toBe(id);
  });
});

describe("nichts Halbes nach einem Fehler", () => {
  it("gesperrter oder gelöschter Bereich Tasks: ein Satz, keine Seite; danach geht es", () => {
    const store = open(), tracker = ensureWorkspaceTasks(store)!;
    setDatabaseLocked(store, tracker.databaseID, true);
    expect(() => startGoal(store, "day")).toThrow("Restore or unlock the Tasks database first.");
    setDatabaseLocked(store, tracker.databaseID, false);
    trashPages(store, [tracker.blockID]);
    expect(() => startGoal(store, "day")).toThrow("Restore or unlock the Tasks database first.");
    expect(goalPages(store, "day")).toHaveLength(0);
    restorePages(store, [tracker.blockID]);
    startGoal(store, "day");
    expect(goalPages(store, "day")).toHaveLength(1);
  });

  it("ohne Datumsfeld in Tasks entsteht weder Seite noch Aufgabe", () => {
    const store = open(), { databaseID } = ensureWorkspaceTasks(store)!, before = store.children("w").length;
    const db = store.databases.get(databaseID)!;
    vi.spyOn(store.databases, "get").mockImplementation((id) => (id === databaseID ? { ...db, properties: db.properties.filter((p) => p.type !== "date") } : undefined));
    expect(() => startGoal(store, "day")).toThrow("Check the due date and the Tasks date field.");
    vi.restoreAllMocks();
    expect(goalPages(store, "day")).toHaveLength(0);
    expect(store.children("w")).toHaveLength(before);
    expect(tasks(store)).toHaveLength(0);
  });

  it("nur lesen: die vorhandene Seite geht auf, eine neue entsteht nicht", () => {
    const store = open(), id = startGoal(store, "day");
    vi.spyOn(store, "isReadOnly", "get").mockReturnValue(true);
    expect(startGoal(store, "day")).toBe(id);
    expect(() => startGoal(store, "notes")).toThrow("This workspace is read-only.");
  });

  it("ein unbekanntes Ziel legt nichts an", () => {
    const store = open();
    expect(() => startGoal(store, "other" as FirstGoalID)).toThrow("This example no longer exists.");
    expect(store.children("w")).toHaveLength(0);
  });
});

// Kein Ersatz für die Messung mit Menschen (docs/quality/first-task.md), nur: fünf frische Workspaces, fünfmal dasselbe.
it.each(goalIDs)("%s: in fünf frischen Workspaces jedes Mal eine Seite und eine Aufgabe", (goal) => {
  for (let run = 0; run < 5; run++) {
    const store = open();
    startGoal(store, goal);
    expect([goalPages(store, goal).length, tasks(store).length]).toEqual([1, 1]);
  }
});
