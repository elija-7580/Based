// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { openOverlay } from "@based/ui/native";

const hasMenu = () => openOverlay(document, "[role=menu], [role=alertdialog], .composer [role=listbox], .bx2-menu[role=listbox], [data-key-layer], .nf-layer");

// Browser history returns asynchronously. Keep the action on the actual dialog,
// independent of where WebKit restores focus after the New menu closes.
const dismiss = new WeakMap<Element, () => void>();

export function emptyNoteBack(close: () => void) {
  return (anchor: HTMLElement | null) => {
    const dialog = anchor?.closest("dialog");
    if (!dialog) return;
    dismiss.set(dialog, close);
    return () => { if (dismiss.get(dialog) === close) dismiss.delete(dialog); };
  };
}

export function noteBackStep(overlay: Element, later: (fn: () => void) => void) {
  if (!dismiss.has(overlay) || hasMenu()) return;
  const opening = !overlay.matches("dialog[open]");
  if (document.querySelectorAll("dialog[open]").length !== (opening ? 0 : 1)) return;
  // A visible dialog may still be waiting for showModal(). Sending Escape to
  // the old trigger in this window can consume Back before the note gets focus.
  const closeWhenOpen = (tries: number) => {
    if (!overlay.isConnected || !dismiss.has(overlay) || hasMenu()) return;
    const count = document.querySelectorAll("dialog[open]").length;
    if (!overlay.matches("dialog[open]")) {
      if (count === 0 && tries > 0) later(() => closeWhenOpen(tries - 1));
      return;
    }
    if (count !== 1 || overlay.querySelector("textarea")?.value !== "") return;
    dismiss.get(overlay)?.();
  };
  return { close: () => closeWhenOpen(opening ? 4 : 0) };
}
