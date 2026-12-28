// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { commandVisible, type Channel } from "./beta.js";
import { guestAllowsCommand, guestAllowsKey } from "./guestScope.js";
import { KEYMAP } from "./keymap.js";
import { AI_NAV, type NavID } from "./sidebarNav.js";

/** A hidden rail shortcut remains searchable. A disabled feature stays out of the jump list. */
export function jumpAvailable(id: string, ai: boolean, channel?: Channel, guest?: boolean) {
  return guestAllowsCommand(id, guest) && (ai || !AI_NAV.has(id as NavID)) && commandVisible(id, channel);
}

/** Funktion hinter den Tasten eines Bereichs, wie bei `commandVisible`. Die Aufnahmen (Meetings) sind ein eigener Bereich, nicht die Notizen dazu. */
const AREA_COMMAND: Readonly<Record<string, string>> = {
  Mail: "mail", Calendar: "calendar", Drive: "drive", Graph: "graph", Tasks: "tasks", Meetings: "calls", People: "customers", Connections: "connections",
  "For you": "foryou", Notifications: "notifications", Whiteboard: "board",
};
const shownHere = (e: { id: string; group: string }, channel?: Channel) => commandVisible(e.id === "captureIdea" || e.id === "home.idea" ? "notifications" : AREA_COMMAND[e.group] ?? "", channel);

/** Die Tasten, die in diesem Tab gelten: ohne AI keine AI-Tasten, im Gast-Tab nur Lesen und Suchen (shell/guestScope.ts). */
export function workspaceKeys(ai: boolean, channel?: Channel, guest?: boolean) {
  // Ob ein Gast die Taste hat, entscheidet guestAllowsKey; danach gilt für alle dieselbe Regel.
  return KEYMAP.filter(e => guestAllowsKey(e, guest) && (e.id.startsWith("go.")
    ? jumpAvailable(e.id.slice(3), ai, channel, false)
    : (ai || !e.ai) && shownHere(e, channel)));
}
