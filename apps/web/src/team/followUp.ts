// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Nachfrage an einen beendeten Lauf, gleich in der Vorschau (AgentsView) und auf der Seite des Laufs (RunRow). Der Text
// bleibt je Lauf liegen, auch über einen Wechsel hinweg; was man während des Sendens weiterschreibt, geht nicht mit weg
// (Astra Runde 2, E5-006), und zwei Ansichten desselben Laufs schicken nicht doppelt.
import { useCallback, useRef, useSyncExternalStore } from "react";
import { composerDraft, draftDelivery } from "../shell/composerDraft.js";
import { useKeptDraft } from "../shell/useKeptDraft.js";
import type { StoreClient } from "../worker/client.js";

export function useFollowUp(client: StoreClient, runID: string) {
  const scope = "follow:" + runID;
  const [text, write, clearSent] = useKeptDraft(scope);
  const delivery = draftDelivery(client, scope);
  const self = useRef({}).current;
  const busy = useSyncExternalStore(useCallback((refresh: () => void) =>
    draftDelivery(client, scope).subscribe((accepted, edit) => {
      if (edit && edit.from !== self) write(edit.text);
      if (accepted !== undefined) clearSent(accepted);
      refresh();
    }), [client, scope, self, write, clearSent]), delivery.busy);
  const setText = (next: string) => {
    write(next);
    delivery.changed(self, next);
  };
  /** Die Kennung des neuen Laufs und ob im Feld inzwischen schon mehr steht; ohne Text oder während des Sendens nichts. */
  const send = async (): Promise<{ id: string; more: boolean } | undefined> => {
    if (!text.trim() || !delivery.begin()) return undefined;
    const draft = composerDraft(scope);
    const revision = draft.revision();
    let accepted: string | undefined;
    try {
      const run = await client.agents<{ id: string }>({ op: "followUp", id: runID, text: text.trim() });
      // Auch neu geschriebener identischer Text ist der nächste Entwurf. Die sendende Ansicht kann schon weg sein.
      const more = draft.revision() !== revision;
      if (!more) {
        draft.acknowledge(text, revision);
        accepted = text;
      }
      return { id: run.id, more };
    } finally { delivery.finish(accepted); }
  };
  return { text, setText, busy, send };
}
