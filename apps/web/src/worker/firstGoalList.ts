// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ziele für die erste echte Aufgabe (#1048): höchstens drei, für alle Wege (Personal, Freelancer or founder, Team)
// gleich. Nur die Liste zur Auswahl, damit der Start nichts nachlädt; angelegt wird in firstGoals.ts (Store-Worker).

export type FirstGoalID = "day" | "notes" | "decision";

export interface FirstGoal {
  readonly id: FirstGoalID;
  readonly title: string;
  readonly description: string;
  /** Symbolname (icons.tsx), kein Emoji. */
  readonly icon: string;
}

/** Was mit der Seite geschehen soll, die zu diesem Ziel im Papierkorb liegt: zurückholen oder liegen lassen und neu anfangen. */
export type TrashedGoal = "restore" | "fresh";

/** Antwort auf ein Ziel: die Seite zum Öffnen, oder der Titel der Seite im Papierkorb. Dann ist noch nichts geschehen. */
export type GoalAnswer = { readonly page: string } | { readonly trashed: string };

/** Was ein Agent zur Aufgabe eines Ziels bekäme (#1048). Nur gelesen, zugewiesen ist damit nichts. */
export interface GoalOrder {
  readonly pageID: string;
  readonly pageTitle: string;
  /** Die Anweisung, die beim Zuweisen mitgeht. */
  readonly note: string;
  /** Der ganze Text an den Agenten: Aufgabe samt Feldern und Notizen, danach die Anweisung. */
  readonly brief: string;
}

/** Name des Angebots an der Aufgabe, im Web und als Zeile auf dem Telefon (tasks/GoalAgent.tsx). */
export const GOAL_AGENT_TITLE = "Try it with an agent";

/** Eine Zeile, mit der die Antwort des Agenten enden soll, und wie sie heißt, wenn sie fehlt. */
export interface GoalResultLine {
  readonly label: string;
  readonly missing: string;
}

/** Quelle, fehlender Zugang und nächster Schritt: der Auftrag verlangt sie, die Aufgabe prüft sie (tasks/goalAgentRun.ts). */
export const GOAL_RESULT_LINES: readonly GoalResultLine[] = [
  { label: "Source", missing: "its source" },
  { label: "No access", missing: "what it could not see" },
  { label: "Next step", missing: "a next step" },
];

export const FIRST_GOALS: readonly FirstGoal[] = [
  { id: "day", title: "Plan my day", description: "A short list for today, with one task due today.", icon: "calendar" },
  { id: "notes", title: "Turn a note into tasks", description: "A call note and the to-dos it contains.", icon: "edit" },
  { id: "decision", title: "Prepare a decision", description: "Three offers side by side and what to check.", icon: "outline" },
];
