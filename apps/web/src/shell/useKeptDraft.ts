// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Angefangener Text eines Feldes, der den Wechsel der Ansicht überlebt (Prüfung 26.12.2026: C02-3, C02-4, C05-4, C01-1).
// Er gehört diesem Tab (composerDraft.ts), getrennt je `scope`, und übersteht auch das Ende der App (draftsOnDevice.ts).
import { useCallback, useState } from "react";
import { composerDraft } from "./composerDraft.js";

/** Das Dritte nimmt Abgeschicktes weg, aber nur, wenn das Feld noch genau so dasteht. */
export function useKeptDraft(scope: string): [string, (text: string) => void, (sent: string) => void] {
  const [state, setState] = useState(() => ({ scope, text: composerDraft(scope).read() }));
  // Dieselbe Ansicht zeigt ein anderes Ziel: dessen Text, noch in diesem Bild.
  const shown = state.scope === scope ? state : { scope, text: composerDraft(scope).read() };
  if (shown !== state) setState(shown);
  const write = useCallback((text: string) => {
    composerDraft(scope).write(text);
    setState((now) => (now.scope === scope ? { scope, text } : now));
  }, [scope]);
  const clearSent = useCallback((sent: string) => {
    composerDraft(scope).acknowledge(sent);
    setState((now) => (now.scope === scope && now.text === sent ? { scope, text: "" } : now));
  }, [scope]);
  return [shown.text, write, clearSent];
}
