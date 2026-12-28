// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Nachfrage an einen beendeten Lauf, gleich in der Vorschau (AgentsView) und auf der Seite des Laufs (RunRow). Der Text
// bleibt je Lauf liegen, auch über einen Wechsel hinweg; was man während des Sendens weiterschreibt, geht nicht mit weg
// (Astra Runde 2, E5-006), und zwei Ansichten desselben Laufs schicken nicht doppelt.
import { useCallback, useRef, useSyncExternalStore } from "react";
import { draftDelivery } from "../shell/composerDraft.js";
import { useKeptDraft } from "../shell/useKeptDraft.js";
import type { StoreClient } from "../worker/client.js";

export function useFollowUp(client: StoreClient, runID: string) {
  const scope = "follow:" + runID;
  const [text, setText, clearSent] = useKeptDraft(scope);
  const delivery = draftDelivery(client, scope);
  const busy = useSyncExternalStore(useCallback((f: () => void) => draftDelivery(client, scope).subscribe(f), [client, scope]), delivery.busy);
  const now = useRef(text);
  now.current = text;
  /** Die Kennung des neuen Laufs und ob im Feld inzwischen schon mehr steht; ohne Text oder während des Sendens nichts. */
  const send = async (): Promise<{ id: string; more: boolean } | undefined> => {
    if (!text.trim() || !delivery.begin()) return undefined;
    try {
      const run = await client.agents<{ id: string }>({ op: "followUp", id: runID, text: text.trim() });
      const more = now.current !== text;
      clearSent(text);
      return { id: run.id, more };
    } finally { delivery.finish(); }
  };
  return { text, setText, busy, send };
}
