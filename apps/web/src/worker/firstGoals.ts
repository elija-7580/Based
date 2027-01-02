// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die erste echte Aufgabe (#1048): ein Ziel legt eine Arbeitsseite mit gekennzeichneten Beispielen und genau eine
// Aufgabe im Bereich Tasks an, beide miteinander verlinkt. Alles entsteht auf diesem Gerät: keine KI, kein Konto, kein
// Netz. Nichts ist abgehakt, und die Seite sagt, was benutzt wurde, was fehlt und was als Nächstes kommt.
//
// Keine doppelte Aktion: Die Seite trägt `props.starterGoal` (additiv, docs/data-format.md). Gibt es sie schon, kommt sie
// unverändert zurück, auch mit Änderungen und erledigter Aufgabe. Liegt sie im Papierkorb, entscheidet der Mensch:
// zurückholen oder neu anfangen. Seite und Aufgabe entstehen in einem Schritt: scheitert einer, bleibt nichts Halbes
// liegen.
//
// Die Aufgabe trägt `props.starterPage` (ID der Seite). Daran erkennt die Aufgabe, dass ein Agent sie mit den Beispielen
// der Seite erledigen kann (tasks/GoalAgent.tsx). `goalOrder` liest dafür nur vor, was er bekäme; zugewiesen wird über
// den gewöhnlichen Weg (agents/delegate.ts).
import { briefText, createTask, taskRowBrief, taskRowDatabase, writableTracker } from "@based/brain";
import {
  insertPage, isTrashed, keysBetween, localDay, makeBlock, makeRecordID, plainText, restorePages,
  type Block, type RichText, type WorkspaceStore,
} from "@based/core";
import { FIRST_GOALS, type FirstGoalID, type GoalAnswer, type GoalOrder, type TrashedGoal } from "./firstGoalList.js";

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
  /** Was ein Agent mit der Seite tun soll, wenn man ihm die Aufgabe gibt. */
  readonly order: string;
}

const READ_ONLY = "This workspace is read-only.";
const NOT_IN_TRASH = "That page is no longer in the Trash. Start a new one instead.";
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
    order: "Put the entries on the list in a sensible order for today and give each one a start time. Say which entry you would move to tomorrow, and why.",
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
    order: "Compare the to-dos with the note. List what is missing, wrong or unclear, each with the words from the note it is based on.",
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
    order: "Compare the offers in a short table with price, time and what is missing. Say what to ask before choosing. Leave the choice to me.",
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
 * Arbeitsseite und Aufgabe zu einem Ziel. Eine Seite außerhalb des Papierkorbs hat immer Vorrang, auch wenn `trashed`
 * gesetzt ist: hat ein zweites Fenster inzwischen entschieden, entsteht nichts doppelt. Liegt die Seite im Papierkorb
 * und fehlt `trashed`, geschieht nichts, und die Antwort nennt ihren Titel. Wirft mit einem Satz für die Oberfläche,
 * wenn nichts angelegt werden kann (nur lesen, Tasks gesperrt oder im Papierkorb); dann ist auch nichts entstanden.
 */
export function startGoal(store: WorkspaceStore, goal: FirstGoalID, trashed?: TrashedGoal): GoalAnswer {
  if (!FIRST_GOALS.some((g) => g.id === goal)) throw new Error("This example no longer exists.");
  const pages = goalPages(store, goal);
  const live = pages.find((p) => !isTrashed(store, p.id));
  if (live) return { page: live.id };
  if (store.isReadOnly) throw new Error(READ_ONLY);
  const old = pages.find((p) => p.trashedAt !== undefined);
  if (old && !trashed) return { trashed: plainText(old.text).trim() || "Untitled" };
  if (trashed === "restore") {
    if (!old) throw new Error(NOT_IN_TRASH);
    restorePages(store, [old.id]);
    return { page: old.id };
  }
  return { page: createGoal(store, goal) };
}

/** Seite und Aufgabe anlegen, beide verlinkt; Antwort: ID der Seite. */
function createGoal(store: WorkspaceStore, goal: FirstGoalID): string {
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
      ["bulletedList", "Used: only the examples on this page. It was made on this device, without AI."],
      ["bulletedList", content.missing],
      ["heading2", "Next step"],
      ["text", withLink("", taskID, content.task, content.next)],
    ]);
    const made = createTask(store, { id: taskID, title: content.task, due: localDay(store.now()) });
    if (!made.ok) throw new Error(made.message);
    store.transact("First task", (tx) => tx.update(taskID, (b) => { b.props = { ...b.props, starterPage: pageID }; }));
    putLines(store, taskID, [["text", withLink("The list is on ", pageID, content.page, ".")]]);
    return pageID;
  }, { undoable: false });
}

/** Gilt für jedes Ziel: nur diese Seite, nichts nach außen, und am Ende Quelle, fehlender Zugang und nächster Schritt. */
const orderText = (order: string, title: string, pageID: string): string => [
  `${order} Work only with the page "${title}" (page id ${pageID}).`,
  "Do not contact anyone, do not change or create pages, and do not mark the task as done.",
  'End with three short lines. "Source:" names the page you read. "No access:" names what you could not see, for example calendar, mail or the web. "Next step:" says what I should check or do.',
].join("\n");

/**
 * Was ein Agent zu dieser Aufgabe bekäme. `undefined`, wenn sie zu keinem Ziel gehört oder ihre Seite fehlt oder im
 * Papierkorb liegt. Liest nur; derselbe Text entsteht beim Zuweisen aus Aufgabe und `note` (agents/delegate.ts).
 */
export function goalOrder(store: WorkspaceStore, rowID: string): GoalOrder | undefined {
  const row = store.blocks.get(rowID);
  const pageID: unknown = row?.props?.starterPage;
  if (!row || typeof pageID !== "string" || isTrashed(store, pageID)) return undefined;
  const page = store.blocks.get(pageID);
  const goal = FIRST_GOALS.find((g) => g.id === page?.props?.starterGoal);
  const db = taskRowDatabase(store, row);
  if (!page || !goal || !db) return undefined;
  const pageTitle = plainText(page.text).trim() || "Untitled";
  const note = orderText(CONTENT[goal.id].order, pageTitle, pageID);
  return { pageID, pageTitle, note, brief: `${briefText(taskRowBrief(store, row, db))}\n\nAlso:\n${note}` };
}
