// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der angefangene Text eines Chats, solange das Eingabefeld eine frühere Nachricht zum Bearbeiten zeigt. Er kommt
// zurück, sobald das Bearbeiten endet (gesendet, abgebrochen, Chat gewechselt, neu geladen).
import { useEffect } from "react";
import { composerDraft } from "../shell/composerDraft.js";
import { fillComposer } from "./ChatTools.js";

// Auch ohne sessionStorage (Gast, privates Fenster) nur für diese Sitzung.
const memory = new Map<string, string>();

export const keptDraft = (chatID: string | undefined) => kept(["chat", chatID, "kept"]);

/** Die angefangene Änderung an einer früheren Nachricht: „Edit“ zeigt sie wieder, nachdem man etwas anderes geöffnet hat. */
export const keptEdit = (chatID: string | undefined, asked: { text: string; at?: number | undefined }) => kept(["chat", chatID, "edit", asked.at ?? asked.text]);

function kept(scope: readonly unknown[]) {
  const key = JSON.stringify(scope), stored = composerDraft(key);
  return {
    read: () => memory.get(key) ?? stored.read(),
    write(text: string) {
      if (text) memory.set(key, text);
      else memory.delete(key);
      stored.write(text);
    },
  };
}

/**
 * Legt den Text zurück ins Feld, sobald nichts mehr bearbeitet wird und es das Feld gibt (`place`: was es ein- und ausblendet).
 * `since`: was im Feld getippt wurde, während die Änderung gespeichert wurde; es bleibt unter dem alten Text stehen.
 */
export function useKeptDraft(chatID: string | undefined, inputID: string, busy: boolean, place: string, since: () => string = () => "") {
  useEffect(() => {
    if (busy) return;
    let live = true;
    // Nach dem Ereignis, das das Bearbeiten beendet: Mitten darin nähme React die Eingabe nicht an, und das Feld bliebe leer.
    queueMicrotask(() => {
      if (!live || !document.getElementById(inputID)) return;
      const kept = keptDraft(chatID), text = kept.read();
      if (!text) return;
      const typed = since();
      fillComposer(inputID, typed ? text + "\n\n" + typed : text);
      kept.write("");
    });
    return () => { live = false; };
  }, [busy, chatID, inputID, place]);
}
