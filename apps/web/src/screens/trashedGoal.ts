// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// #1048: Die Seite zu einem Ziel liegt im Papierkorb. Dieselbe Frage im Einstieg (WelcomeGoals.tsx, auch in der iPhone-
// und Android-App) und aus der Suche (shell/TrashedGoal.tsx). Ohne Antwort geschieht nichts.
import type { TrashedGoal } from "../worker/firstGoalList.js";

/** So viel vom Titel steht in der Frage; der Titel einer Seite kann beliebig lang sein. */
const TITLE_MAX = 60;

export const TRASHED_TITLE = "This page is in the Trash";

export function trashedText(title: string): string {
  const letters = [...title];
  return `“${letters.length > TITLE_MAX ? letters.slice(0, TITLE_MAX).join("").trimEnd() + "…" : title}” is still there. Nothing has changed yet.`;
}

export const TRASHED_WAYS: readonly { readonly id: TrashedGoal; readonly title: string; readonly detail: string }[] = [
  { id: "restore", title: "Restore it", detail: "The page comes back the way you left it." },
  { id: "fresh", title: "Start a new one", detail: "You get a new page and a new task. The old page stays in the Trash." },
];
