// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Welche Datenbank im Fenster ⌘Z nimmt: die mit dem Fokus. Steht er außerhalb (nichts fokussiert, Menü, Seitenrand), die
// in dem fokussierten Bereich, sonst die zuletzt benutzte, sonst die erste. Vorher nahm immer die zuerst gezeigte die
// Taste und drehte in der geteilten Ansicht die falsche Seite zurück.

const roots = new Set<HTMLElement>();
let recent: HTMLElement | undefined;

/** Eine Datenbank mit eigenem Undo anmelden (nicht schreibgeschützt). Antwort: abmelden. */
export function joinUndo(root: HTMLElement): () => void {
  const use = () => { recent = root; };
  roots.add(root);
  root.addEventListener("pointerdown", use, true);
  root.addEventListener("focusin", use, true);
  return () => {
    roots.delete(root);
    if (recent === root) recent = undefined;
    root.removeEventListener("pointerdown", use, true);
    root.removeEventListener("focusin", use, true);
  };
}

const shown = (el: HTMLElement) => el.checkVisibility?.() !== false;

export function undoOwner(target: EventTarget | null): HTMLElement | undefined {
  const at = target instanceof Element ? target : undefined;
  const inside = at?.closest<HTMLElement>(".dbui-root");
  // Schreibgeschützt: nicht angemeldet, also niemand.
  if (inside) return roots.has(inside) ? inside : undefined;
  const live = [...roots].filter(shown);
  const pick = (of: HTMLElement[]) => of.find((el) => el === recent) ?? of[0];
  return (at ? pick(live.filter((el) => at.contains(el))) : undefined) ?? pick(live);
}
