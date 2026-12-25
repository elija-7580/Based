// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Lauf öffnet sich überall gleich (Elija 24.12.2026: zu viel Doppeltes und Uneinheitliches): als seine Seite in
// der Datenbank „Runs“. Wer aus Inbox, Plans, Agents oder Home „Open run“ wählt, landet dort; die Adresse des Laufs
// wird durch die der Seite ersetzt, „Zurück“ führt also nicht im Kreis. Hat der Lauf keine Zeile (Chat, Anfrage,
// Zeile im Papierkorb, Workspace nur lesbar), steht wie bisher die Lauf-Ansicht da.
import { useEffect, useState, type ReactNode } from "react";
import type { StoreClient } from "../worker/client.js";

export function RunRoute({ client, runID, onRow, children }: { client: StoreClient; runID: string; /** Die Seite des Laufs an Stelle dieser Adresse öffnen. */ onRow: (rowID: string) => void; children: ReactNode }) {
  const [old, setOld] = useState(false);
  useEffect(() => {
    let alive = true;
    client.agents<string | undefined>({ op: "rowOfRun", id: runID }).then((id) => { if (!alive) return; if (id) onRow(id); else setOld(true); }, () => { if (alive) setOld(true); });
    return () => { alive = false; };
    // `onRow` ist mit Absicht nicht dabei: geprüft wird einmal beim Öffnen dieses Laufs
  }, [client, runID]);
  return old ? <>{children}</> : <p className="t-desc" aria-busy="true" data-testid="run-route">Opening…</p>;
}
