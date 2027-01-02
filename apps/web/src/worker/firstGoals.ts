// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die erste echte Aufgabe (#1048): ein Ziel legt eine Arbeitsseite mit gekennzeichneten Beispielen und genau eine
// Aufgabe im Bereich Tasks an, beide miteinander verlinkt. Alles entsteht auf diesem Gerät: keine KI, kein Konto, kein
// Netz. Nichts ist abgehakt, und die Seite sagt, was benutzt wurde, was fehlt und was als Nächstes kommt.
//
// Keine doppelte Aktion: Die Seite trägt `props.starterGoal` (additiv, docs/data-format.md). Gibt es sie schon, kommt sie
// unverändert zurück, auch mit Änderungen und erledigter Aufgabe; aus dem Papierkorb wird sie zurückgeholt. Seite und
// Aufgabe entstehen in einem Schritt: scheitert einer, bleibt nichts Halbes liegen.
import { createTask, writableTracker } from "@based/brain";
import {
  insertPage, isTrashed, keysBetween, localDay, makeBlock, makeRecordID, restorePages,
  type Block, type RichText, type WorkspaceStore,
} from "@based/core";
import { FIRST_GOALS, type FirstGoalID } from "./firstGoalList.js";

type Line = readonly [type: string, text: RichText];

interface GoalContent {
  /** Titel der Seite. */
  readonly page: string;
  /** Titel der Aufgabe im Bereich Tasks. */
  readonly task: string;
  readonly lines: readonly Line[];
  /** Was fehlt, weil kein Konto verbunden ist. */
  readonly missing: string;
  /** Was mit der Seite zu tun ist; steht hinter dem Link auf die Aufgabe. */
  readonly next: string;
}

const READ_ONLY = "This workspace is read-only.";
const EXAMPLE = "Example page. The entries are made up. Change them, or delete the page when you’re done.";

const CONTENT: Readonly<Record<FirstGoalID, GoalContent>> = {
  day: {
    page: "Plan my day",
    task: "Plan today with my own entries",
    lines: [
      ["heading2", "On the list"],
      ["todo", "Answer the two messages that can’t wait"],
      ["todo", "Write the first draft of the offer, 45 minutes"],
      ["todo", "Call the print shop about the delivery date"],
      ["todo", "Move everything else to tomorrow"],
    ],
    missing: "Not used: your calendar and mail. Connect them in Connections to plan around real appointments.",
    next: " is in Tasks, due today. Replace the examples with your own day, then mark it done.",
  },
  notes: {
    page: "Tasks from a note",
    task: "Check the to-dos against the note",
    lines: [
      ["heading2", "The note"],
      ["quote", "Call with the print shop: The flyers can be ready on Friday if the final file arrives by Wednesday. They need the delivery address. 500 more copies would change the price, they will send a new quote."],
      ["heading2", "To-dos in it"],
      ["todo", "Send the final file by Wednesday"],
      ["todo", "Send the delivery address"],
      ["todo", "Decide on 500 more copies when the new quote is here"],
    ],
    missing: "Not used: your own notes and mail. Paste a note of yours over the example to work with it.",
    next: " is in Tasks, due today. Compare the to-dos with the note, correct them, then mark it done.",
  },
  decision: {
    page: "Prepare a decision",
    task: "Compare the three offers",
    lines: [
      ["heading2", "The question"],
      ["text", "Which print shop gets the order for 1,000 flyers?"],
      ["heading2", "Offers"],
      ["bulletedList", "Offer A: lowest price, ready in ten days"],
      ["bulletedList", "Offer B: ready in three days, costs a third more"],
      ["bulletedList", "Offer C: recycled paper, delivery costs still missing"],
      ["heading2", "Check before you decide"],
      ["todo", "Ask for the missing delivery costs of offer C"],
      ["todo", "Decide which date you really need"],
      ["todo", "Write down the choice and the reason"],
    ],
    missing: "Not used: the web, your files and mail. Nothing was looked up, so add where each number comes from.",
    next: " is in Tasks, due today. Replace the offers with your own, then mark it done.",
  },
};

/** Text mit einem Verweis auf eine Seite oder Zeile darin. */
const withLink = (before: string, id: string, title: string, after: string): RichText => [
  ...(before ? [{ t: before, m: {} }] : []),
  { t: title, m: {}, mention: { page: { _0: id } } },
  ...(after ? [{ t: after, m: {} }] : []),
];

/** Seiten dieses Ziels, älteste zuerst; ohne Inhalte zu laden. */
function goalPages(store: WorkspaceStore, goal: FirstGoalID): Block[] {
  return [...store.skeletonBlocks()]
    .filter((b) => b.type === "page" && b.props?.starterGoal === goal)
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
}

function putLines(store: WorkspaceStore, parent: string, lines: readonly Line[]): void {
  const keys = keysBetween(lines.length, undefined, undefined);
  const now = store.now();
  store.transact("First task", (tx) => lines.forEach(([type, text], i) => {
    tx.put({ kind: "block", data: makeBlock({ id: makeRecordID(), type, parent: "b:" + parent, sk: keys[i]!, text }, now) });
  }));
}

/**
 * Arbeitsseite und Aufgabe zu einem Ziel; Antwort: ID der Seite. Wirft mit einem Satz für die Oberfläche, wenn nichts
 * angelegt werden kann (nur lesen, Tasks gesperrt oder im Papierkorb); dann ist auch nichts entstanden.
 */
export function startGoal(store: WorkspaceStore, goal: FirstGoalID): string {
  if (!FIRST_GOALS.some((g) => g.id === goal)) throw new Error("This example no longer exists.");
  const pages = goalPages(store, goal);
  const live = pages.find((p) => !isTrashed(store, p.id));
  if (live) return live.id;
  if (store.isReadOnly) throw new Error(READ_ONLY);
  const trashed = pages.find((p) => p.trashedAt !== undefined);
  if (trashed) {
    restorePages(store, [trashed.id]);
    return trashed.id;
  }

  // Den Tracker vorher anlegen: nur außerhalb des Schritts bekommt er seinen alten Stempel (database-tasks.ts) und kann
  // auf anderen Geräten nichts überschreiben.
  const tracker = writableTracker(store);
  if ("message" in tracker) throw new Error(tracker.message);

  const content = CONTENT[goal];
  const taskID = makeRecordID();
  return store.atomic("First task", () => {
    const pageID = store.transact("First task", (tx) => {
      const id = insertPage(store, tx, { title: content.page });
      tx.update(id, (b) => { b.props = { ...b.props, starterGoal: goal }; });
      return id;
    });
    putLines(store, pageID, [
      ["text", EXAMPLE],
      ...content.lines,
      ["heading2", "What this is based on"],
      ["bulletedList", "Used: only the examples on this page. No AI was used and nothing was sent."],
      ["bulletedList", content.missing],
      ["heading2", "Next step"],
      ["text", withLink("", taskID, content.task, content.next)],
    ]);
    const made = createTask(store, { id: taskID, title: content.task, due: localDay(store.now()) });
    if (!made.ok) throw new Error(made.message);
    putLines(store, taskID, [["text", withLink("The list is on ", pageID, content.page, ".")]]);
    return pageID;
  }, { undoable: false });
}
