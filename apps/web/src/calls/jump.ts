// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Sprung aus der Suche: die Liste merkt die Fundstelle, die Call-Seite holt sie beim Öffnen einmal ab.
let pending: { id: string; seconds: number } | undefined;

export function setJump(id: string, seconds: number) {
  pending = { id, seconds };
}

export function takeJump(id: string): number | undefined {
  if (pending?.id !== id) return undefined;
  const s = pending.seconds;
  pending = undefined;
  return s;
}
