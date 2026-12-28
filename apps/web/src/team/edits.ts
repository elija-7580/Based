// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Formular bleibt offen, während derselbe Agent, Squad, Plan oder dieselbe Routine woanders geändert wird (Astra
// Runde 2, E5-004, E5-009, E5-010). Gespeichert wird nur, was hier geändert wurde. Ist dieselbe Angabe auch woanders
// anders geworden, sagt das erste „Save“ das; das zweite behält die eigene Fassung.
import { useCallback, useRef } from "react";

export type Fields<K extends string> = Readonly<Record<K, unknown>>;
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** `changed`: hier geändert. `clashes`: hier und woanders, und zwar verschieden. Die Schlüssel sind die Beschriftungen. */
export function compareEdit<K extends string>(start: Fields<K>, mine: Fields<K>, latest: Fields<K>): { changed: K[]; clashes: K[] } {
  const changed = (Object.keys(start) as K[]).filter((k) => !same(start[k], mine[k]));
  return { changed, clashes: changed.filter((k) => !same(start[k], latest[k]) && !same(mine[k], latest[k])) };
}

export const clashText = (labels: readonly string[]) =>
  `Also changed elsewhere: ${labels.join(", ")}. Save again to keep your version, or cancel to keep the other one.`;

/** Meldung beim ersten „Save“ mit Überschneidung; steht woanders noch dasselbe, lässt das zweite sie gelten. */
export function useClash() {
  const agreed = useRef("");
  return useCallback((labels: readonly string[], latest: unknown): string | undefined => {
    if (!labels.length) return undefined;
    const seen = JSON.stringify([labels, latest]);
    if (agreed.current === seen) return undefined;
    agreed.current = seen;
    return clashText(labels);
  }, []);
}
