// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { BasedButton } from "@based/ui/astryx";
import { useEffect, useState } from "react";
import { tryAgain } from "../shell/chunkReload.js";

export function useRetry() {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  return { attempt, failed, setFailed, retry: () => setAttempt(n => n + 1) };
}

/** `stuck`: Auch ein neuer Versuch half nicht. Ein nicht geladener Teil der App kommt dann oft erst mit Neuladen. */
export function LoadProblem({ what, retry, stuck = false }: { what: string; retry: () => void; stuck?: boolean }) {
  useEffect(() => {
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [retry]);
  return <section role="status" className="t-desc">Couldn’t load {what}.{stuck ? " Check your connection, then reload this window." : ""} <BasedButton label="Retry" variant="ghost" onClick={retry} />{stuck ? <BasedButton label="Reload" variant="ghost" onClick={() => void tryAgain()} /> : null}</section>;
}
