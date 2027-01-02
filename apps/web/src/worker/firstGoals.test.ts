// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Erste echte Aufgabe (#1048): Inhalt, keine doppelte Aktion, Entscheidung statt ungefragter Rückkehr aus dem Papierkorb,
// Auftrag an einen Agenten und nichts Halbes nach einem Fehler.
import { AgentStore, delegateTask, MAIN_AGENT_ID, type DelegateResult } from "@based/brain";
import {
  deleteForever, ensureWorkspaceTasks, localDay, MemoryPersistence, parseRecord, plainText, restorePages, rowsOf,
  setDatabaseLocked, trashPages, WorkspaceStore, type Block, type RichText,
} from "@based/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { goalOrder, startGoal } from "./firstGoals.js";
import { FIRST_GOALS, GOAL_RESULT_LINES, type FirstGoalID, type TrashedGoal } from "./firstGoalList.js";

afterEach(() => vi.restoreAllMocks());

const open = (persistence = new MemoryPersistence([]), propertyRecords = false) => new WorkspaceStore({ persistence, node: "n", propertyRecords });
const goalIDs = FIRST_GOALS.map((g) => g.id);
const lines = (store: WorkspaceStore, id: string): Block[] => store.children("b:" + id).map((x) => store.blocks.get(x)!);
const tasks = (store: WorkspaceStore): Block[] => rowsOf(store, ensureWorkspaceTasks(store)!.databaseID);
const goalPages = (store: WorkspaceStore, goal: FirstGoalID): Block[] => [...store.skeletonBlocks()].filter((b) => b.props?.starterGoal === goal);
/** Ziel wählen, das eine Seite öffnet; Antwort: ihre ID. */
const start = (store: WorkspaceStore, goal: FirstGoalID, trashed?: TrashedGoal): string => {
  const answer = startGoal(store, goal, trashed);
  if (!("page" in answer)) throw new Error("asked about: " + answer.trashed);
  return answer.page;
};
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
    const id = start(store, goal), page = store.blocks.get(id)!;
    expect([page.type, page.parent]).toEqual(["page", "w"]);
    const body = lines(store, id), text = body.map((b) => plainText(b.text)).join("\n");
    // Gekennzeichnet als Beispiel, mit Grundlage, fehlendem Zugang und nächstem Schritt; nichts ist abgehakt.
    expect(plainText(body[0]!.text)).toMatch(/^Example page\. The entries are made up\./);
    expect(text).toContain("What this is based on");
    expect(text).toContain("It was made on this device, without AI.");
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
    const store = open(), id = start(store, "day"), todo = lines(store, id).find((b) => b.type === "todo")!;
    store.transact("Edit", (tx) => tx.update(todo.id, (b) => { b.text = "Mein Termin"; b.props = { ...b.props, checked: true }; }));
    expect(start(store, "day")).toBe(id);
    expect(store.blocks.get(todo.id)).toMatchObject({ text: "Mein Termin", props: { checked: true } });
    expect(goalPages(store, "day")).toHaveLength(1);
    expect(tasks(store)).toHaveLength(1);
  });

  it("eine gelöschte Aufgabe kommt nicht von selbst zurück", () => {
    const store = open(), id = start(store, "notes");
    deleteForever(store, [tasks(store)[0]!.id]);
    expect(start(store, "notes")).toBe(id);
    expect(tasks(store)).toHaveLength(0);
  });

  it("nach einem Neustart ist es dieselbe Seite; ein anderes Ziel legt seine eigene an", () => {
    const persistence = new MemoryPersistence([]), id = start(open(persistence), "decision"), again = open(persistence);
    expect(start(again, "decision")).toBe(id);
    expect(start(again, "day")).not.toBe(id);
    expect(tasks(again)).toHaveLength(2);
  });

  it("endgültig gelöscht entsteht die Seite neu, ohne Frage", () => {
    const store = open(), id = start(store, "day");
    trashPages(store, [id]);
    deleteForever(store, [id]);
    const fresh = start(store, "day");
    expect(fresh).not.toBe(id);
    expect(goalPages(store, "day").map((b) => b.id)).toEqual([fresh]);
  });

  it("liegt eine Kopie daneben, öffnet sich die ältere, die nicht im Papierkorb liegt", () => {
    const store = open(), id = start(store, "day");
    trashPages(store, [id]);
    store.transact("Copy", (tx) => tx.put({ kind: "block", data: { ...store.blocks.get(id)!, id: "00000000-0000-4000-8000-000000000001", trashedAt: undefined, createdAt: store.now() + 5 } }));
    expect(start(store, "day")).toBe("00000000-0000-4000-8000-000000000001");
    restorePages(store, [id]);
    expect(start(store, "day")).toBe(id);
  });
});

