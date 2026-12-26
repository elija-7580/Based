// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Zustand des Dialogs „Idea filing“, getrennt vom Dialog: ⌘K und Eingang öffnen ihn, sein Code lädt erst dann.
let shown = false;
const listeners = new Set<() => void>();
const set = (next: boolean) => { if (shown !== next) { shown = next; for (const l of listeners) l(); } };

/** Den Dialog „Idea filing“ von überall öffnen; `IdeaFilingHost` in der Hülle zeigt ihn. */
export const ideaFiling = {
  open: () => set(true),
  close: () => set(false),
  get: () => shown,
  subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
};
