// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { BasedButton } from "@based/ui/astryx";
import { useEffect, useState } from "react";

export function useRetry() {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  return { attempt, failed, setFailed, retry: () => setAttempt(n => n + 1) };
}

export function LoadProblem({ what, retry }: { what: string; retry: () => void }) {
  useEffect(() => {
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [retry]);
  return <section role="status" className="t-desc">Couldn’t load {what}. <BasedButton label="Retry" variant="ghost" onClick={retry} /></section>;
}
