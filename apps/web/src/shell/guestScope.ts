// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was ein Gast-Tab zeigt (Abnahme 22.12.2026). Wer über einen Teilen-Link kommt, sieht nur, was mit ihm geteilt ist:
// die Seite und ihre Unterseiten (und den Papierkorb dieser Seiten, um Gelöschtes zurückzuholen). Keine Bereiche des
// Besitzers, kein Create, keine ⌘K-Befehle und keine Tasten, die dorthin führen.
//
// Eine Stelle, wie shell/beta.ts für den Kanal: `isGuest()` (shell/guest.ts) sagt, ob der Tab ein Gast ist, diese
// Datei, was dann gilt. Die Hülle fragt über hiddenRoute.ts, Seitenleiste und ⌘K über sidebarNav.ts und
// quickCommands.ts, die Tasten über jumpKeys.ts und App.tsx. Rein bis auf den Standardwert `isGuest()`.
import { isGuest } from "./guest.js";
import type { KeyEntry } from "./keymap.js";
import type { Route } from "./router.js";
import type { ShortcutAction } from "./shortcuts.js";

/** Ansichten, die ein Gast öffnen darf. Der Server liefert ihm ohnehin nur die geteilten Seiten. */
const ROUTES: ReadonlySet<Route["name"]> = new Set<Route["name"]>(["page", "trash"]);

/** Darf diese Ansicht in diesem Tab erscheinen? Für Besitzer immer. */
export function guestAllowsRoute(r: Pick<Route, "name">, guest: boolean = isGuest()): boolean {
  return !guest || ROUTES.has(r.name);
}

/** ⌘K-Befehle eines Gastes: nur die Übersicht der Tasten. Seiten findet die Suche selbst. */
const COMMANDS: ReadonlySet<string> = new Set(["shortcuts"]);

/** Darf dieser Befehl (⌘K, Sprung-Taste, Eintrag der Leiste) in diesem Tab erscheinen? Für Besitzer immer. */
export function guestAllowsCommand(id: string, guest: boolean = isGuest()): boolean {
  return !guest || COMMANDS.has(id);
}

/**
 * App-weite Kürzel (shell/shortcuts.ts), die auch im Gast-Tab gelten: suchen, lesen, sich bewegen. Alles, was anlegt
 * oder in einen Bereich führt (⌘N, ⌥⌘N, ⌘,, Sprachnotiz, Problem melden), fehlt.
 */
const SHORTCUTS: ReadonlySet<ShortcutAction["kind"]> = new Set<ShortcutAction["kind"]>([
  "quickFind", "toggleTheme", "newTab", "closeTab", "cycleTab", "tab", "back", "forward", "openParent", "find", "findStep", "shortcuts", "focusSidebar", "home",
]);

export function guestAllowsShortcut(kind: ShortcutAction["kind"], guest: boolean = isGuest()): boolean {
  return !guest || SHORTCUTS.has(kind);
}

/** Einträge des Tastatur-Registers (shell/keymap.ts), die es für Gäste nicht gibt. */
const NO_KEYS: ReadonlySet<string> = new Set(["palette", "newPage", "chat", "settings", "reportProblem", "linkObject", "copyLink", "share", "go.create", "approval.allow", "approval.deny", "voiceNote", "captureIdea",
  // Handlungen in Bereichen, die er nicht hat (Astra, E15-031); Rückgängig bleibt, und die Leiste klappt auch bei ihm.
  "action.create", "action.done", "action.assign", "action.edit", "action.remove", "action.more", "action.ask"]);
/** Wo ein Gast überhaupt Tasten hat: überall, im Seitenbaum, im Text und in einer geteilten Datenbank. */
const NO_SCOPES: ReadonlySet<KeyEntry["scope"]> = new Set<KeyEntry["scope"]>(["area", "list", "graph", "chatSearch", "squadApproval"]);

/** Steht diese Taste in der Übersicht (⇧⌘/) und in der Anzeige beim Halten von ⌘? Für Besitzer immer. */
export function guestAllowsKey(e: Pick<KeyEntry, "id" | "scope">, guest: boolean = isGuest()): boolean {
  if (!guest) return true;
  if (NO_KEYS.has(e.id) || NO_SCOPES.has(e.scope)) return false;
  // „G“ + Buchstabe springt in Bereiche; Suche („/“) und die Übersicht („?“) bleiben.
  return !e.id.startsWith("go.") || e.id === "go.search" || e.id === "go.shortcuts";
}
