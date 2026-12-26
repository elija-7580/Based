// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// „Reset sidebar“ (Einstellungen und Kontextmenü der Leiste): Reihenfolge, Ausgeblendetes und Größen wie am Anfang.
// Der Hinweis mit „Undo“ und ⌘Z bringen die eigene Anordnung ganz zurück.
import { currentLayout, updateLayout, type LayoutOptions } from "./layoutOptions.js";
import { offerUndo } from "./pageUndo.js";
import { sidebarNavPrefs } from "./storage.js";

type Look = Pick<LayoutOptions, "actions" | "create" | "railLabels">;
const START: { nav: unknown; look: Look } = { nav: { pinned: [], hidden: [] }, look: { actions: "regular", create: true, railLabels: false } };

const now = () => {
  const { actions, create, railLabels } = currentLayout();
  return { nav: sidebarNavPrefs.get(), look: { actions, create, railLabels } };
};
const apply = ({ nav, look }: typeof START) => { sidebarNavPrefs.set(nav); updateLayout(look); };

export function resetSidebar(): void {
  const before = now();
  apply(START);
  const reset = JSON.stringify(now());
  offerUndo("Sidebar reset", async () => apply({ nav: before.nav ?? START.nav, look: before.look }), {
    redo: async () => apply(START),
    // Hat inzwischen jemand neu angeordnet, bleibt das stehen.
    valid: () => JSON.stringify(now()) === reset,
  });
}
