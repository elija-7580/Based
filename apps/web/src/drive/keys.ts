// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Tasten im Drive. Regel der Hülle (11. 12. 2026): j/k bzw. ↓/↑, Enter, e, x, Esc gelten in jeder Liste gleich;
// g + Buchstabe, c, / und s + Taste gehören der Hülle und werden hier nicht belegt. Die eigenen Tasten des
// Bereichs stehen im Register (shell/keymap.ts, Abschnitt „Drive“).

import { ownsPlainKeys } from "../shell/goKeys.js";

/** Wahr, wenn eine einfache Taste dem Drive gehört: nicht beim Tippen, nicht in Menü oder Dialog (Regel der Hülle). */
export function driveKeyFree(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.isComposing || ownsPlainKeys(e.target)) return false;
  // Ein offenes Based-Menü oder ein Dialog behält seine Tasten, auch wenn der Fokus noch in der Liste steht.
  return ![...document.querySelectorAll<HTMLElement>(".nf-menu, [role='dialog']")].some((el) => el.checkVisibility?.() ?? el.offsetParent !== null);
}
