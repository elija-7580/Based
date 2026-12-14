// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Nichts Bestimmtes hat den Fokus“: body oder die Hälfte selbst. Die Hülle (arrowNav.ts) fängt den Fokus auf der
// Hälfte auf, wenn das fokussierte Element verschwand (Review 3, H05) – Bereichstasten gelten dort wie auf body.
export function idleFocus(el: Element | null | undefined): boolean {
  if (!el) return true;
  const doc = el.ownerDocument;
  return el === doc.body || el === doc.documentElement || (el instanceof HTMLElement && el.matches("main .panel"));
}
