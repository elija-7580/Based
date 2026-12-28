// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Was unter einer Antwort über eine Memory steht, am Rechner und in der iPhone-App gleich.
import type { PendingMemory } from "@based/brain";

/** Von selbst gemerkt und noch da: das lässt sich zurücknehmen. */
export const undoable = (m: PendingMemory): boolean => m.auto === true && m.state === "saved";

/** Was aus einer Memory wurde. Von selbst Gemerktes steht mit seinem Inhalt da: nur so sieht man, ob es stimmt. */
export function memoryLine(m: PendingMemory): string {
  if (m.state === "undone") return `Forgotten: ${m.suggestion.title}`;
  if (m.state === "dismissed") return `Not saved: ${m.suggestion.title}`;
  if (!m.auto) return `Saved to memories: ${m.suggestion.title}`;
  return `${m.replacedID ? "Updated memory" : "Remembered"}: ${m.suggestion.body}`;
}
