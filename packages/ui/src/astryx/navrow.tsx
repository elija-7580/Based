// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zeile in der Leiste eines Bereichs (docs/design/elements.md, „Leistenzeile“): Icon 16, Name, rechts eine Zahl.
// Sieht aus wie eine Zeile im Seitenbaum; die gewählte Zeile trägt aria-current. Farben und Maße stehen im CSS der
// App (.nav-row), hier nur Aufbau und Zugänglichkeit.
import type { ReactNode } from "react";

export interface BasedNavRowProps {
  label: string;
  icon?: ReactNode;
  /** Zahl rechts (Ungelesenes, Einträge); 0 und undefined zeigen nichts. */
  count?: number;
  /** Die Zeile, deren Inhalt gerade offen ist. */
  current?: boolean;
  onClick: () => void;
  testID?: string;
}

export function BasedNavRow({ label, icon, count, current = false, onClick, testID }: BasedNavRowProps) {
  return (
    <button type="button" className="tree-row nav-row" aria-current={current ? "page" : undefined} onClick={onClick} {...(testID ? { "data-testid": testID } : {})}>
      {icon ? <span className="nav-row-icon" aria-hidden="true">{icon}</span> : null}
      <span className="nav-row-label">{label}</span>
      {count ? <span className="nav-row-count">{count}</span> : null}
    </button>
  );
}
