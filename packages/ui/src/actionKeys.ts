// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die gemeinsame Belegung (24.12.2026; Elijá: „die Tastaturbedienung deutlich einheitlicher … Agents, Tasks, People,
// Inbox, allem Möglichen“): dieselbe Handlung hat in jedem Bereich dieselbe Taste. Diese Liste ist die eine Stelle
// dafür. Knöpfe nehmen ihre Taste von hier (`keys={ACTION_KEYS.assign}`), das Register (apps/web/src/shell/keymap.ts)
// nennt sie, und keymap.test.ts lässt keinen Bereich eine dieser Tasten für etwas anderes nehmen.
// Eigene Tasten eines Bereichs (M = Mail schreiben, R = erneut versuchen …) sind erlaubt, solange sie hier nicht stehen.
export const ACTION_KEYS = {
  /** Anlegen: „New task“, „New person“, „Upload files“ – die Hauptaktion im Kopf. */
  create: "N",
  /** Erledigt oder archiviert: aus der Liste nehmen, mit Undo. */
  done: "E",
  /** Das zuletzt Erledigte zurücknehmen (auch ⌘Z). */
  undo: "Z",
  /** Einem Agenten, Squad oder Menschen geben. */
  assign: "A",
  select: "X",
  selectRange: "Shift+X",
  selectAll: "Mod+A",
  /** Im offenen Bereich suchen (auch ⌘F). */
  search: "/",
  remove: "Backspace",
  /** Umbenennen oder bearbeiten, was gewählt oder offen ist. */
  edit: "F2",
  more: ".",
  ask: "I",
  idea: "Q",
  /** Freigabe eines Agenten beantworten. */
  allow: "Y",
  allowAlways: "Shift+Y",
  deny: "D",
} as const;

export type ActionID = keyof typeof ACTION_KEYS;

/** Tasten, die in keinem Bereich etwas anderes heißen dürfen. D (ablehnen) gilt nur an einer Freigabe und bleibt frei. */
export const RESERVED_ACTIONS: readonly ActionID[] = ["create", "done", "undo", "assign", "select", "selectRange", "selectAll", "search", "remove", "edit", "more", "ask", "idea"];
