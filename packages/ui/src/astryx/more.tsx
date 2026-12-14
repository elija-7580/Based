// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Gekürzte Liste mit „Show all N“ an derselben Stelle (docs/design/elements.md, Abschnitt 4; Audit A-R5, 14.12.2026).
// Vorher schnitten Projekt, Graph und andere Abschnitte nach 8 oder 12 Einträgen ab, ohne Weg zum Rest.
import { Button } from "@astryxdesign/core/Button";
import { useState, type ReactNode } from "react";

export interface BasedShowMoreState<T> {
  /** Was gerade gezeigt wird. */
  shown: readonly T[];
  /** Knopf „Show all N“ / „Show fewer“ – `null`, wenn nichts gekürzt ist. */
  toggle: ReactNode;
}

/** Erste `limit` Einträge; der Knopf klappt den Rest an derselben Stelle auf (ghost, `sm` nur in database-ui). */
export function useBasedShowMore<T>(items: readonly T[], limit: number, noun = "items"): BasedShowMoreState<T> {
  const [all, setAll] = useState(false);
  if (items.length <= limit) return { shown: items, toggle: null };
  return {
    shown: all ? items : items.slice(0, limit),
    toggle: <Button label={all ? "Show fewer" : `Show all ${items.length} ${noun}`} variant="ghost" onClick={() => setAll((v) => !v)} aria-expanded={all} />,
  };
}

/** Dasselbe als Baustein (wo ein Hook nicht passt, z. B. nach frühem `return`): `children` zeichnet die Einträge. */
export function BasedShowMore<T>({ items, limit, noun, children }: { items: readonly T[]; limit: number; noun?: string; children: (shown: readonly T[]) => ReactNode }) {
  const { shown, toggle } = useBasedShowMore(items, limit, noun);
  return <>{children(shown)}{toggle}</>;
}