describe("die Seite liegt im Papierkorb", () => {
  /** Bearbeitete Seite im Papierkorb. */
  const trashed = (persistence = new MemoryPersistence([])) => {
    const store = open(persistence), id = start(store, "day"), todo = lines(store, id).find((b) => b.type === "todo")!;
    store.transact("Edit", (tx) => {
      tx.update(todo.id, (b) => { b.text = "Bleibt"; });
      tx.update(id, (b) => { b.text = "Mein Dienstag"; });
    });
    trashPages(store, [id]);
    return { store, id, todo: todo.id };
  };

  it("die Antwort nennt ihren Titel, und nichts ändert sich, auch nicht nach einem Neustart", () => {
    const persistence = new MemoryPersistence([]), { store, id } = trashed(persistence);
    for (const s of [store, store, open(persistence)]) {
      expect(startGoal(s, "day")).toEqual({ trashed: "Mein Dienstag" });
      expect(s.blocks.get(id)!.trashedAt).toBeDefined();
      expect([goalPages(s, "day").length, tasks(s).length]).toEqual([1, 1]);
    }
  });

  it("zurückholen: dieselbe Seite mit ihrem Inhalt, keine zweite Aufgabe", () => {
    const { store, id, todo } = trashed();
    expect(start(store, "day", "restore")).toBe(id);
    expect(store.blocks.get(id)!.trashedAt).toBeUndefined();
    expect(plainText(store.blocks.get(todo)!.text)).toBe("Bleibt");
    expect([goalPages(store, "day").length, tasks(store).length]).toEqual([1, 1]);
  });

  it("neu anfangen: eigene Seite und Aufgabe, die alte bleibt unberührt im Papierkorb", () => {
    const { store, id, todo } = trashed(), fresh = start(store, "day", "fresh");
    expect(fresh).not.toBe(id);
    expect(store.blocks.get(id)).toMatchObject({ text: "Mein Dienstag", trashedAt: expect.anything() as unknown });
    expect(store.blocks.get(todo)!.text).toBe("Bleibt");
    expect(tasks(store)).toHaveLength(2);
    // Danach ist die neue Seite die des Ziels, ohne weitere Frage.
    expect(start(store, "day")).toBe(fresh);
  });

  it.each<[TrashedGoal, TrashedGoal]>([["fresh", "fresh"], ["fresh", "restore"], ["restore", "fresh"], ["restore", "restore"]])(
    "zwei Fenster entscheiden nacheinander (%s, dann %s): das erste gilt, nichts entsteht doppelt", (first, second) => {
      const { store } = trashed(), id = start(store, "day", first), pages = goalPages(store, "day").length, rows = tasks(store).length;
      expect(start(store, "day", second)).toBe(id);
      expect([goalPages(store, "day").length, tasks(store).length]).toEqual([pages, rows]);
    });

  it("ist sie inzwischen endgültig gelöscht, sagt Zurückholen das und legt nichts an", () => {
    const { store, id } = trashed();
    deleteForever(store, [id]);
    expect(() => startGoal(store, "day", "restore")).toThrow("That page is no longer in the Trash.");
    expect(goalPages(store, "day")).toHaveLength(0);
    start(store, "day", "fresh");
    expect(goalPages(store, "day")).toHaveLength(1);
  });

  it("nur lesen: keine Frage, deren Antwort nichts bewirken kann", () => {
    const { store } = trashed();
    vi.spyOn(store, "isReadOnly", "get").mockReturnValue(true);
    expect(() => startGoal(store, "day")).toThrow("This workspace is read-only.");
  });
});

