// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { BasedButton } from "@based/ui/astryx";
import { useEffect, useState } from "react";

export function useRetry() {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  return { attempt, failed, setFailed, retry: () => setAttempt(n => n + 1) };
}

/**
 * `stuck`: Auch ein neuer Versuch half nicht. Ein nicht geladener Teil der App kommt dann oft erst mit Neuladen. Einen Knopf
 * dafür gibt es nicht: Er nähme mit, was in einem offenen Formular steht.
 */
export function LoadProblem({ what, retry, stuck = false }: { what: string; retry: () => void; stuck?: boolean }) {
  useEffect(() => {
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [retry]);
  return <section role="status" className="t-desc">Couldn’t load {what}.{stuck ? " Save any open work, then reload Based." : ""} <BasedButton label="Retry" variant="ghost" onClick={retry} /></section>;
}
