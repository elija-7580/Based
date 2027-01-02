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

export const FIRST_GOALS: readonly FirstGoal[] = [
  { id: "day", title: "Plan my day", description: "A short list for today, with one task due today.", icon: "calendar" },
  { id: "notes", title: "Turn a note into tasks", description: "A call note and the to-dos it contains.", icon: "edit" },
  { id: "decision", title: "Prepare a decision", description: "Three offers side by side and what to check.", icon: "outline" },
];