describe("die Aufgabe einem Agenten geben", () => {
  const assign = (store: WorkspaceStore, rowID: string, note: string): Exclude<DelegateResult, { status: "rejected" }> => {
    const r = delegateTask(store, new AgentStore(store), { to: { agentID: MAIN_AGENT_ID }, text: note, rowID });
    if (r.status === "rejected") throw new Error(r.message);
    return r;
  };

  it.each(goalIDs)("%s: der Auftrag nennt Seite, Quelle, fehlenden Zugang und nächsten Schritt; Lesen ändert nichts", (goal) => {
    const store = open(), pageID = start(store, goal), row = tasks(store)[0]!, before = JSON.stringify(row);
    const order = goalOrder(store, row.id)!;
    expect(order).toMatchObject({ pageID, pageTitle: plainText(store.blocks.get(pageID)!.text) });
    for (const part of [`"${order.pageTitle}" (page id ${pageID})`, "Do not contact anyone", ...GOAL_RESULT_LINES.map((l) => `"${l.label}:"`)]) expect(order.note).toContain(part);
    expect(order.note).not.toMatch(/[–—]/);
    expect(order.brief.startsWith(plainText(row.text))).toBe(true);
    expect(JSON.stringify(store.blocks.get(row.id))).toBe(before);
    expect(new AgentStore(store).runs()).toHaveLength(0);
  });

  it("die Vorschau ist der Text, den der Lauf bekommt; dazu kommt nur, wer zuständig ist", () => {
    const store = open();
    start(store, "day");
    const row = tasks(store)[0]!.id, order = goalOrder(store, row)!, { run } = assign(store, row, order.note);
    // Zuweisen trägt den Agenten zuerst ein, deshalb steht er in den Feldern des Auftrags.
    const fields = (text: string) => text.split("\n\n")[1]!.split(" · ");
    expect(fields(run.data.instructions ?? "").filter((f) => !f.startsWith("Assignee: "))).toEqual(fields(order.brief));
    const rest = (text: string) => text.split("\n\n").filter((_, i) => i !== 1);
    expect(rest(run.data.instructions ?? "")).toEqual(rest(order.brief));
  });

  it("noch einmal, nach einem Neustart und nach einem Fehler bleibt es bei einem Lauf", () => {
    const persistence = new MemoryPersistence([]), store = open(persistence);
    start(store, "notes");
    const row = tasks(store)[0]!.id, note = goalOrder(store, row)!.note, first = assign(store, row, note);
    expect(first.status).toBe("assigned");
    expect(assign(store, row, note)).toMatchObject({ status: "duplicate", run: { id: first.run.id } });
    const again = open(persistence);
    expect(assign(again, row, note)).toMatchObject({ status: "duplicate", run: { id: first.run.id } });
    new AgentStore(again).updateRun(first.run.id, { status: "failed", result: "No model" });
    expect(assign(again, row, note)).toMatchObject({ status: "duplicate", run: { id: first.run.id } });
    expect(new AgentStore(again).runs().filter((r) => r.data.taskRowID === row)).toHaveLength(1);
  });

  it("gewöhnliche Aufgaben und Ziele ohne ihre Seite bekommen kein Angebot", () => {
    const store = open(), id = start(store, "decision"), row = tasks(store)[0]!.id;
    expect(goalOrder(store, id)).toBeUndefined();
    expect(goalOrder(store, "00000000-0000-4000-8000-00000000000f")).toBeUndefined();
    trashPages(store, [id]);
    expect(goalOrder(store, row)).toBeUndefined();
    restorePages(store, [id]);
    expect(goalOrder(store, row)).toBeDefined();
    trashPages(store, [id]);
    deleteForever(store, [id]);
    expect(goalOrder(store, row)).toBeUndefined();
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
    start(store, "day");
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
    const store = open(), id = start(store, "day");
    vi.spyOn(store, "isReadOnly", "get").mockReturnValue(true);
    expect(start(store, "day")).toBe(id);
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
    start(store, goal);
    expect([goalPages(store, goal).length, tasks(store).length]).toEqual([1, 1]);
  }
});
