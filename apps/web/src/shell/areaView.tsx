// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ort im Bereich (Requests in Tasks, „Needs you“ im Eingang, ein Postfach) als eigener Schritt für Vor und Zurück
// (Elijá 25.12.2026: „sollte immer zur letzten Ansicht gehen“). Er steht als `at` in der Adresse (shell/router.ts);
// App.tsx reicht ihn um jede Fläche. Am Telefon ersetzt er den Eintrag, dort sind Reiter keine Schritte.
import { createContext, useContext, useState } from "react";

export interface AreaView {
  at: string | undefined;
  /** Ohne `at` der erste Ort. `settle`: derselbe Schritt, nur die Adresse. */
  go(at: string | undefined, opts?: { settle?: boolean }): void;
}
export const AreaViewContext = createContext<AreaView | undefined>(undefined);

/** Ohne Hülle (Unit-Tests) merkt sich der Bereich den Ort selbst; `""` heißt dort: ausdrücklich der erste. */
export function useAreaView(): AreaView {
  const outer = useContext(AreaViewContext);
  const [at, setAt] = useState<string>();
  return outer ?? { at, go: (next) => setAt(next ?? "") };
}
