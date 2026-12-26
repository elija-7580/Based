// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useState, useSyncExternalStore } from "react";
import { BasedButton } from "@based/ui/astryx";
import { ModelName } from "../connections/ConnectionIcon.js";
import type { StoreClient } from "../worker/client.js";
import { reviewRun } from "./runReview.js";

export function InboxRun({ client, notificationID, writable }: { client: StoreClient; notificationID: string; writable: boolean }) {
  const { agents } = useSyncExternalStore(client.subscribe, client.getState);
  const entry = agents?.notifications?.find(n => n.id === notificationID)?.data;
  const info = reviewRun(agents, entry?.runID ?? (entry?.target?.type === "run" ? entry.target.id : undefined));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  if (!info || info.status !== "failed") return null;
  const facts = [info.trigger === "subagent" ? "" : info.trigger, info.reason !== entry?.body && info.reason, info.blocked].filter(Boolean).join(" · ");
  // Steht in der Zeile der Knöpfe: „Retry run“, „Open run“ und „Mark done“ nebeneinander, was sonst zu sagen ist darüber.
  return <>
    {(info.model || facts) && <p className="t-desc">{info.model ? <ModelName model={info.model} /> : null}{info.model && facts ? " · " : ""}{facts}</p>}
    {error && <p role="alert">Could not retry. Open the run to check its current status.</p>}
    {writable && info.retry && <BasedButton label="Retry run" busy={busy} onClick={() => {
      if (busy) return;
      setBusy(true);
      setError(false);
      void client.agents({ op: "retryRun", id: info.id, attempt: info.attempt })
        .catch(() => setError(true)).finally(() => setBusy(false));
    }} />}
  </>;
}
