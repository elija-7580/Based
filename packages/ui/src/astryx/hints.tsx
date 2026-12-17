// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Tastenleiste (docs/design/elements.md, Abschnitt 4): die Tasten des Bereichs, dort wo man arbeitet – unter einer
// Liste oder am Fuß eines Screens. Elija 11.12.2026: Tastatur „mit eindeutigen Zuweisungen“, immer sichtbar wie
// bei Multica. Eine Form für alle Bereiche: Tastenkappe, dahinter ein Wort.
import { BasedKeys } from "./keys.js";

export interface BasedHint {
  /** Register-Schreibweise („J / K“, „Enter“, „Mod+Z“). */
  keys: string;
  /** Ein Wort oder zwei: „move“, „open“, „mark done“. */
  label: string;
}

export interface BasedHintsProps {
  hints: readonly BasedHint[];
  testID?: string;
}

export function BasedHints({ hints, testID }: BasedHintsProps) {
  return (
    <p className="based-hints" role="group" aria-label={"Keyboard: " + hints.map((h) => `${h.keys} ${h.label}`).join(", ")} {...(testID ? { "data-testid": testID } : {})}>
      {hints.map((h) => <span key={h.keys + h.label}><BasedKeys keys={h.keys} />{h.label}</span>)}
    </p>
  );
}
