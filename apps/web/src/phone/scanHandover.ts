// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Give to main agent“ für ein gesichertes PDF (Issue #1026). Der Entwurf gehört nur diesem Blatt: Was in Home oder im
// Gespräch angefangen ist, bleibt, wie es ist. Gesendet wird erst mit dem Knopf, und nur an den, der dabeistand.
import { useRef, useState, useSyncExternalStore } from "react";
import { pictureTarget } from "../chat/agentPictures.js";
import { sendMainTurn } from "../chat/sendMainTurn.js";
import { DocumentDraft } from "../components/DocumentDraft.js";
import type { StoreClient } from "../worker/client.js";

const CHANGED = "The main agent’s model or account changed. Check where it goes, then send again.";

interface Open { file: File; /** Seiten, auf denen kein Text steht. */ note?: string; message: string; /** So stand die Nachricht beim Öffnen da. */ first: string; recipient: string; model: string | undefined; failed?: string | undefined }
export interface Handover {
  name: string; note?: string; message: string; /** Genau der Text, der ankommt. */ text: string | undefined; model: string | undefined;
  /** Die Hand hat die Nachricht geändert: Wegwischen fragt erst nach. */ edited: boolean;
  reading: boolean; sending: boolean; error?: string;
}
interface ScanHandover {
  view: Handover | undefined; open: (file: File, message: string, note?: string) => void; drop: () => void; edit: (message: string) => void; send: () => Promise<boolean>;
}

const recipientOf = (client: StoreClient) => {
  const { key, target } = pictureTarget(client.getState().agents, "");
  return { recipient: key, model: target.model || undefined };
};

export function useScanHandover(client: StoreClient | null | undefined): ScanHandover {
  const [documents] = useState(() => new DocumentDraft());
  const draft = useSyncExternalStore(documents.subscribe, documents.snapshot);
  const [now, set] = useState<Open>();
  const latest = useRef(now);
  const change = (next: Open | undefined) => { latest.current = next; set(next); };

  const open = (file: File, message: string, note?: string) => {
    if (!client) return;
    const to = recipientOf(client);
    change({ file, message, first: message, ...(note ? { note } : {}), ...to });
    documents.clear();
    void documents.add(file, to.recipient);
  };
  /** Was noch gelesen wird, kommt danach nirgends mehr an. */
  const drop = () => { change(undefined); documents.clear(); };
  const edit = (message: string) => { const is = latest.current; if (is) change({ ...is, message, failed: undefined }); };

  /** `true`: angekommen, dann schließt der Aufrufer mit `drop`. Nach einem Fehler bleibt alles stehen; derselbe Text behält beim nächsten Versuch seine Kennung. */
  const send = async (): Promise<boolean> => {
    const is = latest.current;
    if (!client || !is || documents.snapshot().sending) return false;
    const to = recipientOf(client);
    if (to.recipient !== is.recipient) {
      change({ ...is, ...to, failed: CHANGED });
      documents.clear();
      void documents.add(is.file, to.recipient);
      return false;
    }
    edit(is.message);
    try {
      return await documents.send(is.message, to.recipient, async (body) => { await sendMainTurn(client, body); return true; }) === true;
    } catch (e) {
      const still = latest.current;
      if (still?.file === is.file) change({ ...still, failed: e instanceof Error ? e.message : "Couldn’t send this. Try again." });
      return false;
    }
  };

  const attached = draft.files[0];
  const error = now?.failed ?? draft.error;
  const view: Handover | undefined = now && {
    name: now.file.name, message: now.message, edited: now.message !== now.first, text: attached?.text, model: now.model, reading: draft.busy && !draft.sending, sending: draft.sending,
    ...(now.note ? { note: now.note } : {}), ...(error ? { error } : {}),
  };
  return { view, open, drop, edit, send };
}
