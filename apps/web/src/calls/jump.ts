// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Suche oder Aufgabe: die Call-Seite holt die Fundstelle beim Öffnen einmal ab.
export type CallJump = number | { taskID: string; sourceExpected?: boolean };
let pending: { id: string; target: CallJump } | undefined;

export function setJump(id: string, target: CallJump) {
  pending = { id, target };
}

export function takeJump(id: string): CallJump | undefined {
  if (pending?.id !== id) return undefined;
  const s = pending.target;
  pending = undefined;
  return s;
}
