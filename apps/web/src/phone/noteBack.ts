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

export function noteBackStep(overlay: Element) {
  if (!dismiss.has(overlay) || hasMenu() || document.querySelectorAll("dialog[open]").length !== 1) return;
  return {
    close() {
      // Do not close a replacement, a draft edited during traversal or a dialog under a new menu.
      if (!overlay.isConnected || !overlay.matches("dialog[open]")) return;
      if (document.querySelectorAll("dialog[open]").length !== 1) return;
      if (overlay.querySelector("textarea")?.value !== "") return;
      if (hasMenu()) return;
      dismiss.get(overlay)?.();
    },
  };
}
