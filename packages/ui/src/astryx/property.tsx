// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eigenschaftenzeile (docs/design/elements.md, „Eigenschaften einer Seite“, 24.12.2026; Elija: ein Projekt soll „wie
// so 'ne Seite“ sein, „die man bearbeiten kann“): links gedämpft der Name, rechts der Wert. Der Wert wird an seiner
// Stelle geändert (Menü, Feld in der Zeile), nie in einem Fenster. Höhe `md`, keine Fläche, keine Kante.
import type { ReactNode } from "react";

export interface BasedPropertyRowProps {
  label: string;
  children: ReactNode;
  testID?: string;
}

export function BasedPropertyRow({ label, children, testID }: BasedPropertyRowProps) {
  return (
    <div className="based-property" role="group" aria-label={label} data-testid={testID}>
      <span className="based-property-label">{label}</span>
      <span className="based-property-value">{children}</span>
    </div>
  );
}

/**
 * Text, der beim Anklicken an seiner Stelle zum Feld wird (Titel, Ziel, Betrag). `empty`: gedämpfter Platzhalter,
 * wenn noch nichts dasteht. Ohne `onEdit` ist es schlichter Text. `mark`: Zeichen dahinter, wo der Text neben Menüs
 * mit Pfeil steht und sonst wie eine feste Angabe aussähe.
 */
export function BasedEditableText({ label, value, empty, onEdit, testID, mark }: {
  label: string; value: string; empty?: string; onEdit?: (() => void) | undefined; testID?: string; mark?: ReactNode;
}) {
  if (!onEdit) return <span className="based-editable" data-empty={value ? undefined : ""} data-testid={testID}>{value || empty}</span>;
  return (
    <span className="based-editable" role="button" tabIndex={0} aria-label={value || empty ? undefined : label} aria-description={`Edit ${label.toLowerCase()}`} data-empty={value ? undefined : ""} data-testid={testID}
      onClick={onEdit} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onEdit(); } }}>
      {value || empty}{mark ? <span className="based-editable-mark" aria-hidden="true">{mark}</span> : null}
    </span>
  );
}
