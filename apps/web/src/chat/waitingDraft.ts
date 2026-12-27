// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Nachrichten, die auf das Ende einer Antwort warten, überstehen das Ende der App (27.12.2026): Beim nächsten Start stehen
// sie im Eingabefeld ihres Chats. Von selbst gesendet werden sie nie.
import { composerDraft } from "../shell/composerDraft.js";
import { draftScopes } from "../shell/cellDrafts.js";

export const keepWaiting = (chatID: string, texts: readonly string[]): void => composerDraft(JSON.stringify(["waiting", chatID])).write(texts.join("\n\n"));

/** Vor dem ersten Zeichnen. `copied`: Der Tab ist die Kopie eines laufenden, dort warten sie noch. */
export function returnWaiting(copied: boolean): void {
  for (const scope of draftScopes('["waiting",')) {
    const waiting = composerDraft(scope), field = composerDraft(JSON.stringify(["chat", (JSON.parse(scope) as string[])[1]]));
    if (!copied) field.write([waiting.read(), field.read()].filter(Boolean).join("\n\n"));
    waiting.write("");
  }
}
