// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Wie weit ein abgeschicktes Formular ist: im Browser (FormView.tsx) und in der iPhone-App (mobile/NativeList.tsx).
import { useEffect, useState, useSyncExternalStore } from "react";
import { editorClient } from "../editorSlot.js";

export type Delivery = "sent" | "sending" | "waiting";
const NO_CHANGES = () => () => undefined;
const SLOW_MS = 3000;

/**
 * Ist die letzte Antwort sicher? Auf einem Gerät mit Speicher sofort. Ein Gast hat keinen: Seine Antwort lebt nur in diesem
 * Fenster, bis der Server sie hat (`status.unsent`), und ginge mit ihm verloren.
 */
export function useDelivery(submitted: number): Delivery {
  const client = editorClient();
  const status = useSyncExternalStore(client?.subscribe ?? NO_CHANGES, () => client?.getState().status);
  const [told, setTold] = useState(0), [sent, setSent] = useState(0), [slow, setSlow] = useState(false);
  const kept = !client || !status || status.persistent;
  useEffect(() => {
    setSlow(false);
    // Nach dem geschlossenen Dank zählt das Formular wieder von vorn: Die nächste Antwort hat dieselbe Nummer wie eine frühere.
    if (!submitted) { setTold(0); setSent(0); }
    if (!submitted || kept) return;
    let on = true;
    // Der Stand, der diese Antwort schon kennt, kommt nach der Bestätigung des Schreibens: Eine Frage danach wartet ihn ab.
    void client.settled().then(() => client.command({ op: "unsentText" })).then(() => { if (on) setTold(submitted); }, () => undefined);
    const t = setTimeout(() => setSlow(true), SLOW_MS);
    return () => { on = false; clearTimeout(t); };
  }, [client, submitted, kept]);
  const arrived = kept || (told === submitted && !status.unsent);
  // Einmal angekommen bleibt es dabei, auch wenn danach anderes noch unterwegs ist.
  useEffect(() => { if (arrived && submitted) setSent(submitted); }, [arrived, submitted]);
  if (arrived || sent === submitted) return "sent";
  const sync = status.sync ?? status.state;
  return slow || sync === "offline" || sync === "error" ? "waiting" : "sending";
}
