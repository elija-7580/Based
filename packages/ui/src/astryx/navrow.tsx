// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zeile in der Leiste eines Bereichs (docs/design/elements.md, „Leistenzeile“): Icon 16, Name, rechts eine Zahl.
// Sieht aus wie eine Zeile im Seitenbaum; die gewählte Zeile trägt aria-current. Farben und Maße stehen im CSS der
// App (.nav-row), hier nur Aufbau und Zugänglichkeit.
import { useState, type ReactNode } from "react";

export interface BasedNavRowProps {
  label: string;
  icon?: ReactNode;
  /** Zahl rechts (Ungelesenes, Einträge); 0 und undefined zeigen nichts. */
  count?: number;
  /** Die Zeile, deren Inhalt gerade offen ist. */
  current?: boolean;
  onClick: () => void;
  /** Klappt Zeilen darunter auf („More“): `aria-expanded`, `end` ist der Winkel. */
  expanded?: boolean;
  /** Zeichen am Ende der Zeile, an der Stelle der Anzahl. */
  end?: ReactNode;
  testID?: string;
  /** Ziel beim Ziehen (Mail in einen Ordner): `accepts` sieht nur die Typen, `onDrop` bekommt die Daten. */
  drop?: BasedNavRowDrop | undefined;
}

export interface BasedNavRowDrop {
  accepts: (types: readonly string[]) => boolean;
  onDrop: (data: DataTransfer) => void;
}

export function BasedNavRow({ label, icon, count, current = false, onClick, expanded, end, testID, drop }: BasedNavRowProps) {
  const [over, setOver] = useState(false);
  const target = drop ? {
    onDragOver: (e: React.DragEvent) => { if (!drop.accepts(e.dataTransfer.types)) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; setOver(true); },
    onDragLeave: () => setOver(false),
    onDrop: (e: React.DragEvent) => { setOver(false); if (!drop.accepts(e.dataTransfer.types)) return; e.preventDefault(); drop.onDrop(e.dataTransfer); },
  } : {};
  return (
    <button type="button" className="tree-row nav-row" title={label} aria-current={current ? "page" : undefined} aria-expanded={expanded} data-drop={over ? "" : undefined} onClick={onClick} {...target} {...(testID ? { "data-testid": testID } : {})}>
      {icon ? <span className="nav-row-icon" aria-hidden="true">{icon}</span> : null}
      <span className="nav-row-label">{label}</span>
      {count && !end ? <span className="nav-row-count">{count}</span> : null}
      {end ? <span className="nav-row-icon nav-row-end" aria-hidden="true">{end}</span> : null}
    </button>
  );
}
